-- Support overseas quotes with no address and display a fallback delivery label.

CREATE OR REPLACE FUNCTION pnd_quotes_private.valid_payload(p_data jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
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
    if (v_location->>'delivery_scope') is distinct from 'overseas' and
       btrim(coalesce(v_location->>'site_name',''))='' and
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
      if coalesce(v_item->>'kind','') not in ('air_shower','hepa_box','bfu','pass_box','other')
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
$function$;

CREATE OR REPLACE FUNCTION public.workmemo_quote_summary(public.workmemo_quotes)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with delivery_places as (
    select location,position
    from jsonb_array_elements(($1).payload->'locations') with ordinality p(location,position)
  ), place_preview as (
    select left(coalesce(
      case when location->>'delivery_scope'='overseas'
        then coalesce(nullif(btrim(location->>'site_name'),''),'해외·수출') end,
      nullif(concat_ws(' ',nullif(btrim(location->>'province'),''),nullif(btrim(location->>'city'),'')),''),
      nullif(btrim(location->>'site_name'),''),
      '납품처 미입력'
    ),64) as label,position
    from delivery_places order by position limit 2
  ), item_labels as (
    select coalesce(nullif(btrim(item->>'name'),''),case item->>'kind'
      when 'air_shower' then '에어샤워기' when 'hepa_box' then '해파박스'
      when 'bfu' then 'BFU' when 'pass_box' then '패스박스' else '기타 품목'
    end) as label,p.position as place_position,i.position as item_position
    from delivery_places p
    cross join lateral jsonb_array_elements(p.location->'items') with ordinality i(item,position)
  ), distinct_items as (
    select distinct on (label) label,place_position,item_position
    from item_labels order by label,place_position,item_position
  ), item_preview as (
    select left(label,48) as label,place_position,item_position
    from distinct_items order by place_position,item_position limit 3
  )
  select jsonb_build_object(
    'places',coalesce((select jsonb_agg(label order by position) from place_preview),'[]'::jsonb),
    'items',coalesce((select jsonb_agg(label order by place_position,item_position) from item_preview),'[]'::jsonb),
    'item_count',(select count(*) from distinct_items)
  )
$function$;

CREATE OR REPLACE FUNCTION pnd_quotes_private.add_request(p_id uuid, p_quote_id uuid, p_location_id uuid, p_product_id uuid, p_field_name text, p_request_text text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    v_target := coalesce(nullif(btrim(v_place->>'site_name'),''),
      case when v_place->>'delivery_scope'='overseas' then '해외·수출' else btrim(concat_ws(' ',v_place->>'province',v_place->>'city')) end);
  end if;
  if p_product_id is not null then
    select j.value into v_item from jsonb_array_elements(v_place->'items') j(value)
    where j.value->>'id'=p_product_id::text;
    if v_item is null then return jsonb_build_object('result','target_changed'); end if;
    v_target := v_target||' · '||coalesce(nullif(btrim(v_item->>'name'),''),
      case v_item->>'kind' when 'air_shower' then '에어샤워기' when 'hepa_box' then '해파박스'
      when 'pass_box' then '패스박스' when 'bfu' then 'BFU' else '기타 품목' end);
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
$function$;

CREATE OR REPLACE FUNCTION pnd_quotes_private.decide_quote_location(p_event_id uuid, p_quote_id uuid, p_location_id uuid, p_quote_rev uuid, p_order_rev uuid, p_action text, p_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    coalesce(nullif(btrim(v_location->>'site_name'),''),
      case when v_location->>'delivery_scope'='overseas' then '해외·수출' else btrim(concat_ws(' ',v_location->>'province',v_location->>'city')) end),
    v_note,v_actor,coalesce(v_name,'대표님'),v_time);
  update public.workmemo_quotes set rev=gen_random_uuid() where id=p_quote_id;
  return jsonb_build_object('result','saved','project_no',v_project_no);
end
$function$;

notify pgrst, 'reload schema';
