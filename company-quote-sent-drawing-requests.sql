-- Show a representative their outgoing requests alongside received alerts.
create policy quote_alerts_own_sent_drawing_requests on public.workmemo_quote_alerts for select to authenticated
  using (workspace_owner = (select pnd_factory_private.workspace_owner())
    and (select public.workmemo_company_role()) = 'representative'
    and actor_id = (select auth.uid()) and audience = 'office' and kind = 'drawing_requested');

alter policy quote_alert_receipts_self_insert on public.workmemo_quote_alert_reads
  with check (user_id = (select auth.uid()) and exists (
    select 1 from public.workmemo_quote_alerts a where a.id = alert_id and a.actor_id <> (select auth.uid())
  ));

create or replace function public.workmemo_quote_alert_state()
returns jsonb language sql stable security invoker set search_path = ''
as $$
  select jsonb_build_object('total',coalesce(sum(unread.total),0),
    'quotes',coalesce(jsonb_object_agg(unread.quote_id::text,unread.total),'{}'::jsonb))
  from (
    select a.quote_id,count(*) as total from public.workmemo_quote_alerts a
    where a.actor_id <> (select auth.uid()) and not exists (
      select 1 from public.workmemo_quote_alert_reads r where r.alert_id = a.id and r.user_id = (select auth.uid())
    )
    group by a.quote_id
  ) unread
$$;

create or replace function public.workmemo_mark_quote_alert_read(p_alert_id bigint)
returns boolean language sql security invoker set search_path = ''
as $$
  with target as (
    select a.id from public.workmemo_quote_alerts a where a.id = p_alert_id and a.actor_id <> (select auth.uid())
  ), receipt as (
    insert into public.workmemo_quote_alert_reads(alert_id,user_id)
    select id,auth.uid() from target
    on conflict (alert_id,user_id) do nothing
  )
  select exists (select 1 from target)
$$;

notify pgrst, 'reload schema';
