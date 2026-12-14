import { useCallback } from 'react';
import { toast } from '@/components/ui/toast';
import { useStorageSettings, useUsage } from '@/hooks/queries';
import { canUpload } from '@/lib/storageStatus';
import { errorMessage, formatBytes } from '@/lib/utils';
import { enqueueFiles } from '@/services/outbox';
import type { TransferSource } from '@/types/database';

/** Validates against the current quota (UI pre-check — the server enforces it too) and queues files. */
export function useSendFiles() {
  const { data: usage } = useUsage();
  const { data: settings } = useStorageSettings();
  const maxFileBytes = usage?.usage.maxFileBytes ?? settings?.max_file_bytes ?? 52428800;

  const send = useCallback(
    async (files: File[], source: TransferSource = 'upload') => {
      if (!files.length) return [];
      const u = usage?.usage;
      const total = files.reduce((a, f) => a + f.size, 0);
      if (u && !canUpload(u.usedBytes, u.reservedBytes, u.quotaBytes, total)) {
        toast.error('Not enough storage', `These files need ${formatBytes(total)}, only ${formatBytes(Math.max(0, u.quotaBytes - u.usedBytes - u.reservedBytes))} is free. Clean up in Storage Manager.`);
        return [];
      }
      try {
        const { queued, rejected } = await enqueueFiles(files, { maxFileBytes }, source);
        rejected.forEach((r) => toast.error(`${r.name} was not added`, r.reason));
        if (queued.length) toast.info(`${queued.length} file${queued.length === 1 ? '' : 's'} queued`);
        return queued;
      } catch (err) {
        toast.error('Could not queue files', errorMessage(err));
        return [];
      }
    },
    [usage, maxFileBytes],
  );
  return { send, maxFileBytes };
}
