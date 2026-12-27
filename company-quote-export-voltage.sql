-- Validate the power of each location and item against the delivery scope.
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
  v_voltages text[];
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
    v_voltages := case when v_location->>'delivery_scope'='overseas'
      then array['','220','380','440','480'] else array['','220','380'] end;
    v_due := coalesce(v_location->>'due','');
    if v_due<>'' then
      if v_due !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then return false; end if;
      perform v_due::date;
    end if;
    if coalesce(v_location->>'due_planned','false') not in ('true','false')
       or (v_due='' and coalesce(v_location->>'due_planned','false')='true')
       or coalesce(v_location->>'phase','') not in ('','single','three')
       or not (coalesce(v_location->>'voltage','')=any(v_voltages))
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
        or not (coalesce(v_override->>'voltage','')=any(v_voltages))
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
