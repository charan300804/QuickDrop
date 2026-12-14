-- QuickDrop core schema
-- Every table is owned by a single auth user (user_id) and protected by Row Level Security.

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function public.qd_touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- devices
-- ---------------------------------------------------------------------------
create table public.devices (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null default auth.uid() references auth.users (id) on delete cascade,
  installation_id  text not null check (char_length(installation_id) between 8 and 128),
  device_name      text not null check (char_length(device_name) between 1 and 80),
  platform         text not null check (platform in ('android', 'ios', 'windows', 'macos', 'linux', 'web')),
  device_type      text not null check (device_type in ('phone', 'tablet', 'desktop', 'browser')),
  app_version      text,
  -- auth.sessions.id of the session this device is currently signed in with (from the JWT session_id claim)
  session_id       uuid,
  last_active_at   timestamptz not null default now(),
  paired_at        timestamptz not null default now(),
  paired_via       text not null default 'login' check (paired_via in ('login', 'qr')),
  revoked_at       timestamptz,
  created_at       timestamptz not null default now(),
  unique (user_id, installation_id)
);
create index devices_user_idx on public.devices (user_id);
create index devices_session_idx on public.devices (session_id) where session_id is not null;

-- True when the JWT making the request belongs to a device that was revoked.
-- Used in every RLS policy so an unlinked device loses access immediately,
-- even while its (short-lived) access token has not yet expired.
create or replace function public.qd_session_revoked()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.devices d
    where d.user_id = auth.uid()
      and d.revoked_at is not null
      and d.session_id is not null
      and d.session_id::text = coalesce(auth.jwt() ->> 'session_id', '')
  );
$$;
revoke all on function public.qd_session_revoked() from public;
grant execute on function public.qd_session_revoked() to authenticated;

