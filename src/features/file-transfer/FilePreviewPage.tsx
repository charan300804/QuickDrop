import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Copy, Download, MessageCircle, Pin, PinOff, Tag, Trash2 } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { CleanupDialog } from '@/components/CleanupDialog';
import { FileIcon } from '@/components/FileIcon';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, EmptyState, ErrorState, Input, Skeleton, Spinner } from '@/components/ui/primitives';
import { toast } from '@/components/ui/toast';
import { copyTransfer, deleteTransfers, downloadTransfer, sendToWhatsApp, togglePin } from '@/features/inbox/transferActions';
import { fileKind, formatLabel } from '@/lib/fileTypes';
import { errorMessage, formatBytes, formatDateTime } from '@/lib/utils';
import { qk, queryClient } from '@/services/queryClient';
import { downloadBlob, fetchTransfer, signedUrl, updateTransfer } from '@/services/transfers';
import type { Transfer } from '@/types/database';

const PdfViewer = lazy(() => import('./PdfViewer').then((m) => ({ default: m.PdfViewer })));

function Preview({ t }: { t: Transfer }) {
  const kind = fileKind(t.mime_type);
  const { data, isLoading, error } = useQuery({
    queryKey: ['preview', t.id, kind],
    enabled: !!t.storage_path && ['image', 'pdf', 'text', 'audio', 'video'].includes(kind),
    staleTime: 8 * 60_000,
    queryFn: async () => {
      if (kind === 'pdf') return { buffer: await (await downloadBlob(t.storage_path!)).arrayBuffer() };
      if (kind === 'text') return { text: (await (await downloadBlob(t.storage_path!)).text()).slice(0, 200_000) };
      return { url: await signedUrl(t.storage_path!, 600) }; // temporary signed URL
    },
  });
  if (!['image', 'pdf', 'text', 'audio', 'video'].includes(kind)) {
    return <EmptyState icon={<FileIcon mime={t.mime_type} />} title="No preview for this file type" description="Download it to open it with another app." />;
  }
  if (isLoading) return <Skeleton className="h-80" />;
  if (error || !data) return <ErrorState error={error} />;
  if (kind === 'image' && 'url' in data) return <img src={data.url} alt={t.file_name ?? ''} className="mx-auto max-h-[70vh] rounded-xl object-contain" />;
  if (kind === 'audio' && 'url' in data) return <audio controls src={data.url} className="w-full" />;
  if (kind === 'video' && 'url' in data) return <video controls src={data.url} className="max-h-[70vh] w-full rounded-xl" />;
  if (kind === 'text' && 'text' in data) return <pre className="max-h-[70vh] overflow-auto whitespace-pre-wrap rounded-xl bg-muted p-4 font-mono text-xs">{data.text}</pre>;
  if (kind === 'pdf' && 'buffer' in data && data.buffer) return <Suspense fallback={<Spinner />}><PdfViewer data={data.buffer} /></Suspense>;
  return null;
}

export function FilePreviewPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [confirm, setConfirm] = useState(false);
  const [tagInput, setTagInput] = useState('');
  const cached = queryClient.getQueryData<Transfer[]>(qk.transfers)?.find((t) => t.id === id);
  const { data: t, isLoading, error } = useQuery({ queryKey: qk.transfer(id), queryFn: () => fetchTransfer(id), initialData: cached });

  if (isLoading) return <Skeleton className="h-96" />;
  if (error) return <ErrorState error={error} />;
  if (!t) return <EmptyState icon={<Trash2 />} title="This item no longer exists" description="It may have been deleted on another device." action={<Button onClick={() => navigate('/inbox')}>Back to inbox</Button>} />;

  const save = async (patch: Partial<Transfer>) => {
    try {
      const u = await updateTransfer(t.id, patch);
      queryClient.setQueryData(qk.transfer(t.id), u);
      queryClient.setQueryData<Transfer[]>(qk.transfers, (l) => l?.map((x) => (x.id === u.id ? u : x)));
    } catch (err) {
      toast.error('Could not save', errorMessage(err));
    }
  };

  return (
    <div className="space-y-5">
      <Button variant="ghost" size="sm" onClick={() => navigate(-1)}><ArrowLeft /> Back</Button>
      <div className="flex flex-wrap items-start gap-4">
        <FileIcon mime={t.mime_type} className="size-12" />
        <div className="min-w-0 flex-1">
          <h1 className="break-words text-xl font-semibold">{t.file_name ?? 'Note'}</h1>
          <p className="text-sm text-muted-foreground">
            {formatLabel(t.mime_type, t.file_name)} · {formatBytes(t.file_size_bytes)} · {formatDateTime(t.created_at)}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {t.storage_path && <Button onClick={() => void downloadTransfer(t)}><Download /> Download</Button>}
        <Button variant="outline" onClick={() => void copyTransfer(t)}><Copy /> Copy</Button>
        <Button variant="outline" onClick={() => void sendToWhatsApp(t)}><MessageCircle /> Send via WhatsApp</Button>
        <Button variant="outline" onClick={() => void togglePin(t).then(() => queryClient.invalidateQueries({ queryKey: qk.transfer(t.id) }))}>{t.pinned ? <><PinOff /> Unpin</> : <><Pin /> Pin</>}</Button>
        <Button variant="destructive" onClick={() => setConfirm(true)}><Trash2 /> Delete</Button>
      </div>
      <Card>
        <CardContent className="pt-5">
          {t.content_type === 'file' ? <Preview t={t} /> : <pre className="whitespace-pre-wrap break-words text-sm">{t.message_text}</pre>}
        </CardContent>
      </Card>
      <Card>
        <CardContent className="space-y-3 pt-5">
          <p className="flex items-center gap-2 text-sm font-medium"><Tag className="size-4" /> Tags &amp; organisation</p>
          <div className="flex flex-wrap gap-2">
            {t.tags.map((tag) => (
              <Badge key={tag} tone="muted">#{tag} <button aria-label={`Remove tag ${tag}`} onClick={() => void save({ tags: t.tags.filter((x) => x !== tag) })}>×</button></Badge>
            ))}
          </div>
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); const v = tagInput.trim().replace(/^#/, '').toLowerCase(); if (v && !t.tags.includes(v)) void save({ tags: [...t.tags, v] }); setTagInput(''); }}>
            <Input value={tagInput} onChange={(e) => setTagInput(e.target.value)} placeholder="Add tag" className="h-9 max-w-48" aria-label="Add tag" />
            <Button type="submit" size="sm" variant="secondary">Add</Button>
          </form>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="text-sm">Folder
              <Input defaultValue={t.folder ?? ''} className="mt-1 h-9" onBlur={(e) => e.target.value !== (t.folder ?? '') && void save({ folder: e.target.value.trim() || null })} />
            </label>
            <label className="text-sm">Follow-up reminder
              <Input type="datetime-local" className="mt-1 h-9" defaultValue={t.remind_at ? t.remind_at.slice(0, 16) : ''} onBlur={(e) => void save({ remind_at: e.target.value ? new Date(e.target.value).toISOString() : null })} />
            </label>
          </div>
          {t.expires_at && <p className="text-xs text-muted-foreground">Marked to expire {formatDateTime(t.expires_at)} — it will be listed in cleanup suggestions, never deleted automatically.</p>}
        </CardContent>
      </Card>
      <CleanupDialog open={confirm} items={[t]} onClose={() => setConfirm(false)} onConfirm={async () => { if (await deleteTransfers([t])) navigate('/inbox'); }} />
    </div>
  );
}
