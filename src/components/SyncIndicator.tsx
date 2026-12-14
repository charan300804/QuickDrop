import { cn } from '@/lib/utils';
import { useSyncStore } from '@/services/sync';

const LABEL = { live: 'Synced live', connecting: 'Connecting…', offline: 'Offline — changes queued', error: 'Reconnecting…' } as const;

export function SyncIndicator() {
  const status = useSyncStore((s) => s.status);
  return (
    <span className="flex items-center gap-1.5 text-xs text-muted-foreground" aria-live="polite">
      <span className={cn('size-2 rounded-full', status === 'live' ? 'bg-success' : status === 'offline' ? 'bg-muted-foreground' : 'animate-pulse bg-warning')} />
      {LABEL[status]}
    </span>
  );
}