-- Owner check used by all policies.
create or replace function public.qd_is_owner(owner uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select auth.uid() is not null and owner = auth.uid() and not public.qd_session_revoked();
$$;

-- ---------------------------------------------------------------------------
-- transfers
-- ---------------------------------------------------------------------------
create table public.transfers (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- Client generated idempotency key so offline outbox retries never create duplicates.
  client_id        uuid not null,
  device_id        uuid references public.devices (id) on delete set null,
  content_type     text not null check (content_type in ('text', 'url', 'code', 'file')),
  source           text not null default 'composer'
                     check (source in ('composer', 'share', 'clipboard', 'upload', 'whatsapp', 'capture')),
  category         text check (category is null or char_length(category) <= 40),
  message_text     text check (message_text is null or char_length(message_text) <= 200000),
  file_name        text check (file_name is null or char_length(file_name) <= 255),
  storage_path     text unique,
  file_size_bytes  bigint check (file_size_bytes is null or file_size_bytes >= 0),
  mime_type        text,
  content_hash     text check (content_hash is null or content_hash ~ '^[0-9a-f]{64}$'),
  status           text not null default 'completed'
                     check (status in ('pending', 'uploading', 'completed', 'failed')),
  pinned           boolean not null default false,
  tags             text[] not null default '{}',
  folder           text check (folder is null or char_length(folder) <= 60),
  remind_at        timestamptz,
  expires_at       timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (user_id, client_id),
  constraint transfers_file_fields check (
    (content_type = 'file' and file_name is not null and mime_type is not null)
    or (content_type <> 'file' and message_text is not null)
  )
);
create index transfers_user_created_idx on public.transfers (user_id, created_at desc);
create index transfers_user_size_idx on public.transfers (user_id, file_size_bytes desc) where content_type = 'file';
create index transfers_user_hash_idx on public.transfers (user_id, content_hash) where content_hash is not null;
create index transfers_search_idx on public.transfers
  using gin (to_tsvector('simple', coalesce(message_text, '') || ' ' || coalesce(file_name, '')));

create trigger transfers_touch before update on public.transfers
  for each row execute function public.qd_touch_updated_at();

-- File rows are created by the upload-authorize Edge Function (with a quota reservation),
-- never directly by clients, so a client cannot fake a 'completed' file.
create or replace function public.qd_guard_transfer_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') = 'service_role' or current_user in ('postgres', 'supabase_admin') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.content_type = 'file' or new.storage_path is not null then
      raise exception 'file transfers must be created through the upload-authorize function';
    end if;
    new.status := 'completed';
  elsif tg_op = 'UPDATE' then
    -- Clients may only change organisational fields.
    if new.content_type is distinct from old.content_type
       or new.storage_path is distinct from old.storage_path
       or new.file_size_bytes is distinct from old.file_size_bytes
       or new.content_hash is distinct from old.content_hash
       or new.mime_type is distinct from old.mime_type
       or new.status is distinct from old.status
       or new.user_id is distinct from old.user_id
       or new.client_id is distinct from old.client_id then
      raise exception 'only organisational fields of a transfer can be changed by the client';
    end if;
  end if;
  return new;
end;
$$;
create trigger transfers_guard before insert or update on public.transfers
  for each row execute function public.qd_guard_transfer_write();

-- ---------------------------------------------------------------------------
-- device_pairing_sessions (only touched by Edge Functions; clients may read their own)
-- ---------------------------------------------------------------------------
create table public.device_pairing_sessions (
  id                     uuid primary key default gen_random_uuid(),
  user_id                uuid not null references auth.users (id) on delete cascade,
  token_hash             text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_by_device_id   uuid references public.devices (id) on delete set null,
  expires_at             timestamptz not null,
  consumed_at            timestamptz,
  consumed_by_device_id  uuid references public.devices (id) on delete set null,
  created_at             timestamptz not null default now()
);
create index pairing_user_idx on public.device_pairing_sessions (user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- WhatsApp sync rules & captured notification previews
-- ---------------------------------------------------------------------------
create table public.whatsapp_sync_rules (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- Conversation title exactly as shown in the WhatsApp notification (EXTRA_CONVERSATION_TITLE / EXTRA_TITLE)
  conversation_label  text not null check (char_length(conversation_label) between 1 and 200),
  is_group            boolean not null default false,
  -- Optional manual mapping of the observed conversation to a contact.
  display_name        text check (display_name is null or char_length(display_name) <= 120),
  phone_e164          text check (phone_e164 is null or phone_e164 ~ '^\+?[1-9][0-9]{6,14}$'),
  mode                text not null default 'include' check (mode in ('include', 'exclude')),
  enabled             boolean not null default true,
  last_captured_at    timestamptz,
  last_preview        text check (last_preview is null or char_length(last_preview) <= 2000),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (user_id, conversation_label)
);
create trigger wa_rules_touch before update on public.whatsapp_sync_rules
  for each row execute function public.qd_touch_updated_at();

create table public.whatsapp_notification_events (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null default auth.uid() references auth.users (id) on delete cascade,
  device_id         uuid references public.devices (id) on delete set null,
  sync_rule_id      uuid references public.whatsapp_sync_rules (id) on delete set null,
  conversation_label text not null check (char_length(conversation_label) <= 200),
  sender_label      text not null check (char_length(sender_label) <= 200),
  -- Whatever stable identity the notification exposed (Person key / uri). May be null; never assumed to be a phone number.
  sender_identity   text check (sender_identity is null or char_length(sender_identity) <= 300),
  message_preview   text check (message_preview is null or char_length(message_preview) <= 4000),
  source_app        text not null default 'com.whatsapp' check (source_app in ('com.whatsapp', 'com.whatsapp.w4b')),
  notification_key  text not null check (char_length(notification_key) <= 300),
  received_at       timestamptz not null,
  captured_at       timestamptz not null,
  created_at        timestamptz not null default now(),
  unique (user_id, notification_key)
);
create index wa_events_user_idx on public.whatsapp_notification_events (user_id, received_at desc);
create index wa_events_rule_idx on public.whatsapp_notification_events (sync_rule_id, received_at desc);

-- Keep rule "last captured" information current.
create or replace function public.qd_wa_event_touch_rule()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.sync_rule_id is not null then
    update public.whatsapp_sync_rules
       set last_captured_at = greatest(coalesce(last_captured_at, new.received_at), new.received_at),
           last_preview = case when last_captured_at is null or new.received_at >= last_captured_at
                               then left(new.message_preview, 2000) else last_preview end
     where id = new.sync_rule_id and user_id = new.user_id;
  end if;
  return new;
end;
$$;
create trigger wa_events_touch_rule after insert on public.whatsapp_notification_events
  for each row execute function public.qd_wa_event_touch_rule();

-- ---------------------------------------------------------------------------
-- Storage settings / snapshots / reservations
-- ---------------------------------------------------------------------------
create table public.storage_settings (
  user_id               uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  -- Defaults reflect the Supabase Free plan (1 GB storage, 50 MB per file). Adjustable, never hardcoded in logic.
  quota_bytes           bigint not null default 1073741824 check (quota_bytes > 0),
  max_file_bytes        bigint not null default 52428800 check (max_file_bytes > 0),
  warning_percent       smallint not null default 80 check (warning_percent between 1 and 99),
  critical_percent      smallint not null default 95 check (critical_percent between 1 and 100),
  clear_percent         smallint not null default 75 check (clear_percent between 1 and 99),
  default_expiry_days   integer check (default_expiry_days is null or default_expiry_days between 1 and 3650),
  notifications_enabled boolean not null default true,
  updated_at            timestamptz not null default now(),
  constraint storage_thresholds check (clear_percent < warning_percent and warning_percent < critical_percent)
);
create trigger storage_settings_touch before update on public.storage_settings
  for each row execute function public.qd_touch_updated_at();

create table public.storage_usage_snapshots (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  used_bytes    bigint not null,
  object_count  integer not null,
  quota_bytes   bigint not null,
  reason        text not null default 'refresh',
  taken_at      timestamptz not null default now()
);
create index storage_snapshots_user_idx on public.storage_usage_snapshots (user_id, taken_at desc);

create table public.upload_reservations (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  transfer_id   uuid not null references public.transfers (id) on delete cascade,
  storage_path  text not null unique,
  bytes         bigint not null check (bytes > 0),
  mime_type     text not null,
  status        text not null default 'reserved' check (status in ('reserved', 'committed', 'released')),
  expires_at    timestamptz not null,
  created_at    timestamptz not null default now()
);
create index reservations_active_idx on public.upload_reservations (user_id) where status = 'reserved';

-- ---------------------------------------------------------------------------
-- user_preferences & message templates
-- ---------------------------------------------------------------------------
create table public.user_preferences (
  user_id                   uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  theme                     text not null default 'system' check (theme in ('system', 'light', 'dark')),
  whatsapp_sync_enabled     boolean not null default false,
  whatsapp_sync_paused      boolean not null default false,
  whatsapp_retention_days   integer not null default 30 check (whatsapp_retention_days between 1 and 365),
  whatsapp_default_country  text check (whatsapp_default_country is null or whatsapp_default_country ~ '^[0-9]{1,4}$'),
  desktop_notifications     boolean not null default true,
  updated_at                timestamptz not null default now()
);
create trigger user_preferences_touch before update on public.user_preferences
  for each row execute function public.qd_touch_updated_at();

create table public.message_templates (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title       text not null check (char_length(title) between 1 and 80),
  body        text not null check (char_length(body) between 1 and 4000),
  created_at  timestamptz not null default now()
);

-- Create default settings rows for every new user.
create or replace function public.qd_handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.storage_settings (user_id) values (new.id) on conflict do nothing;
  insert into public.user_preferences (user_id) values (new.id) on conflict do nothing;
  return new;
end;
$$;
create trigger qd_on_auth_user_created after insert on auth.users
  for each row execute function public.qd_handle_new_user();

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.devices                     enable row level security;
alter table public.transfers                   enable row level security;
alter table public.device_pairing_sessions     enable row level security;
alter table public.whatsapp_sync_rules         enable row level security;
alter table public.whatsapp_notification_events enable row level security;
alter table public.storage_settings            enable row level security;
alter table public.storage_usage_snapshots     enable row level security;
alter table public.upload_reservations         enable row level security;
alter table public.user_preferences            enable row level security;
alter table public.message_templates           enable row level security;

-- devices: read own; register / heartbeat own; revocation only through device-revoke function.
create policy devices_select on public.devices for select to authenticated using (public.qd_is_owner(user_id));
create policy devices_insert on public.devices for insert to authenticated
  with check (public.qd_is_owner(user_id) and revoked_at is null);
create policy devices_update on public.devices for update to authenticated
  using (public.qd_is_owner(user_id) and revoked_at is null)
  with check (public.qd_is_owner(user_id) and revoked_at is null);

-- transfers: full CRUD on own rows (trigger limits what can change; file rows deleted via cleanup function).
create policy transfers_select on public.transfers for select to authenticated using (public.qd_is_owner(user_id));
create policy transfers_insert on public.transfers for insert to authenticated with check (public.qd_is_owner(user_id));
create policy transfers_update on public.transfers for update to authenticated
  using (public.qd_is_owner(user_id)) with check (public.qd_is_owner(user_id));
create policy transfers_delete on public.transfers for delete to authenticated
  using (public.qd_is_owner(user_id) and storage_path is null);

-- pairing sessions: read-only for owner (status display). Tokens never leave the server in plaintext.
create policy pairing_select on public.device_pairing_sessions for select to authenticated using (public.qd_is_owner(user_id));

create policy wa_rules_all on public.whatsapp_sync_rules for all to authenticated
  using (public.qd_is_owner(user_id)) with check (public.qd_is_owner(user_id));

create policy wa_events_select on public.whatsapp_notification_events for select to authenticated using (public.qd_is_owner(user_id));
create policy wa_events_insert on public.whatsapp_notification_events for insert to authenticated with check (public.qd_is_owner(user_id));
create policy wa_events_delete on public.whatsapp_notification_events for delete to authenticated using (public.qd_is_owner(user_id));

create policy storage_settings_select on public.storage_settings for select to authenticated using (public.qd_is_owner(user_id));
create policy storage_settings_insert on public.storage_settings for insert to authenticated with check (public.qd_is_owner(user_id));
create policy storage_settings_update on public.storage_settings for update to authenticated
  using (public.qd_is_owner(user_id)) with check (public.qd_is_owner(user_id));

create policy snapshots_select on public.storage_usage_snapshots for select to authenticated using (public.qd_is_owner(user_id));

create policy reservations_select on public.upload_reservations for select to authenticated using (public.qd_is_owner(user_id));

create policy prefs_select on public.user_preferences for select to authenticated using (public.qd_is_owner(user_id));
create policy prefs_insert on public.user_preferences for insert to authenticated with check (public.qd_is_owner(user_id));
create policy prefs_update on public.user_preferences for update to authenticated
  using (public.qd_is_owner(user_id)) with check (public.qd_is_owner(user_id));

create policy templates_all on public.message_templates for all to authenticated
  using (public.qd_is_owner(user_id)) with check (public.qd_is_owner(user_id));

-- Anonymous role gets nothing.
revoke all on all tables in schema public from anon;

-- ---------------------------------------------------------------------------
-- Realtime
-- ---------------------------------------------------------------------------
alter publication supabase_realtime add table
  public.transfers,
  public.devices,
  public.whatsapp_sync_rules,
  public.whatsapp_notification_events,
  public.storage_usage_snapshots,
  public.storage_settings,
  public.device_pairing_sessions;
