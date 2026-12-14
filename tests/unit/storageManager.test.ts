import { describe, expect, it } from 'vitest';
import { completedFiles, estimateRecoverable, findDuplicates, inDateRange, largestFirst, olderThan, sumBytes } from '@/services/storage';
import { mergeTransfer, removeTransfers } from '@/services/transfers';
import { makeTransfer } from './fixtures';

const NOW = new Date('2026-12-14T00:00:00Z').getTime();
const daysAgo = (d: number) => new Date(NOW - d * 86400_000).toISOString();

describe('storage manager helpers', () => {
  it('only counts completed file transfers', () => {
    const list = [makeTransfer(), makeTransfer({ status: 'failed' }), makeTransfer({ content_type: 'text', storage_path: null, message_text: 'x' })];
    expect(completedFiles(list)).toHaveLength(1);
  });

  it('sorts by descending size', () => {
    const a = makeTransfer({ file_size_bytes: 10 }), b = makeTransfer({ file_size_bytes: 30 }), c = makeTransfer({ file_size_bytes: 20 });
    expect(largestFirst([a, b, c]).map((f) => f.file_size_bytes)).toEqual([30, 20, 10]);
  });

  it('filters by age and range', () => {
    const files = [makeTransfer({ created_at: daysAgo(3) }), makeTransfer({ created_at: daysAgo(10) }), makeTransfer({ created_at: daysAgo(40) }), makeTransfer({ created_at: daysAgo(100) })];
    expect(olderThan(files, 7, NOW)).toHaveLength(3);
    expect(olderThan(files, 30, NOW)).toHaveLength(2);
    expect(olderThan(files, 90, NOW)).toHaveLength(1);
    expect(inDateRange(files, new Date(daysAgo(50)), new Date(daysAgo(5)))).toHaveLength(2);
  });

  it('groups duplicates by SHA-256 and keeps the oldest first', () => {
    const h = 'a'.repeat(64);
    const newer = makeTransfer({ content_hash: h, created_at: daysAgo(1), file_size_bytes: 500 });
    const older = makeTransfer({ content_hash: h, created_at: daysAgo(5), file_size_bytes: 500 });
    const unique = makeTransfer({ content_hash: 'b'.repeat(64) });
    const groups = findDuplicates([newer, unique, older]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.files[0]!.id).toBe(older.id);
    expect(groups[0]!.recoverableBytes).toBe(500);
  });

  it('estimates recoverable space without double counting', () => {
    const h = 'c'.repeat(64);
    const files = [
      makeTransfer({ content_hash: h, created_at: daysAgo(200), file_size_bytes: 100 }),
      makeTransfer({ content_hash: h, created_at: daysAgo(150), file_size_bytes: 100 }),
      makeTransfer({ created_at: daysAgo(1), file_size_bytes: 999 }),
    ];
    // duplicate copy (100) + oldest copy older than 90d (100) + orphans (50)
    expect(estimateRecoverable(files, 50, NOW)).toBe(250);
    expect(sumBytes(files)).toBe(1199);
  });
});

describe('realtime merge', () => {
  it('is idempotent for duplicate events and keeps the newest version', () => {
    const t = makeTransfer({ updated_at: '2026-12-02T00:00:00Z' });
    let list = mergeTransfer([], t);
    list = mergeTransfer(list, t);
    expect(list).toHaveLength(1);
    const stale = { ...t, pinned: true, updated_at: '2026-12-01T00:00:00Z' };
    expect(mergeTransfer(list, stale)[0]!.pinned).toBe(false);
    const fresh = { ...t, pinned: true, updated_at: '2026-12-03T00:00:00Z' };
    expect(mergeTransfer(list, fresh)[0]!.pinned).toBe(true);
    expect(removeTransfers(list, [t.id])).toHaveLength(0);
  });
});
