import Dexie, { type EntityTable } from 'dexie';
import type { TextContentType } from './contentDetect';
import type { TransferSource } from '@/types/database';

export type OutboxStatus = 'pending' | 'uploading' | 'failed' | 'completed';

/** A queued text or file send. Files are persisted as Blobs so retries survive restarts. */
export interface OutboxJob {
  clientId: string; // also the server idempotency key
  userId: string;
  kind: 'text' | 'file';
  status: OutboxStatus;
  source: TransferSource;
  // text
  text?: string;
  textType?: TextContentType;
  category?: string | null;
  // file
  blob?: Blob;
  fileName?: string;
  mimeType?: string;
  sizeBytes?: number;
  contentHash?: string;
  transferId?: string;
  progress: number; // 0..1
  attempts: number;
  lastError?: string | null;
  nextAttemptAt: number;
  createdAt: number;
}

/** WhatsApp notification events captured natively but not yet uploaded (Android). */
export interface PendingWhatsAppEvent {
  notificationKey: string;
  payload: Record<string, unknown>;
  createdAt: number;
}

export interface KvRow {
  key: string;
  value: unknown;
}

export class QuickDropDB extends Dexie {
  outbox!: EntityTable<OutboxJob, 'clientId'>;
  kv!: EntityTable<KvRow, 'key'>;

  constructor(name = 'quickdrop') {
    super(name);
    this.version(1).stores({
      outbox: 'clientId, userId, status, nextAttemptAt, createdAt',
      kv: 'key',
    });
  }
}

export const db = new QuickDropDB();

export async function kvGet<T>(key: string): Promise<T | undefined> {
  const row = await db.kv.get(key);
  return row?.value as T | undefined;
}

export async function kvSet(key: string, value: unknown): Promise<void> {
  await db.kv.put({ key, value });
}
