import { Download, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { downloadTransfer } from '@/features/inbox/transferActions';
import { formatBytes } from '@/lib/utils';
import type { Transfer } from '@/types/database';
import { Button } from './ui/button';
import { Dialog } from './ui/dialog';

/**
 * Cleanup confirmation: shows the count, the storage they occupy and the expected recovery
 * before anything is deleted. Deletion removes the Storage objects and their records.
 */
export function CleanupDialog({
  items, open, onClose, onConfirm,
}: {
  items: Transfer[];
  open: boolean;
  onClose(): void;
  onConfirm(): Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const files = items.filter((t) => t.storage_path);
  const bytes = files.reduce((a, t) => a + (t.file_size_bytes ?? 0), 0);
  const confirm = async () => {
    setBusy(true);
    try {
      await onConfirm();
      onClose();
    } finally {
      setBusy(false);
    }
  };
  const downloadAll = async () => {
    setDownloading(true);
    for (const f of files) await downloadTransfer(f);
    setDownloading(false);
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Delete ${items.length} item${items.length === 1 ? '' : 's'}?`}
      description="This permanently deletes the selected items from your cloud storage on every device. It cannot be undone."
      footer={
        <>
          {files.length > 0 && (
            <Button variant="outline" onClick={() => void downloadAll()} loading={downloading}><Download /> Download first</Button>
          )}
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="destructive" onClick={() => void confirm()} loading={busy}><Trash2 /> Delete permanently</Button>
        </>
      }
    >
      <dl className="grid grid-cols-3 gap-3 text-center">
        <div className="rounded-xl bg-muted p-3"><dt className="text-xs text-muted-foreground">Selected</dt><dd className="text-lg font-semibold">{items.length}</dd></div>
        <div className="rounded-xl bg-muted p-3"><dt className="text-xs text-muted-foreground">Occupying</dt><dd className="text-lg font-semibold">{formatBytes(bytes)}</dd></div>
        <div className="rounded-xl bg-success/10 p-3"><dt className="text-xs text-muted-foreground">Will recover</dt><dd className="text-lg font-semibold text-success">{formatBytes(bytes)}</dd></div>
      </dl>
      <ul className="mt-4 max-h-48 space-y-1 overflow-y-auto text-sm">
        {items.slice(0, 50).map((t) => (
          <li key={t.id} className="flex justify-between gap-3">
            <span className="truncate">{t.file_name ?? t.message_text?.slice(0, 60)}</span>
            <span className="shrink-0 text-muted-foreground">{t.file_size_bytes ? formatBytes(t.file_size_bytes) : 'text'}</span>
          </li>
        ))}
        {items.length > 50 && <li className="text-muted-foreground">…and {items.length - 50} more</li>}
      </ul>
    </Dialog>
  );
}
