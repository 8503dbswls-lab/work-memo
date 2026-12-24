-- Attach private drawing photos to the existing quote items and their snapshots.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('workmemo-quote-photos', 'workmemo-quote-photos', false, 50000000,
  array['image/jpeg','image/png','image/webp','image/avif','image/heic','image/heif']);

create function pnd_quotes_private.quote_photo_attached(p_path text)
returns boolean language sql stable security invoker set search_path = ''
as $$
  with target as (
    select case when split_part(p_path, '/', 1) ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      then split_part(p_path, '/', 1)::uuid end as quote_id
  )
  select exists (
    select 1 from target join public.workmemo_quotes q on q.id = target.quote_id
    where q.workspace_owner = (select pnd_factory_private.workspace_owner())
      and jsonb_path_exists(q.payload, '$.locations[*].items[*].reference_photos[*] ? (@.path == $path)',
        jsonb_build_object('path', p_path))
  ) or exists (
    select 1 from target join public.workmemo_quote_location_orders o on o.quote_id = target.quote_id
    where o.workspace_owner = (select pnd_factory_private.workspace_owner()) and o.status = 'confirmed'
      and jsonb_path_exists(o.snapshot, '$.location.items[*].reference_photos[*] ? (@.path == $path)',
        jsonb_build_object('path', p_path))
  )
$$;

revoke execute on function pnd_quotes_private.quote_photo_attached(text) from public, anon, authenticated;
grant execute on function pnd_quotes_private.quote_photo_attached(text) to authenticated;

create policy workmemo_quote_photos_read on storage.objects for select to authenticated
  using (bucket_id = 'workmemo-quote-photos'
    and (select public.workmemo_company_role()) in ('owner','office','representative')
    and (owner_id = (select auth.uid())::text or pnd_quotes_private.quote_photo_attached(name)));

create policy workmemo_quote_photos_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'workmemo-quote-photos'
    and (select public.workmemo_company_role()) in ('owner','office','representative')
    and owner_id = (select auth.uid())::text
    and name ~ '^([0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/){3}[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}[.](jpg|png|webp|avif|heic|heif)$');

create policy workmemo_quote_photos_remove_unused on storage.objects for delete to authenticated
  using (bucket_id = 'workmemo-quote-photos'
    and (select public.workmemo_company_role()) in ('owner','office','representative')
    and owner_id = (select auth.uid())::text
    and not pnd_quotes_private.quote_photo_attached(name));

create function pnd_quotes_private.check_quote_photos()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_place jsonb;
  v_item jsonb;
  v_photo jsonb;
  v_path text;
  v_prefix text;
  v_seen text[];
begin
  for v_place in select value from jsonb_array_elements(new.payload->'locations') loop
    for v_item in select value from jsonb_array_elements(v_place->'items') loop
      if not (v_item ? 'reference_photos') then continue; end if;
      if jsonb_typeof(v_item->'reference_photos') is distinct from 'array' then
        raise check_violation using message = 'Invalid quote photo attachments';
      end if;
      v_seen := array[]::text[];
      v_prefix := new.id::text || '/' || (v_place->>'id') || '/' || (v_item->>'id') || '/';
      for v_photo in select value from jsonb_array_elements(v_item->'reference_photos') loop
        v_path := v_photo->>'path';
        if jsonb_typeof(v_photo->'path') is distinct from 'string' or left(v_path, length(v_prefix)) <> v_prefix
           or substr(v_path, length(v_prefix)+1) !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}[.](jpg|png|webp|avif|heic|heif)$'
           or v_path = any(v_seen) or jsonb_typeof(v_photo->'name') is distinct from 'string'
           or char_length(btrim(v_photo->>'name')) not between 1 and 180 or (v_photo->>'name') ~ '[[:cntrl:]]' then
          raise check_violation using message = 'Invalid quote photo attachment';
        end if;
        v_seen := array_append(v_seen, v_path);
        if not pnd_quotes_private.quote_photo_attached(v_path) then
          perform 1 from storage.objects o
          where o.bucket_id = 'workmemo-quote-photos' and o.name = v_path and o.owner_id = auth.uid()::text
          for share;
          if not found then raise check_violation using message = 'Quote photo must be uploaded before saving'; end if;
        end if;
      end loop;
    end loop;
  end loop;
  return new;
end
$$;

revoke execute on function pnd_quotes_private.check_quote_photos() from public, anon, authenticated;
create trigger workmemo_validate_quote_photos before insert or update of payload on public.workmemo_quotes
  for each row execute function pnd_quotes_private.check_quote_photos();
