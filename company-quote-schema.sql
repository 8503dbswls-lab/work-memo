-- PND WorkMemo phase 3: quote checklists, private requests and paper-entry records.
-- Quote data is kept apart from the project and public manufacturing records.

alter table public.workmemo_company_roles
  drop constraint workmemo_company_roles_company_role_check,
  add constraint workmemo_company_roles_company_role_check
    check (company_role in ('office','field','representative'));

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

  if p_role is null or p_role not in ('office', 'field', 'representative', 'disable')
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


create schema pnd_quotes_private;
revoke all on schema pnd_quotes_private from public, anon, authenticated;
grant usage on schema pnd_quotes_private to authenticated;

create table public.workmemo_quote_companies (
  id uuid primary key default gen_random_uuid(),
  workspace_owner uuid not null,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  sort_order integer not null default 100,
  recorded_at timestamptz not null default now()
);
create unique index workmemo_quote_companies_unique_name
  on public.workmemo_quote_companies(workspace_owner,lower(btrim(name)));

insert into public.workmemo_quote_companies(workspace_owner,name,sort_order)
select pnd_factory_private.workspace_owner(),n.name,n.ord
from (values ('삼지에이',1),('케이엔솔',2),('브레인텍',3),('한국청정기기',4)) n(name,ord);

create table pnd_quotes_private.quote_sequences (
  workspace_owner uuid not null,
  quote_year integer not null,
  last_number integer not null,
  primary key (workspace_owner,quote_year)
);
revoke all on pnd_quotes_private.quote_sequences from public, anon, authenticated;

create table public.workmemo_quotes (
  id uuid primary key,
  workspace_owner uuid not null,
  quote_number text not null,
  company_id uuid references public.workmemo_quote_companies(id),
  company_name text not null check (char_length(btrim(company_name)) between 1 and 120),
  entry_source text not null check (entry_source in ('representative','paper')),
  proxy_name text,
  received_at timestamptz not null,
  recorded_at timestamptz not null default clock_timestamp(),
  recorded_by uuid not null,
  updated_at timestamptz not null default clock_timestamp(),
  updated_by uuid not null,
  rev uuid not null default gen_random_uuid(),
  payload jsonb not null,
  location_count integer generated always as (jsonb_array_length(payload->'locations')) stored,
  unique (workspace_owner,quote_number),
  check (jsonb_typeof(payload->'locations')='array' and jsonb_array_length(payload->'locations')>0),
  check ((entry_source='paper' and char_length(btrim(proxy_name)) between 1 and 70 and proxy_name is not null)
    or (entry_source='representative' and proxy_name is null))
);
create index workmemo_quotes_recent on public.workmemo_quotes(workspace_owner,received_at desc,id desc);

create table public.workmemo_quote_requests (
  id uuid primary key,
  workspace_owner uuid not null,
  quote_id uuid not null references public.workmemo_quotes(id),
  location_id uuid,
  product_id uuid,
  target_label text not null,
  field_name text not null check (char_length(btrim(field_name)) between 1 and 100),
  request_text text not null check (char_length(btrim(request_text)) between 1 and 3000),
  requested_at timestamptz not null default clock_timestamp(),
  requested_by uuid not null,
  requester_name text not null,
  resolved_at timestamptz,
  resolved_by uuid,
  check (product_id is null or location_id is not null),
  check ((resolved_at is null)=(resolved_by is null))
);
create index workmemo_quote_requests_quote on public.workmemo_quote_requests(quote_id,requested_at desc,id desc);

alter table public.workmemo_quote_companies enable row level security;
alter table public.workmemo_quotes enable row level security;
alter table public.workmemo_quote_requests enable row level security;
revoke all on public.workmemo_quote_companies,public.workmemo_quotes,public.workmemo_quote_requests
  from public, anon, authenticated;
grant select on public.workmemo_quote_companies,public.workmemo_quotes,public.workmemo_quote_requests
  to authenticated;

create policy quote_companies_company_read on public.workmemo_quote_companies for select to authenticated
  using (workspace_owner=(select pnd_factory_private.workspace_owner())
    and (select public.workmemo_company_role()) in ('owner','office','representative'));
create policy quotes_company_read on public.workmemo_quotes for select to authenticated
  using (workspace_owner=(select pnd_factory_private.workspace_owner())
    and (select public.workmemo_company_role()) in ('owner','office','representative'));
create policy quote_requests_company_read on public.workmemo_quote_requests for select to authenticated
  using (workspace_owner=(select pnd_factory_private.workspace_owner())
    and (select public.workmemo_company_role()) in ('owner','office','representative'));

