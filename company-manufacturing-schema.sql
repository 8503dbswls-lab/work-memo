-- PND WorkMemo: company roles and append-only manufacturing records.
-- Apply in Supabase before publishing the matching company frontend.

create schema if not exists pnd_factory_private;
revoke all on schema pnd_factory_private from public, anon;
grant usage on schema pnd_factory_private to authenticated;

create or replace function pnd_factory_private.workspace_owner()
returns uuid language sql immutable set search_path = ''
as $$ select 'cfe0fa88-d8ae-4dcb-8d4f-5013932309b9'::uuid $$;

revoke execute on function pnd_factory_private.workspace_owner() from public, anon;
grant execute on function pnd_factory_private.workspace_owner() to authenticated;

create table public.workmemo_company_roles (
  member_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 70),
  company_role text not null check (company_role in ('office', 'field')),
  enabled boolean not null default true,
  assigned_at timestamptz not null default now(),
  assigned_by uuid
);

alter table public.workmemo_company_roles enable row level security;
revoke all on public.workmemo_company_roles from public, anon, authenticated;
grant select on public.workmemo_company_roles to authenticated;
create policy company_roles_read on public.workmemo_company_roles
  for select to authenticated
  using (
    member_id = (select auth.uid())
    or (select auth.uid()) = (select pnd_factory_private.workspace_owner())
  );

create or replace function public.workmemo_company_role()
returns text language sql stable security invoker set search_path = ''
as $$
  select case
    when auth.uid() = pnd_factory_private.workspace_owner() then 'owner'
    else (
      select r.company_role from public.workmemo_company_roles r
      where r.member_id = auth.uid() and r.enabled
    )
  end
$$;

revoke execute on function public.workmemo_company_role() from public, anon;
grant execute on function public.workmemo_company_role() to authenticated;

create policy workspace_office_read on public.workspace_v1
  for select to authenticated
  using (owner = (select pnd_factory_private.workspace_owner())
     and (select public.workmemo_company_role()) = 'office');

create policy workspace_office_update on public.workspace_v1
  for update to authenticated
  using (owner = (select pnd_factory_private.workspace_owner())
     and (select public.workmemo_company_role()) = 'office')
  with check (owner = (select pnd_factory_private.workspace_owner())
     and (select public.workmemo_company_role()) = 'office');

-- An approved office editor must also be able to run the existing public
-- schedule projection trigger. Keep the same projection and scope.
create or replace function workmemo_internal.sync_shared_workspace()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  source_owner uuid;
  source_data jsonb;
  shared_data jsonb;
  caller uuid := auth.uid();
begin
  if tg_op='DELETE' then
    source_owner := old.owner;
    source_data := '{}'::jsonb;
  else
    source_owner := new.owner;
    source_data := new.payload;
  end if;

  if source_owner is distinct from pnd_factory_private.workspace_owner() then return null; end if;
  if caller is not null and caller <> source_owner
      and (tg_op <> 'UPDATE' or public.workmemo_company_role() is distinct from 'office') then
    raise insufficient_privilege using message = 'Company project editor required';
  end if;

  shared_data := workmemo_internal.project_workspace(source_data);
  update public.workspace_shared_v1
  set payload=shared_data,rev=gen_random_uuid()
  where owner=source_owner and payload is distinct from shared_data;
  return null;
end
$$;

create policy print_office_read on public.field_print_log
  for select to authenticated
  using (owner = (select pnd_factory_private.workspace_owner())
     and (select public.workmemo_company_role()) = 'office');

create policy print_office_insert on public.field_print_log
  for insert to authenticated
  with check (owner = (select pnd_factory_private.workspace_owner())
     and printed_by = (select auth.uid())
     and (select public.workmemo_company_role()) = 'office');

