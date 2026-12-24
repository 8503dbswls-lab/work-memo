-- One decision and one reserved project number per delivery location.
-- Production drafts stay outside the published project and schedule payload.

create table public.workmemo_quote_location_orders (
  quote_id uuid not null references public.workmemo_quotes(id),
  location_id uuid not null,
  workspace_owner uuid not null,
  status text not null check (status in ('pending','confirmed','held','discarded')),
  project_id uuid unique,
  project_no text,
  snapshot jsonb,
  confirmed_at timestamptz,
  confirmed_by uuid,
  updated_at timestamptz not null,
  rev uuid not null default gen_random_uuid(),
  primary key (quote_id,location_id),
  unique (workspace_owner,project_no),
  check (
    (status='confirmed' and project_id is not null and project_no ~ '^P[0-9]+$'
      and project_no is not null and jsonb_typeof(snapshot)='object' and snapshot is not null
      and confirmed_at is not null and confirmed_by is not null)
    or (status<>'confirmed' and project_id is null and project_no is null and snapshot is null
      and confirmed_at is null and confirmed_by is null)
  )
);
create index workmemo_quote_location_orders_status
  on public.workmemo_quote_location_orders(workspace_owner,status,quote_id);

create table public.workmemo_quote_order_events (
  id uuid primary key,
  quote_id uuid not null,
  location_id uuid not null,
  workspace_owner uuid not null,
  action text not null check (action in ('confirm','hold','discard','reopen')),
  location_label text not null,
  note text not null check (char_length(note)<=500),
  actor_id uuid not null,
  actor_name text not null,
  decided_at timestamptz not null,
  foreign key (quote_id,location_id) references public.workmemo_quote_location_orders(quote_id,location_id)
);
create index workmemo_quote_order_events_quote
  on public.workmemo_quote_order_events(quote_id,decided_at desc,id desc);

alter table public.workmemo_quote_location_orders enable row level security;
alter table public.workmemo_quote_order_events enable row level security;
revoke all on public.workmemo_quote_location_orders,public.workmemo_quote_order_events
  from public, anon, authenticated;
grant select on public.workmemo_quote_location_orders,public.workmemo_quote_order_events
  to authenticated;

create policy quote_location_orders_company_read on public.workmemo_quote_location_orders
  for select to authenticated
  using (workspace_owner=(select pnd_factory_private.workspace_owner())
      and (select public.workmemo_company_role()) in ('owner','office','representative'));
create policy quote_order_events_company_read on public.workmemo_quote_order_events
  for select to authenticated
  using (workspace_owner=(select pnd_factory_private.workspace_owner())
      and (select public.workmemo_company_role()) in ('owner','office','representative'));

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
    -- A draft can reserve a number without publishing or editing any project.
    if tg_op='UPDATE' and public.workmemo_company_role()='representative'
       and new.owner=old.owner and (new.payload-'nextId') is not distinct from (old.payload-'nextId') then
      return null;
    end if;
    raise insufficient_privilege using message = 'Company project editor required';
  end if;

  shared_data := workmemo_internal.project_workspace(source_data);
  update public.workspace_shared_v1
  set payload=shared_data,rev=gen_random_uuid()
  where owner=source_owner and payload is distinct from shared_data;
  return null;
end
$$;

create function pnd_quotes_private.reserve_project_number(p_owner uuid)
returns text language plpgsql security invoker set search_path = ''
as $$
declare
  v_workspace jsonb;
  v_counter text;
  v_used bigint;
  v_reserved bigint;
  v_number bigint;
