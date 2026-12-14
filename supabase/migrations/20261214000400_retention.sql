-- Configurable retention for captured WhatsApp notification previews.
-- Applies only to notification previews (which the user opted into with a retention period),
-- never to user files or transfers.

create or replace function public.qd_purge_expired_whatsapp_events()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_days integer;
  v_count integer;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  select whatsapp_retention_days into v_days from public.user_preferences where user_id = v_user;
  v_days := coalesce(v_days, 30);
  delete from public.whatsapp_notification_events
   where user_id = v_user and received_at < now() - make_interval(days => v_days);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.qd_purge_expired_whatsapp_events() from public, anon;
grant execute on function public.qd_purge_expired_whatsapp_events() to authenticated;

-- Lock down helper functions that should not be callable over the API.
revoke all on function public.qd_is_owner(uuid) from anon;
revoke all on function public.qd_allowed_mime(text) from anon;

-- Which of the given paths still exist as Storage objects for this user (used by cleanup-files).
create or replace function public.qd_existing_objects(p_user uuid, p_paths text[])
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select o.name from storage.objects o
  where o.bucket_id = 'quickdrop-files'
    and (storage.foldername(o.name))[1] = p_user::text
    and o.name = any (p_paths);
$$;
revoke all on function public.qd_existing_objects(uuid, text[]) from public, anon, authenticated;
grant execute on function public.qd_existing_objects(uuid, text[]) to service_role;

-- Orphaned objects (uploaded but never committed) so the Storage Manager can offer to clean them.
create or replace function public.qd_orphan_objects(p_user uuid)
returns table (name text, size_bytes bigint, created_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select o.name, coalesce((o.metadata ->> 'size')::bigint, 0), o.created_at
  from storage.objects o
  where o.bucket_id = 'quickdrop-files'
    and (storage.foldername(o.name))[1] = p_user::text
    and not exists (select 1 from public.transfers t where t.user_id = p_user and t.storage_path = o.name and t.status = 'completed')
    and not exists (select 1 from public.upload_reservations r where r.user_id = p_user and r.storage_path = o.name
                    and r.status = 'reserved' and r.expires_at > now());
$$;
revoke all on function public.qd_orphan_objects(uuid) from public, anon, authenticated;
grant execute on function public.qd_orphan_objects(uuid) to service_role;
