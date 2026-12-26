create table public.workmemo_quote_standard_models (
  workspace_owner uuid not null,
  code text not null check (code ~ '^[A-Z0-9][A-Z0-9-]{0,39}$'),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  kind text not null check (kind in ('air_shower','hepa_box','bfu','pass_box','other')),
  detail jsonb not null check (jsonb_typeof(detail) = 'object' and octet_length(detail::text) <= 4000),
  spec text not null default '' check (char_length(spec) <= 1000),
  primary key (workspace_owner,code)
);

alter table public.workmemo_quote_standard_models enable row level security;
revoke all on public.workmemo_quote_standard_models from public, anon, authenticated;
grant select on public.workmemo_quote_standard_models to authenticated;

create policy quote_standard_models_company_read on public.workmemo_quote_standard_models
  for select to authenticated
  using (workspace_owner = (select pnd_factory_private.workspace_owner())
    and (select public.workmemo_company_role()) in ('owner','office','representative'));
