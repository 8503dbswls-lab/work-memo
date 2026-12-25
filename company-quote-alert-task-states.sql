-- Evaluate each notification against the work it originally referred to.
create function public.workmemo_quote_alert_task(a public.workmemo_quote_alerts)
returns text language plpgsql stable security invoker set search_path = ''
as $$
declare
  v_request public.workmemo_quote_drawing_requests%rowtype;
  v_drawing record;
  v_action text;
  v_next_action text;
  v_current boolean;
  v_active boolean;
  v_resolved_at timestamptz;
begin
  if a.kind = 'request_answered' then return 'done'; end if;
  if a.kind = 'request_added' then
    select r.resolved_at into v_resolved_at from public.workmemo_quote_requests r
      where r.id = a.request_id and r.quote_id = a.quote_id;
    if not found then return null; end if;
    return case when v_resolved_at is null then 'pending' else 'done' end;
  end if;

  if a.kind = 'drawing_requested' then
    select r.* into v_request from public.workmemo_quote_drawing_requests r
      where r.quote_id = a.quote_id and r.location_id = a.location_id and r.item_id = a.item_id
        and r.requested_by = a.actor_id and r.requested_at <= a.recorded_at
      order by r.requested_at desc,r.id desc limit 1;
    if not found then return null; end if;
    if v_request.fulfilled_drawing_id is not null then return 'done'; end if;
    v_current := not exists (
      select 1 from public.workmemo_quote_drawing_requests r
      where r.quote_id = a.quote_id and r.location_id = a.location_id and r.item_id = a.item_id
        and (r.requested_at,r.id) > (v_request.requested_at,v_request.id)
    );
  elsif a.kind = 'drawing_changed' then
    -- Existing notifications store the action as a title and the item as a link.
    v_action := case a.title
      when '견적도면 등록' then 'uploaded'
      when '도면 보완지시' then 'changes_requested'
      when '도면 메일 전송지시' then 'send_requested'
      when '견적도면 전송완료' then 'sent' end;
    if v_action = 'sent' then return 'done'; end if;
    if v_action is null then return null; end if;

    select d.id,d.revision,e.recorded_at as event_at into v_drawing
    from public.workmemo_quote_item_drawings d join public.workmemo_quote_drawing_events e on e.drawing_id = d.id
    where d.quote_id = a.quote_id and d.location_id = a.location_id and d.item_id = a.item_id
      and e.action = v_action and e.actor_id = a.actor_id and e.recorded_at <= a.recorded_at
    order by e.recorded_at desc,e.id desc limit 1;
    if not found then return null; end if;
    v_current := not exists (
      select 1 from public.workmemo_quote_item_drawings d
      where d.quote_id = a.quote_id and d.location_id = a.location_id and d.item_id = a.item_id
        and d.revision > v_drawing.revision
    );
    select e.action into v_next_action from public.workmemo_quote_drawing_events e
      where e.drawing_id = v_drawing.id and e.recorded_at > v_drawing.event_at
      order by e.recorded_at,e.id limit 1;
    if v_action = 'uploaded' and v_next_action is not null then return 'done'; end if;
    if v_action = 'changes_requested' and v_next_action is null and not v_current then return 'done'; end if;
    if v_action = 'send_requested' and v_next_action = 'sent' then return 'done'; end if;
    v_current := v_current and v_next_action is null;
  else
    return null;
  end if;

  if not v_current then return 'closed'; end if;
  select exists (
    select 1 from public.workmemo_quotes q where q.id = a.quote_id
      and q.payload @> jsonb_build_object('locations',jsonb_build_array(jsonb_build_object('id',a.location_id,
        'items',jsonb_build_array(jsonb_build_object('id',a.item_id)))))
      and not exists (select 1 from public.workmemo_quote_location_orders o
        where o.quote_id = a.quote_id and o.location_id = a.location_id and o.status = 'discarded')
  ) into v_active;
  return case when v_active then 'pending' else 'closed' end;
end
$$;

revoke execute on function public.workmemo_quote_alert_task(public.workmemo_quote_alerts) from public,anon,authenticated;
grant execute on function public.workmemo_quote_alert_task(public.workmemo_quote_alerts) to authenticated;
notify pgrst, 'reload schema';
