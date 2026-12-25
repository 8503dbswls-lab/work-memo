-- Deliver new quote workflow events to the other role and track reads per user.
create table public.workmemo_quote_alerts (
  id bigint generated always as identity primary key,
  workspace_owner uuid not null,
  quote_id uuid not null references public.workmemo_quotes(id),
  location_id uuid,
  item_id uuid,
  request_id uuid,
  audience text not null check (audience in ('office','representative')),
  kind text not null,
  title text not null,
  detail text not null,
  actor_id uuid not null,
  actor_name text not null,
  recorded_at timestamptz not null default clock_timestamp()
);
create index workmemo_quote_alerts_inbox on public.workmemo_quote_alerts(workspace_owner,audience,id desc);
create index workmemo_quote_alerts_by_quote on public.workmemo_quote_alerts(quote_id,id desc);

create table public.workmemo_quote_alert_reads (
  alert_id bigint not null references public.workmemo_quote_alerts(id),
  user_id uuid not null,
  read_at timestamptz not null default clock_timestamp(),
  primary key (alert_id,user_id)
);
alter table public.workmemo_quote_alerts enable row level security;
alter table public.workmemo_quote_alert_reads enable row level security;
revoke all on public.workmemo_quote_alerts,public.workmemo_quote_alert_reads from public,anon,authenticated;
grant select on public.workmemo_quote_alerts,public.workmemo_quote_alert_reads to authenticated;
grant insert(alert_id,user_id) on public.workmemo_quote_alert_reads to authenticated;

create policy quote_alerts_recipient_read on public.workmemo_quote_alerts for select to authenticated
  using (workspace_owner = (select pnd_factory_private.workspace_owner()) and actor_id <> (select auth.uid())
    and audience = (select case public.workmemo_company_role() when 'owner' then 'office' when 'office' then 'office'
      when 'representative' then 'representative' end));
create policy quote_alert_receipts_self_read on public.workmemo_quote_alert_reads for select to authenticated
  using (user_id = (select auth.uid()) and (select public.workmemo_company_role()) in ('owner','office','representative'));
create policy quote_alert_receipts_self_insert on public.workmemo_quote_alert_reads for insert to authenticated
  with check (user_id = (select auth.uid()) and exists (
    select 1 from public.workmemo_quote_alerts a where a.id = alert_id
  ));

create function public.workmemo_quote_alert_state()
returns jsonb language sql stable security invoker set search_path = ''
as $$
  select jsonb_build_object('total',coalesce(sum(unread.total),0),
    'quotes',coalesce(jsonb_object_agg(unread.quote_id::text,unread.total),'{}'::jsonb))
  from (
    select a.quote_id,count(*) as total from public.workmemo_quote_alerts a
    where not exists (select 1 from public.workmemo_quote_alert_reads r
      where r.alert_id = a.id and r.user_id = (select auth.uid()))
    group by a.quote_id
  ) unread
$$;

create function public.workmemo_mark_quote_alert_read(p_alert_id bigint)
returns boolean language sql security invoker set search_path = ''
as $$
  with target as (select a.id from public.workmemo_quote_alerts a where a.id = p_alert_id), receipt as (
    insert into public.workmemo_quote_alert_reads(alert_id,user_id)
    select id,auth.uid() from target
    on conflict (alert_id,user_id) do nothing
  )
  select exists (select 1 from target)
$$;

create function pnd_quotes_private.emit_quote_alert(
  p_quote_id uuid,p_location_id uuid,p_item_id uuid,p_request_id uuid,p_audience text,
  p_kind text,p_title text,p_detail text,p_actor_id uuid,p_actor_name text default null
)
returns void language sql security invoker set search_path = ''
as $$
  insert into public.workmemo_quote_alerts(workspace_owner,quote_id,location_id,item_id,request_id,audience,
    kind,title,detail,actor_id,actor_name)
  select q.workspace_owner,q.id,p_location_id,p_item_id,p_request_id,p_audience,
    p_kind,p_title,left(coalesce(p_detail,''),800),p_actor_id,
    coalesce(nullif(p_actor_name,''),r.display_name,case p_audience when 'office' then '대표님' else '사무실' end)
  from public.workmemo_quotes q left join public.workmemo_company_roles r on r.member_id = p_actor_id
  where q.id = p_quote_id
$$;

