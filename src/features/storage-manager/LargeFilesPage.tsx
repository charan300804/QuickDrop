import { useMemo } from 'react';
import { ErrorState, PageHeader, Skeleton } from '@/components/ui/primitives';
import { useTransfers } from '@/hooks/queries';
import { completedFiles, largestFirst } from '@/services/storage';
import { FileTable } from './FileTable';
import { StorageNav } from './StorageNav';

export function LargeFilesPage() {
  const { data, isLoading, error, refetch } = useTransfers();
  const files = useMemo(() => largestFirst(completedFiles(data ?? [])), [data]);
  return (
    <div>
      <PageHeader title="Large files" description="Your files sorted by size, largest first." />
      <StorageNav />
      {isLoading ? <Skeleton className="h-64" /> : error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <FileTable files={files} emptyTitle="No files stored" />}
    </div>
  );
}
