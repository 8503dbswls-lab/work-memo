-- A working copy and released revisions for each confirmed delivery location.
create table public.workmemo_production_requests (
  quote_id uuid not null,
  location_id uuid not null,
  workspace_owner uuid not null,
  body jsonb not null check (jsonb_typeof(body) = 'object'),
  rev uuid not null,
  released_rev uuid,
  edition integer not null default 0 check (edition >= 0),
  updated_at timestamptz not null,
  updated_by uuid not null,
  last_operation uuid not null,
  last_action text not null check (last_action in ('save','complete')),
  primary key (quote_id,location_id),
  foreign key (quote_id,location_id) references public.workmemo_quote_location_orders(quote_id,location_id),
  check ((edition = 0) = (released_rev is null))
);
create table public.workmemo_production_request_editions (
  quote_id uuid not null,
  location_id uuid not null,
  workspace_owner uuid not null,
  edition integer not null check (edition > 0),
  body jsonb not null check (jsonb_typeof(body) = 'object'),
  released_at timestamptz not null,
  released_by uuid not null,
  primary key (quote_id,location_id,edition),
  foreign key (quote_id,location_id) references public.workmemo_production_requests(quote_id,location_id)
);
alter table public.workmemo_production_requests enable row level security;
alter table public.workmemo_production_request_editions enable row level security;
revoke all on public.workmemo_production_requests,public.workmemo_production_request_editions from public,anon,authenticated;
grant select on public.workmemo_production_requests,public.workmemo_production_request_editions to authenticated;
create policy production_requests_company_read on public.workmemo_production_requests for select to authenticated
  using (workspace_owner = (select pnd_factory_private.workspace_owner())
    and (select public.workmemo_company_role()) in ('owner','office','representative'));
create policy production_editions_company_read on public.workmemo_production_request_editions for select to authenticated
  using (workspace_owner = (select pnd_factory_private.workspace_owner())
    and (select public.workmemo_company_role()) in ('owner','office','representative'));

create function pnd_quotes_private.valid_production_request(p_body jsonb,p_completing boolean)
returns boolean language plpgsql immutable security invoker set search_path = ''
as $$
declare
  v_item jsonb;
  v_item_id text;
  v_ids text[] := array[]::text[];
  v_value text;
