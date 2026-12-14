import { adapters, isAndroid } from '@/adapters';
import { toast } from '@/components/ui/toast';
import { isCopyable } from '@/lib/fileTypes';
import { errorMessage } from '@/lib/utils';
import { buildClickToChatUrl } from '@/lib/whatsapp';
import { qk, queryClient } from '@/services/queryClient';
import { cleanupFiles } from '@/services/storage';
import { deleteTextTransfers, downloadBlob, removeTransfers, updateTransfer } from '@/services/transfers';
import type { Transfer } from '@/types/database';

export async function copyTransfer(t: Transfer): Promise<void> {
  try {
    if (t.content_type !== 'file') {
      await adapters.clipboard.writeText(t.message_text ?? '');
      toast.success('Copied to clipboard');
      return;
    }
    if (!t.storage_path || !isCopyable(t.mime_type)) {
      toast.info('This file type cannot be copied', 'Download it instead.');
      return;
    }
    const blob = await downloadBlob(t.storage_path);
    if (t.mime_type?.startsWith('image/')) {
      const ok = await adapters.clipboard.writeImage(blob);
      if (ok) toast.success('Image copied');
      else toast.info('Copying images is not supported here', 'Download it instead.');
    } else {
      await adapters.clipboard.writeText(await blob.text());
      toast.success('File contents copied');
    }
  } catch (err) {
    toast.error('Copy failed', errorMessage(err));
  }
}

export async function downloadTransfer(t: Transfer): Promise<void> {
  if (!t.storage_path || !t.file_name) return;
  try {
    const blob = await downloadBlob(t.storage_path);
    const where = await adapters.files.saveFile(blob, t.file_name);
    if (where) toast.success('Downloaded', where);
  } catch (err) {
    toast.error('Download failed', errorMessage(err));
  }
}

/**
 * Delete transfers. Text items are deleted directly; file items go through the cleanup-files
 * Edge Function, which removes the Storage objects first and then the rows.
 */
export async function deleteTransfers(items: Transfer[]): Promise<boolean> {
  const files = items.filter((t) => t.storage_path);
  const texts = items.filter((t) => !t.storage_path);
  try {
    if (texts.length) await deleteTextTransfers(texts.map((t) => t.id));
    let failedFiles = 0;
    if (files.length) {
      const res = await cleanupFiles(files.map((t) => t.id));
      failedFiles = res.failed.length;
      queryClient.setQueryData([...qk.usage, false], { usage: res.usage, orphans: [] });
    }
    queryClient.setQueryData<Transfer[]>(qk.transfers, (l) => removeTransfers(l, items.map((t) => t.id)));
    void queryClient.invalidateQueries({ queryKey: qk.transfers });
    void queryClient.invalidateQueries({ queryKey: qk.usage });
    if (failedFiles) toast.error(`${failedFiles} file(s) could not be deleted`, 'They were kept. Try again later.');
    else toast.success(items.length === 1 ? 'Deleted' : `${items.length} items deleted`);
    return failedFiles === 0;
  } catch (err) {
    toast.error('Delete failed', errorMessage(err));
    return false;
  }
}

export async function togglePin(t: Transfer): Promise<void> {
  try {
    const updated = await updateTransfer(t.id, { pinned: !t.pinned });
    queryClient.setQueryData<Transfer[]>(qk.transfers, (l) => l?.map((x) => (x.id === t.id ? updated : x)));
  } catch (err) {
    toast.error('Could not update', errorMessage(err));
  }
}

/** Hand a transfer to WhatsApp: text via Click-to-Chat, files via the share sheet (Android) or download (desktop). */
export async function sendToWhatsApp(t: Transfer): Promise<void> {
  try {
    if (t.content_type !== 'file') {
      await adapters.share.openExternal(buildClickToChatUrl(null, t.message_text ?? '', isAndroid ? 'universal' : 'web'));
      return;
    }
    const blob = await downloadBlob(t.storage_path!);
    if (adapters.share.canShareFiles()) {
      const ok = await adapters.share.shareFile(blob, t.file_name!, t.mime_type!, undefined);
      if (ok) return;
    }
    const where = await adapters.files.saveFile(blob, t.file_name!);
    if (where) {
      toast.info('File saved — attach it in WhatsApp', where);
      await adapters.share.openExternal('https://web.whatsapp.com/');
    }
  } catch (err) {
    toast.error('Could not hand off to WhatsApp', errorMessage(err));
  }
}
