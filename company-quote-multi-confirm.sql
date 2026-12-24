-- Confirm several locations on one quote using the existing decision rules.
create function pnd_quotes_private.confirm_quote_locations(
  p_quote_id uuid, p_quote_rev uuid, p_targets jsonb, p_note text
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_note text := btrim(coalesce(p_note, ''));
  v_rev uuid;
  v_target record;
  v_target_count integer;
  v_location_count integer;
  v_event_count integer;
  v_existing_count integer;
  v_confirmed jsonb;
  v_result jsonb;
begin
  if v_actor is null or public.workmemo_company_role() is distinct from 'representative' then
    raise insufficient_privilege using message = 'Representative role required';
  end if;
  if p_quote_id is null or p_quote_rev is null or jsonb_typeof(p_targets) is distinct from 'array'
     or char_length(v_note) > 500 then
    return jsonb_build_object('result', 'invalid');
  end if;

  select q.rev into v_rev from public.workmemo_quotes q
  where q.id = p_quote_id and q.workspace_owner = pnd_factory_private.workspace_owner()
  for update;
  if not found then return jsonb_build_object('result', 'not_found'); end if;

  select count(*), count(distinct target.location_id), count(distinct target.event_id), count(existing_event.id),
    coalesce(jsonb_agg(jsonb_build_object('location_id', target.location_id, 'project_no', existing_order.project_no))
      filter (where existing_event.quote_id = p_quote_id and existing_event.location_id = target.location_id
        and existing_event.action = 'confirm' and existing_event.actor_id = v_actor
        and existing_event.note = v_note and existing_order.status = 'confirmed'), '[]'::jsonb)
  into v_target_count, v_location_count, v_event_count, v_existing_count, v_confirmed
  from jsonb_to_recordset(p_targets) as target(location_id uuid, order_rev uuid, event_id uuid)
  left join public.workmemo_quote_order_events existing_event on existing_event.id = target.event_id
  left join public.workmemo_quote_location_orders existing_order
    on existing_order.quote_id = p_quote_id and existing_order.location_id = target.location_id;

  if v_target_count = 0 or v_location_count <> v_target_count or v_event_count <> v_target_count then
    return jsonb_build_object('result', 'invalid');
  end if;
  if v_existing_count > 0 then
    if jsonb_array_length(v_confirmed) = v_target_count then
      return jsonb_build_object('result', 'saved', 'locations', v_confirmed);
    end if;
    return jsonb_build_object('result', 'conflict');
  end if;
  if v_rev is distinct from p_quote_rev then return jsonb_build_object('result', 'conflict'); end if;

  for v_target in select * from jsonb_to_recordset(p_targets) as t(location_id uuid, order_rev uuid, event_id uuid)
  loop
    v_result := pnd_quotes_private.decide_quote_location(
      v_target.event_id, p_quote_id, v_target.location_id, v_rev, v_target.order_rev, 'confirm', v_note
    );
    if v_result->>'result' is distinct from 'saved' then
      -- The exception handler rolls back every location in the selection.
      raise sqlstate 'QT001' using message = coalesce(v_result->>'result', 'invalid');
    end if;
    v_confirmed := v_confirmed || jsonb_build_array(jsonb_build_object(
      'location_id', v_target.location_id, 'project_no', v_result->>'project_no'
    ));
    select rev into v_rev from public.workmemo_quotes where id = p_quote_id;
  end loop;
  return jsonb_build_object('result', 'saved', 'locations', v_confirmed);
exception
  when sqlstate 'QT001' then return jsonb_build_object('result', sqlerrm);
  when invalid_text_representation or invalid_parameter_value then return jsonb_build_object('result', 'invalid');
end
$$;

create function public.workmemo_confirm_quote_locations(
  p_quote_id uuid, p_quote_rev uuid, p_targets jsonb, p_note text
)
returns jsonb language sql security invoker set search_path = ''
as $$
  select pnd_quotes_private.confirm_quote_locations(p_quote_id, p_quote_rev, p_targets, p_note)
$$;

revoke execute on function pnd_quotes_private.confirm_quote_locations(uuid,uuid,jsonb,text),
  public.workmemo_confirm_quote_locations(uuid,uuid,jsonb,text) from public, anon, authenticated;
grant execute on function pnd_quotes_private.confirm_quote_locations(uuid,uuid,jsonb,text),
  public.workmemo_confirm_quote_locations(uuid,uuid,jsonb,text) to authenticated;

notify pgrst, 'reload schema';
