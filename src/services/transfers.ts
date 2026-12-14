import { supabase, BUCKET } from '@/lib/supabase';
import type { Transfer } from '@/types/database';

const PAGE = 1000;

/** Load the full transfer history (personal scale: paginates until exhausted, max 10k rows). */
export async function fetchTransfers(): Promise<Transfer[]> {
  const out: Transfer[] = [];
  for (let from = 0; from < 10_000; from += PAGE) {
    const { data, error } = await supabase
      .from('transfers')
      .select('*')
      .order('created_at', { ascending: false })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    out.push(...(data as Transfer[]));
    if (!data || data.length < PAGE) break;
  }
  return out;
}

export async function fetchTransfer(id: string): Promise<Transfer | null> {
  const { data, error } = await supabase.from('transfers').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return data as Transfer | null;
}

export type TransferPatch = Partial<Pick<Transfer, 'pinned' | 'tags' | 'folder' | 'category' | 'remind_at' | 'expires_at' | 'message_text'>>;

export async function updateTransfer(id: string, patch: TransferPatch): Promise<Transfer> {
  const { data, error } = await supabase.from('transfers').update(patch).eq('id', id).select('*').single();
  if (error) throw error;
  return data as Transfer;
}

/** Delete text items directly (RLS). File items must go through cleanup-files (removes Storage objects first). */
export async function deleteTextTransfers(ids: string[]): Promise<void> {
  if (!ids.length) return;
  const { error } = await supabase.from('transfers').delete().in('id', ids).is('storage_path', null);
  if (error) throw error;
}

/** Temporary signed URL (default 10 minutes) for previews and downloads. */
export async function signedUrl(storagePath: string, expiresIn = 600, download?: string | boolean): Promise<string> {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(storagePath, expiresIn, download ? { download } : undefined);
  if (error) throw error;
  return data.signedUrl;
}

export async function downloadBlob(storagePath: string): Promise<Blob> {
  const { data, error } = await supabase.storage.from(BUCKET).download(storagePath);
  if (error) throw error;
  return data;
}

/** Newest-wins merge used for realtime events and optimistic updates (duplicate-safe). */
export function mergeTransfer(list: Transfer[] | undefined, row: Transfer): Transfer[] {
  const current = list ?? [];
  const idx = current.findIndex((t) => t.id === row.id);
  if (idx >= 0) {
    if (new Date(current[idx]!.updated_at).getTime() > new Date(row.updated_at).getTime()) return current;
    const copy = current.slice();
    copy[idx] = row;
    return copy;
  }
  const next = [row, ...current];
  next.sort((a, b) => b.created_at.localeCompare(a.created_at));
  return next;
}

export function removeTransfers(list: Transfer[] | undefined, ids: Iterable<string>): Transfer[] {
  const set = new Set(ids);
  return (list ?? []).filter((t) => !set.has(t.id));
}
