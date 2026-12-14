import { TriangleAlert } from 'lucide-react';
import { Link } from 'react-router';
import { useStorageLevel } from '@/hooks/useStorageLevel';
import { cn } from '@/lib/utils';

export function StorageBanner() {
  const { level, percent } = useStorageLevel();
  if (level === 'normal') return null;
  const text =
    level === 'full'
      ? 'Storage is full. New uploads are blocked until you free up space.'
      : level === 'critical'
        ? `Storage is ${percent.toFixed(0)}% full — uploads will soon be blocked.`
        : `Storage is ${percent.toFixed(0)}% full.`;
  return (
    <div role="alert" className={cn('mb-5 flex flex-wrap items-center gap-3 rounded-2xl border p-3 text-sm', level === 'warning' ? 'border-warning/40 bg-warning/10' : 'border-destructive/40 bg-destructive/10')}>
      <TriangleAlert className={cn('size-5 shrink-0', level === 'warning' ? 'text-warning' : 'text-destructive')} />
      <span className="flex-1">{text}</span>
      <Link to="/storage" className="font-medium text-primary hover:underline">Manage storage</Link>
    </div>
  );
}
