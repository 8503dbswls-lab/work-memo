-- Keep drawing instructions and customer files with each quote item.
create table public.workmemo_quote_drawing_requests (
  id uuid primary key,
  workspace_owner uuid not null,
  quote_id uuid not null references public.workmemo_quotes(id),
  location_id uuid not null,
  item_id uuid not null,
  item_label text not null,
  direction text not null check (direction in ('match','adapt')),
  note text not null check (char_length(note) <= 2000),
  source_files jsonb not null check (jsonb_typeof(source_files) = 'array'),
  requested_by uuid not null,
  requested_by_name text not null,
  requested_at timestamptz not null default clock_timestamp(),
  fulfilled_drawing_id uuid references public.workmemo_quote_item_drawings(id)
);
create index workmemo_quote_drawing_requests_by_item
  on public.workmemo_quote_drawing_requests(quote_id,location_id,item_id,requested_at desc,id desc);
create index workmemo_quote_drawing_requests_by_fulfillment
  on public.workmemo_quote_drawing_requests(fulfilled_drawing_id) where fulfilled_drawing_id is not null;

alter table public.workmemo_quote_drawing_requests enable row level security;
revoke all on public.workmemo_quote_drawing_requests from public, anon, authenticated;
grant select on public.workmemo_quote_drawing_requests to authenticated;
create policy quote_drawing_requests_company_read on public.workmemo_quote_drawing_requests for select to authenticated
  using (workspace_owner = (select pnd_factory_private.workspace_owner())
    and (select public.workmemo_company_role()) in ('owner','office','representative'));

insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('workmemo-quote-drawing-sources','workmemo-quote-drawing-sources',false,50000000,
  array['image/jpeg','image/png','image/webp','image/avif','image/heic','image/heif','application/pdf','application/octet-stream']);

create function pnd_quotes_private.drawing_source_attached(p_path text)
returns boolean language sql stable security invoker set search_path = ''
as $$
  select exists (
    select 1 from public.workmemo_quote_drawing_requests r
    where r.id = case when split_part(p_path,'/',4) ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      then split_part(p_path,'/',4)::uuid end
      and r.source_files @> jsonb_build_array(jsonb_build_object('path',p_path))
  )
$$;

create policy workmemo_quote_drawing_sources_read on storage.objects for select to authenticated
  using (bucket_id = 'workmemo-quote-drawing-sources'
    and (select public.workmemo_company_role()) in ('owner','office','representative')
    and (owner_id = (select auth.uid())::text or pnd_quotes_private.drawing_source_attached(name)));
create policy workmemo_quote_drawing_sources_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'workmemo-quote-drawing-sources'
    and (select public.workmemo_company_role()) = 'representative'
    and owner_id = (select auth.uid())::text
    and name ~ '^([0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/){4}[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}[.](jpg|png|webp|avif|heic|heif|pdf|dwg|dxf)$');
create policy workmemo_quote_drawing_sources_remove_unused on storage.objects for delete to authenticated
  using (bucket_id = 'workmemo-quote-drawing-sources'
    and (select public.workmemo_company_role()) = 'representative'
    and owner_id = (select auth.uid())::text and not pnd_quotes_private.drawing_source_attached(name));