create function pnd_quotes_private.quote_alert_due(p_place jsonb)
returns text language sql immutable security invoker set search_path = ''
as $$
  select case
    when coalesce(p_place->>'due','') <> '' then (p_place->>'due') ||
      case when p_place->>'due_planned' = 'true' then ' (예정)' else '' end
    when p_place#>>'{due_window,month}' ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
      and p_place#>>'{due_window,part}' in ('early','middle','late') then
      left(p_place#>>'{due_window,month}',4) || '년 ' || ltrim(right(p_place#>>'{due_window,month}',2),'0') || '월 ' ||
      case p_place#>>'{due_window,part}' when 'early' then '초' when 'middle' then '중순' else '말' end || ' (예정)'
    else '미정' end
$$;

create function pnd_quotes_private.quote_alert_after_checklist()
returns trigger language plpgsql security invoker set search_path = ''
as $$
declare
  v_role text := public.workmemo_company_role();
  v_audience text;
  v_change record;
  v_due_changed boolean := false;
begin
  if auth.uid() is null or coalesce(v_role,'') not in ('owner','office','representative') then return null; end if;
  v_audience := case when v_role = 'representative' then 'office' else 'representative' end;
  if tg_op = 'INSERT' then
    perform pnd_quotes_private.emit_quote_alert(new.id,null,null,null,v_audience,'quote_created','새 견적 접수',
      case when new.entry_source = 'paper' then '종이 체크리스트 대리 기록' else '' end,new.recorded_by,new.proxy_name);
    return null;
  end if;
  if (new.payload,new.company_name,new.company_id,new.received_at) is not distinct from
     (old.payload,old.company_name,old.company_id,old.received_at) then return null; end if;

  for v_change in
    select current_place.value as place, pnd_quotes_private.quote_alert_due(previous_place.value) as before_due,
      pnd_quotes_private.quote_alert_due(current_place.value) as after_due
    from jsonb_array_elements(new.payload->'locations') current_place(value)
    join jsonb_array_elements(old.payload->'locations') previous_place(value)
      on previous_place.value->>'id' = current_place.value->>'id'
  loop
    if v_change.before_due is not distinct from v_change.after_due then continue; end if;
    v_due_changed := true;
    perform pnd_quotes_private.emit_quote_alert(new.id,(v_change.place->>'id')::uuid,null,null,v_audience,
      'due_changed','견적 납기 변경',concat_ws(' · ',coalesce(nullif(v_change.place->>'site_name',''),
      case when v_change.place->>'delivery_scope' = 'overseas' then '해외·수출'
        else nullif(concat_ws(' ',nullif(v_change.place->>'province',''),nullif(v_change.place->>'city','')),'') end),
      v_change.before_due || ' → ' || v_change.after_due),new.updated_by);
  end loop;
  if not v_due_changed then
    perform pnd_quotes_private.emit_quote_alert(new.id,null,null,null,v_audience,'quote_changed','견적 체크리스트 변경','',new.updated_by);
  end if;
  return null;
end
$$;

create function pnd_quotes_private.quote_alert_after_order()
returns trigger language plpgsql security invoker set search_path = ''
as $$
declare
  v_title text := case new.action when 'confirm' then '발주 확정' when 'hold' then '발주 보류'
    when 'discard' then '발주 폐기' else '견적 검토로 되돌림' end;
begin
  perform pnd_quotes_private.emit_quote_alert(new.quote_id,new.location_id,null,null,'office','order_changed',v_title,
    concat_ws(' · ',nullif(new.location_label,''),nullif(new.note,'')),new.actor_id,new.actor_name);
  return null;
end
$$;

alter table public.workmemo_quote_requests add column response_text text not null default ''
  check (char_length(response_text) <= 3000);

create function pnd_quotes_private.quote_alert_after_request()
returns trigger language plpgsql security invoker set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform pnd_quotes_private.emit_quote_alert(new.quote_id,new.location_id,new.product_id,new.id,'representative',
      'request_added','새 보완 요청',concat_ws(' · ',new.target_label,new.field_name,new.request_text),new.requested_by,new.requester_name);
  elsif old.resolved_at is null and new.resolved_at is not null then
    perform pnd_quotes_private.emit_quote_alert(new.quote_id,new.location_id,new.product_id,new.id,'office',
      'request_answered',case when new.response_text <> '' then '보완 요청 회신' else '보완 요청 처리 완료' end,
      concat_ws(' · ',new.target_label,new.field_name,nullif(new.response_text,'')),new.resolved_by);
  end if;
  return null;
end
$$;

create function pnd_quotes_private.quote_alert_after_drawing_request()
returns trigger language plpgsql security invoker set search_path = ''
as $$
begin
  perform pnd_quotes_private.emit_quote_alert(new.quote_id,new.location_id,new.item_id,null,'office',
    'drawing_requested','새 검토도면 요청',concat_ws(' · ',new.item_label,
      case new.direction when 'match' then '원본 도면대로 그리기' else '피엔디 방식으로 바꿔 그리기' end,nullif(new.note,'')),
    new.requested_by,new.requested_by_name);
  return null;
end
$$;

create function pnd_quotes_private.quote_alert_after_drawing()
returns trigger language plpgsql security invoker set search_path = ''
as $$
declare
  v_drawing public.workmemo_quote_item_drawings%rowtype;
  v_audience text := case when new.actor_role = 'representative' then 'office' else 'representative' end;
  v_title text := case new.action when 'uploaded' then '견적도면 등록' when 'changes_requested' then '도면 보완지시'
    when 'send_requested' then '도면 메일 전송지시' else '견적도면 전송완료' end;
begin
  select d.* into strict v_drawing from public.workmemo_quote_item_drawings d where d.id = new.drawing_id;
  perform pnd_quotes_private.emit_quote_alert(v_drawing.quote_id,v_drawing.location_id,v_drawing.item_id,null,v_audience,
    'drawing_changed',v_title,concat_ws(' · ',v_drawing.item_label,
      'Rev ' || case when v_drawing.revision < 10 then '0' else '' end || v_drawing.revision::text,nullif(new.note,'')),
    new.actor_id,new.actor_name);
  return null;
end
$$;

create function pnd_quotes_private.reply_to_quote_request(p_id uuid,p_response_text text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_reply text := btrim(coalesce(p_response_text,''));
begin
  if auth.uid() is null or public.workmemo_company_role() is distinct from 'representative' then
    raise insufficient_privilege using message = 'Representative role required';
  end if;
  if char_length(v_reply) > 3000 then return jsonb_build_object('result','invalid'); end if;
  update public.workmemo_quote_requests set resolved_at = clock_timestamp(),resolved_by = auth.uid(),response_text = v_reply
  where id = p_id and workspace_owner = pnd_factory_private.workspace_owner() and resolved_at is null;
  return jsonb_build_object('result',case when found then 'saved' else 'unchanged' end);
end
$$;

create or replace function pnd_quotes_private.resolve_request(p_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select pnd_quotes_private.reply_to_quote_request(p_id,'') $$;

create function public.workmemo_reply_to_quote_request(p_id uuid,p_response_text text)
returns jsonb language sql security invoker set search_path = ''
as $$ select pnd_quotes_private.reply_to_quote_request(p_id,p_response_text) $$;

revoke execute on function pnd_quotes_private.emit_quote_alert(uuid,uuid,uuid,uuid,text,text,text,text,uuid,text),
  pnd_quotes_private.quote_alert_due(jsonb),pnd_quotes_private.quote_alert_after_checklist(),
  pnd_quotes_private.quote_alert_after_order(),pnd_quotes_private.quote_alert_after_request(),
  pnd_quotes_private.quote_alert_after_drawing_request(),pnd_quotes_private.quote_alert_after_drawing(),
  pnd_quotes_private.reply_to_quote_request(uuid,text),public.workmemo_reply_to_quote_request(uuid,text),
  public.workmemo_quote_alert_state(),public.workmemo_mark_quote_alert_read(bigint) from public,anon,authenticated;
grant execute on function pnd_quotes_private.reply_to_quote_request(uuid,text),public.workmemo_reply_to_quote_request(uuid,text),
  public.workmemo_quote_alert_state(),public.workmemo_mark_quote_alert_read(bigint) to authenticated;

create trigger workmemo_quote_alert_checklist after insert or update of payload,company_name,company_id,received_at
  on public.workmemo_quotes for each row execute function pnd_quotes_private.quote_alert_after_checklist();
create trigger workmemo_quote_alert_order after insert on public.workmemo_quote_order_events
  for each row execute function pnd_quotes_private.quote_alert_after_order();
create trigger workmemo_quote_alert_request after insert or update of resolved_at on public.workmemo_quote_requests
  for each row execute function pnd_quotes_private.quote_alert_after_request();
create trigger workmemo_quote_alert_drawing_request after insert on public.workmemo_quote_drawing_requests
  for each row execute function pnd_quotes_private.quote_alert_after_drawing_request();
create trigger workmemo_quote_alert_drawing_event after insert on public.workmemo_quote_drawing_events
  for each row execute function pnd_quotes_private.quote_alert_after_drawing();

notify pgrst, 'reload schema';
