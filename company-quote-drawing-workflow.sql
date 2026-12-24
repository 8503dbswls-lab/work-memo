-- Keep office drawing revisions and their review history alongside quote items.
create table public.workmemo_quote_item_drawings (
  id uuid primary key,
  workspace_owner uuid not null,
  quote_id uuid not null references public.workmemo_quotes(id),
  location_id uuid not null,
  item_id uuid not null,
  item_label text not null,
  revision integer not null check (revision > 0),
  pdf_name text not null,
  dwg_name text not null,
  pdf_path text not null unique,
  dwg_path text not null unique,
  status text not null default 'review_pending'
    check (status in ('review_pending','changes_requested','send_requested','sent')),
  rev uuid not null default gen_random_uuid(),
  uploaded_by uuid not null,
  uploaded_at timestamptz not null default clock_timestamp(),
  unique (quote_id, location_id, item_id, revision)
);

create table public.workmemo_quote_drawing_events (
  id uuid primary key,
  workspace_owner uuid not null,
  drawing_id uuid not null references public.workmemo_quote_item_drawings(id),
  action text not null check (action in ('uploaded','changes_requested','send_requested','sent')),
  note text not null check (char_length(note) <= 2000),
  actor_id uuid not null,
  actor_name text not null,
  actor_role text not null check (actor_role in ('owner','office','representative')),
  recorded_at timestamptz not null default clock_timestamp()
);
create index workmemo_quote_drawing_events_by_drawing
  on public.workmemo_quote_drawing_events(drawing_id, recorded_at desc, id desc);

alter table public.workmemo_quote_item_drawings enable row level security;
alter table public.workmemo_quote_drawing_events enable row level security;
revoke all on public.workmemo_quote_item_drawings, public.workmemo_quote_drawing_events from public, anon, authenticated;
grant select on public.workmemo_quote_item_drawings, public.workmemo_quote_drawing_events to authenticated;
create policy quote_drawings_company_read on public.workmemo_quote_item_drawings for select to authenticated
  using (workspace_owner = (select pnd_factory_private.workspace_owner())
    and (select public.workmemo_company_role()) in ('owner','office','representative'));
create policy quote_drawing_events_company_read on public.workmemo_quote_drawing_events for select to authenticated
  using (workspace_owner = (select pnd_factory_private.workspace_owner())
    and (select public.workmemo_company_role()) in ('owner','office','representative'));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('workmemo-quote-drawings','workmemo-quote-drawings',false,50000000,
  array['application/pdf','application/octet-stream']);

create policy workmemo_quote_drawings_read on storage.objects for select to authenticated
  using (bucket_id = 'workmemo-quote-drawings'
    and (select public.workmemo_company_role()) in ('owner','office','representative')
    and (owner_id = (select auth.uid())::text or exists (
      select 1 from public.workmemo_quote_item_drawings d where d.pdf_path = name or d.dwg_path = name
    )));
create policy workmemo_quote_drawings_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'workmemo-quote-drawings'
    and (select public.workmemo_company_role()) in ('owner','office')
    and owner_id = (select auth.uid())::text
    and name ~ '^([0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/){3}[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}[.](pdf|dwg)$');
create policy workmemo_quote_drawings_remove_unused on storage.objects for delete to authenticated
  using (bucket_id = 'workmemo-quote-drawings'
    and (select public.workmemo_company_role()) in ('owner','office')
    and owner_id = (select auth.uid())::text and not exists (
      select 1 from public.workmemo_quote_item_drawings d where d.pdf_path = name or d.dwg_path = name
    ));

