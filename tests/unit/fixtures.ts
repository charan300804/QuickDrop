import type { Transfer } from '@/types/database';

let n = 0;
export function makeTransfer(over: Partial<Transfer> = {}): Transfer {
  n++;
  const id = over.id ?? `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  return {
    id,
    user_id: 'u1',
    client_id: id,
    device_id: null,
    content_type: 'file',
    source: 'upload',
    category: null,
    message_text: null,
    file_name: `file-${n}.pdf`,
    storage_path: `u1/${id}/file-${n}.pdf`,
    file_size_bytes: 1000,
    mime_type: 'application/pdf',
    content_hash: null,
    status: 'completed',
    pinned: false,
    tags: [],
    folder: null,
    remind_at: null,
    expires_at: null,
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
    ...over,
  };
}
