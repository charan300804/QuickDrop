import { Capacitor } from '@capacitor/core';
import { QuickDropNative, type SharePayload } from '@/adapters/quickdropNative';
import { toast } from '@/components/ui/toast';
import { detectTextType, extractUrl } from '@/lib/contentDetect';
import { errorMessage } from '@/lib/utils';
import { enqueueFiles, enqueueText } from '@/services/outbox';
import { qk, queryClient } from '@/services/queryClient';
import type { StorageSettings, UsageReport } from '@/types/database';

function maxFileBytes(): number {
  const usage = queryClient.getQueryData<{ usage: UsageReport }>([...qk.usage, false]);
  const settings = queryClient.getQueryData<StorageSettings | null>(qk.storageSettings);
  return usage?.usage.maxFileBytes ?? settings?.max_file_bytes ?? 52428800;
}

/** Shared text: a lone URL becomes a link item, otherwise the text is kept as-is. */
export async function saveSharedText(text: string, subject?: string | null): Promise<void> {
  const body = subject && !text.includes(subject) ? `${subject}\n${text}` : text;
  const url = extractUrl(body);
  const type = url && url === body.trim() ? 'url' : detectTextType(body);
  await enqueueText(body, { source: 'share', type });
}

async function handleShare(share: SharePayload) {
  try {
    if (share.text) await saveSharedText(share.text, share.subject);
    if (share.files.length) {
      const files: File[] = [];
      for (const f of share.files) {
        const res = await fetch(Capacitor.convertFileSrc(f.path));
        const blob = await res.blob();
        files.push(new File([blob], f.name, { type: f.mimeType || blob.type }));
      }
      const { queued, rejected } = await enqueueFiles(files, { maxFileBytes: maxFileBytes() }, 'share');
      rejected.forEach((r) => toast.error(`${r.name} was not saved`, r.reason));
      if (queued.length) toast.success(`Saving ${queued.length} shared file${queued.length === 1 ? '' : 's'} to QuickDrop`);
    } else if (share.text) {
      toast.success('Saved to QuickDrop');
    }
    // Files are now copied into the local outbox (IndexedDB); the native cache copy can go.
    await QuickDropNative.releaseShare({ id: share.id });
  } catch (err) {
    toast.error('Could not save shared content', errorMessage(err));
  }
}

/** Receives Android ACTION_SEND / ACTION_SEND_MULTIPLE payloads from the native share receiver. */
export function startShareReceiver(): () => void {
  let removed = false;
  const handle = QuickDropNative.addListener('shareReceived', (s) => void handleShare(s));
  void QuickDropNative.getPendingShares().then(({ shares }) => shares.forEach((s) => void handleShare(s)));
  return () => {
    if (removed) return;
    removed = true;
    void handle.then((h) => h.remove());
  };
}
