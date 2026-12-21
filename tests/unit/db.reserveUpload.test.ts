// @vitest-environment node
/**
 * Runs the real qd_reserve_upload SQL (the latest definition across supabase/migrations) inside PGlite,
 * an in-process Postgres. Regression test for 'column reference "storage_path" is ambiguous', which broke
 * every upload on the live project because no test executed the PL/pgSQL body.
 */
import { PGlite } from '@electric-sql/pglite';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const MIG = join(process.cwd(), 'supabase', 'migrations');
const files = readdirSync(MIG).filter((f) => f.endsWith('.sql')).sort();
const read = (f: string) => readFileSync(join(MIG, f), 'utf8');

function slice(src: string, start: string, end: string): string {
  const i = src.indexOf(start);
  const j = src.indexOf(end, i + start.length);
  if (i < 0 || j < 0) throw new Error(`Could not find "${start}"`);
  return src.slice(i, j);
}

/** Body of the last CREATE OR REPLACE of a function across all migrations (up to its closing $$;). */
function latestFunction(name: string): string {
  let found = '';
  for (const f of files) {
    const src = read(f);
    const start = `create or replace function public.${name}(`;
    const i = src.lastIndexOf(start);
    if (i < 0) continue;
    const end = src.indexOf('\n$$;', i);
    found = src.slice(i, end + 4);
  }
  if (!found) throw new Error(`function ${name} not found`);
  return found;
}

const core = read(files.find((f) => f.includes('core_schema'))!);

const STUBS = `
create role anon; create role authenticated; create role service_role;
create schema auth; create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql as $$ select null::uuid $$;
create table public.devices (id uuid primary key);
create schema storage;
create table storage.objects (bucket_id text, name text, metadata jsonb);
create function storage.foldername(name text) returns text[] language sql
  as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
create function public.qd_touch_updated_at() returns trigger language plpgsql
  as $$ begin new.updated_at = now(); return new; end $$;
`;

const USER = '11111111-1111-1111-1111-111111111111';
const reserve = (client: string, bytes: number, name = 'EWINGS Letter.pdf') =>
  `select * from public.qd_reserve_upload('${USER}', '${client}', null, '${name}', ${bytes}, 'application/pdf', null, 'upload')`;

interface Reserved { transfer_id: string; storage_path: string; reservation_id: string; expires_at: Date }

describe('qd_reserve_upload (real SQL in PGlite)', { timeout: 30_000 }, () => {
  let db: PGlite;

  beforeEach(async () => {
    db = new PGlite();
    await db.exec(STUBS);
    await db.exec(
      slice(core, 'create table public.transfers (', 'create index transfers_user_created_idx') +
        slice(core, 'create table public.storage_settings (', 'create trigger storage_settings_touch') +
        slice(core, 'create table public.upload_reservations (', '-- ----'),
    );
    await db.exec(latestFunction('qd_allowed_mime'));
    await db.exec(latestFunction('qd_storage_usage'));
    await db.exec(latestFunction('qd_reserve_upload'));
    await db.exec(`insert into auth.users values ('${USER}')`);
  }, 60_000);

  afterEach(async () => {
    await db.close();
  });

  it('creates an uploading transfer and one active reservation under user_id/transfer_id/filename', async () => {
    const { rows } = await db.query<Reserved>(reserve('22222222-2222-2222-2222-222222222222', 68_000));
    expect(rows).toHaveLength(1);
    expect(rows[0].storage_path).toBe(`${USER}/${rows[0].transfer_id}/EWINGS Letter.pdf`);
    const t = await db.query<{ status: string }>('select status from public.transfers');
    expect(t.rows).toEqual([{ status: 'uploading' }]);
    const r = await db.query<{ status: string }>('select status from public.upload_reservations');
    expect(r.rows).toEqual([{ status: 'reserved' }]);
  });

  it('is idempotent for a retried client_id (same transfer, same path, still one reservation)', async () => {
    const c = '33333333-3333-3333-3333-333333333333';
    const a = (await db.query<Reserved>(reserve(c, 1000))).rows[0];
    const b = (await db.query<Reserved>(reserve(c, 1000))).rows[0];
    expect(b.transfer_id).toBe(a.transfer_id);
    expect(b.storage_path).toBe(a.storage_path);
    const r = await db.query<{ n: number }>("select count(*)::int as n from public.upload_reservations where status = 'reserved'");
    expect(r.rows[0].n).toBe(1);
  });

  it('enforces the quota including outstanding reservations', async () => {
    await db.exec(`insert into public.storage_settings (user_id, quota_bytes) values ('${USER}', 100000)`);
    await db.query(reserve('44444444-4444-4444-4444-444444444444', 60_000, 'a.pdf'));
    await expect(db.query(reserve('55555555-5555-5555-5555-555555555555', 60_000, 'b.pdf'))).rejects.toThrow('QD_QUOTA_EXCEEDED');
  });

  it('rejects oversize files and disallowed MIME types', async () => {
    await expect(db.query(reserve('66666666-6666-6666-6666-666666666666', 60 * 1024 * 1024))).rejects.toThrow('QD_FILE_TOO_LARGE');
    await expect(
      db.query(`select * from public.qd_reserve_upload('${USER}', '77777777-7777-7777-7777-777777777777', null, 'x.exe', 10, 'application/x-msdownload', null, 'upload')`),
    ).rejects.toThrow('QD_MIME_NOT_ALLOWED');
  });
});