create function pnd_quotes_private.request_quote_drawing(
  p_id uuid,p_quote_id uuid,p_quote_rev uuid,p_location_id uuid,p_item_id uuid,p_previous_id uuid,
  p_direction text,p_note text,p_source_files jsonb
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_owner uuid := pnd_factory_private.workspace_owner();
  v_quote public.workmemo_quotes%rowtype;
  v_existing public.workmemo_quote_drawing_requests%rowtype;
  v_previous_id uuid;
  v_item jsonb;
  v_name text;
  v_note text := btrim(coalesce(p_note,''));
  v_file jsonb;
  v_path text;
  v_paths text[] := array[]::text[];
  v_prefix text := concat_ws('/',p_quote_id,p_location_id,p_item_id,p_id) || '/';
begin
  if v_actor is null or public.workmemo_company_role() is distinct from 'representative' then
    raise insufficient_privilege using message = 'Representative role required';
  end if;
  if p_id is null or p_quote_id is null or p_quote_rev is null or p_location_id is null or p_item_id is null
     or coalesce(p_direction,'') not in ('match','adapt') or char_length(v_note) > 2000
     or jsonb_typeof(p_source_files) is distinct from 'array' or pg_column_size(p_source_files) > 262144 then
    return jsonb_build_object('result','invalid');
  end if;

  select q.* into v_quote from public.workmemo_quotes q
  where q.id = p_quote_id and q.workspace_owner = v_owner for update;
  if not found then return jsonb_build_object('result','target_changed'); end if;

  select r.* into v_existing from public.workmemo_quote_drawing_requests r where r.id = p_id;
  if found then
    if v_existing.workspace_owner = v_owner and v_existing.requested_by = v_actor
       and v_existing.quote_id = p_quote_id and v_existing.location_id = p_location_id and v_existing.item_id = p_item_id
       and v_existing.direction = p_direction and v_existing.note = v_note and v_existing.source_files = p_source_files then
      return jsonb_build_object('result','saved','id',p_id);
    end if;
    return jsonb_build_object('result','conflict');
  end if;

  if exists (select 1 from public.workmemo_quote_location_orders o
    where o.quote_id = p_quote_id and o.location_id = p_location_id and o.status in ('confirmed','discarded')) then
    return jsonb_build_object('result','locked');
  end if;
  if v_quote.rev is distinct from p_quote_rev then return jsonb_build_object('result','conflict'); end if;

  select item.value into v_item
  from jsonb_array_elements(v_quote.payload->'locations') as place(value)
  cross join lateral jsonb_array_elements(place.value->'items') as item(value)
  where place.value->>'id' = p_location_id::text and item.value->>'id' = p_item_id::text;
  if not found then return jsonb_build_object('result','target_changed'); end if;

  select r.id into v_previous_id from public.workmemo_quote_drawing_requests r
  where r.quote_id = p_quote_id and r.location_id = p_location_id and r.item_id = p_item_id
  order by r.requested_at desc,r.id desc limit 1;
  if v_previous_id is distinct from p_previous_id then return jsonb_build_object('result','conflict'); end if;

  for v_file in select value from jsonb_array_elements(p_source_files) loop
    v_path := v_file->>'path';
    if jsonb_typeof(v_file->'path') is distinct from 'string' or left(v_path,length(v_prefix)) <> v_prefix
       or substr(v_path,length(v_prefix)+1) !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}[.](jpg|png|webp|avif|heic|heif|pdf|dwg|dxf)$'
       or v_path = any(v_paths) or jsonb_typeof(v_file->'name') is distinct from 'string'
       or char_length(btrim(v_file->>'name')) not between 1 and 180 or (v_file->>'name') ~ '[[:cntrl:]]' then
      return jsonb_build_object('result','invalid');
    end if;
    perform 1 from storage.objects o where o.bucket_id = 'workmemo-quote-drawing-sources'
      and o.owner_id = v_actor::text and o.name = v_path for share;
    if not found then return jsonb_build_object('result','missing_files'); end if;
    v_paths := array_append(v_paths,v_path);
  end loop;

  select r.display_name into v_name from public.workmemo_company_roles r where r.member_id = v_actor;
  insert into public.workmemo_quote_drawing_requests (
    id,workspace_owner,quote_id,location_id,item_id,item_label,direction,note,source_files,requested_by,requested_by_name
  ) values (p_id,v_owner,p_quote_id,p_location_id,p_item_id,
    coalesce(nullif(btrim(v_item->>'name'),''), case v_item->>'kind' when 'air_shower' then '에어샤워기'
      when 'hepa_box' then '해파박스' when 'bfu' then 'BFU' when 'pass_box' then '패스박스' else '기타 품목' end),
    p_direction,v_note,p_source_files,v_actor,coalesce(v_name,'대표님'))
  on conflict (id) do nothing;
  if not found then return jsonb_build_object('result','conflict'); end if;
  return jsonb_build_object('result','saved','id',p_id);
end
$$;

create function public.workmemo_request_quote_drawing(
  p_id uuid,p_quote_id uuid,p_quote_rev uuid,p_location_id uuid,p_item_id uuid,p_previous_id uuid,
  p_direction text,p_note text,p_source_files jsonb
)
returns jsonb language sql security invoker set search_path = ''
as $$
  select pnd_quotes_private.request_quote_drawing(p_id,p_quote_id,p_quote_rev,p_location_id,p_item_id,p_previous_id,
    p_direction,p_note,p_source_files)
$$;

