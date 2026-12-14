import { Code2, Copy, Download, Link2, MessageCircle, Pin, PinOff, Trash2, Type } from 'lucide-react';
import { Link } from 'react-router';
import { copyTransfer, downloadTransfer, sendToWhatsApp, togglePin } from '@/features/inbox/transferActions';
import { formatLabel } from '@/lib/fileTypes';
import { cn, formatBytes, formatRelative } from '@/lib/utils';
import type { Transfer } from '@/types/database';
import { FileIcon } from './FileIcon';
import { Button } from './ui/button';
import { Badge, Checkbox } from './ui/primitives';

const SOURCE_LABEL: Record<string, string> = {
  composer: 'Composed', share: 'Shared', clipboard: 'Clipboard', upload: 'Upload', whatsapp: 'WhatsApp', capture: 'Capture',
};

export function TransferCard({
  t, deviceName, selected, onSelect, onDelete,
}: {
  t: Transfer;
  deviceName?: string;
  selected?: boolean;
  onSelect?: (v: boolean) => void;
  onDelete(t: Transfer): void;
}) {
  const isFile = t.content_type === 'file';
  const TypeIcon = t.content_type === 'url' ? Link2 : t.content_type === 'code' ? Code2 : Type;
  return (
    <article className={cn('group rounded-2xl border bg-card p-4 shadow-sm transition-shadow hover:shadow-md', selected && 'ring-2 ring-primary/50')}>
      <div className="flex items-start gap-3">
        {onSelect && <Checkbox checked={!!selected} onChange={onSelect} label="Select item" className="mt-3" />}
        {isFile ? (
          <FileIcon mime={t.mime_type} />
        ) : (
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-secondary text-secondary-foreground"><TypeIcon className="size-5" /></span>
        )}
        <div className="min-w-0 flex-1">
          {isFile ? (
            <Link to={`/inbox/${t.id}`} className="block truncate font-medium hover:underline">{t.file_name}</Link>
          ) : t.content_type === 'url' ? (
            <a href={t.message_text ?? '#'} target="_blank" rel="noreferrer noopener" className="block break-all font-medium text-primary hover:underline">{t.message_text}</a>
          ) : t.content_type === 'code' ? (
            <pre className="max-h-40 overflow-auto rounded-lg bg-muted p-2.5 font-mono text-xs leading-relaxed">{t.message_text}</pre>
          ) : (
            <p className="line-clamp-6 whitespace-pre-wrap break-words text-sm">{t.message_text}</p>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <time dateTime={t.created_at} title={new Date(t.created_at).toLocaleString()}>{formatRelative(t.created_at)}</time>
            {isFile && <span>· {formatLabel(t.mime_type, t.file_name)} · {formatBytes(t.file_size_bytes)}</span>}
            {deviceName && <span>· from {deviceName}</span>}
            <span>· {SOURCE_LABEL[t.source] ?? t.source}</span>
            {t.status !== 'completed' && <Badge tone={t.status === 'failed' ? 'danger' : 'warning'}>{t.status}</Badge>}
            {t.category && <Badge tone="muted">{t.category}</Badge>}
            {t.tags.map((tag) => <Badge key={tag} tone="muted">#{tag}</Badge>)}
          </div>
        </div>
        {t.pinned && <Pin className="size-4 shrink-0 text-primary" aria-label="Pinned" />}
      </div>
      {t.status === 'completed' && (
        <div className="mt-3 flex flex-wrap gap-1 border-t pt-3">
          <Button size="sm" variant="ghost" onClick={() => void copyTransfer(t)}><Copy /> Copy</Button>
          {isFile && <Button size="sm" variant="ghost" onClick={() => void downloadTransfer(t)}><Download /> Download</Button>}
          <Button size="sm" variant="ghost" onClick={() => void sendToWhatsApp(t)}><MessageCircle /> WhatsApp</Button>
          <Button size="sm" variant="ghost" onClick={() => void togglePin(t)}>{t.pinned ? <><PinOff /> Unpin</> : <><Pin /> Pin</>}</Button>
          <Button size="sm" variant="ghost" className="ml-auto text-destructive hover:bg-destructive/10" onClick={() => onDelete(t)}><Trash2 /> Delete</Button>
        </div>
      )}
    </article>
  );
}
