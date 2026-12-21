-- WhatsApp inbox and replies from QuickDrop.
--
-- 1. device_credentials: a long-lived per-device sync token (stored only as a SHA-256 hash) and the
--    device's FCM push token. The Android notification listener uses the sync token to upload
--    captured previews and to claim reply requests while the app is closed, so capture no longer
--    stops when the 1-hour access token expires. No client role can read or write this table.
-- 2. whatsapp_conversations: one row per chat seen on the phone, with whether (and on which device)
--    a WhatsApp notification Reply action is currently available.
-- 3. whatsapp_reply_requests: replies typed in QuickDrop. The phone sends them through WhatsApp's
--    own notification Reply action (RemoteInput) and reports the result. Status never claims
--    delivery: the furthest state is 'sent_to_whatsapp'.
-- 4. user_preferences.whatsapp_capture_mode: 'all' chats (default) or only 'selected' ones.

-- ---------------------------------------------------------------------------
-- Device credentials (service role only)
-- ---------------------------------------------------------------------------
create table public.device_credentials (
  device_id        uuid primary key references public.devices (id) on delete cascade,
  user_id          uuid not null references auth.users (id) on delete cascade,
  sync_token_hash  text unique check (sync_token_hash is null or sync_token_hash ~ '^[0-9a-f]{64}$'),
  fcm_token        text check (fcm_token is null or char_length(fcm_token) <= 4096),
  updated_at       timestamptz not null default now()
);
alter table public.device_credentials enable row level security;
-- Deliberately no policies: only the service role (Edge Functions) can touch it.
revoke all on public.device_credentials from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Capture mode
-- ---------------------------------------------------------------------------
alter table public.user_preferences
  add column whatsapp_capture_mode text not null default 'all' check (whatsapp_capture_mode in ('all', 'selected'));

