-- Apply only after staging review. This does not alter public.memo_v2.
begin;
create table public.workspace_v1 (
  owner uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  rev uuid not null default gen_random_uuid(),
  payload jsonb not null default '{"version":1,"nextId":1,"projects":[],"materials":[],"suppliers":[],"reviews":[],"events":[]}'::jsonb,
  constraint workspace_payload_object check (jsonb_typeof(payload) = 'object' and payload->>'version' = '1')
);
alter table public.workspace_v1 enable row level security;
revoke all on table public.workspace_v1 from public, anon, authenticated;
grant select, insert, update on table public.workspace_v1 to authenticated;
create policy workspace_read on public.workspace_v1 for select to authenticated
  using ((select auth.uid()) = owner);
create policy workspace_insert on public.workspace_v1 for insert to authenticated
  with check ((select auth.uid()) = owner);
create policy workspace_update on public.workspace_v1 for update to authenticated
  using ((select auth.uid()) = owner) with check ((select auth.uid()) = owner);
commit;
