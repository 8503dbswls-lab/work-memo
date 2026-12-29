-- Project hold is independent of mutable production-request due notes.
-- Preserve existing function signatures, grants, security mode, and legacy dueText='보류' behavior.

CREATE OR REPLACE FUNCTION workmemo_internal.project_workspace(payload jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
 select jsonb_build_object(
 'version',1,
 'projects',coalesce((select jsonb_agg(jsonb_build_object(
  'id',p->'id','code',coalesce(p->>'code',''),'customer',coalesce(p->>'customer',''),
  'due',coalesce(p->>'due',''),'dueText',case when p->'held'='true'::jsonb then '보류' else coalesce(p->>'dueText','') end,'planned',coalesce(p->'planned','false'::jsonb),
  'cancelled',coalesce(p->'cancelled','false'::jsonb),'purchaseComplete',case when jsonb_typeof(p->'purchaseComplete')='boolean' then p->'purchaseComplete' else null end,'cancelledAt',coalesce(p->>'cancelledAt',''),
  'contact',coalesce(p->>'contact',''),'phone',coalesce(p->>'phone',''),'address',coalesce(p->>'address',''),
  'note',coalesce(p->>'note',''),
  'children',coalesce((select jsonb_agg(jsonb_build_object(
   'id',c->'id','seq',c->'seq','product',coalesce(c->>'product',''),'spec',coalesce(c->>'spec',''),
   'qty',c->'qty','purchaseComplete',case when jsonb_typeof(c->'purchaseComplete')='boolean' then c->'purchaseComplete' else null end,'paint',coalesce(c->'paint','false'::jsonb),'paintColor',coalesce(c->>'paintColor',''),'install',coalesce(c->'install','false'::jsonb),
   'dispatch',coalesce(c->>'dispatch',''),'note',coalesce(c->>'note',''),
   'dates',jsonb_build_object('request',coalesce(c->'dates'->>'request',''),'purchase',coalesce(c->'dates'->>'purchase',''),
    'fabricate',coalesce(c->'dates'->>'fabricate',''),'paint',coalesce(c->'dates'->>'paint',''),
    'pack',coalesce(c->'dates'->>'pack',''),'ship',coalesce(c->'dates'->>'ship',''),'install',coalesce(c->'dates'->>'install',''))
  ) order by ci) from jsonb_array_elements(case when jsonb_typeof(p->'children')='array' then p->'children' else '[]'::jsonb end) with ordinality as ce(c,ci)),'[]'::jsonb)
 ) order by pi) from jsonb_array_elements(case when jsonb_typeof(payload->'projects')='array' then payload->'projects' else '[]'::jsonb end) with ordinality as pe(p,pi)),'[]'::jsonb),
 'events',coalesce((select jsonb_agg(jsonb_build_object('id',v->'id','title',coalesce(v->>'title',''),'date',coalesce(v->>'date',''),'note',coalesce(v->>'note','')) order by ei) from jsonb_array_elements(case when jsonb_typeof(payload->'events')='array' then payload->'events' else '[]'::jsonb end) with ordinality as ev(v,ei)),'[]'::jsonb),
 'changes',coalesce((select jsonb_agg(jsonb_build_object(
  'id',x->'id','projectId',x->'projectId','projectCode',coalesce(x->>'projectCode',''),
  'customer',coalesce(x->>'customer',''),'changedAt',coalesce(x->>'changedAt',''),
  'items',coalesce((select jsonb_agg(jsonb_build_object('field',coalesce(i->>'field',''),'before',coalesce(i->>'before',''),'after',coalesce(i->>'after','')) order by ii)
   from jsonb_array_elements(case when jsonb_typeof(x->'items')='array' then x->'items' else '[]'::jsonb end) with ordinality as ie(i,ii)),'[]'::jsonb)
 ) order by xi) from jsonb_array_elements(case when jsonb_typeof(payload->'changes')='array' then payload->'changes' else '[]'::jsonb end) with ordinality as xe(x,xi)),'[]'::jsonb)
 )
$function$;

CREATE OR REPLACE FUNCTION pnd_factory_private.record_process_status(p_project_id text, p_product_id text, p_stage text, p_status text, p_expected_status text, p_expected_event uuid, p_access text, p_actor_id uuid, p_actor_name text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
     or v_project->'held'='true'::jsonb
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
$function$;

CREATE OR REPLACE FUNCTION pnd_quotes_private.change_project_due(p_project_id text, p_expected_due text, p_expected_due_note text, p_expected_planned boolean, p_due date, p_planned boolean, p_operation uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := auth.uid();
  v_owner uuid := pnd_factory_private.workspace_owner();
  v_operation workmemo_internal.representative_due_changes%rowtype;
  v_order public.workmemo_quote_location_orders%rowtype;
  v_document public.workmemo_production_requests%rowtype;
  v_workspace jsonb;
  v_old_workspace_rev uuid;
  v_workspace_rev uuid := gen_random_uuid();
  v_project jsonb;
  v_next_project jsonb;
  v_project_position integer;
  v_old_planned boolean;
  v_date text;
  v_due_fields jsonb;
  v_released jsonb;
  v_next_released jsonb;
  v_next_draft jsonb;
  v_edition integer;
  v_release_rev uuid;
  v_document_rev uuid;
  v_release_changed boolean;
  v_before text;
  v_after text;
  v_name text;
  v_now timestamptz := clock_timestamp();
  v_change jsonb;
begin
  if v_actor is null or public.workmemo_company_role() is distinct from 'representative' then
    raise insufficient_privilege using message='Representative role required';
  end if;
  if coalesce(char_length(p_project_id),0) not between 1 and 120 or p_operation is null
    or p_due is null or p_due not between date '0001-01-01' and date '9999-12-31'
    or p_planned is null or p_expected_planned is null then
    return jsonb_build_object('result','invalid');
  end if;

  -- Match the normal quote/order/workspace lock order without taking a key lock from alerts.
  perform q.id
  from public.workmemo_quote_location_orders o
  join public.workmemo_quotes q on q.id=o.quote_id and q.workspace_owner=o.workspace_owner
  where o.workspace_owner=v_owner and o.project_id::text=p_project_id
  for no key update of q;
  select o.* into v_order from public.workmemo_quote_location_orders o
  where o.workspace_owner=v_owner and o.project_id::text=p_project_id for update;

  select w.payload,w.rev into v_workspace,v_old_workspace_rev
  from public.workspace_v1 w where w.owner=v_owner for update;
  if not found then return jsonb_build_object('result','unavailable'); end if;

  select c.* into v_operation from workmemo_internal.representative_due_changes c where c.operation_id=p_operation;
  if found then
    if v_operation.workspace_owner=v_owner and v_operation.actor_id=v_actor
      and v_operation.project_id=p_project_id and v_operation.due=p_due and v_operation.planned=p_planned then
      return jsonb_build_object('result','saved','edition',v_operation.production_edition);
    end if;
    return jsonb_build_object('result','conflict');
  end if;

  select p.value,(p.position-1)::integer into v_project,v_project_position
  from jsonb_array_elements(v_workspace->'projects') with ordinality p(value,position)
  where p.value->>'id'=p_project_id;
  if not found or coalesce(v_project->>'cancelled','false')='true'
    or v_project->'held'='true'::jsonb
     or btrim(coalesce(v_project->>'dueText',''))='보류' then
    return jsonb_build_object('result','unavailable');
  end if;

  if v_order.quote_id is not null then
    if v_order.status<>'confirmed' or v_order.archived_at is not null then
      return jsonb_build_object('result','unavailable');
    end if;
    select d.* into v_document from public.workmemo_production_requests d
    where (d.quote_id,d.location_id)=(v_order.quote_id,v_order.location_id) and d.workspace_owner=v_owner;
    if not found or v_document.edition=0 then return jsonb_build_object('result','not_issued'); end if;
    select e.body into strict v_released from public.workmemo_production_request_editions e
    where (e.quote_id,e.location_id)=(v_order.quote_id,v_order.location_id)
      and e.workspace_owner=v_owner and e.edition=v_document.edition;
  elsif not exists (
    select 1 from jsonb_array_elements(v_project->'children') c(value)
    where c.value#>>'{dates,request}' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  ) then
    -- An older project can have a completed paper request without an online edition.
    return jsonb_build_object('result','not_issued');
  end if;

  v_old_planned := coalesce(v_project->>'planned'='true',false);
  if coalesce(v_project->>'due','') is distinct from p_expected_due
    or coalesce(v_project->>'dueText','') is distinct from p_expected_due_note
    or v_old_planned is distinct from p_expected_planned then
    return jsonb_build_object('result','conflict');
  end if;

  v_date := to_char(p_due,'YYYY-MM-DD');
  v_due_fields := jsonb_build_object('due',v_date,'due_note','','due_planned',p_planned);
  v_next_project := v_project || jsonb_build_object('due',v_date,'dueText','','planned',p_planned);
  v_next_released := v_released || v_due_fields;
  if v_next_project is not distinct from v_project and v_next_released is not distinct from v_released then
    return jsonb_build_object('result','unchanged','edition',v_document.edition);
  end if;

  if v_released is not null then
    v_next_draft := v_document.body || v_due_fields;
    v_release_changed := v_next_released is distinct from v_released;
    v_edition := v_document.edition + case when v_release_changed then 1 else 0 end;
    v_release_rev := case when v_release_changed then gen_random_uuid() else v_document.released_rev end;
  end if;

  v_before := coalesce(nullif(v_project->>'due',''),nullif(v_project->>'dueText',''),'미정')
    || case when v_old_planned then ' (예정)' else '' end;
  v_after := v_date || case when p_planned then ' (예정)' else '' end;
  if v_before=v_after and v_release_changed then
    v_before := coalesce(nullif(v_released->>'due',''),nullif(v_released->>'due_note',''),'미정')
      || case when v_released->>'due_planned'='true' then ' (예정)' else '' end;
  end if;
  select nullif(btrim(r.display_name),'') into v_name
  from public.workmemo_company_roles r where r.member_id=v_actor;
  v_name := coalesce(v_name,'대표님');
  v_change := jsonb_build_object('id',p_operation,'projectId',p_project_id,'projectCode',v_project->>'code',
    'customer',v_project->>'customer','changedAt',v_now,'actorName',v_name,
    'items',jsonb_build_array(jsonb_build_object('field','납기일','before',v_before,'after',v_after)));

  insert into workmemo_internal.representative_due_changes
    (operation_id,workspace_owner,actor_id,project_id,previous_workspace_rev,workspace_rev,due,planned,production_edition,recorded_at)
  values(p_operation,v_owner,v_actor,p_project_id,v_old_workspace_rev,v_workspace_rev,p_due,p_planned,v_edition,v_now);

  update public.workspace_v1 w
  set payload=jsonb_set(v_workspace,array['projects',v_project_position::text],v_next_project,false)
    || jsonb_build_object('changes',coalesce(nullif(v_workspace->'changes','null'::jsonb),'[]'::jsonb)||jsonb_build_array(v_change)),
    rev=v_workspace_rev
  where w.owner=v_owner;

  if v_released is not null then
    if v_release_changed or v_next_draft is distinct from v_document.body then
      v_document_rev := case when v_next_draft=v_next_released then v_release_rev else gen_random_uuid() end;
      update public.workmemo_production_requests d
      set body=v_next_draft,rev=v_document_rev,released_rev=v_release_rev,edition=v_edition,
        updated_at=v_now,updated_by=v_actor,last_operation=p_operation,
        last_action=case when v_document_rev=v_release_rev then 'complete' else 'save' end
      where (d.quote_id,d.location_id)=(v_order.quote_id,v_order.location_id) and d.workspace_owner=v_owner;
    end if;
    if v_release_changed then
      insert into public.workmemo_production_request_editions
        (quote_id,location_id,workspace_owner,edition,body,released_at,released_by)
      values(v_order.quote_id,v_order.location_id,v_owner,v_edition,v_next_released,v_now,v_actor);
    end if;
    perform pnd_quotes_private.emit_quote_alert(v_order.quote_id,v_order.location_id,null,null,'office',
      'delivery_due_changed','납기일 변경',concat_ws(' · ',v_project->>'code',v_before||' → '||v_after),v_actor,v_name);
  end if;
  return jsonb_build_object('result','saved','edition',v_edition);
end
$function$;
