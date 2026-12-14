import { CheckCircle2, Loader2, RotateCcw, TriangleAlert, X } from 'lucide-react';
import { useOutbox } from '@/hooks/useOutbox';
import { cancelJob, clearCompleted, retryJob } from '@/services/outbox';
import { formatBytes } from '@/lib/utils';
import { FileIcon } from './FileIcon';
import { Button } from './ui/button';
import { Badge, Card, CardContent, CardHeader, CardTitle, Progress } from './ui/primitives';

const STATUS_LABEL = { pending: 'Pending', uploading: 'Uploading', failed: 'Failed', completed: 'Completed' } as const;

/** Live view of the local outbox: Pending → Uploading → Completed / Failed → Retry. */
export function UploadQueue() {
  const jobs = useOutbox();
  if (!jobs.length) return null;
  const hasCompleted = jobs.some((j) => j.status === 'completed');
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle>Transfer queue</CardTitle>
        {hasCompleted && <Button size="sm" variant="ghost" onClick={() => void clearCompleted()}>Clear completed</Button>}
      </CardHeader>
      <CardContent className="space-y-3">
        {jobs.map((j) => (
          <div key={j.clientId} className="flex items-center gap-3">
            {j.kind === 'file' ? <FileIcon mime={j.mimeType} className="size-9" /> : <span className="grid size-9 place-items-center rounded-xl bg-secondary text-xs font-semibold">Aa</span>}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <p className="truncate text-sm font-medium">{j.kind === 'file' ? j.fileName : (j.text ?? '').slice(0, 80)}</p>
                <Badge tone={j.status === 'completed' ? 'success' : j.status === 'failed' ? 'danger' : j.status === 'uploading' ? 'default' : 'muted'}>
                  {j.status === 'uploading' && <Loader2 className="size-3 animate-spin" />}
                  {j.status === 'completed' && <CheckCircle2 className="size-3" />}
                  {j.status === 'failed' && <TriangleAlert className="size-3" />}
                  {STATUS_LABEL[j.status]}
                </Badge>
              </div>
              {j.kind === 'file' && j.status !== 'completed' && (
                <div className="mt-1.5 flex items-center gap-2">
                  <Progress value={j.progress * 100} className="h-1.5" tone={j.status === 'failed' ? 'danger' : 'primary'} label={`Upload progress for ${j.fileName}`} />
                  <span className="w-24 shrink-0 text-right text-xs text-muted-foreground">{formatBytes(j.sizeBytes)}</span>
                </div>
              )}
              {j.status === 'failed' && (
                <p className="mt-1 text-xs text-destructive">
                  {j.lastError}
                  {j.nextAttemptAt > 0 && ' · retrying automatically'}
                </p>
              )}
            </div>
            {j.status === 'failed' && (
              <Button size="icon-sm" variant="ghost" aria-label="Retry" onClick={() => void retryJob(j.clientId)}><RotateCcw /></Button>
            )}
            {j.status !== 'uploading' && j.status !== 'completed' && (
              <Button size="icon-sm" variant="ghost" aria-label="Cancel" onClick={() => void cancelJob(j.clientId)}><X /></Button>
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