create function pnd_quotes_private.add_company(p_name text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_name text := btrim(coalesce(p_name,''));
  v_owner uuid := pnd_factory_private.workspace_owner();
begin
  if coalesce(public.workmemo_company_role(),'') not in ('owner','office') then
    raise insufficient_privilege using message='Office role required';
  end if;
  if char_length(v_name) not between 1 and 120 or v_name ~ '[[:cntrl:]]' then
    return jsonb_build_object('result','invalid');
  end if;
  insert into public.workmemo_quote_companies(workspace_owner,name)
  values(v_owner,v_name) on conflict do nothing;
  return jsonb_build_object('result',case when found then 'saved' else 'exists' end);
end
$$;

create function pnd_quotes_private.valid_payload(p_data jsonb)
returns boolean language plpgsql immutable security invoker set search_path = ''
as $$
declare
  v_location jsonb;
  v_item jsonb;
  v_override jsonb;
  v_location_id text;
  v_product_id text;
  v_locations text[] := array[]::text[];
  v_products text[] := array[]::text[];
  v_uuid text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_address text;
  v_due text;
begin
  if jsonb_typeof(p_data) is distinct from 'object' or pg_column_size(p_data)>262144
     or jsonb_typeof(p_data->'locations') is distinct from 'array' then
    return false;
  end if;
  if jsonb_array_length(p_data->'locations')=0 then return false; end if;

  for v_location in select value from jsonb_array_elements(p_data->'locations') as v(value) loop
    if jsonb_typeof(v_location) is distinct from 'object' then return false; end if;
    v_location_id := coalesce(v_location->>'id','');
    if v_location_id !~ v_uuid or v_location_id=any(v_locations) then return false; end if;
    v_locations := array_append(v_locations,v_location_id);
    v_address := btrim(coalesce(v_location->>'province',''));
    if btrim(coalesce(v_location->>'site_name',''))='' and
       (v_address='' or (btrim(coalesce(v_location->>'city',''))='' and
        v_address not in ('서울특별시','부산광역시','대구광역시','인천광역시','대전광역시','울산광역시','세종특별자치시'))) then return false; end if;
    v_due := coalesce(v_location->>'due','');
    if v_due<>'' then
      if v_due !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then return false; end if;
      perform v_due::date;
    end if;
    if coalesce(v_location->>'due_planned','false') not in ('true','false')
       or (v_due='' and coalesce(v_location->>'due_planned','false')='true')
       or coalesce(v_location->>'phase','') not in ('','single','three')
       or coalesce(v_location->>'voltage','') not in ('','220','380')
       or coalesce(v_location->>'frequency','') not in ('','50','60')
       or coalesce(v_location->>'install','') not in ('','finished','assembly','transport')
       or jsonb_typeof(v_location->'items') is distinct from 'array' then return false; end if;
    if jsonb_array_length(v_location->'items')=0 then return false; end if;
    for v_item in select value from jsonb_array_elements(v_location->'items') as v(value) loop
      if jsonb_typeof(v_item) is distinct from 'object' then return false; end if;
      v_product_id := coalesce(v_item->>'id','');
      if v_product_id !~ v_uuid or v_product_id=any(v_products) then return false; end if;
      v_products := array_append(v_products,v_product_id);
      if coalesce(v_item->>'kind','') not in ('air_shower','hepa_box','pass_box','other')
        or (v_item->>'kind'='other' and btrim(coalesce(v_item->>'name',''))='')
        or coalesce(v_item->>'material','') not in ('','sus304','steel','other')
        or (v_item->>'qty' is not null and
          (jsonb_typeof(v_item->'qty') is distinct from 'number'
           or (v_item->>'qty') !~ '^[1-9][0-9]{0,8}$')) then return false; end if;
      if v_item->>'material'='steel' and (
         coalesce(v_item->>'paint_color','') not in ('','ivory','custom','none')
         or (v_item->>'paint_color'='custom' and btrim(coalesce(v_item->>'custom_color',''))='')
      ) then return false; end if;
      v_override := coalesce(v_item->'override','{}'::jsonb);
      if jsonb_typeof(v_override) is distinct from 'object'
        or coalesce(v_override->>'phase','') not in ('','single','three')
        or coalesce(v_override->>'voltage','') not in ('','220','380')
        or coalesce(v_override->>'frequency','') not in ('','50','60')
        or coalesce(v_override->>'install','') not in ('','finished','assembly','transport')
      then return false; end if;
    end loop;
  end loop;
  return true;
exception when invalid_datetime_format or datetime_field_overflow then
  return false;
end
$$;

create function pnd_quotes_private.save_quote(
  p_id uuid,p_rev uuid,p_company_id uuid,p_company_name text,p_received_at timestamptz,
  p_proxy_name text,p_data jsonb
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_owner uuid := pnd_factory_private.workspace_owner();
  v_actor uuid := auth.uid();
  v_role text := public.workmemo_company_role();
  v_company text := btrim(coalesce(p_company_name,''));
  v_proxy text := btrim(coalesce(p_proxy_name,''));
  v_existing public.workmemo_quotes%rowtype;
  v_source text;
  v_year integer;
  v_number integer;
  v_display text;
begin
  if v_actor is null or coalesce(v_role,'') not in ('owner','office','representative')
     or (p_rev is not null and v_role<>'representative') then
    raise insufficient_privilege using message='Quote write role required';
  end if;
  if p_id is null or p_received_at is null or not isfinite(p_received_at) or
     not pnd_quotes_private.valid_payload(p_data) then
    return jsonb_build_object('result','invalid');
  end if;
  v_year := extract(year from p_received_at at time zone 'Asia/Seoul')::integer;
  if v_year not between 1900 and 2200 then return jsonb_build_object('result','invalid'); end if;

  if p_company_id is not null then
    select c.name into v_company from public.workmemo_quote_companies c
    where c.id=p_company_id and c.workspace_owner=v_owner;
  end if;
  if v_company is null or char_length(v_company) not between 1 and 120 or v_company ~ '[[:cntrl:]]' then
    return jsonb_build_object('result','invalid_company');
  end if;

  -- The id is assigned before the first save so a retry can recover the receipt.
  perform pg_advisory_xact_lock(hashtextextended(p_id::text,0));
  select q.* into v_existing from public.workmemo_quotes q
  where q.id=p_id and q.workspace_owner=v_owner for update;

  if p_rev is not null then
    if v_existing.id is null then return jsonb_build_object('result','not_found'); end if;
    if v_existing.rev is distinct from p_rev then return jsonb_build_object('result','conflict'); end if;
    update public.workmemo_quotes
    set company_id=p_company_id,company_name=v_company,received_at=p_received_at,payload=p_data,
        updated_at=clock_timestamp(),updated_by=v_actor,rev=gen_random_uuid()
    where id=p_id returning * into v_existing;
    return jsonb_build_object('result','saved','id',v_existing.id,'number',v_existing.quote_number,'rev',v_existing.rev);
  end if;

  v_source := case when v_role='representative' then 'representative' else 'paper' end;
  if v_source='paper' and (char_length(v_proxy) not between 1 and 70 or v_proxy ~ '[[:cntrl:]]') then
    return jsonb_build_object('result','invalid_name');
  end if;
  if v_source='representative' then v_proxy := null; end if;

  if v_existing.id is not null then
    if v_existing.recorded_by=v_actor and v_existing.entry_source=v_source
      and v_existing.proxy_name is not distinct from v_proxy
      and v_existing.company_id is not distinct from p_company_id and v_existing.company_name=v_company
      and v_existing.received_at=p_received_at and v_existing.payload=p_data then
      return jsonb_build_object('result','saved','id',v_existing.id,'number',v_existing.quote_number,'rev',v_existing.rev);
    end if;
    return jsonb_build_object('result','conflict');
  end if;

  insert into pnd_quotes_private.quote_sequences as q(workspace_owner,quote_year,last_number)
  values(v_owner,v_year,1)
  on conflict(workspace_owner,quote_year) do update set last_number=q.last_number+1
  returning last_number into v_number;
  v_display := 'Q-'||v_year||'-'||lpad(v_number::text,greatest(3,length(v_number::text)),'0');
  insert into public.workmemo_quotes(id,workspace_owner,quote_number,company_id,company_name,entry_source,proxy_name,received_at,recorded_by,updated_by,payload)
  values(p_id,v_owner,v_display,p_company_id,v_company,v_source,v_proxy,p_received_at,v_actor,v_actor,p_data)
  returning * into v_existing;
  return jsonb_build_object('result','saved','id',v_existing.id,'number',v_existing.quote_number,'rev',v_existing.rev);
end
$$;

create function pnd_quotes_private.add_request(
  p_id uuid,p_quote_id uuid,p_location_id uuid,p_product_id uuid,p_field_name text,p_request_text text
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_owner uuid := pnd_factory_private.workspace_owner();
  v_actor uuid := auth.uid();
  v_field text := btrim(coalesce(p_field_name,''));
  v_text text := btrim(coalesce(p_request_text,''));
  v_quote jsonb;
  v_place jsonb;
  v_item jsonb;
  v_name text;
  v_target text := '견적 공통';
begin
  if v_actor is null or coalesce(public.workmemo_company_role(),'') not in ('owner','office') then
    raise insufficient_privilege using message='Office role required';
  end if;
  if p_id is null or p_quote_id is null or char_length(v_field) not between 1 and 100
     or char_length(v_text) not between 1 and 3000 or (p_location_id is null and p_product_id is not null) then
    return jsonb_build_object('result','invalid');
  end if;

  select q.payload into v_quote from public.workmemo_quotes q
  where q.id=p_quote_id and q.workspace_owner=v_owner for share;
  if v_quote is null then return jsonb_build_object('result','not_found'); end if;
  if p_location_id is not null then
    select j.value into v_place from jsonb_array_elements(v_quote->'locations') j(value)
    where j.value->>'id'=p_location_id::text;
    if v_place is null then return jsonb_build_object('result','target_changed'); end if;
    v_target := coalesce(nullif(btrim(v_place->>'site_name'),''),btrim(concat_ws(' ',v_place->>'province',v_place->>'city')));
  end if;
  if p_product_id is not null then
    select j.value into v_item from jsonb_array_elements(v_place->'items') j(value)
    where j.value->>'id'=p_product_id::text;
    if v_item is null then return jsonb_build_object('result','target_changed'); end if;
    v_target := v_target||' · '||coalesce(nullif(btrim(v_item->>'name'),''),
      case v_item->>'kind' when 'air_shower' then '에어샤워기' when 'hepa_box' then '해파박스'
      when 'pass_box' then '패스박스' else '기타 품목' end);
  end if;

  select r.display_name into v_name from public.workmemo_company_roles r where r.member_id=v_actor;
  insert into public.workmemo_quote_requests(id,workspace_owner,quote_id,location_id,product_id,target_label,field_name,request_text,requested_by,requester_name)
  values(p_id,v_owner,p_quote_id,p_location_id,p_product_id,v_target,v_field,v_text,v_actor,coalesce(v_name,'사무실 관리자'))
  on conflict(id) do nothing;
  if found or exists (
    select 1 from public.workmemo_quote_requests r where r.id=p_id and r.workspace_owner=v_owner
      and r.quote_id=p_quote_id and r.location_id is not distinct from p_location_id
      and r.product_id is not distinct from p_product_id and r.requested_by=v_actor
      and r.field_name=v_field and r.request_text=v_text
  ) then return jsonb_build_object('result','saved'); end if;
  return jsonb_build_object('result','conflict');
end
$$;

create function pnd_quotes_private.resolve_request(p_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null or public.workmemo_company_role() is distinct from 'representative' then
    raise insufficient_privilege using message='Representative role required';
  end if;
  update public.workmemo_quote_requests
  set resolved_at=clock_timestamp(),resolved_by=auth.uid()
  where id=p_id and workspace_owner=pnd_factory_private.workspace_owner() and resolved_at is null;
  return jsonb_build_object('result',case when found then 'saved' else 'unchanged' end);
end
$$;

create function public.workmemo_add_quote_company(p_name text)
returns jsonb language sql security invoker set search_path = ''
as $$ select pnd_quotes_private.add_company(p_name) $$;
create function public.workmemo_save_quote(p_id uuid,p_rev uuid,p_company_id uuid,p_company_name text,p_received_at timestamptz,p_proxy_name text,p_data jsonb)
returns jsonb language sql security invoker set search_path = ''
as $$ select pnd_quotes_private.save_quote(p_id,p_rev,p_company_id,p_company_name,p_received_at,p_proxy_name,p_data) $$;
create function public.workmemo_add_quote_request(p_id uuid,p_quote_id uuid,p_location_id uuid,p_product_id uuid,p_field_name text,p_request_text text)
returns jsonb language sql security invoker set search_path = ''
as $$ select pnd_quotes_private.add_request(p_id,p_quote_id,p_location_id,p_product_id,p_field_name,p_request_text) $$;
create function public.workmemo_resolve_quote_request(p_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select pnd_quotes_private.resolve_request(p_id) $$;

revoke execute on all functions in schema pnd_quotes_private from public, anon, authenticated;
revoke execute on function public.workmemo_add_quote_company(text),
 public.workmemo_save_quote(uuid,uuid,uuid,text,timestamptz,text,jsonb),
 public.workmemo_add_quote_request(uuid,uuid,uuid,uuid,text,text),
 public.workmemo_resolve_quote_request(uuid) from public, anon, authenticated;
grant execute on function pnd_quotes_private.add_company(text),
 pnd_quotes_private.save_quote(uuid,uuid,uuid,text,timestamptz,text,jsonb),
 pnd_quotes_private.add_request(uuid,uuid,uuid,uuid,text,text),
 pnd_quotes_private.resolve_request(uuid) to authenticated;
grant execute on function public.workmemo_add_quote_company(text),
 public.workmemo_save_quote(uuid,uuid,uuid,text,timestamptz,text,jsonb),
 public.workmemo_add_quote_request(uuid,uuid,uuid,uuid,text,text),
 public.workmemo_resolve_quote_request(uuid) to authenticated;
