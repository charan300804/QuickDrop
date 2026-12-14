-- Private storage bucket, storage policies and server-side quota protection.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'quickdrop-files',
  'quickdrop-files',
  false,
  52428800, -- 50 MB hard ceiling at the bucket level (per-user limit is in storage_settings)
  array[
    'application/pdf',
    'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic',
    'text/plain', 'text/csv', 'text/markdown', 'application/json',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/zip', 'application/x-zip-compressed',
    'audio/mpeg', 'video/mp4'
  ]
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Allowed MIME types for app-level validation (kept in one place for the Edge Functions).
create or replace function public.qd_allowed_mime(m text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select m = any (array[
    'application/pdf',
    'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic',
    'text/plain', 'text/csv', 'text/markdown', 'application/json',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/zip', 'application/x-zip-compressed',
    'audio/mpeg', 'video/mp4'
  ]);
$$;

-- ---------------------------------------------------------------------------
-- Storage policies: user-specific folders  <user_id>/<transfer_id>/<file_name>
-- Uploads additionally require an active quota reservation for the exact path,
-- which only the upload-authorize Edge Function can create. That makes the quota
-- server-enforced even if a client ignores the UI.
-- ---------------------------------------------------------------------------
create policy qd_objects_select on storage.objects for select to authenticated
  using (
    bucket_id = 'quickdrop-files'
    and (storage.foldername(name))[1] = auth.uid()::text
    and not public.qd_session_revoked()
  );

create policy qd_objects_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'quickdrop-files'
    and (storage.foldername(name))[1] = auth.uid()::text
    and not public.qd_session_revoked()
    and exists (
      select 1 from public.upload_reservations r
      where r.user_id = auth.uid()
        and r.storage_path = storage.objects.name
        and r.status = 'reserved'
        and r.expires_at > now()
    )
  );

create policy qd_objects_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'quickdrop-files'
    and (storage.foldername(name))[1] = auth.uid()::text
    and not public.qd_session_revoked()
  );
-- No UPDATE policy: objects are immutable (no overwrite / upsert).