create function pnd_quotes_private.register_quote_drawing(
  p_id uuid, p_quote_id uuid, p_location_id uuid, p_item_id uuid, p_previous_id uuid, p_pdf_name text, p_dwg_name text
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_role text := public.workmemo_company_role();
  v_owner uuid := pnd_factory_private.workspace_owner();
  v_quote jsonb;
  v_item jsonb;
  v_previous public.workmemo_quote_item_drawings%rowtype;
  v_existing public.workmemo_quote_item_drawings%rowtype;
  v_pdf_name text := btrim(coalesce(p_pdf_name, ''));
  v_dwg_name text := btrim(coalesce(p_dwg_name, ''));
  v_object text := concat_ws('/', p_quote_id, p_location_id, p_item_id, p_id);
  v_uploads integer;
  v_name text;
begin
  if v_actor is null or coalesce(v_role, '') not in ('owner','office') then
    raise insufficient_privilege using message = 'Office role required';
  end if;
  if p_id is null or p_quote_id is null or p_location_id is null or p_item_id is null
     or char_length(v_pdf_name) not between 5 and 180 or char_length(v_dwg_name) not between 5 and 180
     or v_pdf_name !~* '[.]pdf$' or v_dwg_name !~* '[.]dwg$'
     or v_pdf_name ~ '[[:cntrl:]]' or v_dwg_name ~ '[[:cntrl:]]' then
    return jsonb_build_object('result','invalid');
  end if;

  -- Serialize a new file pair with quote edits and decisions on the latest revision.
  select q.payload into v_quote from public.workmemo_quotes q
  where q.id = p_quote_id and q.workspace_owner = v_owner for update;
  if not found then return jsonb_build_object('result','target_changed'); end if;

  select d.* into v_existing from public.workmemo_quote_item_drawings d where d.id = p_id;
  if found then
    if v_existing.workspace_owner = v_owner and v_existing.uploaded_by = v_actor
       and v_existing.quote_id = p_quote_id and v_existing.location_id = p_location_id and v_existing.item_id = p_item_id
       and v_existing.pdf_name = v_pdf_name and v_existing.dwg_name = v_dwg_name then
      return jsonb_build_object('result','saved','revision',v_existing.revision);
    end if;
    return jsonb_build_object('result','conflict');
  end if;

  select item.value into v_item
  from jsonb_array_elements(v_quote->'locations') as place(value)
  cross join lateral jsonb_array_elements(place.value->'items') as item(value)
  where place.value->>'id' = p_location_id::text and item.value->>'id' = p_item_id::text;
  if not found then return jsonb_build_object('result','target_changed'); end if;

  select d.* into v_previous from public.workmemo_quote_item_drawings d
  where d.quote_id = p_quote_id and d.location_id = p_location_id and d.item_id = p_item_id
  order by d.revision desc limit 1;
  if v_previous.id is distinct from p_previous_id then return jsonb_build_object('result','conflict'); end if;

  select count(*) into v_uploads from (
    select 1 from storage.objects o where o.bucket_id = 'workmemo-quote-drawings'
      and o.owner_id = v_actor::text and o.name in (v_object || '.pdf',v_object || '.dwg') for share
  ) files;
  if v_uploads <> 2 then return jsonb_build_object('result','missing_files'); end if;

  insert into public.workmemo_quote_item_drawings(id,workspace_owner,quote_id,location_id,item_id,item_label,
    revision,pdf_name,dwg_name,pdf_path,dwg_path,uploaded_by)
  values (p_id,v_owner,p_quote_id,p_location_id,p_item_id,
    coalesce(nullif(btrim(v_item->>'name'),''), case v_item->>'kind' when 'air_shower' then '에어샤워기'
      when 'hepa_box' then '해파박스' when 'bfu' then 'BFU' when 'pass_box' then '패스박스' else '기타 품목' end),
    coalesce(v_previous.revision,0)+1,v_pdf_name,v_dwg_name,v_object || '.pdf',v_object || '.dwg',v_actor)
  returning * into v_existing;
  select r.display_name into v_name from public.workmemo_company_roles r where r.member_id = v_actor;
  insert into public.workmemo_quote_drawing_events(id,workspace_owner,drawing_id,action,note,actor_id,actor_name,actor_role,recorded_at)
  values(p_id,v_owner,p_id,'uploaded','',v_actor,coalesce(v_name,'관리자'),v_role,v_existing.uploaded_at);
  return jsonb_build_object('result','saved','revision',v_existing.revision);
end
$$;

create function pnd_quotes_private.decide_quote_drawing(
  p_event_id uuid, p_drawing_id uuid, p_rev uuid, p_action text, p_note text
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_role text := public.workmemo_company_role();
  v_owner uuid := pnd_factory_private.workspace_owner();
  v_drawing public.workmemo_quote_item_drawings%rowtype;
  v_event public.workmemo_quote_drawing_events%rowtype;
  v_quote jsonb;
  v_note text := btrim(coalesce(p_note,''));
  v_name text;
begin
  if v_actor is null or coalesce(v_role,'') not in ('owner','office','representative') then
    raise insufficient_privilege using message = 'Quote access required';
  end if;
  if p_event_id is null or p_drawing_id is null or p_rev is null or p_action is null
     or p_action not in ('changes_requested','send_requested','sent') or char_length(v_note) > 2000
     or (p_action = 'changes_requested' and v_note = '') then
    return jsonb_build_object('result','invalid');
  end if;
  if v_role <> 'representative' and p_action <> 'sent' then
    raise insufficient_privilege using message = 'Representative role required';
  end if;

  select q.payload into v_quote from public.workmemo_quotes q
  join public.workmemo_quote_item_drawings d on d.quote_id = q.id
  where d.id = p_drawing_id and q.workspace_owner = v_owner and d.workspace_owner = v_owner for update of q;
  if not found then return jsonb_build_object('result','target_changed'); end if;
  select d.* into v_drawing from public.workmemo_quote_item_drawings d where d.id = p_drawing_id;

  select e.* into v_event from public.workmemo_quote_drawing_events e where e.id = p_event_id;
  if found then
    if v_event.drawing_id = p_drawing_id and v_event.actor_id = v_actor and v_event.action = p_action and v_event.note = v_note then
      return jsonb_build_object('result','saved');
    end if;
    return jsonb_build_object('result','conflict');
  end if;

  if not exists (
    select 1 from jsonb_array_elements(v_quote->'locations') as place(value)
    cross join lateral jsonb_array_elements(place.value->'items') as item(value)
    where place.value->>'id' = v_drawing.location_id::text and item.value->>'id' = v_drawing.item_id::text
  ) then return jsonb_build_object('result','target_changed'); end if;
  if v_drawing.rev is distinct from p_rev or exists (
    select 1 from public.workmemo_quote_item_drawings d where d.quote_id = v_drawing.quote_id
      and d.location_id = v_drawing.location_id and d.item_id = v_drawing.item_id and d.revision > v_drawing.revision
  ) then return jsonb_build_object('result','conflict'); end if;
  if v_drawing.status = 'sent' or (v_role <> 'representative' and v_drawing.status <> 'send_requested')
     or (v_drawing.status = 'send_requested' and p_action = 'send_requested') then
    return jsonb_build_object('result','invalid_transition');
  end if;

  select r.display_name into v_name from public.workmemo_company_roles r where r.member_id = v_actor;
  update public.workmemo_quote_item_drawings set status = p_action, rev = gen_random_uuid() where id = p_drawing_id;
  insert into public.workmemo_quote_drawing_events(id,workspace_owner,drawing_id,action,note,actor_id,actor_name,actor_role)
  values (p_event_id,v_owner,p_drawing_id,p_action,v_note,v_actor,coalesce(v_name,'관리자'),v_role);
  return jsonb_build_object('result','saved');
end
$$;

create function public.workmemo_register_quote_drawing(
  p_id uuid, p_quote_id uuid, p_location_id uuid, p_item_id uuid, p_previous_id uuid, p_pdf_name text, p_dwg_name text
)
returns jsonb language sql security invoker set search_path = ''
as $$ select pnd_quotes_private.register_quote_drawing(p_id,p_quote_id,p_location_id,p_item_id,p_previous_id,p_pdf_name,p_dwg_name) $$;

create function public.workmemo_decide_quote_drawing(
  p_event_id uuid, p_drawing_id uuid, p_rev uuid, p_action text, p_note text
)
returns jsonb language sql security invoker set search_path = ''
as $$ select pnd_quotes_private.decide_quote_drawing(p_event_id,p_drawing_id,p_rev,p_action,p_note) $$;

create function public.workmemo_quote_drawing_summary(q public.workmemo_quotes)
returns jsonb language sql stable security invoker set search_path = ''
as $$
  select coalesce(jsonb_object_agg(counts.status,counts.total),'{}'::jsonb) from (
    select latest.status,count(*) as total
    from jsonb_array_elements(q.payload->'locations') as place(value)
    cross join lateral jsonb_array_elements(place.value->'items') as item(value)
    cross join lateral (
      select d.status from public.workmemo_quote_item_drawings d where d.quote_id = q.id
        and d.location_id::text = place.value->>'id' and d.item_id::text = item.value->>'id'
      order by d.revision desc limit 1
    ) latest group by latest.status
  ) counts
$$;

revoke execute on function pnd_quotes_private.register_quote_drawing(uuid,uuid,uuid,uuid,uuid,text,text),
  public.workmemo_register_quote_drawing(uuid,uuid,uuid,uuid,uuid,text,text),
  pnd_quotes_private.decide_quote_drawing(uuid,uuid,uuid,text,text),
  public.workmemo_decide_quote_drawing(uuid,uuid,uuid,text,text),
  public.workmemo_quote_drawing_summary(public.workmemo_quotes) from public, anon, authenticated;
grant execute on function pnd_quotes_private.register_quote_drawing(uuid,uuid,uuid,uuid,uuid,text,text),
  public.workmemo_register_quote_drawing(uuid,uuid,uuid,uuid,uuid,text,text),
  pnd_quotes_private.decide_quote_drawing(uuid,uuid,uuid,text,text),
  public.workmemo_decide_quote_drawing(uuid,uuid,uuid,text,text),
  public.workmemo_quote_drawing_summary(public.workmemo_quotes) to authenticated;

notify pgrst, 'reload schema';
