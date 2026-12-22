-- Security hardening from the December 2026 security test.
--  1. Devices: apps may only rename a device. Registration, heartbeats and session binding go
--     through the security-definer functions, so a stolen device cannot rewrite its session_id
--     ahead of being revoked.
--  2. Storage limits: users can still adjust their quota and per-file limit, but never above the
--     server ceilings kept in qd_server_limits (service-only).
--  3. Upload commit: an object larger than the size that was reserved is rejected, so the quota
--     check made at reservation time cannot be bypassed by uploading more than declared.

-- ---------------------------------------------------------------------------
-- 1. Devices
-- ---------------------------------------------------------------------------
drop policy if exists devices_insert on public.devices;
revoke insert, update, delete on public.devices from anon, authenticated;
grant update (device_name) on public.devices to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Server ceilings for per-user storage settings
-- ---------------------------------------------------------------------------
create table if not exists public.qd_server_limits (
  id              boolean primary key default true check (id),
  -- Supabase Free plan: 1 GB storage for the whole project, 50 MB bucket file limit.
  max_quota_bytes bigint not null default 1073741824 check (max_quota_bytes > 0),
  max_file_bytes  bigint not null default 52428800 check (max_file_bytes > 0)
);
insert into public.qd_server_limits (id) values (true) on conflict do nothing;
alter table public.qd_server_limits enable row level security;
revoke all on public.qd_server_limits from anon, authenticated;

create or replace function public.qd_guard_storage_settings()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  l public.qd_server_limits;
begin
  select * into l from public.qd_server_limits where id;
  if not found then
    return new;
  end if;
  if new.quota_bytes > l.max_quota_bytes
     and (tg_op = 'INSERT' or new.quota_bytes is distinct from old.quota_bytes) then
    raise exception 'QD_LIMIT_ABOVE_CEILING: the storage quota can be at most %', pg_catalog.pg_size_pretty(l.max_quota_bytes)
      using errcode = '22023';
  end if;
  if new.max_file_bytes > l.max_file_bytes
     and (tg_op = 'INSERT' or new.max_file_bytes is distinct from old.max_file_bytes) then
    raise exception 'QD_LIMIT_ABOVE_CEILING: the maximum file size can be at most %', pg_catalog.pg_size_pretty(l.max_file_bytes)
      using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function public.qd_guard_storage_settings() from public, anon, authenticated;

drop trigger if exists storage_settings_guard on public.storage_settings;
create trigger storage_settings_guard before insert or update on public.storage_settings
  for each row execute function public.qd_guard_storage_settings();

-- Bring any existing rows within the ceilings (only lowers values; never raises them).
update public.storage_settings s
   set quota_bytes = least(s.quota_bytes, l.max_quota_bytes),
       max_file_bytes = least(s.max_file_bytes, l.max_file_bytes)
  from public.qd_server_limits l
 where s.quota_bytes > l.max_quota_bytes or s.max_file_bytes > l.max_file_bytes;

-- ---------------------------------------------------------------------------
-- 3. Upload commit checks the real object size against the reservation
-- ---------------------------------------------------------------------------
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
    raise exception 'QD_OBJECT_MISSING' using errcode = 'P0002';
  end if;

  -- file_size_bytes holds the size declared at reservation time (clients cannot change it),
  -- and the quota was checked against that size. A bigger object is rejected; the Edge
  -- Function then removes it through the Storage API and marks the upload failed.
  if t.file_size_bytes is null or v_size > t.file_size_bytes then
    raise exception 'QD_SIZE_MISMATCH' using errcode = '22023';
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
