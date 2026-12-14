import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase', () => ({
  BUCKET: 'quickdrop-files',
  supabase: {
    from: () => ({ upsert: vi.fn().mockResolvedValue({ error: null }) }),
    auth: { getSession: vi.fn().mockResolvedValue({ data: { session: null } }) },
    functions: { invoke: vi.fn() },
  },
}));

import { db } from '@/lib/db';
import { enqueueFiles, enqueueText, retryJob, ValidationError } from '@/services/outbox';
import { useSessionStore } from '@/services/session';

describe('outbox', () => {
  beforeEach(async () => {
    await db.outbox.clear();
    // Offline: jobs must stay queued as "pending".
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    useSessionStore.setState({ session: { user: { id: 'user-1' } } as never, ready: true });
  });

  it('queues valid files as pending with a SHA-256 hash', async () => {
    const file = new File(['hello'], 'note.txt', { type: 'text/plain' });
    const { queued, rejected } = await enqueueFiles([file], { maxFileBytes: 1024 });
    expect(rejected).toEqual([]);
    const job = await db.outbox.get(queued[0]!);
    expect(job?.status).toBe('pending');
    expect(job?.contentHash).toBe('2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');
  });

  it('rejects disallowed MIME types and oversized files before upload', async () => {
    const exe = new File(['x'], 'setup.exe', { type: 'application/x-msdownload' });
    const big = new File(['0123456789'], 'big.pdf', { type: 'application/pdf' });
    const { queued, rejected } = await enqueueFiles([exe, big], { maxFileBytes: 5 });
    expect(queued).toHaveLength(0);
    expect(rejected.map((r) => r.name)).toEqual(['setup.exe', 'big.pdf']);
    expect(await db.outbox.count()).toBe(0);
  });

  it('queues text offline and supports manual retry of failed jobs', async () => {
    const id = await enqueueText('https://example.com');
    let job = await db.outbox.get(id);
    expect(job?.textType).toBe('url');
    expect(job?.status).toBe('pending');
    await db.outbox.update(id, { status: 'failed', attempts: 5, nextAttemptAt: 0, lastError: 'boom' });
    await retryJob(id);
    job = await db.outbox.get(id);
    expect(job?.status).toBe('pending');
    expect(job?.lastError).toBeNull();
  });

  it('refuses empty text and requires sign-in', async () => {
    await expect(enqueueText('   ')).rejects.toBeInstanceOf(ValidationError);
    useSessionStore.setState({ session: null });
    await expect(enqueueText('hi')).rejects.toBeInstanceOf(ValidationError);
  });
});
