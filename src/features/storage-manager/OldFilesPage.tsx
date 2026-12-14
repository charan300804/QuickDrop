import { useMemo, useState } from 'react';
import { ErrorState, Input, PageHeader, Skeleton, Tabs } from '@/components/ui/primitives';
import { useTransfers } from '@/hooks/queries';
import { completedFiles, inDateRange, olderThan } from '@/services/storage';
import { FileTable } from './FileTable';
import { StorageNav } from './StorageNav';

type Range = '7' | '30' | '90' | 'custom';

export function OldFilesPage() {
  const { data, isLoading, error, refetch } = useTransfers();
  const [range, setRange] = useState<Range>('30');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const files = useMemo(() => {
    const all = completedFiles(data ?? []).sort((a, b) => a.created_at.localeCompare(b.created_at));
    if (range === 'custom') return inDateRange(all, from ? new Date(from) : null, to ? new Date(to) : null);
    return olderThan(all, Number(range));
  }, [data, range, from, to]);
  return (
    <div>
      <PageHeader title="Old files" description="Review older files. Nothing is ever deleted automatically because of its age." />
      <StorageNav />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Tabs value={range} onChange={setRange} items={[{ value: '7', label: '> 7 days' }, { value: '30', label: '> 30 days' }, { value: '90', label: '> 90 days' }, { value: 'custom', label: 'Custom range' }]} />
        {range === 'custom' && (
          <div className="flex items-center gap-2 text-sm">
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-9 w-40" aria-label="From date" />
            <span>to</span>
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-9 w-40" aria-label="To date" />
          </div>
        )}
      </div>
      {isLoading ? <Skeleton className="h-64" /> : error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <FileTable key={range + from + to} files={files} emptyTitle="No files in this range" />}
    </div>
  );
}
