import { supabase } from '@/lib/supabase';
import type { OrphanObject, StorageSettings, StorageSnapshot, Transfer, UsageReport } from '@/types/database';
import { callFunction } from './api';

export async function fetchUsage(includeOrphans = false): Promise<{ usage: UsageReport; orphans: OrphanObject[] }> {
  return callFunction('storage-usage', { snapshot: true, includeOrphans });
}

export async function fetchStorageSettings(): Promise<StorageSettings | null> {
  const { data, error } = await supabase.from('storage_settings').select('*').maybeSingle();
  if (error) throw error;
  return data as StorageSettings | null;
}

export type StorageSettingsPatch = Partial<Omit<StorageSettings, 'user_id' | 'updated_at'>>;

export async function saveStorageSettings(userId: string, patch: StorageSettingsPatch): Promise<StorageSettings> {
  const { data, error } = await supabase
    .from('storage_settings')
    .upsert({ user_id: userId, ...patch }, { onConflict: 'user_id' })
    .select('*')
    .single();
  if (error) throw error;
  return data as StorageSettings;
}

export async function fetchSnapshots(days = 30): Promise<StorageSnapshot[]> {
  const since = new Date(Date.now() - days * 86400_000).toISOString();
  const { data, error } = await supabase
    .from('storage_usage_snapshots')
    .select('*')
    .gte('taken_at', since)
    .order('taken_at', { ascending: true })
    .limit(500);
  if (error) throw error;
  return data as StorageSnapshot[];
}

export interface CleanupResult {
  deletedTransfers: number;
  deletedObjects: number;
  failed: Array<{ path: string; message: string }>;
  usage: UsageReport;
}

/** Deletes Storage objects AND their rows server-side, then returns recalculated usage. */
export async function cleanupFiles(transferIds: string[], orphanPaths: string[] = []): Promise<CleanupResult> {
  return callFunction<CleanupResult>('cleanup-files', { transferIds, orphanPaths });
}

// ---------------------------------------------------------------------------
// Pure helpers for the storage manager views (unit tested)
// ---------------------------------------------------------------------------
export function completedFiles(transfers: Transfer[]): Transfer[] {
  return transfers.filter((t) => t.content_type === 'file' && t.status === 'completed' && t.storage_path);
}

export function largestFirst(files: Transfer[]): Transfer[] {
  return files.slice().sort((a, b) => (b.file_size_bytes ?? 0) - (a.file_size_bytes ?? 0));
}

export function olderThan(files: Transfer[], days: number, now = Date.now()): Transfer[] {
  const cutoff = now - days * 86400_000;
  return files.filter((f) => new Date(f.created_at).getTime() < cutoff);
}

export function inDateRange(files: Transfer[], from: Date | null, to: Date | null): Transfer[] {
  return files.filter((f) => {
    const t = new Date(f.created_at).getTime();
    return (!from || t >= from.getTime()) && (!to || t <= to.getTime() + 86400_000 - 1);
  });
}

export interface DuplicateGroup {
  hash: string;
  files: Transfer[]; // oldest first
  sizeBytes: number;
  recoverableBytes: number;
}

/** Group files by SHA-256 content hash; groups with 2+ members are duplicates. */
export function findDuplicates(files: Transfer[]): DuplicateGroup[] {
  const byHash = new Map<string, Transfer[]>();
  for (const f of files) {
    if (!f.content_hash) continue;
    const list = byHash.get(f.content_hash) ?? [];
    list.push(f);
    byHash.set(f.content_hash, list);
  }
  const groups: DuplicateGroup[] = [];
  for (const [hash, list] of byHash) {
    if (list.length < 2) continue;
    list.sort((a, b) => a.created_at.localeCompare(b.created_at));
    const size = list[0]!.file_size_bytes ?? 0;
    groups.push({ hash, files: list, sizeBytes: size, recoverableBytes: size * (list.length - 1) });
  }
  return groups.sort((a, b) => b.recoverableBytes - a.recoverableBytes);
}

export function sumBytes(files: Transfer[]): number {
  return files.reduce((acc, f) => acc + (f.file_size_bytes ?? 0), 0);
}

/** Space recoverable by obvious cleanup: duplicates + files older than 90 days + orphaned objects. */
export function estimateRecoverable(files: Transfer[], orphanBytes = 0, now = Date.now()): number {
  const dupIds = new Set(findDuplicates(files).flatMap((g) => g.files.slice(1).map((f) => f.id)));
  const old = olderThan(files, 90, now).filter((f) => !dupIds.has(f.id));
  const dupBytes = files.filter((f) => dupIds.has(f.id)).reduce((a, f) => a + (f.file_size_bytes ?? 0), 0);
  return dupBytes + sumBytes(old) + orphanBytes;
}
