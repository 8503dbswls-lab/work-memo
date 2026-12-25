-- Check the required production details when issuing a request, while allowing draft saves.
create or replace function pnd_quotes_private.valid_production_request(p_body jsonb,p_completing boolean)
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
      or (p_completing and (btrim(coalesce(v_item->>'product','')) = ''
        or v_item->>'qty' is null or coalesce(v_item->>'install','') = '')) then return false; end if;
    if exists (select 1 from jsonb_each(v_item) v where v.key <> 'qty'
      and (jsonb_typeof(v.value) <> 'string' or char_length(v.value#>>'{}') > 3000)) then return false; end if;
    v_ids := array_append(v_ids,v_item_id);
  end loop;
  return true;
exception when invalid_datetime_format or datetime_field_overflow then return false;
end
$$;

-- Show the office the confirmed locations that have never had a production request issued.
create function public.workmemo_pending_production_requests(p_limit integer default 25,p_offset integer default 0)
returns jsonb language plpgsql stable security invoker set search_path = ''
as $$
begin
  if coalesce(public.workmemo_company_role(),'') not in ('owner','office') then
    raise insufficient_privilege using message = 'Office role required';
  end if;

  return (
    with pending as (
      select o.quote_id,o.location_id,o.project_no,o.confirmed_at,o.snapshot->>'quote_number' as quote_number,
             o.snapshot->>'company_name' as confirmed_company,o.snapshot->'location' as site,d.body
      from public.workmemo_quote_location_orders o
      left join public.workmemo_production_requests d using (quote_id,location_id)
      where o.status = 'confirmed' and coalesce(d.edition,0) = 0
    ), batch as (
      select quote_id,location_id,project_no,confirmed_at,quote_number,
             coalesce(nullif(body->>'company_name',''),confirmed_company,'') as company_name,
             coalesce(body->>'site_name',site->>'site_name','') as site_name,
             coalesce(body->>'delivery_scope',site->>'delivery_scope','') as delivery_scope,
             coalesce(body->>'address',concat_ws(' ',nullif(site->>'province',''),nullif(site->>'city',''))) as address,
             coalesce(body->>'due',site->>'due','') as due,
             coalesce(body->'due_planned',site->'due_planned','false'::jsonb) as due_planned,
             body->>'due_note' as due_note,
             case when body is null then site->'due_window' end as due_window
      from pending
      order by confirmed_at,project_no
      limit least(50,greatest(0,coalesce(p_limit,25))) offset greatest(0,coalesce(p_offset,0))
    )
    select jsonb_build_object('total',(select count(*) from pending),
      'rows',coalesce((select jsonb_agg(to_jsonb(batch) order by confirmed_at,project_no) from batch),'[]'::jsonb))
  );
end
$$;

revoke execute on function public.workmemo_pending_production_requests(integer,integer) from public,anon,authenticated;
grant execute on function public.workmemo_pending_production_requests(integer,integer) to authenticated;
notify pgrst, 'reload schema';
