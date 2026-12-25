// @vitest-environment node
/**
 * Security tests against the real migrations: another user, a signed-out visitor and a revoked device
 * try to read or change data they must not reach. Runs with Supabase's default table grants, so
 * row-level security and the function grants are what decide access, as they do on the live project.
 */
import type { PGlite, Transaction } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDevice, addUser, migratedDb, USER_A, USER_B } from './dbHarness';

const SESSION_A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const SESSION_B = 'bbbbbbbb-0000-4000-8000-00000000000b';

const TABLES = [
  'devices', 'transfers', 'device_pairing_sessions', 'whatsapp_sync_rules', 'whatsapp_notification_events',
  'storage_settings', 'storage_usage_snapshots', 'upload_reservations', 'user_preferences', 'message_templates',
  'whatsapp_conversations', 'whatsapp_reply_requests', 'device_credentials',
];

type Who = { role: 'anon' } | { role: 'authenticated'; user: string; session: string };

/** Runs `fn` as an API caller (anon or a signed-in user), always rolled back. Returns its result or the error. */
async function as<T>(db: PGlite, who: Who, fn: (tx: Transaction) => Promise<T>): Promise<{ ok: T } | { err: string }> {
  let out: { ok: T } | { err: string } = { err: 'not run' };
  await db
    .transaction(async (tx) => {
      const claims = who.role === 'anon' ? { role: 'anon' } : { role: 'authenticated', sub: who.user, session_id: who.session };
      await tx.query(
        `select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true),
                set_config('request.jwt.claim.role', $3, true)`,
        [JSON.stringify(claims), who.role === 'anon' ? '' : who.user, who.role],
      );
      await tx.exec(`set local role ${who.role}`);
      try {
        out = { ok: await fn(tx) };
      } catch (e) {
        out = { err: (e as Error).message };
      }
      await tx.rollback();
    })
    .catch(() => undefined);
  return out;
}

const A: Who = { role: 'authenticated', user: USER_A, session: SESSION_A };
const B: Who = { role: 'authenticated', user: USER_B, session: SESSION_B };
const ANON: Who = { role: 'anon' };