begin
  if jsonb_typeof(p_body) is distinct from 'object' or pg_column_size(p_body) > 262144
    or jsonb_typeof(p_body->'items') is distinct from 'array' or jsonb_typeof(p_body->'due_planned') is distinct from 'boolean'
    or coalesce(p_body->>'delivery_scope','') not in ('','domestic','overseas') then return false; end if;
  if jsonb_array_length(p_body->'items') = 0 then return false; end if;
  if p_completing and btrim(coalesce(p_body->>'company_name','')) = '' then return false; end if;
  if exists (select 1 from jsonb_each(p_body) v where v.key not in ('items','due_planned')
    and (jsonb_typeof(v.value) <> 'string' or char_length(v.value#>>'{}') > 3000)) then return false; end if;
  foreach v_value in array array[p_body->>'request_date',p_body->>'due'] loop
    if coalesce(v_value,'') <> '' then
      if v_value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then return false; end if;
      perform v_value::date;
    end if;
  end loop;
  for v_item in select value from jsonb_array_elements(p_body->'items') loop
    if jsonb_typeof(v_item) is distinct from 'object' then return false; end if;
    v_item_id := coalesce(v_item->>'id','');
    if v_item_id !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' or v_item_id = any(v_ids)
      or coalesce(v_item->>'install','') not in ('','finished','assembly','transport')
      or coalesce(v_item->>'door_direction','') !~ '^([1-9]|10)?$'
      or (v_item->>'qty' is not null and (jsonb_typeof(v_item->'qty') <> 'number' or v_item->>'qty' !~ '^[1-9][0-9]{0,8}$'))
      or (p_completing and btrim(coalesce(v_item->>'product','')) = '') then return false; end if;
    if exists (select 1 from jsonb_each(v_item) v where v.key <> 'qty'
      and (jsonb_typeof(v.value) <> 'string' or char_length(v.value#>>'{}') > 3000)) then return false; end if;
    v_ids := array_append(v_ids,v_item_id);
  end loop;
  return true;
exception when invalid_datetime_format or datetime_field_overflow then return false;
end
$$;

create function pnd_quotes_private.production_project_fields(p_body jsonb)
returns jsonb language sql immutable security invoker set search_path = ''
as $$
  select jsonb_build_object('customer',coalesce(p_body->>'company_name',''),'due',coalesce(p_body->>'due',''),
    'dueText',coalesce(p_body->>'due_note',''),'planned',coalesce(p_body->'due_planned','false'::jsonb),
    'contact',btrim(concat_ws(' ',nullif(p_body->>'contact_name',''),nullif(p_body->>'contact_position',''))),
    'phone',coalesce(p_body->>'contact_phone',''),
    'address',concat_ws(' · ',nullif(p_body->>'site_name',''),nullif(p_body->>'address','')),
    'note',coalesce(p_body->>'note',''))
$$;

create function pnd_quotes_private.production_product_fields(p_body jsonb,p_item jsonb)
returns jsonb language sql immutable security invoker set search_path = ''
as $$
  select jsonb_build_object('product',p_item->>'product','qty',p_item->'qty','note',coalesce(p_item->>'note',''),
    'spec',concat_ws(E'\n',nullif(p_item->>'spec',''),nullif(p_item->>'material',''),
      case when coalesce(p_item->>'door_direction','') <> '' then '도어 방향 ' || (p_item->>'door_direction') || '번' end,
      nullif(concat_ws(' ',nullif(coalesce(nullif(p_item->>'voltage',''),p_body->>'voltage'),'') || 'V',
        case coalesce(nullif(p_item->>'phase',''),p_body->>'phase') when 'single' then '단상' when 'three' then '삼상' end,
        nullif(coalesce(nullif(p_item->>'frequency',''),p_body->>'frequency'),'') || 'Hz'),''),
      nullif(p_body->>'power_note',''),
      case p_item->>'install' when 'finished' then '완제품 설치' when 'assembly' then '현장 조립·설치' when 'transport' then '이송만' end),
    'paint',case when coalesce(p_item->>'color','') = '' then '"unknown"'::jsonb
      when p_item->>'color' = '도장 없음' then '"none"'::jsonb else 'true'::jsonb end,
    'paintColor',case when p_item->>'color' = '도장 없음' then '' else coalesce(p_item->>'color','') end,
    'install',coalesce(p_item->>'install','') in ('finished','assembly'))
$$;

create function pnd_quotes_private.production_changed_fields(p_previous jsonb,p_next jsonb)
returns jsonb language sql immutable security invoker set search_path = ''
as $$
  select coalesce(jsonb_object_agg(key,value),'{}'::jsonb)
  from jsonb_each(p_next) where p_previous->key is distinct from value
$$;

create function pnd_quotes_private.production_edition_label(p_edition integer)
returns text language sql immutable security invoker set search_path = ''
as $$
  select 'Rev 01' || case when p_edition > 1 then '-' ||
    case when p_edition < 11 then '0' else '' end || (p_edition - 1)::text else '' end
$$;

create function pnd_quotes_private.publish_production_request(
  p_order public.workmemo_quote_location_orders,p_body jsonb,p_previous jsonb,p_edition integer,p_now timestamptz
)
returns boolean language plpgsql security invoker set search_path = ''
as $$
declare
  v_workspace jsonb;
  v_project jsonb;
  v_header jsonb;
  v_position integer;
  v_children jsonb;
  v_child jsonb;
  v_child_position integer;
  v_item jsonb;
  v_previous_item jsonb;
  v_next_child integer;
  v_product_fields jsonb;
  v_changes jsonb;
  v_project_patch jsonb;
  v_before_due text;
  v_after_due text;
  v_version text := pnd_quotes_private.production_edition_label(p_edition);
begin
  select w.payload into v_workspace from public.workspace_v1 w where w.owner = p_order.workspace_owner for update;
  if not found or jsonb_typeof(v_workspace->'projects') is distinct from 'array' then return false; end if;
  if exists (select 1 from jsonb_array_elements(v_workspace->'projects') p(value)
     where p.value->>'code' = p_order.project_no and p.value->>'id' is distinct from p_order.project_id::text) then return false; end if;
  select p.value,(p.position-1)::integer into v_project,v_position
    from jsonb_array_elements(v_workspace->'projects') with ordinality p(value,position)
    where p.value->>'id' = p_order.project_id::text;
  if (p_edition = 1) <> (v_project is null) or (v_project is not null and v_project->>'code' is distinct from p_order.project_no) then
    return false;
  end if;

  v_children := coalesce(v_project->'children','[]'::jsonb);
  select greatest(coalesce(max((c.value->>'seq')::integer),0)+1,coalesce((v_project->>'nextChild')::integer,1))
    into v_next_child from jsonb_array_elements(v_children) c(value);
  for v_item in select value from jsonb_array_elements(p_body->'items') loop
    v_product_fields := pnd_quotes_private.production_product_fields(p_body,v_item);
    select c.value,(c.position-1)::integer into v_child,v_child_position
      from jsonb_array_elements(v_children) with ordinality c(value,position)
      where c.value->>'id' = v_item->>'id';
    if found then
      select i.value into v_previous_item from jsonb_array_elements(p_previous->'items') i(value)
        where i.value->>'id' = v_item->>'id';
      v_children := jsonb_set(v_children,array[v_child_position::text],v_child ||
        pnd_quotes_private.production_changed_fields(pnd_quotes_private.production_product_fields(p_previous,v_previous_item),v_product_fields),false);
    else
      v_children := v_children || jsonb_build_array(v_product_fields || jsonb_build_object(
        'id',v_item->>'id','seq',v_next_child,'purchaseComplete',false,
        'dates',jsonb_build_object('request',to_char(p_now at time zone 'Asia/Seoul','YYYY-MM-DD'))));
      v_next_child := v_next_child + 1;
    end if;
  end loop;

  v_header := pnd_quotes_private.production_project_fields(p_body);
  if v_project is null then
    v_project_patch := v_header || jsonb_build_object('id',p_order.project_id,'code',p_order.project_no,
      'cancelled',false,'purchaseComplete',false,'nextChild',v_next_child,'children',v_children);
    v_workspace := jsonb_set(v_workspace,'{projects}',(v_workspace->'projects') || jsonb_build_array(v_project_patch));
    v_changes := jsonb_build_array(jsonb_build_object('field','새 프로젝트 등록','before','미등록','after',v_version || ' · 보완 완료'));
  else
    v_project_patch := v_project || pnd_quotes_private.production_changed_fields(pnd_quotes_private.production_project_fields(p_previous),v_header)
      || jsonb_build_object('nextChild',v_next_child,'children',v_children);
    v_workspace := jsonb_set(v_workspace,array['projects',v_position::text],v_project_patch,false);
    v_changes := jsonb_build_array(jsonb_build_object('field','생산요청서 개정',
      'before',pnd_quotes_private.production_edition_label(p_edition-1),'after',v_version));
    v_before_due := coalesce(nullif(v_project->>'due',''),nullif(v_project->>'dueText',''),'미정');
    v_after_due := coalesce(nullif(v_project_patch->>'due',''),nullif(v_project_patch->>'dueText',''),'미정');
    if v_before_due is distinct from v_after_due then
      v_changes := v_changes || jsonb_build_array(jsonb_build_object('field','납기일','before',v_before_due,'after',v_after_due));
    end if;
  end if;
  v_workspace := jsonb_set(v_workspace,'{changes}',coalesce(v_workspace->'changes','[]'::jsonb) || jsonb_build_array(jsonb_build_object(
    'id',gen_random_uuid(),'projectId',p_order.project_id,'projectCode',p_order.project_no,
    'customer',v_project_patch->>'customer','changedAt',p_now,'items',v_changes)));
  update public.workspace_v1 set payload=v_workspace,rev=gen_random_uuid() where owner=p_order.workspace_owner;
  return found;
end
$$;

create function pnd_quotes_private.save_production_request(
  p_quote_id uuid,p_location_id uuid,p_expected_rev uuid,p_operation uuid,p_action text,p_body jsonb
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_owner uuid := pnd_factory_private.workspace_owner();
  v_order public.workmemo_quote_location_orders%rowtype;
  v_document public.workmemo_production_requests%rowtype;
  v_previous jsonb;
  v_rev uuid := gen_random_uuid();
  v_now timestamptz := clock_timestamp();
  v_edition integer;
  v_result jsonb;
begin
  if v_actor is null or coalesce(public.workmemo_company_role(),'') not in ('owner','office') then
    raise insufficient_privilege using message='Office role required';
  end if;
  if p_operation is null or coalesce(p_action,'') not in ('save','complete')
    or not pnd_quotes_private.valid_production_request(p_body,p_action='complete') then
    return jsonb_build_object('result','invalid');
  end if;
  select o.* into v_order from public.workmemo_quote_location_orders o
   where o.quote_id=p_quote_id and o.location_id=p_location_id and o.workspace_owner=v_owner and o.status='confirmed' for update;
  if not found then return jsonb_build_object('result','not_confirmed'); end if;
  select d.* into v_document from public.workmemo_production_requests d where d.quote_id=p_quote_id and d.location_id=p_location_id;
  if v_document.last_operation = p_operation then
    if v_document.updated_by = v_actor and v_document.last_action = p_action and v_document.body = p_body then
      return jsonb_build_object('result','saved','document',to_jsonb(v_document));
    end if;
    return jsonb_build_object('result','conflict');
  end if;
  if v_document.rev is distinct from p_expected_rev then return jsonb_build_object('result','conflict'); end if;
  v_edition := coalesce(v_document.edition,0);
  if v_edition > 0 then
    select r.body into strict v_previous from public.workmemo_production_request_editions r
      where r.quote_id=p_quote_id and r.location_id=p_location_id and r.edition=v_edition;
    if exists (select 1 from jsonb_array_elements(v_previous->'items') old(value)
      where not (p_body->'items' @> jsonb_build_array(jsonb_build_object('id',old.value->>'id')))) then
      return jsonb_build_object('result','released_item_missing');
    end if;
  end if;
  if v_document.body = p_body and (p_action='save' or v_document.released_rev=v_document.rev) then
    return jsonb_build_object('result','saved','document',to_jsonb(v_document));
  end if;
  if p_action='complete' then
    v_edition := v_edition+1;
    if not pnd_quotes_private.publish_production_request(v_order,p_body,v_previous,v_edition,v_now) then
      return jsonb_build_object('result','project_changed');
    end if;
  end if;
  insert into public.workmemo_production_requests(quote_id,location_id,workspace_owner,body,rev,released_rev,edition,updated_at,updated_by,last_operation,last_action)
  values(p_quote_id,p_location_id,v_owner,p_body,v_rev,case when p_action='complete' then v_rev else v_document.released_rev end,
    v_edition,v_now,v_actor,p_operation,p_action)
  on conflict (quote_id,location_id) do update set body=excluded.body,rev=excluded.rev,released_rev=excluded.released_rev,
    edition=excluded.edition,updated_at=excluded.updated_at,updated_by=excluded.updated_by,last_operation=excluded.last_operation,last_action=excluded.last_action
  returning to_jsonb(workmemo_production_requests.*) into v_result;
  if p_action='complete' then
    insert into public.workmemo_production_request_editions(quote_id,location_id,workspace_owner,edition,body,released_at,released_by)
    values(p_quote_id,p_location_id,v_owner,v_edition,p_body,v_now,v_actor);
    perform pnd_quotes_private.emit_quote_alert(p_quote_id,p_location_id,null,null,'representative','production_completed',
      '생산요청서 보완 완료',v_order.project_no || ' · ' || pnd_quotes_private.production_edition_label(v_edition),v_actor);
  end if;
  return jsonb_build_object('result','saved','document',v_result);
end
$$;

create function public.workmemo_save_production_request(
  p_quote_id uuid,p_location_id uuid,p_expected_rev uuid,p_operation uuid,p_action text,p_body jsonb
)
returns jsonb language sql security invoker set search_path = ''
as $$ select pnd_quotes_private.save_production_request(p_quote_id,p_location_id,p_expected_rev,p_operation,p_action,p_body) $$;

revoke execute on function pnd_quotes_private.valid_production_request(jsonb,boolean),
  pnd_quotes_private.production_project_fields(jsonb),pnd_quotes_private.production_product_fields(jsonb,jsonb),
  pnd_quotes_private.production_changed_fields(jsonb,jsonb),pnd_quotes_private.production_edition_label(integer),
  pnd_quotes_private.publish_production_request(public.workmemo_quote_location_orders,jsonb,jsonb,integer,timestamptz),
  pnd_quotes_private.save_production_request(uuid,uuid,uuid,uuid,text,jsonb),
  public.workmemo_save_production_request(uuid,uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function pnd_quotes_private.save_production_request(uuid,uuid,uuid,uuid,text,jsonb),
  public.workmemo_save_production_request(uuid,uuid,uuid,uuid,text,jsonb) to authenticated;
notify pgrst, 'reload schema';
