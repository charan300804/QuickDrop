import type { Transfer } from '@/types/database';

export type TypeFilter = 'all' | 'text' | 'url' | 'code' | 'file' | 'pinned';
export type SortKey = 'date' | 'name' | 'size';

/** Pure filtering / sorting for the inbox (unit tested). */
export function filterTransfers(list: Transfer[], opts: { q?: string; type?: TypeFilter; sort?: SortKey; dir?: 'asc' | 'desc'; tag?: string | null }): Transfer[] {
  const q = (opts.q ?? '').trim().toLowerCase();
  let out = list.filter((t) => {
    if (opts.type === 'pinned' && !t.pinned) return false;
    if (opts.type && opts.type !== 'all' && opts.type !== 'pinned' && t.content_type !== opts.type) return false;
    if (opts.tag && !t.tags.includes(opts.tag)) return false;
    if (!q) return true;
    return (
      (t.message_text ?? '').toLowerCase().includes(q) ||
      (t.file_name ?? '').toLowerCase().includes(q) ||
      (t.category ?? '').toLowerCase().includes(q) ||
      t.tags.some((tag) => tag.toLowerCase().includes(q))
    );
  });
  const dir = opts.dir === 'asc' ? 1 : -1;
  const sort = opts.sort ?? 'date';
  out = out.slice().sort((a, b) => {
    if (sort === 'size') return dir * ((a.file_size_bytes ?? 0) - (b.file_size_bytes ?? 0));
    if (sort === 'name') return dir * (a.file_name ?? a.message_text ?? '').localeCompare(b.file_name ?? b.message_text ?? '');
    return dir * a.created_at.localeCompare(b.created_at);
  });
  // Pinned items float to the top in the default date view.
  if (sort === 'date' && opts.type !== 'pinned') out.sort((a, b) => Number(b.pinned) - Number(a.pinned));
  return out;
}
