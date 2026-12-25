import { liveQuery } from 'dexie';
import { detectTextType, type TextContentType } from '@/lib/contentDetect';
import { db, type OutboxJob } from '@/lib/db';
import { env } from '@/lib/env';
import { resolveMimeType } from '@/lib/fileTypes';
import { sha256Hex } from '@/lib/hash';
import { BUCKET, supabase } from '@/lib/supabase';
import { errorMessage, formatBytes, uuid } from '@/lib/utils';
import type { TransferSource } from '@/types/database';
import { ApiError, callFunction } from './api';
import { currentDeviceId, currentUserId } from './session';

const MAX_AUTO_ATTEMPTS = 5;
const FILE_CONCURRENCY = 2;

export class ValidationError extends Error {}

export interface FileLimits {
  maxFileBytes: number;
}

// ---------------------------------------------------------------------------
// Enqueue
// ---------------------------------------------------------------------------
export async function enqueueText(
  text: string,
  options: { source?: TransferSource; type?: TextContentType; category?: string | null } = {},
): Promise<string> {
  const userId = currentUserId();
  if (!userId) throw new ValidationError('Sign in first');
  const value = text.replace(/\r\n/g, '\n');
  if (!value.trim()) throw new ValidationError('Nothing to send');
  if (value.length > 200_000) throw new ValidationError('Text is too long (max 200,000 characters)');
  const job: OutboxJob = {
    clientId: uuid(),
    userId,
    kind: 'text',
    status: 'pending',
    source: options.source ?? 'composer',
    text: value,
    textType: options.type ?? detectTextType(value),
    category: options.category ?? null,
    progress: 0,
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: Date.now(),
  };
  await db.outbox.add(job);
  void processOutbox();
  return job.clientId;
}

export interface RejectedFile {
  name: string;
  reason: string;
}

/** Validate and queue files. Invalid files are rejected immediately (never shown as uploading). */
export async function enqueueFiles(
  files: File[],
  limits: FileLimits,
  source: TransferSource = 'upload',
): Promise<{ queued: string[]; rejected: RejectedFile[] }> {
  const userId = currentUserId();
  if (!userId) throw new ValidationError('Sign in first');
  const queued: string[] = [];
  const rejected: RejectedFile[] = [];
  for (const file of files) {
    const mime = resolveMimeType(file.name, file.type);
    if (!mime) {
      rejected.push({ name: file.name, reason: 'File type not allowed' });
      continue;
    }
    if (file.size <= 0) {
      rejected.push({ name: file.name, reason: 'File is empty' });
      continue;
    }
    if (file.size > limits.maxFileBytes) {
      rejected.push({ name: file.name, reason: `Larger than ${formatBytes(limits.maxFileBytes)}` });
      continue;
    }
    const job: OutboxJob = {
      clientId: uuid(),
      userId,
      kind: 'file',
      status: 'pending',
      source,
      blob: file,
      fileName: file.name,
      mimeType: mime,
      sizeBytes: file.size,
      contentHash: await sha256Hex(file),
      progress: 0,
      attempts: 0,
      nextAttemptAt: 0,
      createdAt: Date.now(),
    };
    await db.outbox.add(job);
    queued.push(job.clientId);
  }
  void processOutbox();
  return { queued, rejected };
}

export async function retryJob(clientId: string): Promise<void> {
  await db.outbox.update(clientId, { status: 'pending', nextAttemptAt: 0, lastError: null, attempts: 0 });
  void processOutbox();
}

export async function cancelJob(clientId: string): Promise<void> {
  const job = await db.outbox.get(clientId);
  if (job?.transferId && job.status !== 'completed') {
    await callFunction('upload-complete', { transferId: job.transferId, failed: true }).catch(() => undefined);
  }
  await db.outbox.delete(clientId);
}

export async function clearCompleted(): Promise<void> {
  await db.outbox.where('status').equals('completed').delete();
}

export function observeOutbox(cb: (jobs: OutboxJob[]) => void): () => void {
  const sub = liveQuery(() => db.outbox.orderBy('createdAt').reverse().toArray()).subscribe({ next: cb, error: () => cb([]) });
  return () => sub.unsubscribe();
}

// ---------------------------------------------------------------------------
// Processing
// ---------------------------------------------------------------------------
let running = false;
let rerun = false;
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<(event: { type: 'completed' | 'failed'; job: OutboxJob }) => void>();