describe('database access control (real migrations, Supabase grants)', { timeout: 60_000 }, () => {
  let db: PGlite;
  let phoneA: string;
  let fileTransferA: string;
  let filePathA: string;

  beforeAll(async () => {
    db = await migratedDb({ supabaseGrants: true });
    await addUser(db, USER_A);
    await addUser(db, USER_B);
    phoneA = await addDevice(db, USER_A);
    await db.query('update public.devices set session_id = $1 where id = $2', [SESSION_A, phoneA]);
    await db.query('insert into auth.sessions (id, user_id) values ($1, $2), ($3, $4)', [SESSION_A, USER_A, SESSION_B, USER_B]);

    // Seed one row of user A's data in every table (as the database owner, like the server does).
    await db.query(
      `insert into public.transfers (user_id, client_id, content_type, message_text) values ($1, gen_random_uuid(), 'text', 'secret note')`,
      [USER_A],
    );
    const res = (await db.query<{ transfer_id: string; storage_path: string }>(
      `select * from public.qd_reserve_upload($1, gen_random_uuid(), null, 'a.pdf', 1000, 'application/pdf', null, 'upload')`,
      [USER_A],
    )).rows[0]!;
    fileTransferA = res.transfer_id;
    filePathA = res.storage_path;
    await db.query(`insert into storage.objects (bucket_id, name, owner, metadata) values ('quickdrop-files', $1, $2, '{"size": 1000, "mimetype": "application/pdf"}')`, [filePathA, USER_A]);
    await db.query('select public.qd_commit_upload($1, $2)', [USER_A, fileTransferA]);
    await db.query(`insert into public.whatsapp_sync_rules (user_id, label, match_type) values ($1, 'Mum', 'exact')`, [USER_A]).catch(async () => {
      // Column names differ between schema versions; fall back to the minimal insert.
      await db.query(`insert into public.whatsapp_sync_rules (user_id, conversation_label) values ($1, 'Mum')`, [USER_A]);
    });
    await db.query(`select public.qd_wa_ingest($1, $2, $3::jsonb)`, [USER_A, phoneA, JSON.stringify([{
      notificationKey: 'k1', conversationLabel: 'Mum', senderLabel: 'Mum', messagePreview: 'private message', isGroup: false,
      sourceApp: 'com.whatsapp', receivedAt: Date.now(), capturedAt: Date.now(), canReply: true,
    }])]);
    await db.query(`insert into public.whatsapp_reply_requests (user_id, conversation_label, message_text, target_device_id) values ($1, 'Mum', 'hi', $2)`, [USER_A, phoneA]);
    await db.query(`insert into public.device_credentials (device_id, user_id, sync_token_hash) values ($1, $2, repeat('a', 64))`, [phoneA, USER_A]);
    await db.query(`select public.qd_create_pairing($1, $2, repeat('b', 64))`, [USER_A, phoneA]);
    await db.query(`insert into public.storage_usage_snapshots (user_id, used_bytes, object_count, quota_bytes, reason) values ($1, 1000, 1, 1073741824, 'test')`, [USER_A]);
    await db.query(`insert into public.message_templates (user_id, title, body) values ($1, 't', 'b')`, [USER_A]);
  }, 180_000);

  afterAll(async () => {
    await db?.close();
  });

  it('seeded a row of user A in every table', async () => {
    for (const t of TABLES) {
      const { rows } = await db.query<{ n: number }>(`select count(*)::int as n from public.${t} where user_id = $1`, [USER_A]);
      expect(rows[0]!.n, t).toBeGreaterThan(0);
    }
  });

  it('a signed-out visitor cannot read any table', async () => {
    for (const t of TABLES) {
      const r = await as(db, ANON, (tx) => tx.query(`select * from public.${t}`));
      expect('err' in r ? r.err : `read ${t}`, t).toMatch(/permission denied/);
    }
  });

  it("another user sees none of user A's rows", async () => {
    for (const t of TABLES) {
      const r = await as(db, B, (tx) => tx.query<{ n: number }>(`select count(*)::int as n from public.${t} where user_id = $1`, [USER_A]));
      const seen = 'ok' in r ? r.ok.rows[0]!.n : 0;
      expect(seen, t).toBe(0);
    }
  });

  it("another user cannot change or delete user A's rows", async () => {
    for (const t of TABLES) {
      const upd = await as(db, B, (tx) => tx.query(`update public.${t} set user_id = user_id where user_id = $1`, [USER_A]));
      if ('ok' in upd) expect(upd.ok.affectedRows ?? 0, `update ${t}`).toBe(0);
      const del = await as(db, B, (tx) => tx.query(`delete from public.${t} where user_id = $1`, [USER_A]));
      if ('ok' in del) expect(del.ok.affectedRows ?? 0, `delete ${t}`).toBe(0);
    }
  });

  it("another user cannot write rows into user A's account", async () => {
    const r = await as(db, B, (tx) =>
      tx.query(`insert into public.transfers (user_id, client_id, content_type, message_text) values ($1, gen_random_uuid(), 'text', 'x')`, [USER_A]),
    );
    expect('err' in r ? r.err : 'inserted').toMatch(/row-level security/);
  });

  it("another user cannot read, add or delete files in user A's folder", async () => {
    const read = await as(db, B, (tx) => tx.query<{ n: number }>(`select count(*)::int as n from storage.objects`));
    expect('ok' in read ? read.ok.rows[0]!.n : 0).toBe(0);
    const put = await as(db, B, (tx) =>
      tx.query(`insert into storage.objects (bucket_id, name, metadata) values ('quickdrop-files', $1, '{}')`, [`${USER_A}/x/evil.pdf`]),
    );
    expect('err' in put ? put.err : 'uploaded').toMatch(/row-level security/);
    const del = await as(db, B, (tx) => tx.query(`delete from storage.objects`));
    if ('ok' in del) expect(del.ok.affectedRows ?? 0).toBe(0);
  });

  it('a user cannot upload a file without a server-issued reservation', async () => {
    const r = await as(db, A, (tx) =>
      tx.query(`insert into storage.objects (bucket_id, name, metadata) values ('quickdrop-files', $1, '{}')`, [`${USER_A}/${crypto.randomUUID()}/free.pdf`]),
    );
    expect('err' in r ? r.err : 'uploaded').toMatch(/row-level security/);
  });

  it('a user cannot create file transfers or fake their status directly', async () => {
    const ins = await as(db, A, (tx) =>
      tx.query(`insert into public.transfers (client_id, content_type, file_name, mime_type, storage_path) values (gen_random_uuid(), 'file', 'f', 'application/pdf', 'x')`),
    );
    expect('err' in ins ? ins.err : 'inserted').toMatch(/upload-authorize/);
    const upd = await as(db, A, (tx) => tx.query(`update public.transfers set file_size_bytes = 1 where id = $1`, [fileTransferA]));
    expect('err' in upd ? upd.err : 'updated').toMatch(/organisational fields/);
  });

  it('signed-in users cannot call server-only functions', async () => {
    const { rows } = await db.query<{ name: string }>(`
      select p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prorettype <> 'trigger'::regtype
        and has_function_privilege('authenticated', p.oid, 'execute') order by 1`);
    expect(rows.map((r) => r.name).sort()).toEqual(
      ['qd_allowed_mime', 'qd_is_owner', 'qd_purge_expired_whatsapp_events', 'qd_register_device', 'qd_session_revoked', 'qd_touch_device'].sort(),
    );
    const anon = await db.query<{ name: string }>(`
      select p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prorettype <> 'trigger'::regtype
        and has_function_privilege('anon', p.oid, 'execute') order by 1`);
    // Only harmless helpers that need a signed-in user to return anything.
    expect(anon.rows.map((r) => r.name)).not.toContain('qd_register_device');
    expect(anon.rows.map((r) => r.name)).not.toContain('qd_purge_expired_whatsapp_events');
  });

  it('a revoked device loses access at once, even with an unexpired token', async () => {
    const before = await as(db, A, (tx) => tx.query<{ n: number }>(`select count(*)::int as n from public.transfers`));
    expect('ok' in before ? before.ok.rows[0]!.n : 0).toBeGreaterThan(0);
    // Revoke inside the caller's transaction; it is rolled back afterwards, leaving the device for the other tests.
    let sessionsLeft = -1;
    const after = await as(db, A, async (tx) => {
      await tx.exec('reset role');
      await tx.query('select public.qd_revoke_device($1, $2)', [USER_A, phoneA]);
      sessionsLeft = (await tx.query<{ n: number }>('select count(*)::int as n from auth.sessions where id = $1', [SESSION_A])).rows[0]!.n;
      await tx.exec('set local role authenticated');
      return tx.query<{ n: number }>(`select count(*)::int as n from public.transfers`);
    });
    const sessions = { rows: [{ n: sessionsLeft }] };
    expect('ok' in after ? after.ok.rows[0]!.n : -1).toBe(0);
    expect(sessions.rows[0]!.n).toBe(0);
  });

  // ---- Findings: these pass today and show a weakness. ----

  it('a device cannot rewrite its session id or other server-set fields, so revoking it always hits the real session', async () => {
    for (const set of ['session_id = gen_random_uuid()', "installation_id = 'attacker-install-1'", "paired_via = 'qr'", 'revoked_at = null', 'last_active_at = now()']) {
      const r = await as(db, A, (tx) => tx.query(`update public.devices set ${set} where id = $1`, [phoneA]));
      expect('err' in r ? r.err : 'allowed', set).toMatch(/permission denied/);
    }
  });

  it('a device can still be renamed by its owner, and not by another user', async () => {
    const own = await as(db, A, (tx) => tx.query(`update public.devices set device_name = 'My phone' where id = $1`, [phoneA]));
    expect('ok' in own ? own.ok.affectedRows : 0).toBe(1);
    const other = await as(db, B, (tx) => tx.query(`update public.devices set device_name = 'pwned' where id = $1`, [phoneA]));
    expect('ok' in other ? other.ok.affectedRows : -1).toBe(0);
  });

  it('devices can only be created through the registration function', async () => {
    const r = await as(db, A, (tx) =>
      tx.query(`insert into public.devices (user_id, installation_id, device_name, platform, device_type, session_id)
                values ($1, 'install-direct-1', 'x', 'web', 'browser', gen_random_uuid())`, [USER_A]),
    );
    expect('err' in r ? r.err : 'allowed').toMatch(/permission denied/);
  });

  it('a user cannot raise their storage quota or file-size limit above the server ceiling', async () => {
    const quota = await as(db, A, (tx) =>
      tx.query(`update public.storage_settings set quota_bytes = 1099511627776 where user_id = $1`, [USER_A]),
    );
    expect('err' in quota ? quota.err : 'allowed').toMatch(/QD_LIMIT_ABOVE_CEILING/);
    const file = await as(db, A, (tx) =>
      tx.query(`update public.storage_settings set max_file_bytes = 1099511627776 where user_id = $1`, [USER_A]),
    );
    expect('err' in file ? file.err : 'allowed').toMatch(/QD_LIMIT_ABOVE_CEILING/);
    // A fresh row inserted through an upsert is held to the same ceiling.
    const ins = await as(db, B, (tx) =>
      tx.query(`insert into public.storage_settings (user_id, quota_bytes) values ($1, 1099511627776)
                on conflict (user_id) do update set quota_bytes = excluded.quota_bytes`, [USER_B]),
    );
    expect('err' in ins ? ins.err : 'allowed').toMatch(/QD_LIMIT_ABOVE_CEILING/);
  });

  it('a user can still adjust their limits within the ceiling and change other settings', async () => {
    const r = await as(db, A, (tx) =>
      tx.query(`update public.storage_settings set quota_bytes = 536870912, max_file_bytes = 10485760, notifications_enabled = false where user_id = $1`, [USER_A]),
    );
    expect('ok' in r ? r.ok.affectedRows : 0).toBe(1);
  });

  it('an upload bigger than its reservation is rejected at commit', async () => {
    const res = (await db.query<{ transfer_id: string; storage_path: string }>(
      `select * from public.qd_reserve_upload($1, gen_random_uuid(), null, 'tiny.pdf', 1, 'application/pdf', null, 'upload')`,
      [USER_A],
    )).rows[0]!;
    await db.query(`insert into storage.objects (bucket_id, name, owner, metadata) values ('quickdrop-files', $1, $2, '{"size": 52428800, "mimetype": "application/pdf"}')`, [res.storage_path, USER_A]);
    await expect(db.query('select public.qd_commit_upload($1, $2)', [USER_A, res.transfer_id])).rejects.toThrow(/QD_SIZE_MISMATCH/);
    const { rows } = await db.query<{ status: string }>('select status from public.transfers where id = $1', [res.transfer_id]);
    expect(rows[0]!.status).not.toBe('completed');
  });

  it('an upload of exactly the reserved size still commits', async () => {
    const res = (await db.query<{ transfer_id: string; storage_path: string }>(
      `select * from public.qd_reserve_upload($1, gen_random_uuid(), null, 'exact.pdf', 2048, 'application/pdf', null, 'upload')`,
      [USER_A],
    )).rows[0]!;
    await db.query(`insert into storage.objects (bucket_id, name, owner, metadata) values ('quickdrop-files', $1, $2, '{"size": 2048, "mimetype": "application/pdf"}')`, [res.storage_path, USER_A]);
    const { rows } = await db.query<{ status: string; file_size_bytes: number }>(
      `select (t).status, (t).file_size_bytes from (select public.qd_commit_upload($1, $2) as t) x`,
      [USER_A, res.transfer_id],
    );
    expect(rows[0]!.status).toBe('completed');
    expect(Number(rows[0]!.file_size_bytes)).toBe(2048);
  });

  it('a user cannot open more than 4 upload reservations at once, and a retry does not count twice', async () => {
    await db.query(`update public.upload_reservations set status = 'released' where user_id = $1 and status = 'reserved'`, [USER_B]);
    const reserve = (client: string) =>
      db.query(`select * from public.qd_reserve_upload($1, $2, null, 'f.pdf', 1, 'application/pdf', null, 'upload')`, [USER_B, client]);
    const clients = Array.from({ length: 5 }, (_, i) => `00000000-0000-4000-8000-00000000c00${i}`);
    for (const c of clients.slice(0, 4)) await reserve(c);
    await expect(reserve(clients[4]!)).rejects.toThrow(/QD_TOO_MANY_UPLOADS/);
    await expect(reserve(clients[0]!)).resolves.toBeTruthy();
  });
});
