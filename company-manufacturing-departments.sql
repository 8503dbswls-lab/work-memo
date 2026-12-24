-- Record a selected work area on new manufacturing updates.
-- Historical actor names and process permissions are retained.

create function pnd_factory_private.is_process_department(p_department text)
returns boolean language sql immutable security invoker set search_path = ''
as $$ select coalesce(p_department in ('레이저동','용접동','조립동'),false) $$;
revoke execute on function pnd_factory_private.is_process_department(text) from public, anon, authenticated;

create function pnd_factory_private.set_department_process_status(
  p_project_id text,p_product_id text,p_stage text,p_status text,
  p_expected_status text,p_expected_event uuid,p_department text
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_role text := public.workmemo_company_role();
begin
  if v_actor is null or coalesce(v_role,'') not in ('owner','office','field') then
    raise insufficient_privilege using message = 'Manufacturing role required';
  end if;
  if not pnd_factory_private.is_process_department(p_department) then
    return jsonb_build_object('result','invalid_department');
  end if;
  return pnd_factory_private.record_process_status(
    p_project_id,p_product_id,p_stage,p_status,p_expected_status,p_expected_event,
    v_role,v_actor,p_department
  );
end
$$;

create function pnd_public_factory.set_department_process_status(
  p_project_id text,p_product_id text,p_stage text,p_status text,
  p_expected_status text,p_expected_event uuid,p_department text
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_result jsonb;
begin
  if auth.uid() is not null then
    raise insufficient_privilege using message = 'Public process entry required';
  end if;
  if not pnd_factory_private.is_process_department(p_department) then
    return jsonb_build_object('result','invalid_department');
  end if;
  v_result := pnd_public_factory.set_process_status(
    p_project_id,p_product_id,p_stage,p_status,p_expected_status,p_expected_event,p_department
  );
  if v_result->>'result'='saved' then
    return jsonb_set(v_result,'{event,department}',to_jsonb(p_department));
  end if;
  return v_result;
end
$$;

create function pnd_public_factory.read_department_process_state()
returns table(event_id uuid,project_id text,product_id text,stage text,status text,recorded_at timestamptz,department text)
language sql stable security definer set search_path = ''
as $$
  select s.event_id,s.project_id,s.product_id,s.stage,s.status,s.recorded_at,
    case when pnd_factory_private.is_process_department(s.actor_name) then s.actor_name end
  from public.workmemo_process_state s
  join pnd_public_factory.released_products() r using (project_id,product_id)
  where s.workspace_owner=pnd_factory_private.workspace_owner()
    and (s.stage<>'paint' or r.paint_enabled)
$$;

create function public.workmemo_set_department_process_status(
  p_project_id text,p_product_id text,p_stage text,p_status text,
  p_expected_status text,p_expected_event uuid,p_department text
)
returns jsonb language sql security invoker set search_path = ''
as $$
  select pnd_factory_private.set_department_process_status(
    p_project_id,p_product_id,p_stage,p_status,p_expected_status,p_expected_event,p_department
  )
$$;

create function public.workmemo_public_set_department_process_status(
  p_project_id text,p_product_id text,p_stage text,p_status text,
  p_expected_status text,p_expected_event uuid,p_department text
)
returns jsonb language sql security invoker set search_path = ''
as $$
  select pnd_public_factory.set_department_process_status(
    p_project_id,p_product_id,p_stage,p_status,p_expected_status,p_expected_event,p_department
  )
$$;

create function public.workmemo_public_department_process_state()
returns table(event_id uuid,project_id text,product_id text,stage text,status text,recorded_at timestamptz,department text)
language sql stable security invoker set search_path = ''
as $$ select * from pnd_public_factory.read_department_process_state() $$;

revoke execute on function pnd_factory_private.set_department_process_status(text,text,text,text,text,uuid,text),
  public.workmemo_set_department_process_status(text,text,text,text,text,uuid,text),
  pnd_public_factory.set_department_process_status(text,text,text,text,text,uuid,text),
  public.workmemo_public_set_department_process_status(text,text,text,text,text,uuid,text),
  pnd_public_factory.read_department_process_state(),
  public.workmemo_public_department_process_state()
  from public, anon, authenticated;

grant execute on function pnd_factory_private.set_department_process_status(text,text,text,text,text,uuid,text),
  public.workmemo_set_department_process_status(text,text,text,text,text,uuid,text)
  to authenticated;

grant execute on function pnd_public_factory.set_department_process_status(text,text,text,text,text,uuid,text),
  public.workmemo_public_set_department_process_status(text,text,text,text,text,uuid,text),
  pnd_public_factory.read_department_process_state(),
  public.workmemo_public_department_process_state()
  to anon;

notify pgrst, 'reload schema';