-- ---------------------------------------------------------------------------
-- Authoritative usage, computed from actual Storage object metadata.
-- ---------------------------------------------------------------------------
create or replace function public.qd_storage_usage(p_user uuid)
returns table (
  used_bytes bigint,
  object_count integer,
  reserved_bytes bigint,
  largest_bytes bigint,
  orphan_count integer,
  orphan_bytes bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  with objs as (
    select o.name, coalesce((o.metadata ->> 'size')::bigint, 0) as size
    from storage.objects o
    where o.bucket_id = 'quickdrop-files'
      and (storage.foldername(o.name))[1] = p_user::text
  ),
  orphans as (
    select objs.* from objs
    where not exists (
      select 1 from public.transfers t
      where t.user_id = p_user and t.storage_path = objs.name and t.status = 'completed'
    )
    and not exists (
      select 1 from public.upload_reservations r
      where r.user_id = p_user and r.storage_path = objs.name and r.status = 'reserved' and r.expires_at > now()
    )
  )
  select
    coalesce((select sum(size) from objs), 0)::bigint,
    (select count(*) from objs)::integer,
    coalesce((
      select sum(r.bytes) from public.upload_reservations r
      where r.user_id = p_user and r.status = 'reserved' and r.expires_at > now()
        and not exists (select 1 from objs where objs.name = r.storage_path)
    ), 0)::bigint,
    coalesce((select max(size) from objs), 0)::bigint,
    (select count(*) from orphans)::integer,
    coalesce((select sum(size) from orphans), 0)::bigint;
$$;
revoke all on function public.qd_storage_usage(uuid) from public, anon, authenticated;
grant execute on function public.qd_storage_usage(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Upload reservation (atomic per user via advisory lock)
-- ---------------------------------------------------------------------------
create or replace function public.qd_reserve_upload(
  p_user uuid,
  p_client_id uuid,
  p_device_id uuid,
  p_file_name text,
  p_bytes bigint,
  p_mime text,
  p_hash text,
  p_source text,
  p_ttl_seconds integer default 900
)
returns table (transfer_id uuid, storage_path text, reservation_id uuid, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.storage_settings;
  u record;
  v_transfer uuid;
  v_existing public.transfers;
  v_path text;
  v_res uuid;
  v_exp timestamptz := now() + make_interval(secs => p_ttl_seconds);
  v_name text;
begin
  if p_bytes is null or p_bytes <= 0 then
    raise exception 'QD_INVALID_SIZE' using errcode = '22023';
  end if;
  if not public.qd_allowed_mime(p_mime) then
    raise exception 'QD_MIME_NOT_ALLOWED' using errcode = '22023';
  end if;
  if p_hash is not null and p_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'QD_INVALID_HASH' using errcode = '22023';
  end if;

  -- Serialise reservations for this user so parallel uploads cannot overshoot the quota.
  perform pg_advisory_xact_lock(hashtextextended('qd_quota:' || p_user::text, 0));

  insert into public.storage_settings (user_id) values (p_user) on conflict do nothing;
  select * into s from public.storage_settings where user_id = p_user;

  if p_bytes > s.max_file_bytes then
    raise exception 'QD_FILE_TOO_LARGE' using errcode = '22023';
  end if;

  -- Idempotency: a retried request for the same client_id reuses the existing transfer.
  select * into v_existing from public.transfers where user_id = p_user and client_id = p_client_id;
  if found then
    if v_existing.status = 'completed' then
      raise exception 'QD_ALREADY_COMPLETED' using errcode = '23505';
    end if;
    update public.upload_reservations set status = 'released'
      where user_id = p_user and transfer_id = v_existing.id and status = 'reserved';
    v_transfer := v_existing.id;
    v_path := v_existing.storage_path;
  else
    v_transfer := gen_random_uuid();
    -- Keep the original filename but strip path separators and control characters.
    v_name := regexp_replace(p_file_name, '[\\/\x00-\x1f]', '_', 'g');
    v_name := left(v_name, 200);
    v_path := p_user::text || '/' || v_transfer::text || '/' || v_name;
  end if;

  select * into u from public.qd_storage_usage(p_user);
  if u.used_bytes + u.reserved_bytes + p_bytes > s.quota_bytes then
    raise exception 'QD_QUOTA_EXCEEDED' using errcode = '53100';
  end if;

  if v_existing.id is null then
    insert into public.transfers (id, user_id, client_id, device_id, content_type, source, file_name,
                                  storage_path, file_size_bytes, mime_type, content_hash, status, expires_at)
    values (v_transfer, p_user, p_client_id, p_device_id, 'file', coalesce(p_source, 'upload'), p_file_name,
            v_path, p_bytes, p_mime, p_hash, 'uploading',
            case when s.default_expiry_days is not null then now() + make_interval(days => s.default_expiry_days) end);
  else
    update public.transfers set status = 'uploading', file_size_bytes = p_bytes, mime_type = p_mime,
                                content_hash = p_hash
     where id = v_transfer;
  end if;

  insert into public.upload_reservations (user_id, transfer_id, storage_path, bytes, mime_type, expires_at)
  values (p_user, v_transfer, v_path, p_bytes, p_mime, v_exp)
  on conflict (storage_path) do update
    set status = 'reserved', bytes = excluded.bytes, mime_type = excluded.mime_type, expires_at = excluded.expires_at
  returning id into v_res;

  return query select v_transfer, v_path, v_res, v_exp;
end;
$$;
revoke all on function public.qd_reserve_upload(uuid, uuid, uuid, text, bigint, text, text, text, integer) from public, anon, authenticated;
grant execute on function public.qd_reserve_upload(uuid, uuid, uuid, text, bigint, text, text, text, integer) to service_role;

-- Commit an upload after verifying the object really exists in Storage.
create or replace function public.qd_commit_upload(p_user uuid, p_transfer uuid)
returns public.transfers
language plpgsql
security definer
set search_path = ''
as $$
declare
  t public.transfers;
  v_size bigint;
  v_mime text;
begin
  select * into t from public.transfers where id = p_transfer and user_id = p_user for update;
  if not found then
    raise exception 'QD_NOT_FOUND' using errcode = 'P0002';
  end if;
  if t.status = 'completed' then
    return t;
  end if;

  select (o.metadata ->> 'size')::bigint, o.metadata ->> 'mimetype'
    into v_size, v_mime
  from storage.objects o
  where o.bucket_id = 'quickdrop-files' and o.name = t.storage_path;

  if v_size is null then
    update public.transfers set status = 'failed' where id = t.id returning * into t;
    raise exception 'QD_OBJECT_MISSING' using errcode = 'P0002';
  end if;

  update public.upload_reservations set status = 'committed'
   where transfer_id = t.id and status = 'reserved';

  update public.transfers
     set status = 'completed', file_size_bytes = v_size, mime_type = coalesce(v_mime, t.mime_type)
   where id = t.id
  returning * into t;
  return t;
end;
$$;
revoke all on function public.qd_commit_upload(uuid, uuid) from public, anon, authenticated;
grant execute on function public.qd_commit_upload(uuid, uuid) to service_role;

-- Mark an upload as failed and release its reservation (client reported failure).
create or replace function public.qd_fail_upload(p_user uuid, p_transfer uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.upload_reservations set status = 'released'
   where transfer_id = p_transfer and user_id = p_user and status = 'reserved';
  update public.transfers set status = 'failed'
   where id = p_transfer and user_id = p_user and status <> 'completed';
$$;
revoke all on function public.qd_fail_upload(uuid, uuid) from public, anon, authenticated;
grant execute on function public.qd_fail_upload(uuid, uuid) to service_role;

-- Prevent orphaned objects: a file transfer row can only disappear once its object is gone.
create or replace function public.qd_guard_transfer_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.storage_path is not null and exists (
    select 1 from storage.objects o where o.bucket_id = 'quickdrop-files' and o.name = old.storage_path
  ) then
    raise exception 'QD_OBJECT_STILL_EXISTS: delete the storage object first';
  end if;
  return old;
end;
$$;
create trigger transfers_guard_delete before delete on public.transfers
  for each row execute function public.qd_guard_transfer_delete();
