-- Close the quota bypass left by 20261222000100: an attacker who never commits could open many
-- 1-byte reservations and upload a 50 MB file to each. Limit open reservations per user to 4.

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
#variable_conflict use_column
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
    update public.upload_reservations ur set status = 'released'
      where ur.user_id = p_user and ur.transfer_id = v_existing.id and ur.status = 'reserved';
    v_transfer := v_existing.id;
    v_path := v_existing.storage_path;
  else
    v_transfer := gen_random_uuid();
    -- Keep the original filename but strip path separators and control characters.
    v_name := regexp_replace(p_file_name, '[\\/\x00-\x1f]', '_', 'g');
    v_name := left(v_name, 200);
    v_path := p_user::text || '/' || v_transfer::text || '/' || v_name;
  end if;

  -- Cap open reservations. Usage only counts a file once it exists, and the storage rules cannot see a
  -- file's size, so each open reservation can still receive up to the bucket's 50 MB limit. The app
  -- uploads at most 2 files at a time; 4 open reservations bound any overshoot to 4 files.
  if (select count(*) from public.upload_reservations ur
       where ur.user_id = p_user and ur.status = 'reserved' and ur.expires_at > now()) >= 4 then
    raise exception 'QD_TOO_MANY_UPLOADS' using errcode = '53400';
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
  on conflict on constraint upload_reservations_storage_path_key do update
    set status = 'reserved', bytes = excluded.bytes, mime_type = excluded.mime_type, expires_at = excluded.expires_at
  returning id into v_res;

  return query select v_transfer, v_path, v_res, v_exp;
end;
$$;
revoke all on function public.qd_reserve_upload(uuid, uuid, uuid, text, bigint, text, text, text, integer) from public, anon, authenticated;
grant execute on function public.qd_reserve_upload(uuid, uuid, uuid, text, bigint, text, text, text, integer) to service_role;