create function pnd_quotes_private.register_quote_drawing_for_request(
  p_id uuid,p_quote_id uuid,p_location_id uuid,p_item_id uuid,p_previous_id uuid,p_pdf_name text,p_dwg_name text,p_request_id uuid
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_request public.workmemo_quote_drawing_requests%rowtype;
  v_result jsonb;
begin
  if auth.uid() is null or coalesce(public.workmemo_company_role(),'') not in ('owner','office') then
    raise insufficient_privilege using message = 'Office role required';
  end if;

  -- Share the quote lock with the request and existing drawing registration.
  perform 1 from public.workmemo_quotes q
  where q.id = p_quote_id and q.workspace_owner = pnd_factory_private.workspace_owner() for update;
  if not found then return jsonb_build_object('result','target_changed'); end if;
  if exists (select 1 from public.workmemo_quote_item_drawings d where d.id = p_id) then
    return pnd_quotes_private.register_quote_drawing(p_id,p_quote_id,p_location_id,p_item_id,p_previous_id,p_pdf_name,p_dwg_name);
  end if;

  select r.* into v_request from public.workmemo_quote_drawing_requests r
  where r.quote_id = p_quote_id and r.location_id = p_location_id and r.item_id = p_item_id
  order by r.requested_at desc,r.id desc limit 1;
  if v_request.id is distinct from p_request_id then return jsonb_build_object('result','request_changed'); end if;

  v_result := pnd_quotes_private.register_quote_drawing(p_id,p_quote_id,p_location_id,p_item_id,p_previous_id,p_pdf_name,p_dwg_name);
  if v_result->>'result' = 'saved' and v_request.id is not null and v_request.fulfilled_drawing_id is null then
    update public.workmemo_quote_drawing_requests set fulfilled_drawing_id = p_id where id = v_request.id;
  end if;
  return v_result;
end
$$;

create function public.workmemo_register_quote_drawing_for_request(
  p_id uuid,p_quote_id uuid,p_location_id uuid,p_item_id uuid,p_previous_id uuid,p_pdf_name text,p_dwg_name text,p_request_id uuid
)
returns jsonb language sql security invoker set search_path = ''
as $$
  select pnd_quotes_private.register_quote_drawing_for_request(p_id,p_quote_id,p_location_id,p_item_id,p_previous_id,p_pdf_name,p_dwg_name,p_request_id)
$$;

create or replace function public.workmemo_quote_drawing_summary(q public.workmemo_quotes)
returns jsonb language sql stable security invoker set search_path = ''
as $$
  select coalesce(jsonb_object_agg(counts.status,counts.total),'{}'::jsonb) from (
    select state.status,count(*) as total
    from jsonb_array_elements(q.payload->'locations') as place(value)
    cross join lateral jsonb_array_elements(place.value->'items') as item(value)
    left join public.workmemo_quote_location_orders o on o.quote_id = q.id and o.location_id::text = place.value->>'id'
    left join lateral (
      select r.id,r.fulfilled_drawing_id from public.workmemo_quote_drawing_requests r where r.quote_id = q.id
        and r.location_id::text = place.value->>'id' and r.item_id::text = item.value->>'id'
      order by r.requested_at desc,r.id desc limit 1
    ) requested on true
    left join lateral (
      select d.status from public.workmemo_quote_item_drawings d where d.quote_id = q.id
        and d.location_id::text = place.value->>'id' and d.item_id::text = item.value->>'id'
      order by d.revision desc limit 1
    ) latest on true
    cross join lateral (select case when requested.id is not null and requested.fulfilled_drawing_id is null
      and coalesce(o.status,'pending') in ('pending','held') then 'requested' else latest.status end as status) state
    where state.status is not null group by state.status
  ) counts
$$;

revoke execute on function pnd_quotes_private.drawing_source_attached(text),
  pnd_quotes_private.request_quote_drawing(uuid,uuid,uuid,uuid,uuid,uuid,text,text,jsonb),
  public.workmemo_request_quote_drawing(uuid,uuid,uuid,uuid,uuid,uuid,text,text,jsonb),
  pnd_quotes_private.register_quote_drawing_for_request(uuid,uuid,uuid,uuid,uuid,text,text,uuid),
  public.workmemo_register_quote_drawing_for_request(uuid,uuid,uuid,uuid,uuid,text,text,uuid)
  from public, anon, authenticated;
grant execute on function pnd_quotes_private.drawing_source_attached(text),
  pnd_quotes_private.request_quote_drawing(uuid,uuid,uuid,uuid,uuid,uuid,text,text,jsonb),
  public.workmemo_request_quote_drawing(uuid,uuid,uuid,uuid,uuid,uuid,text,text,jsonb),
  pnd_quotes_private.register_quote_drawing_for_request(uuid,uuid,uuid,uuid,uuid,text,text,uuid),
  public.workmemo_register_quote_drawing_for_request(uuid,uuid,uuid,uuid,uuid,text,text,uuid) to authenticated;

notify pgrst, 'reload schema';
