// @vitest-environment node
/** Real migration SQL for the WhatsApp inbox and replies, run in PGlite. */
import type { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addDevice, addUser, migratedDb, USER_A, USER_B } from './dbHarness';

interface Reply { id: string; status: string; error_code: string | null; attempts: number; message_text: string }

const ev = (over: Record<string, unknown> = {}) => ({
  notificationKey: `k-${Math.random()}`,
  conversationLabel: 'Mum',
  senderLabel: 'Mum',
  messagePreview: 'Dinner at 8?',
  isGroup: false,
  sourceApp: 'com.whatsapp',
  receivedAt: Date.parse('2026-12-21T10:00:00Z'),
  capturedAt: Date.parse('2026-12-21T10:00:01Z'),
  canReply: true,
  ...over,
});

describe('WhatsApp inbox SQL (real migrations in PGlite)', { timeout: 30_000 }, () => {
  let db: PGlite;
  let phone: string;

  beforeEach(async () => {
    db = await migratedDb();
    await addUser(db, USER_A);
    await addUser(db, USER_B);
    phone = await addDevice(db, USER_A);
  }, 180_000);

  afterEach(async () => {
    await db?.close();
  });

  const ingest = (events: unknown[], user = USER_A, device = phone) =>
    db.query<{ n: number }>('select public.qd_wa_ingest($1, $2, $3::jsonb) as n', [user, device, JSON.stringify(events)]);

  it('defaults new users to capturing all chats', async () => {
    const { rows } = await db.query<{ m: string }>('select whatsapp_capture_mode as m from public.user_preferences where user_id = $1', [USER_A]);
    expect(rows[0]?.m).toBe('all');
  });

  it('ingests events once, and keeps the conversation summary current', async () => {
    const first = ev({ notificationKey: 'a1' });
    expect((await ingest([first])).rows[0]!.n).toBe(1);
    expect((await ingest([first])).rows[0]!.n).toBe(0); // duplicate notification key
    await ingest([ev({ notificationKey: 'a2', messagePreview: 'Bring the documents', receivedAt: Date.parse('2026-12-21T11:00:00Z') })]);
    await ingest([ev({ notificationKey: 'a0', messagePreview: 'older', receivedAt: Date.parse('2026-12-21T09:00:00Z'), canReply: false })]);

    const events = await db.query<{ n: number }>('select count(*)::int as n from public.whatsapp_notification_events');
    expect(events.rows[0]!.n).toBe(3);
    const conv = await db.query<{ last_preview: string; reply_device_id: string; reply_ready_at: string | null }>(
      'select last_preview, reply_device_id, reply_ready_at from public.whatsapp_conversations',
    );
    expect(conv.rows).toHaveLength(1);
    expect(conv.rows[0]!.last_preview).toBe('Bring the documents'); // newest wins, older event does not overwrite
    expect(conv.rows[0]!.reply_device_id).toBe(phone);
    expect(conv.rows[0]!.reply_ready_at).not.toBeNull();
  });

  it('ignores rule ids that belong to another user', async () => {
    const { rows } = await db.query<{ id: string }>(
      "insert into public.whatsapp_sync_rules (user_id, conversation_label) values ($1, 'Mum') returning id",
      [USER_B],
    );
    await ingest([ev({ notificationKey: 'r1', ruleId: rows[0]!.id })]);
    const e = await db.query<{ sync_rule_id: string | null }>('select sync_rule_id from public.whatsapp_notification_events');
    expect(e.rows[0]!.sync_rule_id).toBeNull();
  });

  it('lets only the target phone claim a reply, once, and records the result', async () => {
    const other = await addDevice(db, USER_A, 'Old phone');
    const { rows } = await db.query<{ id: string }>(
      "insert into public.whatsapp_reply_requests (user_id, conversation_label, message_text, target_device_id) values ($1, 'Mum', 'On my way', $2) returning id",
      [USER_A, phone],
    );
    const id = rows[0]!.id;
    const claim = (device: string, req: string | null = id) =>
      db.query<Reply>('select * from public.qd_claim_replies($1, $2, $3)', [USER_A, device, req]);

    expect((await claim(other)).rows).toHaveLength(0); // wrong device
    expect((await db.query<Reply>('select * from public.qd_claim_replies($1, $2, $3)', [USER_B, phone, id])).rows).toHaveLength(0); // wrong user
    const claimed = (await claim(phone)).rows;
    expect(claimed).toHaveLength(1);
    expect(claimed[0]!.status).toBe('sending');
    expect(claimed[0]!.message_text).toBe('On my way');
    expect((await claim(phone)).rows).toHaveLength(0); // already claimed

    const done = await db.query<Reply>('select * from public.qd_finish_reply($1, $2, $3, true, null)', [USER_A, phone, id]);
    expect(done.rows[0]!.status).toBe('sent_to_whatsapp');
    await expect(db.query('select * from public.qd_finish_reply($1, $2, $3, true, null)', [USER_A, phone, id])).rejects.toThrow('QD_NOT_FOUND');
  });

  it('never hands out a reply twice: a stale "sending" reply becomes NO_CONFIRMATION', async () => {
    const { rows } = await db.query<{ id: string }>(
      "insert into public.whatsapp_reply_requests (user_id, conversation_label, message_text, target_device_id) values ($1, 'Mum', 'x', $2) returning id",
      [USER_A, phone],
    );
    await db.query('select * from public.qd_claim_replies($1, $2, null)', [USER_A, phone]);
    await db.query("alter table public.whatsapp_reply_requests disable trigger wa_replies_touch");
    await db.query("update public.whatsapp_reply_requests set updated_at = now() - interval '5 minutes' where id = $1", [rows[0]!.id]);
    await db.query("alter table public.whatsapp_reply_requests enable trigger wa_replies_touch");
    expect((await db.query('select * from public.qd_claim_replies($1, $2, null)', [USER_A, phone])).rows).toHaveLength(0);
    const r = await db.query<Reply>('select * from public.whatsapp_reply_requests');
    expect(r.rows[0]).toMatchObject({ status: 'failed', error_code: 'NO_CONFIRMATION', attempts: 1 });
  });

  it('claims every queued reply for the phone when no id is given, and clears reply-ready on NO_ACTIVE_NOTIFICATION', async () => {
    await ingest([ev({ notificationKey: 'c1' })]);
    for (const text of ['one', 'two']) {
      await db.query(
        "insert into public.whatsapp_reply_requests (user_id, conversation_label, message_text, target_device_id) values ($1, 'Mum', $2, $3)",
        [USER_A, text, phone],
      );
    }
    const claimed = await db.query<Reply>('select * from public.qd_claim_replies($1, $2, null)', [USER_A, phone]);
    expect(claimed.rows.map((r) => r.message_text).sort()).toEqual(['one', 'two']);
    await db.query('select public.qd_finish_reply($1, $2, $3, false, $4)', [USER_A, phone, claimed.rows[0]!.id, 'NO_ACTIVE_NOTIFICATION']);
    const conv = await db.query<{ reply_ready_at: string | null }>('select reply_ready_at from public.whatsapp_conversations');
    expect(conv.rows[0]!.reply_ready_at).toBeNull();
    const failed = await db.query<Reply>('select * from public.whatsapp_reply_requests where id = $1', [claimed.rows[0]!.id]);
    expect(failed.rows[0]).toMatchObject({ status: 'failed', error_code: 'NO_ACTIVE_NOTIFICATION' });
  });

  it('revoking the phone removes its credentials and fails its pending replies', async () => {
    await ingest([ev({ notificationKey: 'v1' })]);
    await db.query("insert into public.device_credentials (device_id, user_id, sync_token_hash) values ($1, $2, repeat('a', 64))", [phone, USER_A]);
    await db.query(
      "insert into public.whatsapp_reply_requests (user_id, conversation_label, message_text, target_device_id) values ($1, 'Mum', 'hi', $2)",
      [USER_A, phone],
    );
    await db.query('update public.devices set revoked_at = now() where id = $1', [phone]);

    expect((await db.query('select 1 from public.device_credentials')).rows).toHaveLength(0);
    const r = await db.query<Reply>('select * from public.whatsapp_reply_requests');
    expect(r.rows[0]).toMatchObject({ status: 'failed', error_code: 'DEVICE_REVOKED' });
    const c = await db.query<{ reply_device_id: string | null }>('select reply_device_id from public.whatsapp_conversations');
    expect(c.rows[0]!.reply_device_id).toBeNull();
  });

  it('keeps device credentials out of reach of app users', async () => {
    const { rows } = await db.query<{ select: boolean; insert: boolean }>(
      "select has_table_privilege('authenticated', 'public.device_credentials', 'select') as select, has_table_privilege('authenticated', 'public.device_credentials', 'insert') as insert",
    );
    expect(rows[0]).toEqual({ select: false, insert: false });
    const fn = await db.query<{ ok: boolean }>(
      "select has_function_privilege('authenticated', 'public.qd_wa_ingest(uuid, uuid, jsonb)', 'execute') as ok",
    );
    expect(fn.rows[0]!.ok).toBe(false);
  });
});
