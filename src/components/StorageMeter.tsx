import { Link } from 'react-router';
import { useStorageLevel } from '@/hooks/useStorageLevel';
import { useUsage } from '@/hooks/queries';
import { formatBytes } from '@/lib/utils';
import { Progress, Skeleton } from './ui/primitives';

export function StorageMeter({ compact }: { compact?: boolean }) {
  const { data, isLoading, isError } = useUsage();
  const { level } = useStorageLevel();
  if (isLoading) return <Skeleton className="h-14" />;
  if (isError || !data) return null;
  const u = data.usage;
  const tone = level === 'normal' ? 'primary' : level === 'warning' ? 'warning' : 'danger';
  return (
    <Link to="/storage" className="block rounded-xl border bg-card p-3 transition-colors hover:bg-muted/50">
      <div className="mb-2 flex items-baseline justify-between text-xs">
        <span className="font-medium">Storage</span>
        <span className="text-muted-foreground">{u.percent.toFixed(compact ? 0 : 1)}%</span>
      </div>
      <Progress value={u.percent} tone={tone} label="Storage used" />
      <p className="mt-1.5 text-xs text-muted-foreground">
        {formatBytes(u.usedBytes)} of {formatBytes(u.quotaBytes)}
      </p>
    </Link>
  );
}