create or replace function pnd_factory_private.set_company_member(
  p_email text, p_name text, p_role text
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_member uuid;
  v_email text;
begin
  if v_actor is distinct from pnd_factory_private.workspace_owner() then
    raise insufficient_privilege using message = 'Company account owner required';
  end if;

  if p_role is null or p_role not in ('office', 'field', 'disable')
      or p_email is null or char_length(btrim(p_email)) not between 3 and 320 then
    return jsonb_build_object('result', 'invalid');
  end if;

  if p_role = 'disable' then
    update public.workmemo_company_roles
    set enabled = false, assigned_at = clock_timestamp(), assigned_by = v_actor
    where lower(email) = lower(btrim(p_email)) and enabled;
    return jsonb_build_object('result', case when found then 'saved' else 'not_found' end);
  end if;

  if p_name is null or char_length(btrim(p_name)) not between 1 and 70 then
    return jsonb_build_object('result', 'invalid');
  end if;

  select a.id, a.email into v_member, v_email
  from auth.users a
  where lower(a.email) = lower(btrim(p_email))
    and a.email_confirmed_at is not null
    and not a.is_sso_user
  limit 1;

  if v_member is null then return jsonb_build_object('result', 'not_found'); end if;
  if v_member = v_actor then return jsonb_build_object('result', 'already_owner'); end if;

  insert into public.workmemo_company_roles(member_id,email,display_name,company_role,enabled,assigned_at,assigned_by)
  values(v_member,v_email,btrim(p_name),p_role,true,clock_timestamp(),v_actor)
  on conflict(member_id) do update set email=excluded.email,
    display_name=excluded.display_name, company_role=excluded.company_role,
    enabled=true, assigned_at=excluded.assigned_at, assigned_by=excluded.assigned_by;

  return jsonb_build_object('result', 'saved');
end
$$;

create or replace function public.workmemo_set_company_member(p_email text, p_name text, p_role text)
returns jsonb language sql security invoker set search_path = ''
as $$ select pnd_factory_private.set_company_member(p_email,p_name,p_role) $$;

revoke execute on function pnd_factory_private.set_company_member(text,text,text) from public, anon;
revoke execute on function public.workmemo_set_company_member(text,text,text) from public, anon;
grant execute on function pnd_factory_private.set_company_member(text,text,text) to authenticated;
grant execute on function public.workmemo_set_company_member(text,text,text) to authenticated;

create table public.workmemo_process_events (
  event_id uuid primary key default gen_random_uuid(),
  workspace_owner uuid not null,
  project_id text not null,
  product_id text not null,
  stage text not null check (stage in ('laser','bend','weld','assemble','paint','pack')),
  previous_status text not null check (previous_status in ('waiting','working','done')),
  status text not null check (status in ('waiting','working','done')),
  actor_id uuid not null,
  actor_name text not null,
  recorded_at timestamptz not null default clock_timestamp()
);

create index workmemo_process_events_product
  on public.workmemo_process_events(workspace_owner,project_id,product_id,stage,recorded_at desc,event_id desc);

alter table public.workmemo_process_events enable row level security;
revoke all on public.workmemo_process_events from public, anon, authenticated;
grant select on public.workmemo_process_events to authenticated;
create policy process_events_company_read on public.workmemo_process_events
  for select to authenticated
  using (workspace_owner = (select pnd_factory_private.workspace_owner())
     and (select public.workmemo_company_role()) in ('owner','office','field'));

create view public.workmemo_process_state with (security_invoker = true) as
  select distinct on (workspace_owner,project_id,product_id,stage)
    event_id,workspace_owner,project_id,product_id,stage,status,actor_name,recorded_at
  from public.workmemo_process_events
  order by workspace_owner,project_id,product_id,stage,recorded_at desc,event_id desc;

revoke all on public.workmemo_process_state from public, anon, authenticated;
grant select on public.workmemo_process_state to authenticated;

create or replace function pnd_factory_private.set_process_status(
  p_project_id text, p_product_id text, p_stage text, p_status text,
  p_expected_status text, p_expected_event uuid
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_owner uuid := pnd_factory_private.workspace_owner();
  v_role text := public.workmemo_company_role();
  v_name text;
  v_workspace jsonb;
  v_project jsonb;
  v_product jsonb;
  v_record public.workmemo_process_events%rowtype;
  v_before text;
begin
  if v_actor is null or coalesce(v_role,'') not in ('owner','office','field') then
    raise insufficient_privilege using message = 'Manufacturing role required';
  end if;

  if p_project_id is null or p_product_id is null
     or char_length(p_project_id) not between 1 and 120
     or char_length(p_product_id) not between 1 and 120
     or coalesce(p_stage,'') not in ('laser','bend','weld','assemble','paint','pack')
     or coalesce(p_status,'') not in ('waiting','working','done')
     or coalesce(p_expected_status,'') not in ('waiting','working','done') then
    return jsonb_build_object('result','invalid');
  end if;

  -- Serialize with office changes to project eligibility and other process writes.
  select w.payload into v_workspace from public.workspace_v1 w where w.owner=v_owner for update;
  select j.project, k.product into v_project, v_product
  from jsonb_array_elements(v_workspace->'projects') as j(project)
  cross join lateral jsonb_array_elements(j.project->'children') as k(product)
  where j.project->>'id'=p_project_id and k.product->>'id'=p_product_id
  limit 1;

  if v_product is null or coalesce(v_project->>'cancelled','false')='true'
     or coalesce(btrim(v_project->>'dueText'),'')='보류'
     or coalesce(v_product#>>'{dates,request}','')=''
     or (v_role='field' and coalesce(v_product#>>'{dates,ship}','')<>'') then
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

  v_before := coalesce(v_record.status, case
    when p_stage in ('paint','pack') and coalesce(v_product->'dates'->>p_stage,'')<>'' then 'done'
    else 'waiting'
  end);

  if v_record.event_id is distinct from p_expected_event or v_before is distinct from p_expected_status then
    return jsonb_build_object('result','conflict');
  end if;
  if v_before=p_status then return jsonb_build_object('result','unchanged'); end if;

  select r.display_name into v_name from public.workmemo_company_roles r where r.member_id=v_actor;
  insert into public.workmemo_process_events(workspace_owner,project_id,product_id,stage,previous_status,status,actor_id,actor_name)
  values (v_owner,p_project_id,p_product_id,p_stage,v_before,p_status,v_actor,coalesce(v_name,'관리자'))
  returning * into v_record;
  return jsonb_build_object('result','saved','event',to_jsonb(v_record));
end
$$;

create or replace function public.workmemo_set_process_status(
  p_project_id text, p_product_id text, p_stage text, p_status text,
  p_expected_status text, p_expected_event uuid
)
returns jsonb language sql security invoker set search_path = ''
as $$
  select pnd_factory_private.set_process_status(
    p_project_id,p_product_id,p_stage,p_status,p_expected_status,p_expected_event
  )
$$;

revoke execute on function pnd_factory_private.set_process_status(text,text,text,text,text,uuid) from public, anon;
revoke execute on function public.workmemo_set_process_status(text,text,text,text,text,uuid) from public, anon;
grant execute on function pnd_factory_private.set_process_status(text,text,text,text,text,uuid) to authenticated;
grant execute on function public.workmemo_set_process_status(text,text,text,text,text,uuid) to authenticated;