export function onOutboxEvent(cb: (event: { type: 'completed' | 'failed'; job: OutboxJob }) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function emit(type: 'completed' | 'failed', job: OutboxJob) {
  listeners.forEach((l) => l({ type, job }));
}

function isOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

function backoff(attempts: number): number {
  return Math.min(60_000, 2_000 * 2 ** Math.max(0, attempts - 1)) + Math.floor(Math.random() * 500);
}

export async function processOutbox(): Promise<void> {
  if (running) {
    rerun = true;
    return;
  }
  const userId = currentUserId();
  if (!userId || !isOnline()) return;
  running = true;
  try {
    do {
      rerun = false;
      const now = Date.now();
      const due = await db.outbox
        .where('userId')
        .equals(userId)
        .filter((j) => (j.status === 'pending' || (j.status === 'failed' && j.attempts > 0 && j.attempts < MAX_AUTO_ATTEMPTS && j.nextAttemptAt > 0)) && j.nextAttemptAt <= now)
        .sortBy('createdAt');

      const texts = due.filter((j) => j.kind === 'text');
      for (const job of texts) await runTextJob(job);

      const files = due.filter((j) => j.kind === 'file');
      for (let i = 0; i < files.length; i += FILE_CONCURRENCY) {
        await Promise.all(files.slice(i, i + FILE_CONCURRENCY).map(runFileJob));
      }
    } while (rerun);
  } finally {
    running = false;
    scheduleNext();
  }
}

async function scheduleNext() {
  if (timer) clearTimeout(timer);
  const next = await db.outbox
    .filter((j) => j.status === 'failed' && j.nextAttemptAt > 0 && j.attempts < MAX_AUTO_ATTEMPTS)
    .toArray();
  if (!next.length) return;
  const wait = Math.max(1000, Math.min(...next.map((j) => j.nextAttemptAt)) - Date.now());
  timer = setTimeout(() => void processOutbox(), wait);
}

async function fail(job: OutboxJob, err: unknown, retryable: boolean) {
  const attempts = job.attempts + 1;
  const patch: Partial<OutboxJob> = {
    status: 'failed',
    attempts,
    lastError: errorMessage(err),
    nextAttemptAt: retryable && attempts < MAX_AUTO_ATTEMPTS ? Date.now() + backoff(attempts) : 0,
  };
  await db.outbox.update(job.clientId, patch);
  emit('failed', { ...job, ...patch });
}

async function runTextJob(job: OutboxJob) {
  await db.outbox.update(job.clientId, { status: 'uploading' });
  try {
    const { error } = await supabase.from('transfers').upsert(
      {
        client_id: job.clientId,
        user_id: job.userId,
        device_id: currentDeviceId(),
        content_type: job.textType ?? 'text',
        source: job.source,
        category: job.category ?? null,
        message_text: job.text,
      },
      { onConflict: 'user_id,client_id', ignoreDuplicates: true },
    );
    if (error) throw error;
    await db.outbox.update(job.clientId, { status: 'completed', progress: 1 });
    emit('completed', job);
    // Text jobs are reflected in the inbox immediately; drop them from the outbox.
    await db.outbox.delete(job.clientId);
  } catch (err) {
    await fail(job, err, true);
  }
}

interface AuthorizeResponse {
  transferId: string;
  storagePath: string;
  reservationId: string;
  expiresAt: string;
  bucket: string;
}

function isRetryable(err: unknown): boolean {
  if (err instanceof ApiError) return err.code === 'NETWORK' || err.status === 429 || (err.status ?? 500) >= 500;
  if (err instanceof UploadHttpError) return err.status === 0 || err.status >= 500 || err.status === 408 || err.status === 429;
  return true;
}

async function runFileJob(job: OutboxJob) {
  await db.outbox.update(job.clientId, { status: 'uploading', progress: 0, lastError: null });
  let transferId = job.transferId;
  try {
    const auth = await callFunction<AuthorizeResponse>('upload-authorize', {
      clientId: job.clientId,
      deviceId: currentDeviceId(),
      fileName: job.fileName,
      sizeBytes: job.sizeBytes,
      mimeType: job.mimeType,
      contentHash: job.contentHash,
      source: job.source,
    }).catch(async (e) => {
      // A retry after a successful upload whose completion call was lost.
      if (e instanceof ApiError && e.code === 'QD_ALREADY_COMPLETED') return null;
      throw e;
    });
    if (auth === null) {
      await db.outbox.update(job.clientId, { status: 'completed', progress: 1 });
      emit('completed', job);
      return;
    }
    transferId = auth.transferId;
    await db.outbox.update(job.clientId, { transferId });

    await uploadWithProgress(auth.storagePath, job.blob!, job.mimeType!, (p) => {
      void db.outbox.update(job.clientId, { progress: p });
    });

    await callFunction('upload-complete', { transferId });
    await db.outbox.update(job.clientId, { status: 'completed', progress: 1, blob: undefined });
    emit('completed', job);
  } catch (err) {
    if (transferId) await callFunction('upload-complete', { transferId, failed: true }).catch(() => undefined);
    await fail({ ...job, transferId }, err, isRetryable(err));
  }
}

export class UploadHttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** PUT the object straight to Supabase Storage with XHR so we get real progress events. */
export async function uploadWithProgress(path: string, blob: Blob, mime: string, onProgress: (p: number) => void): Promise<void> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new UploadHttpError(401, 'Not signed in');
  const encoded = path.split('/').map(encodeURIComponent).join('/');
  const url = `${env.supabaseUrl}/storage/v1/object/${BUCKET}/${encoded}`;
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader('apikey', env.supabaseAnonKey);
    xhr.setRequestHeader('x-upsert', 'false');
    xhr.setRequestHeader('Content-Type', mime);
    xhr.setRequestHeader('cache-control', 'max-age=3600');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.min(0.99, e.loaded / e.total));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      // 409 = object already exists from an earlier attempt of this same reservation: treat as uploaded.
      if (xhr.status === 409 || /already exists|Duplicate/i.test(xhr.responseText)) return resolve();
      let message = `Upload failed (${xhr.status})`;
      try {
        message = JSON.parse(xhr.responseText).message ?? message;
      } catch { /* not json */ }
      reject(new UploadHttpError(xhr.status, message));
    };
    xhr.onerror = () => reject(new UploadHttpError(0, 'Network error during upload'));
    xhr.ontimeout = () => reject(new UploadHttpError(0, 'Upload timed out'));
    xhr.send(blob);
  });
}

/** Reset jobs stuck in "uploading" after the app was killed mid-upload. */
export async function recoverInterruptedJobs(): Promise<void> {
  await db.outbox.where('status').equals('uploading').modify({ status: 'pending', progress: 0 });
}
