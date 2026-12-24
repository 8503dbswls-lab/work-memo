-- Return short labels for the quote list without sending the full checklist.
create function public.workmemo_quote_summary(public.workmemo_quotes)
returns jsonb language sql stable security invoker set search_path = ''
as $$
  with delivery_places as (
    select location,position
    from jsonb_array_elements(($1).payload->'locations') with ordinality p(location,position)
  ), place_preview as (
    select left(coalesce(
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
$$;
revoke execute on function public.workmemo_quote_summary(public.workmemo_quotes) from public, anon, authenticated;
grant execute on function public.workmemo_quote_summary(public.workmemo_quotes) to authenticated;
notify pgrst, 'reload schema';