-- ---------------------------------------------------------------------------
-- Conversations
-- ---------------------------------------------------------------------------
create table public.whatsapp_conversations (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null references auth.users (id) on delete cascade,
  conversation_label  text not null check (char_length(conversation_label) between 1 and 200),
  is_group            boolean not null default false,
  last_message_at     timestamptz,
  last_sender         text check (last_sender is null or char_length(last_sender) <= 200),
  last_preview        text check (last_preview is null or char_length(last_preview) <= 2000),
  -- When a WhatsApp notification Reply action was last available for this chat, and on which phone.
  reply_ready_at      timestamptz,
  reply_device_id     uuid references public.devices (id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (user_id, conversation_label)
);
create index wa_conversations_user_idx on public.whatsapp_conversations (user_id, last_message_at desc nulls last);
create trigger wa_conversations_touch before update on public.whatsapp_conversations
  for each row execute function public.qd_touch_updated_at();

alter table public.whatsapp_conversations enable row level security;
create policy wa_conversations_select on public.whatsapp_conversations for select to authenticated
  using (public.qd_is_owner(user_id));
create policy wa_conversations_delete on public.whatsapp_conversations for delete to authenticated
  using (public.qd_is_owner(user_id));
revoke all on public.whatsapp_conversations from anon;

-- ---------------------------------------------------------------------------
-- Reply requests
-- ---------------------------------------------------------------------------
create table public.whatsapp_reply_requests (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null references auth.users (id) on delete cascade,
  conversation_label  text not null check (char_length(conversation_label) between 1 and 200),
  message_text        text not null check (char_length(message_text) between 1 and 4000),
  -- Device that sends it: the phone holding the chat's Reply action.
  target_device_id    uuid references public.devices (id) on delete set null,
  -- Device the reply was typed on (for display only).
  source_device_id    uuid references public.devices (id) on delete set null,
  status              text not null default 'queued'
                        check (status in ('queued', 'sending', 'sent_to_whatsapp', 'failed')),
  error_code          text check (error_code is null or char_length(error_code) <= 64),
  attempts            integer not null default 0,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  sent_at             timestamptz
);
create index wa_replies_user_idx on public.whatsapp_reply_requests (user_id, created_at desc);
create index wa_replies_queue_idx on public.whatsapp_reply_requests (target_device_id, created_at) where status in ('queued', 'sending');
create trigger wa_replies_touch before update on public.whatsapp_reply_requests
  for each row execute function public.qd_touch_updated_at();

alter table public.whatsapp_reply_requests enable row level security;
create policy wa_replies_select on public.whatsapp_reply_requests for select to authenticated
  using (public.qd_is_owner(user_id));
create policy wa_replies_delete on public.whatsapp_reply_requests for delete to authenticated
  using (public.qd_is_owner(user_id));
revoke all on public.whatsapp_reply_requests from anon;

-- ---------------------------------------------------------------------------
-- Ingest captured previews from a phone (service role, called by wa-ingest)
-- p_events: [{notificationKey, conversationLabel, senderLabel, senderIdentity, messagePreview,
--             isGroup, sourceApp, ruleId, receivedAt (ms), capturedAt (ms), canReply}]
-- Returns the number of new events stored.
-- ---------------------------------------------------------------------------
create or replace function public.qd_wa_ingest(p_user uuid, p_device uuid, p_events jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  e jsonb;
  v_label text;
  v_received timestamptz;
  v_rule uuid;
  v_inserted integer := 0;
  v_rows integer;
begin
  if jsonb_typeof(p_events) <> 'array' then
    raise exception 'QD_BAD_EVENTS' using errcode = '22023';
  end if;
  if jsonb_array_length(p_events) > 200 then
    raise exception 'QD_TOO_MANY_EVENTS' using errcode = '22023';
  end if;

  for e in select * from jsonb_array_elements(p_events) loop
    v_label := left(btrim(coalesce(e ->> 'conversationLabel', '')), 200);
    if v_label = '' or coalesce(e ->> 'notificationKey', '') = '' then
      continue;
    end if;
    v_received := to_timestamp(coalesce((e ->> 'receivedAt')::bigint, 0) / 1000.0);
    v_rule := null;
    if coalesce(e ->> 'ruleId', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      select r.id into v_rule from public.whatsapp_sync_rules r
       where r.id = (e ->> 'ruleId')::uuid and r.user_id = p_user;
    end if;

    insert into public.whatsapp_notification_events
      (user_id, device_id, sync_rule_id, conversation_label, sender_label, sender_identity, message_preview,
       source_app, notification_key, received_at, captured_at)
    values
      (p_user, p_device, v_rule, v_label,
       left(coalesce(nullif(e ->> 'senderLabel', ''), v_label), 200),
       left(e ->> 'senderIdentity', 300),
       left(e ->> 'messagePreview', 4000),
       case when e ->> 'sourceApp' = 'com.whatsapp.w4b' then 'com.whatsapp.w4b' else 'com.whatsapp' end,
       left(e ->> 'notificationKey', 300),
       v_received,
       to_timestamp(coalesce((e ->> 'capturedAt')::bigint, 0) / 1000.0))
    on conflict (user_id, notification_key) do nothing;
    get diagnostics v_rows = row_count;
    v_inserted := v_inserted + v_rows;

    insert into public.whatsapp_conversations as c
      (user_id, conversation_label, is_group, last_message_at, last_sender, last_preview, reply_ready_at, reply_device_id)
    values
      (p_user, v_label, coalesce((e ->> 'isGroup')::boolean, false), v_received,
       left(coalesce(nullif(e ->> 'senderLabel', ''), v_label), 200),
       left(e ->> 'messagePreview', 2000),
       case when coalesce((e ->> 'canReply')::boolean, false) then now() end,
       case when coalesce((e ->> 'canReply')::boolean, false) then p_device end)
    on conflict (user_id, conversation_label) do update set
      is_group        = c.is_group or excluded.is_group,
      last_message_at = greatest(coalesce(c.last_message_at, excluded.last_message_at), excluded.last_message_at),
      last_sender     = case when c.last_message_at is null or excluded.last_message_at >= c.last_message_at
                             then excluded.last_sender else c.last_sender end,
      last_preview    = case when c.last_message_at is null or excluded.last_message_at >= c.last_message_at
                             then excluded.last_preview else c.last_preview end,
      reply_ready_at  = coalesce(excluded.reply_ready_at, c.reply_ready_at),
      reply_device_id = coalesce(excluded.reply_device_id, c.reply_device_id);
  end loop;

  update public.devices set last_active_at = now() where id = p_device and user_id = p_user;
  return v_inserted;
end;
$$;
revoke all on function public.qd_wa_ingest(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.qd_wa_ingest(uuid, uuid, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- A phone claims reply requests addressed to it (one by id, or every queued one when p_request is null).
-- Claimed rows move to 'sending'. A reply is never handed out twice: one left in 'sending' for over
-- 2 minutes (the phone lost contact mid-way) becomes 'failed' / NO_CONFIRMATION, because WhatsApp may
-- already have sent it and a retry could send it twice.
-- ---------------------------------------------------------------------------
create or replace function public.qd_claim_replies(p_user uuid, p_device uuid, p_request uuid default null)
returns setof public.whatsapp_reply_requests
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  update public.whatsapp_reply_requests r
     set status = 'failed', error_code = 'NO_CONFIRMATION'
   where r.user_id = p_user and r.target_device_id = p_device
     and r.status = 'sending' and r.updated_at < now() - interval '2 minutes';

  return query
  update public.whatsapp_reply_requests r
     set status = 'sending', attempts = r.attempts + 1, error_code = null
   where r.user_id = p_user
     and r.target_device_id = p_device
     and (p_request is null or r.id = p_request)
     and r.status = 'queued'
     and r.created_at > now() - interval '1 day'
  returning r.*;
end;
$$;
revoke all on function public.qd_claim_replies(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.qd_claim_replies(uuid, uuid, uuid) to service_role;

-- The phone reports the outcome of a claimed request.
create or replace function public.qd_finish_reply(p_user uuid, p_device uuid, p_request uuid, p_ok boolean, p_error text default null)
returns public.whatsapp_reply_requests
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v public.whatsapp_reply_requests;
begin
  update public.whatsapp_reply_requests r
     set status     = case when p_ok then 'sent_to_whatsapp' else 'failed' end,
         error_code = case when p_ok then null else left(coalesce(p_error, 'UNKNOWN'), 64) end,
         sent_at    = case when p_ok then now() else null end
   where r.id = p_request and r.user_id = p_user and r.target_device_id = p_device and r.status = 'sending'
  returning r.* into v;
  if not found then
    raise exception 'QD_NOT_FOUND' using errcode = 'P0002';
  end if;
  -- A reply that failed for lack of a live Reply action means the chat is no longer reply-ready.
  if not p_ok and p_error = 'NO_ACTIVE_NOTIFICATION' then
    update public.whatsapp_conversations c set reply_ready_at = null
     where c.user_id = p_user and c.conversation_label = v.conversation_label and c.reply_device_id = p_device;
  end if;
  return v;
end;
$$;
revoke all on function public.qd_finish_reply(uuid, uuid, uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.qd_finish_reply(uuid, uuid, uuid, boolean, text) to service_role;

-- When a device is revoked, its credentials go and its pending replies fail.
create or replace function public.qd_device_revoked_cleanup()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.revoked_at is not null and old.revoked_at is null then
    delete from public.device_credentials where device_id = new.id;
    update public.whatsapp_reply_requests
       set status = 'failed', error_code = 'DEVICE_REVOKED'
     where target_device_id = new.id and status in ('queued', 'sending');
    update public.whatsapp_conversations set reply_ready_at = null, reply_device_id = null
     where reply_device_id = new.id;
  end if;
  return new;
end;
$$;
create trigger devices_revoked_cleanup after update of revoked_at on public.devices
  for each row execute function public.qd_device_revoked_cleanup();

-- ---------------------------------------------------------------------------
-- Realtime
-- ---------------------------------------------------------------------------
alter publication supabase_realtime add table
  public.whatsapp_conversations,
  public.whatsapp_reply_requests;
