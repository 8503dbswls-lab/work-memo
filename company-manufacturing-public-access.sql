-- Allow account-free edits to released manufacturing stages only.
-- Read/audit permissions on the manufacturing tables stay separate.

create schema if not exists pnd_public_factory;
revoke all on schema pnd_public_factory from public, anon, authenticated;
grant usage on schema pnd_public_factory to anon;

alter table public.workmemo_process_events
  add column entry_source text not null default 'account',
  alter column actor_id drop not null,
  add constraint workmemo_process_event_actor_source check (
    (entry_source='account' and actor_id is not null)
    or (entry_source='public' and actor_id is null)
  );

create or replace view public.workmemo_process_state with (security_invoker=true) as
  select distinct on (workspace_owner,project_id,product_id,stage)
    event_id,workspace_owner,project_id,product_id,stage,status,actor_name,recorded_at,entry_source
  from public.workmemo_process_events
  order by workspace_owner,project_id,product_id,stage,recorded_at desc,event_id desc;

create function pnd_public_factory.released_products()
returns table(project_id text,product_id text,paint_enabled boolean)
language sql stable security invoker set search_path = ''
as $$
  select distinct pj.project->>'id', pr.product->>'id',
    (coalesce(pr.product->>'paint','')='true' or coalesce(pr.product#>>'{dates,paint}','')<>'')
  from public.workspace_shared_v1 s
  cross join lateral jsonb_array_elements(s.payload->'projects') as pj(project)
  cross join lateral jsonb_array_elements(pj.project->'children') as pr(product)
  where s.owner=pnd_factory_private.workspace_owner()
    and coalesce(pj.project->>'cancelled','false')<>'true'
    and btrim(coalesce(pj.project->>'dueText',''))<>'보류'
    and coalesce(pr.product#>>'{dates,request}','')<>''
    and coalesce(pr.product#>>'{dates,ship}','')=''
$$;

revoke execute on function pnd_public_factory.released_products() from public, anon, authenticated;

create function pnd_factory_private.record_process_status(
  p_project_id text, p_product_id text, p_stage text, p_status text,
  p_expected_status text, p_expected_event uuid, p_access text, p_actor_id uuid, p_actor_name text
)
returns jsonb language plpgsql security invoker set search_path = ''
as $$
declare
  v_owner uuid := pnd_factory_private.workspace_owner();
  v_workspace jsonb;
  v_project jsonb;
  v_product jsonb;
  v_record public.workmemo_process_events%rowtype;
  v_before text;
begin
  if p_project_id is null or p_product_id is null
     or char_length(p_project_id) not between 1 and 120
     or char_length(p_product_id) not between 1 and 120
     or coalesce(p_stage,'') not in ('laser','bend','weld','assemble','paint','pack')
     or coalesce(p_status,'') not in ('waiting','working','done')
     or coalesce(p_expected_status,'') not in ('waiting','working','done') then
    return jsonb_build_object('result','invalid');
  end if;

  -- Lock the source while checking eligibility and appending a process event.
  select w.payload into v_workspace from public.workspace_v1 w where w.owner=v_owner for update;
  select pj.project, pr.product into v_project, v_product
  from jsonb_array_elements(v_workspace->'projects') as pj(project)
  cross join lateral jsonb_array_elements(pj.project->'children') as pr(product)
  where pj.project->>'id'=p_project_id and pr.product->>'id'=p_product_id
  limit 1;

  if v_product is null or coalesce(v_project->>'cancelled','false')='true'
     or coalesce(btrim(v_project->>'dueText'),'')='보류'
     or coalesce(v_product#>>'{dates,request}','')=''
     or (p_access in ('field','public') and coalesce(v_product#>>'{dates,ship}','')<>'') then
    return jsonb_build_object('result','unavailable');
  end if;

  if p_access='public' and not exists (
    select 1 from pnd_public_factory.released_products() as r
    where r.project_id=p_project_id and r.product_id=p_product_id
      and (p_stage<>'paint' or r.paint_enabled)
  ) then
    return jsonb_build_object('result','unavailable');
  end if;

  if p_stage='paint' and coalesce(v_product->>'paint','')<>'true'
      and coalesce(v_product#>>'{dates,paint}','')='' then
    return jsonb_build_object('result','unavailable');
  end if;

  select ev.* into v_record
  from public.workmemo_process_events ev
  where ev.workspace_owner=v_owner and ev.project_id=p_project_id
    and ev.product_id=p_product_id and ev.stage=p_stage
  order by ev.recorded_at desc,ev.event_id desc limit 1;

  v_before := coalesce(v_record.status,case
    when p_stage in ('paint','pack') and coalesce(v_product->'dates'->>p_stage,'')<>'' then 'done'
    else 'waiting'
  end);

  if v_record.event_id is distinct from p_expected_event or v_before is distinct from p_expected_status then
    return jsonb_build_object('result','conflict');
  end if;
  if v_before=p_status then return jsonb_build_object('result','unchanged'); end if;

  insert into public.workmemo_process_events
    (workspace_owner,project_id,product_id,stage,previous_status,status,actor_id,actor_name,entry_source)
  values
    (v_owner,p_project_id,p_product_id,p_stage,v_before,p_status,p_actor_id,p_actor_name,
     case when p_access='public' then 'public' else 'account' end)
  returning * into v_record;
  return jsonb_build_object('result','saved','event',to_jsonb(v_record));
end
$$;

revoke execute on function pnd_factory_private.record_process_status(text,text,text,text,text,uuid,text,uuid,text)
  from public, anon, authenticated;

create or replace function pnd_factory_private.set_process_status(
  p_project_id text, p_product_id text, p_stage text, p_status text,
  p_expected_status text, p_expected_event uuid
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_role text := public.workmemo_company_role();
  v_name text;
begin
  if v_actor is null or coalesce(v_role,'') not in ('owner','office','field') then
    raise insufficient_privilege using message = 'Manufacturing role required';
  end if;
  select r.display_name into v_name from public.workmemo_company_roles r where r.member_id=v_actor;
  return pnd_factory_private.record_process_status(
    p_project_id,p_product_id,p_stage,p_status,p_expected_status,p_expected_event,
    v_role,v_actor,coalesce(v_name,'관리자')
  );
end
$$;

create function pnd_public_factory.read_process_state()
returns table(event_id uuid,project_id text,product_id text,stage text,status text,recorded_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select s.event_id,s.project_id,s.product_id,s.stage,s.status,s.recorded_at
  from public.workmemo_process_state s
  join pnd_public_factory.released_products() r using (project_id,product_id)
  where s.workspace_owner=pnd_factory_private.workspace_owner()
    and (s.stage<>'paint' or r.paint_enabled)
$$;

create function pnd_public_factory.set_process_status(
  p_project_id text, p_product_id text, p_stage text, p_status text,
  p_expected_status text, p_expected_event uuid,p_actor_name text
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_result jsonb;
  v_name text := btrim(coalesce(p_actor_name,''));
begin
  if auth.uid() is not null then
    raise insufficient_privilege using message = 'Public process entry required';
  end if;
  if char_length(v_name) not between 1 and 70 or v_name ~ '[[:cntrl:]]' then
    return jsonb_build_object('result','invalid_name');
  end if;

  v_result := pnd_factory_private.record_process_status(
    p_project_id,p_product_id,p_stage,p_status,p_expected_status,p_expected_event,
    'public',null,v_name
  );
  if v_result->>'result'='saved' then
    return jsonb_set(v_result,'{event}',
      (v_result->'event')-array['workspace_owner','actor_id','actor_name','previous_status','entry_source']);
  end if;
  return v_result;
end
$$;

create function public.workmemo_public_process_state()
returns table(event_id uuid,project_id text,product_id text,stage text,status text,recorded_at timestamptz)
language sql stable security invoker set search_path = ''
as $$ select * from pnd_public_factory.read_process_state() $$;

create function public.workmemo_public_set_process_status(
  p_project_id text, p_product_id text, p_stage text, p_status text,
  p_expected_status text, p_expected_event uuid,p_actor_name text
)
returns jsonb language sql security invoker set search_path = ''
as $$
  select pnd_public_factory.set_process_status(
    p_project_id,p_product_id,p_stage,p_status,p_expected_status,p_expected_event,p_actor_name
  )
$$;

revoke execute on function pnd_public_factory.read_process_state() from public, anon, authenticated;
revoke execute on function pnd_public_factory.set_process_status(text,text,text,text,text,uuid,text) from public, anon, authenticated;
revoke execute on function public.workmemo_public_process_state() from public, anon, authenticated;
revoke execute on function public.workmemo_public_set_process_status(text,text,text,text,text,uuid,text) from public, anon, authenticated;
grant execute on function pnd_public_factory.read_process_state() to anon;
grant execute on function pnd_public_factory.set_process_status(text,text,text,text,text,uuid,text) to anon;
grant execute on function public.workmemo_public_process_state() to anon;
grant execute on function public.workmemo_public_set_process_status(text,text,text,text,text,uuid,text) to anon;