begin
  -- The manual project editor uses this row and its optimistic revision.
  select payload into v_workspace from public.workspace_v1 where owner=p_owner for update;
  v_counter := v_workspace->>'nextId';
  if v_counter is null or v_counter !~ '^[1-9][0-9]{0,9}$'
     or jsonb_typeof(v_workspace->'projects') is distinct from 'array' then
    return null;
  end if;
  select max(substring(p->>'code' from '^P([0-9]{1,10})$')::bigint) into v_used
  from jsonb_array_elements(v_workspace->'projects') p;
  select max(substring(project_no from '^P([0-9]{1,10})$')::bigint) into v_reserved
  from public.workmemo_quote_location_orders where workspace_owner=p_owner and status='confirmed';
  v_number := greatest(v_counter::bigint,coalesce(v_used,0)+1,coalesce(v_reserved,0)+1);
  if v_number>=2147483647 then return null; end if;
  update public.workspace_v1
  set payload=jsonb_set(payload,'{nextId}',to_jsonb(v_number+1)),rev=gen_random_uuid()
  where owner=p_owner;
  return 'P'||lpad(v_number::text,greatest(3,length(v_number::text)),'0');
end
$$;

create function pnd_quotes_private.decide_quote_location(
  p_event_id uuid, p_quote_id uuid, p_location_id uuid, p_quote_rev uuid, p_order_rev uuid,
  p_action text, p_note text
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_owner uuid := pnd_factory_private.workspace_owner();
  v_quote public.workmemo_quotes%rowtype;
  v_order public.workmemo_quote_location_orders%rowtype;
  v_previous_event public.workmemo_quote_order_events%rowtype;
  v_location jsonb;
  v_note text := btrim(coalesce(p_note,''));
  v_target text;
  v_name text;
  v_project_no text;
  v_time timestamptz;
begin
  if v_actor is null or public.workmemo_company_role() is distinct from 'representative' then
    raise insufficient_privilege using message='Representative role required';
  end if;
  if p_event_id is null or p_quote_id is null or p_location_id is null or p_quote_rev is null
     or p_action is null or p_action not in ('confirm','hold','discard','reopen')
     or char_length(v_note)>500 then
    return jsonb_build_object('result','invalid');
  end if;

  select q.* into v_quote from public.workmemo_quotes q
  where q.id=p_quote_id and q.workspace_owner=v_owner for update;
  if not found then return jsonb_build_object('result','not_found'); end if;

  select o.* into v_order from public.workmemo_quote_location_orders o
  where o.quote_id=p_quote_id and o.location_id=p_location_id;
  select e.* into v_previous_event from public.workmemo_quote_order_events e
  where e.id=p_event_id;
  if found then
    if v_previous_event.quote_id=p_quote_id and v_previous_event.location_id=p_location_id
       and v_previous_event.actor_id=v_actor and v_previous_event.action=p_action and v_previous_event.note=v_note then
      return jsonb_build_object('result','saved','project_no',v_order.project_no);
    end if;
    return jsonb_build_object('result','conflict');
  end if;
  if v_quote.rev is distinct from p_quote_rev or v_order.rev is distinct from p_order_rev then
    return jsonb_build_object('result','conflict');
  end if;

  select value into v_location from jsonb_array_elements(v_quote.payload->'locations')
  where value->>'id'=p_location_id::text;
  if v_location is null then return jsonb_build_object('result','not_found'); end if;

  if v_order.status='confirmed'
     or (v_order.status='discarded' and p_action<>'reopen')
     or (coalesce(v_order.status,'pending')='pending' and p_action='reopen') then
    return jsonb_build_object('result','invalid_transition');
  end if;
  v_target := case p_action
    when 'confirm' then 'confirmed' when 'hold' then 'held' when 'discard' then 'discarded' else 'pending' end;
  if v_target=v_order.status then return jsonb_build_object('result','invalid_transition'); end if;

  if v_target='confirmed' then
    v_project_no := pnd_quotes_private.reserve_project_number(v_owner);
    if v_project_no is null then return jsonb_build_object('result','sequence_unavailable'); end if;
  end if;
  v_time := clock_timestamp();

  insert into public.workmemo_quote_location_orders(
    quote_id,location_id,workspace_owner,status,project_id,project_no,snapshot,confirmed_at,confirmed_by,updated_at
  ) values (
    p_quote_id,p_location_id,v_owner,v_target,
    case when v_project_no is not null then gen_random_uuid() end,v_project_no,
    case when v_project_no is not null then jsonb_build_object(
      'quote_id',v_quote.id,'quote_number',v_quote.quote_number,'quote_rev',v_quote.rev,
      'company_name',v_quote.company_name,'received_at',v_quote.received_at,'location',v_location
    ) end,
    case when v_project_no is not null then v_time end,case when v_project_no is not null then v_actor end,v_time
  )
  on conflict(quote_id,location_id) do update
    set status=excluded.status,project_id=excluded.project_id,project_no=excluded.project_no,
        snapshot=excluded.snapshot,confirmed_at=excluded.confirmed_at,confirmed_by=excluded.confirmed_by,
        updated_at=excluded.updated_at,rev=gen_random_uuid();

  select display_name into v_name from public.workmemo_company_roles where member_id=v_actor;
  insert into public.workmemo_quote_order_events(id,quote_id,location_id,workspace_owner,action,location_label,note,actor_id,actor_name,decided_at)
  values(p_event_id,p_quote_id,p_location_id,v_owner,p_action,
    coalesce(nullif(btrim(v_location->>'site_name'),''),btrim(concat_ws(' ',v_location->>'province',v_location->>'city'))),
    v_note,v_actor,coalesce(v_name,'대표님'),v_time);
  update public.workmemo_quotes set rev=gen_random_uuid() where id=p_quote_id;
  return jsonb_build_object('result','saved','project_no',v_project_no);
end
$$;

create function pnd_quotes_private.guard_decided_quote()
returns trigger language plpgsql security invoker set search_path = ''
as $$
begin
  if new.payload is not distinct from old.payload
     and (new.company_id,new.company_name,new.received_at) is not distinct from (old.company_id,old.company_name,old.received_at) then
    return new;
  end if;
  if exists (
    select 1 from public.workmemo_quote_location_orders o
    where o.quote_id=old.id and o.status='confirmed'
  ) and (new.company_id,new.company_name,new.received_at) is distinct from (old.company_id,old.company_name,old.received_at) then
    raise check_violation using message='Confirmed quote header is locked';
  end if;
  if exists (
    select 1 from public.workmemo_quote_location_orders o
    left join lateral (select value from jsonb_array_elements(old.payload->'locations') where value->>'id'=o.location_id::text) source on true
    left join lateral (select value from jsonb_array_elements(new.payload->'locations') where value->>'id'=o.location_id::text) edited on true
    where o.quote_id=old.id and (
      (o.status in ('confirmed','discarded') and edited.value is distinct from source.value)
      or (o.status='held' and edited.value is null)
    )
  ) then
    raise check_violation using message='Decided quote location is locked';
  end if;
  return new;
end
$$;

create trigger workmemo_guard_decided_quote before update on public.workmemo_quotes
  for each row execute function pnd_quotes_private.guard_decided_quote();

create function public.workmemo_decide_quote_location(
  p_event_id uuid, p_quote_id uuid, p_location_id uuid, p_quote_rev uuid, p_order_rev uuid,
  p_action text, p_note text
)
returns jsonb language sql security invoker set search_path = ''
as $$
  select pnd_quotes_private.decide_quote_location(p_event_id,p_quote_id,p_location_id,p_quote_rev,p_order_rev,p_action,p_note)
$$;
revoke execute on function pnd_quotes_private.reserve_project_number(uuid),
  pnd_quotes_private.guard_decided_quote(),
  pnd_quotes_private.decide_quote_location(uuid,uuid,uuid,uuid,uuid,text,text),
  public.workmemo_decide_quote_location(uuid,uuid,uuid,uuid,uuid,text,text)
  from public, anon, authenticated;
grant execute on function pnd_quotes_private.decide_quote_location(uuid,uuid,uuid,uuid,uuid,text,text),
  public.workmemo_decide_quote_location(uuid,uuid,uuid,uuid,uuid,text,text) to authenticated;

notify pgrst, 'reload schema';
