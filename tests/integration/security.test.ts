/**
 * Live security tests. They run against YOUR Supabase project using two confirmed test accounts
 * and only the public anon key (never the service-role key). Skipped unless configured:
 *
 *   QD_IT_SUPABASE_URL, QD_IT_ANON_KEY,
 *   QD_IT_A_EMAIL, QD_IT_A_PASSWORD, QD_IT_B_EMAIL, QD_IT_B_PASSWORD
 *   QD_IT_SLOW=1  (optional: also waits 2+ minutes to verify QR token expiry)
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const URL_ = process.env.QD_IT_SUPABASE_URL ?? '';
const ANON = process.env.QD_IT_ANON_KEY ?? '';
const A = { email: process.env.QD_IT_A_EMAIL ?? '', password: process.env.QD_IT_A_PASSWORD ?? '' };
const B = { email: process.env.QD_IT_B_EMAIL ?? '', password: process.env.QD_IT_B_PASSWORD ?? '' };
const enabled = !!(URL_ && ANON && A.email && B.email);

function client(): SupabaseClient {
  return createClient(URL_, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function signedIn(creds: { email: string; password: string }) {
  const c = client();
  const { data, error } = await c.auth.signInWithPassword(creds);
  if (error) throw error;
  return { c, userId: data.user!.id };
}

interface FnBody {
  transferId?: string;
  storagePath?: string;
  token?: string;
  pairingId?: string;
  error?: { code?: string; message?: string };
}

async function fn(c: SupabaseClient, name: string, body: Record<string, unknown>) {
  const { data: s } = await c.auth.getSession();
  const res = await fetch(`${URL_}/functions/v1/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: ANON, Authorization: `Bearer ${s.session?.access_token ?? ANON}` },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as FnBody;
  return { status: res.status, body: json };
}

describe.skipIf(!enabled)('QuickDrop security (live Supabase)', () => {
  let a: Awaited<ReturnType<typeof signedIn>>;
  let b: Awaited<ReturnType<typeof signedIn>>;
  let textId: string;
  let fileTransferId: string;
  let filePath: string;

  beforeAll(async () => {
    a = await signedIn(A);
    b = await signedIn(B);
    const { data, error } = await a.c.from('transfers').insert({ client_id: randomUUID(), content_type: 'text', message_text: 'secret of A' }).select('id').single();
    if (error) throw error;
    textId = data.id;
    const auth = await fn(a.c, 'upload-authorize', { clientId: randomUUID(), fileName: 'secret.txt', sizeBytes: 11, mimeType: 'text/plain' });
    expect(auth.status).toBe(200);
    fileTransferId = auth.body.transferId!;
    filePath = auth.body.storagePath!;
    const up = await a.c.storage.from('quickdrop-files').upload(filePath, new Blob(['secret file'], { type: 'text/plain' }), { contentType: 'text/plain' });
    expect(up.error).toBeNull();
    expect((await fn(a.c, 'upload-complete', { transferId: fileTransferId })).status).toBe(200);
  });

  afterAll(async () => {
    if (!enabled) return;
    await a.c.from('transfers').delete().eq('id', textId);
    await fn(a.c, 'cleanup-files', { transferIds: [fileTransferId] });
  });

  it('one user cannot read, change or delete another user\'s records', async () => {
    const read = await b.c.from('transfers').select('*').eq('id', textId);
    expect(read.data).toEqual([]);
    const upd = await b.c.from('transfers').update({ pinned: true }).eq('id', textId).select();
    expect(upd.data ?? []).toEqual([]);
    await b.c.from('transfers').delete().eq('id', textId);
    const still = await a.c.from('transfers').select('id').eq('id', textId);
    expect(still.data).toHaveLength(1);
  });

  it('one user cannot download another user\'s files', async () => {
    const dl = await b.c.storage.from('quickdrop-files').download(filePath);
    expect(dl.data).toBeNull();
    const signed = await b.c.storage.from('quickdrop-files').createSignedUrl(filePath, 60);
    expect(signed.data).toBeNull();
  });

  it('unauthenticated users cannot access records or private objects', async () => {
    const anon = client();
    expect((await anon.from('transfers').select('*').limit(1)).data ?? []).toEqual([]);
    expect((await anon.storage.from('quickdrop-files').download(filePath)).data).toBeNull();
    const pub = await fetch(`${URL_}/storage/v1/object/public/quickdrop-files/${filePath}`);
    expect(pub.ok).toBe(false);
  });

  it('clients cannot create "completed" file rows or upload without a quota reservation', async () => {
    const ins = await a.c.from('transfers').insert({ client_id: randomUUID(), content_type: 'file', file_name: 'x.pdf', mime_type: 'application/pdf', storage_path: `${a.userId}/x/x.pdf` });
    expect(ins.error).not.toBeNull();
    const up = await a.c.storage.from('quickdrop-files').upload(`${a.userId}/${randomUUID()}/sneaky.txt`, new Blob(['x']), { contentType: 'text/plain' });
    expect(up.error).not.toBeNull();
    const other = await a.c.storage.from('quickdrop-files').upload(`${b.userId}/${randomUUID()}/x.txt`, new Blob(['x']), { contentType: 'text/plain' });
    expect(other.error).not.toBeNull();
  });

  it('rejects invalid MIME types server-side', async () => {
    const res = await fn(a.c, 'upload-authorize', { clientId: randomUUID(), fileName: 'setup.exe', sizeBytes: 10, mimeType: 'application/x-msdownload' });
    expect(res.status).toBe(415);
  });

  it('enforces the storage quota server-side', async () => {
    const { data: before } = await a.c.from('storage_settings').select('quota_bytes').single();
    await a.c.from('storage_settings').update({ quota_bytes: 1024 }).eq('user_id', a.userId);
    try {
      const res = await fn(a.c, 'upload-authorize', { clientId: randomUUID(), fileName: 'big.pdf', sizeBytes: 4096, mimeType: 'application/pdf' });
      expect(res.status).toBe(413);
      expect(res.body.error?.code).toBe('QD_QUOTA_EXCEEDED');
    } finally {
      await a.c.from('storage_settings').update({ quota_bytes: before?.quota_bytes ?? 1073741824 }).eq('user_id', a.userId);
    }
  });

  it('pairing tokens are single-use and account-bound', async () => {
    const created = await fn(a.c, 'pairing-create', {});
    expect(created.status).toBe(200);
    const wrongAccount = await fn(b.c, 'pairing-redeem', { token: created.body.token });
    expect(wrongAccount.status).toBe(403);
    const first = await fn(a.c, 'pairing-redeem', { token: created.body.token });
    expect(first.status).toBe(200);
    const reuse = await fn(a.c, 'pairing-redeem', { token: created.body.token });
    expect(reuse.status).toBe(410);
    const bogus = await fn(client(), 'pairing-redeem', { token: 'x'.repeat(43) });
    expect(bogus.status).toBe(404);
    const stored = await a.c.from('device_pairing_sessions').select('*').eq('id', created.body.pairingId).single();
    expect(JSON.stringify(stored.data)).not.toContain(created.body.token);
  });

  it.skipIf(!process.env.QD_IT_SLOW)('expired pairing tokens are rejected', async () => {
    const created = await fn(a.c, 'pairing-create', {});
    await new Promise((r) => setTimeout(r, 125_000));
    const res = await fn(a.c, 'pairing-redeem', { token: created.body.token });
    expect(res.status).toBe(410);
  }, 180_000);

  it('a revoked device loses access immediately', async () => {
    // Second, independent session for user A acting as "the phone".
    const phone = await signedIn(A);
    const { data: device, error } = await phone.c.rpc('qd_register_device', {
      p_installation_id: `it-${randomUUID()}`, p_device_name: 'IT phone', p_platform: 'android', p_device_type: 'phone',
    });
    expect(error).toBeNull();
    expect((await phone.c.from('transfers').select('id').eq('id', textId)).data).toHaveLength(1);
    expect((await fn(a.c, 'device-revoke', { deviceId: device.id })).status).toBe(200);
    expect((await phone.c.from('transfers').select('id').eq('id', textId)).data ?? []).toEqual([]);
    expect((await phone.c.storage.from('quickdrop-files').download(filePath)).data).toBeNull();
    expect((await phone.c.auth.refreshSession()).error).not.toBeNull();
  });
});
