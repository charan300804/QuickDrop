-- Device registration, QR pairing and revocation.

-- Register (or re-activate after a fresh sign-in) the calling device and bind it to the current session.
-- Called by the client right after sign-in and on every app start.
create or replace function public.qd_register_device(
  p_installation_id text,
  p_device_name text,
  p_platform text,
  p_device_type text,
  p_app_version text default null,
  p_paired_via text default 'login'
)
returns public.devices
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_session uuid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
  d public.devices;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if v_session is null then
    raise exception 'session id missing from token' using errcode = '42501';
  end if;
  -- A session that belongs to a revoked device can never re-activate it; a *new* sign-in can.
  if exists (select 1 from public.devices x where x.user_id = v_user and x.session_id = v_session and x.revoked_at is not null) then
    raise exception 'QD_DEVICE_REVOKED' using errcode = '42501';
  end if;

  insert into public.devices (user_id, installation_id, device_name, platform, device_type, app_version, session_id, paired_via)
  values (v_user, p_installation_id, p_device_name, p_platform, p_device_type, p_app_version, v_session,
          case when p_paired_via in ('login', 'qr') then p_paired_via else 'login' end)
  on conflict (user_id, installation_id) do update
     set device_name    = excluded.device_name,
         platform       = excluded.platform,
         device_type    = excluded.device_type,
         app_version    = excluded.app_version,
         session_id     = excluded.session_id,
         last_active_at = now(),
         paired_at      = case when public.devices.revoked_at is not null then now() else public.devices.paired_at end,
         paired_via     = case when public.devices.revoked_at is not null then excluded.paired_via else public.devices.paired_via end,
         revoked_at     = null
  returning * into d;
  return d;
end;
$$;
revoke all on function public.qd_register_device(text, text, text, text, text, text) from public, anon;
grant execute on function public.qd_register_device(text, text, text, text, text, text) to authenticated;

-- Heartbeat
create or replace function public.qd_touch_device(p_device uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.devices set last_active_at = now()
   where id = p_device and user_id = auth.uid() and revoked_at is null
     and session_id::text = coalesce(auth.jwt() ->> 'session_id', '');
$$;
revoke all on function public.qd_touch_device(uuid) from public, anon;
grant execute on function public.qd_touch_device(uuid) to authenticated;

-- Revoke a device: mark it revoked and delete its auth session (refresh token can no longer be used).
-- The RLS helper qd_session_revoked() blocks its still-valid access token immediately.
create or replace function public.qd_revoke_device(p_user uuid, p_device uuid)
returns public.devices
language plpgsql
security definer
set search_path = ''
as $$
declare
  d public.devices;
begin
  update public.devices set revoked_at = coalesce(revoked_at, now())
   where id = p_device and user_id = p_user
  returning * into d;
  if not found then
    raise exception 'QD_NOT_FOUND' using errcode = 'P0002';
  end if;
  if d.session_id is not null then
    delete from auth.sessions where id = d.session_id and user_id = p_user;
  end if;
  return d;
end;
$$;
revoke all on function public.qd_revoke_device(uuid, uuid) from public, anon, authenticated;
grant execute on function public.qd_revoke_device(uuid, uuid) to service_role;

-- Pairing: create a session from a SHA-256 hash of a random token (plaintext never stored).
create or replace function public.qd_create_pairing(p_user uuid, p_device uuid, p_token_hash text, p_ttl_seconds integer default 120)
returns public.device_pairing_sessions
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.device_pairing_sessions;
begin
  -- Only one live QR per user at a time; invalidate older unconsumed ones.
  update public.device_pairing_sessions set expires_at = least(expires_at, now())
   where user_id = p_user and consumed_at is null and expires_at > now();
  insert into public.device_pairing_sessions (user_id, token_hash, created_by_device_id, expires_at)
  values (p_user, p_token_hash, p_device, now() + make_interval(secs => p_ttl_seconds))
  returning * into s;
  return s;
end;
$$;
revoke all on function public.qd_create_pairing(uuid, uuid, text, integer) from public, anon, authenticated;
grant execute on function public.qd_create_pairing(uuid, uuid, text, integer) to service_role;

-- Pairing: atomically consume a token. Returns nothing if expired, already used or unknown.
create or replace function public.qd_consume_pairing(p_token_hash text)
returns public.device_pairing_sessions
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.device_pairing_sessions;
begin
  update public.device_pairing_sessions
     set consumed_at = now()
   where token_hash = p_token_hash
     and consumed_at is null
     and expires_at > now()
  returning * into s;
  return s; -- null record when not consumable
end;
$$;
revoke all on function public.qd_consume_pairing(text) from public, anon, authenticated;
grant execute on function public.qd_consume_pairing(text) to service_role;

create or replace function public.qd_mark_pairing_device(p_session uuid, p_device uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.device_pairing_sessions set consumed_by_device_id = p_device where id = p_session;
  update public.devices set paired_via = 'qr', paired_at = now() where id = p_device;
$$;
revoke all on function public.qd_mark_pairing_device(uuid, uuid) from public, anon;
revoke all on function public.qd_mark_pairing_device(uuid, uuid) from authenticated;
grant execute on function public.qd_mark_pairing_device(uuid, uuid) to service_role;
