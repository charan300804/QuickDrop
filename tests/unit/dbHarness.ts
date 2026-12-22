/**
 * Applies every real migration in supabase/migrations to an in-process Postgres (PGlite), on top of
 * minimal stand-ins for the Supabase-managed schemas (auth, storage, roles, realtime publication).
 * SQL functions run as the database owner, as they do when called by an Edge Function with the
 * service-role key.
 */
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const MIG = join(process.cwd(), 'supabase', 'migrations');

const SUPABASE_STUBS = `
create role anon; create role authenticated; create role service_role;
create schema extensions;
create schema auth;
create table auth.users (id uuid primary key, email text);
create table auth.sessions (id uuid primary key, user_id uuid);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create function auth.role() returns text language sql stable as $$ select nullif(current_setting('request.jwt.claim.role', true), '') $$;
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, metadata jsonb, created_at timestamptz default now());
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql
  as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
create publication supabase_realtime;
`;

// What Supabase grants on a new project, so row-level security is what decides access (as it does live).
const SUPABASE_GRANTS = `
grant usage on schema public, storage, auth to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
grant all on storage.objects to anon, authenticated, service_role;
grant execute on function auth.uid(), auth.role(), auth.jwt(), storage.foldername(text) to anon, authenticated;
`;

export async function migratedDb(opts: { supabaseGrants?: boolean } = {}): Promise<PGlite> {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(SUPABASE_STUBS);
  if (opts.supabaseGrants) await db.exec(SUPABASE_GRANTS);
  for (const f of readdirSync(MIG).filter((x) => x.endsWith('.sql')).sort()) {
    try {
      await db.exec(readFileSync(join(MIG, f), 'utf8'));
    } catch (err) {
      throw new Error(`Migration ${f} failed: ${(err as Error).message}`);
    }
  }
  return db;
}

export const USER_A = '11111111-1111-4111-8111-111111111111';
export const USER_B = '22222222-2222-4222-8222-222222222222';

export async function addUser(db: PGlite, id: string): Promise<void> {
  await db.query('insert into auth.users (id, email) values ($1, $2)', [id, `${id.slice(0, 4)}@example.com`]);
}

export async function addDevice(db: PGlite, user: string, name = 'Phone', platform = 'android'): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `insert into public.devices (user_id, installation_id, device_name, platform, device_type)
     values ($1, $2, $3, $4, 'phone') returning id`,
    [user, `inst-${Math.random().toString(36).slice(2, 12)}`, name, platform],
  );
  return rows[0]!.id;
}
