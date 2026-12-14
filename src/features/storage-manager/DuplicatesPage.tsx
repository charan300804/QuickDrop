import { Copy } from 'lucide-react';
import { useMemo, useState } from 'react';
import { CleanupDialog } from '@/components/CleanupDialog';
import { FileIcon } from '@/components/FileIcon';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, Checkbox, EmptyState, ErrorState, PageHeader, Skeleton } from '@/components/ui/primitives';
import { deleteTransfers } from '@/features/inbox/transferActions';
import { useTransfers } from '@/hooks/queries';
import { formatBytes, formatDateTime } from '@/lib/utils';
import { completedFiles, findDuplicates, sumBytes } from '@/services/storage';
import { StorageNav } from './StorageNav';

/** Files with identical SHA-256 checksums. By default every copy except the oldest is selected. */
export function DuplicatesPage() {
  const { data, isLoading, error, refetch } = useTransfers();
  const groups = useMemo(() => findDuplicates(completedFiles(data ?? [])), [data]);
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const [confirm, setConfirm] = useState(false);
  const effective = selected ?? new Set(groups.flatMap((g) => g.files.slice(1).map((f) => f.id)));
  const chosen = groups.flatMap((g) => g.files).filter((f) => effective.has(f.id));

  const toggle = (id: string, groupIds: string[], v: boolean) => {
    const n = new Set(effective);
    if (v) {
      // Never allow selecting every copy in a group: one must be retained.
      if (groupIds.filter((x) => x !== id).every((x) => n.has(x))) return;
      n.add(id);
    } else n.delete(id);
    setSelected(n);
  };

  return (
    <div>
      <PageHeader title="Duplicate manager" description="Identical files detected by SHA-256 checksum. Keep one copy of each." />
      <StorageNav />
      {isLoading ? <Skeleton className="h-64" /> : error ? <ErrorState error={error} onRetry={() => void refetch()} /> : groups.length === 0 ? (
        <EmptyState icon={<Copy />} title="No duplicates found" description="Every stored file has unique content." />
      ) : (
        <div className="space-y-4">
          <div className="sticky top-16 z-10 flex flex-wrap items-center gap-3 rounded-2xl border bg-card p-3 shadow-sm">
            <span className="text-sm"><strong>{groups.length}</strong> groups · <strong>{chosen.length}</strong> copies selected · recover {formatBytes(sumBytes(chosen))}</span>
            <Button size="sm" variant="destructive" className="ml-auto" disabled={!chosen.length} onClick={() => setConfirm(true)}>Delete selected copies</Button>
          </div>
          {groups.map((g) => {
            const ids = g.files.map((f) => f.id);
            return (
              <Card key={g.hash}>
                <CardContent className="space-y-2 pt-5">
                  <p className="text-xs text-muted-foreground">{g.files.length} copies · {formatBytes(g.sizeBytes)} each · SHA-256 {g.hash.slice(0, 12)}…</p>
                  {g.files.map((f) => {
                    const keep = !effective.has(f.id);
                    return (
                      <label key={f.id} className="flex cursor-pointer items-center gap-3 rounded-xl p-2 hover:bg-muted">
                        <Checkbox checked={!keep} onChange={(v) => toggle(f.id, ids, v)} label={`Delete ${f.file_name}`} />
                        <FileIcon mime={f.mime_type} className="size-8" />
                        <span className="min-w-0 flex-1 truncate text-sm">{f.file_name}</span>
                        <span className="text-xs text-muted-foreground">{formatDateTime(f.created_at)}</span>
                        {keep ? <Badge tone="success">Keep</Badge> : <Badge tone="danger">Delete</Badge>}
                      </label>
                    );
                  })}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
      <CleanupDialog open={confirm} items={chosen} onClose={() => setConfirm(false)} onConfirm={async () => { if (await deleteTransfers(chosen)) setSelected(null); }} />
    </div>
  );
}
