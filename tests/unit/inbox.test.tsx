import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { CleanupDialog } from '@/components/CleanupDialog';
import { filterTransfers } from '@/features/inbox/useInboxFilters';
import { makeTransfer } from './fixtures';

vi.mock('@/lib/supabase', () => ({ BUCKET: 'quickdrop-files', supabase: {} }));

describe('inbox filtering', () => {
  const items = [
    makeTransfer({ file_name: 'b-report.pdf', file_size_bytes: 300, created_at: '2026-12-03T00:00:00Z' }),
    makeTransfer({ content_type: 'url', storage_path: null, file_name: null, message_text: 'https://quickdrop.dev', created_at: '2026-12-02T00:00:00Z' }),
    makeTransfer({ file_name: 'a-photo.png', mime_type: 'image/png', file_size_bytes: 900, created_at: '2026-12-01T00:00:00Z', pinned: true }),
  ];
  it('searches text and file names', () => {
    expect(filterTransfers(items, { q: 'quickdrop' })).toHaveLength(1);
    expect(filterTransfers(items, { q: 'PHOTO' })).toHaveLength(1);
  });
  it('filters by type and pinned', () => {
    expect(filterTransfers(items, { type: 'file' })).toHaveLength(2);
    expect(filterTransfers(items, { type: 'pinned' })).toHaveLength(1);
  });
  it('sorts by name, size and date (pinned first by date)', () => {
    expect(filterTransfers(items, { type: 'file', sort: 'name', dir: 'asc' })[0]!.file_name).toBe('a-photo.png');
    expect(filterTransfers(items, { type: 'file', sort: 'size', dir: 'desc' })[0]!.file_size_bytes).toBe(900);
    expect(filterTransfers(items, { sort: 'date' })[0]!.pinned).toBe(true);
  });
});

describe('CleanupDialog', () => {
  it('shows selected count, occupied and recoverable space and confirms', async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();
    const files = [makeTransfer({ file_size_bytes: 1024 * 1024 }), makeTransfer({ file_size_bytes: 1024 * 1024 })];
    render(<CleanupDialog open items={files} onClose={onClose} onConfirm={onConfirm} />);
    expect(screen.getByText('Delete 2 items?')).toBeInTheDocument();
    expect(screen.getAllByText('2.0 MB')).toHaveLength(2);
    await userEvent.click(screen.getByRole('button', { name: /delete permanently/i }));
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalled();
  });
});
