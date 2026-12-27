-- Share the request date and revision of the latest released document for an existing shared project.
create function workmemo_internal.with_published_production_requests(p_owner uuid,p_projection jsonb)
returns jsonb language sql stable security invoker set search_path = ''
as $$
  select p_projection || jsonb_build_object('productionRequests',coalesce((
    select jsonb_object_agg(o.project_id::text,jsonb_build_object(
      'edition',published.edition,
      'requestDate',coalesce(nullif(published.body->>'request_date',''),
        to_char(o.confirmed_at at time zone 'Asia/Seoul','YYYY-MM-DD'))))
    from jsonb_array_elements(p_projection->'projects') p(project)
    join public.workmemo_quote_location_orders o
      on o.workspace_owner=p_owner and o.status='confirmed'
      and o.project_id::text=p.project->>'id' and o.project_no=p.project->>'code'
    join lateral (
      select e.edition,e.body
      from public.workmemo_production_request_editions e
      where e.workspace_owner=o.workspace_owner and e.quote_id=o.quote_id and e.location_id=o.location_id
      order by e.edition desc
      limit 1
    ) published on true
  ),'{}'::jsonb))
$$;

CREATE OR REPLACE FUNCTION workmemo_internal.sync_shared_workspace()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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

  shared_data := workmemo_internal.with_published_production_requests(
    source_owner,workmemo_internal.project_workspace(source_data));
  update public.workspace_shared_v1
  set payload=shared_data,rev=gen_random_uuid()
  where owner=source_owner and payload is distinct from shared_data;
  return null;
end
$function$;

-- The project is synchronized before its released edition is inserted in the same transaction.
create function workmemo_internal.sync_shared_production_requests()
returns trigger language plpgsql security invoker set search_path = ''
as $$
declare
  v_owner uuid := case when tg_op='DELETE' then old.workspace_owner else new.workspace_owner end;
begin
  update public.workspace_shared_v1 s
  set payload=workmemo_internal.with_published_production_requests(s.owner,s.payload),
      rev=gen_random_uuid()
  where s.owner=v_owner
    and s.payload is distinct from workmemo_internal.with_published_production_requests(s.owner,s.payload);
  return null;
end
$$;

revoke execute on function workmemo_internal.with_published_production_requests(uuid,jsonb),
  workmemo_internal.sync_shared_production_requests() from public,anon,authenticated;

create trigger sync_shared_production_requests
after insert or delete on public.workmemo_production_request_editions
for each row execute function workmemo_internal.sync_shared_production_requests();

update public.workspace_shared_v1 s
set payload=workmemo_internal.with_published_production_requests(s.owner,s.payload),
    rev=gen_random_uuid()
where s.owner=pnd_factory_private.workspace_owner()
  and s.payload is distinct from workmemo_internal.with_published_production_requests(s.owner,s.payload);
