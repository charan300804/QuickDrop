import { ArrowDownUp, Inbox as InboxIcon, Plus, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { CleanupDialog } from '@/components/CleanupDialog';
import { TransferCard } from '@/components/TransferCard';
import { UploadQueue } from '@/components/UploadQueue';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState, Input, PageHeader, Select, Skeleton, Tabs } from '@/components/ui/primitives';
import { useDevices, useTransfers } from '@/hooks/queries';
import type { Transfer } from '@/types/database';
import { deleteTransfers } from './transferActions';
import { filterTransfers, type SortKey, type TypeFilter } from './useInboxFilters';

export function InboxPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { data, isLoading, error, refetch } = useTransfers();
  const { data: devices } = useDevices();
  const [type, setType] = useState<TypeFilter>((params.get('type') as TypeFilter) ?? 'all');
  const [sort, setSort] = useState<SortKey>('date');
  const [dir, setDir] = useState<'asc' | 'desc'>('desc');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [pendingDelete, setPendingDelete] = useState<Transfer[] | null>(null);
  const q = params.get('q') ?? '';
  const tag = params.get('tag');

  const deviceNames = useMemo(() => new Map((devices ?? []).map((d) => [d.id, d.device_name])), [devices]);
  const items = useMemo(() => filterTransfers(data ?? [], { q, type, sort, dir, tag }), [data, q, type, sort, dir, tag]);
  const selectedItems = items.filter((t) => selected.has(t.id));

  const toggle = (id: string, v: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      if (v) n.add(id);
      else n.delete(id);
      return n;
    });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Inbox"
        description="Everything you've sent between your devices."
        actions={<Button onClick={() => navigate('/send')}><Plus /> Send</Button>}
      />
      <UploadQueue />
      <div className="flex flex-wrap items-center gap-2">
        <Tabs
          value={type}
          onChange={setType}
          items={[
            { value: 'all', label: 'All' }, { value: 'file', label: 'Files' }, { value: 'text', label: 'Notes' },
            { value: 'url', label: 'Links' }, { value: 'code', label: 'Code' }, { value: 'pinned', label: 'Pinned' },
          ]}
        />
        <Input
          value={q}
          onChange={(e) => { const p = new URLSearchParams(params); if (e.target.value) p.set('q', e.target.value); else p.delete('q'); setParams(p, { replace: true }); }}
          placeholder="Search…"
          className="h-9 w-48"
          aria-label="Search inbox"
        />
        <div className="ml-auto flex items-center gap-2">
          <Select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} className="h-9 w-32" aria-label="Sort by">
            <option value="date">Date</option>
            <option value="name">Name</option>
            <option value="size">Size</option>
          </Select>
          <Button variant="outline" size="icon-sm" aria-label="Toggle sort direction" onClick={() => setDir((d) => (d === 'asc' ? 'desc' : 'asc'))}><ArrowDownUp /></Button>
        </div>
      </div>
      {tag && (
        <p className="text-sm">Filtered by tag <strong>#{tag}</strong> · <button className="text-primary hover:underline" onClick={() => { const p = new URLSearchParams(params); p.delete('tag'); setParams(p); }}>clear</button></p>
      )}
      {selected.size > 0 && (
        <div className="sticky top-16 z-10 flex items-center gap-3 rounded-2xl border bg-card p-3 shadow-md">
          <span className="text-sm font-medium">{selected.size} selected</span>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set(items.map((t) => t.id)))}>Select all</Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Clear</Button>
          <Button size="sm" variant="destructive" className="ml-auto" onClick={() => setPendingDelete(selectedItems)}><Trash2 /> Delete</Button>
        </div>
      )}
      {isLoading ? (
        <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-28" />)}</div>
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<InboxIcon />}
          title={q || type !== 'all' ? 'No matching items' : 'Your inbox is empty'}
          description={q || type !== 'all' ? 'Try a different search or filter.' : 'Send a note, link or file from any of your devices and it will appear here instantly.'}
          action={!q && <Button onClick={() => navigate('/send')}><Plus /> Send something</Button>}
        />
      ) : (
        <div className="grid grid-cols-1 gap-3">
          {items.map((t) => (
            <TransferCard
              key={t.id}
              t={t}
              deviceName={t.device_id ? deviceNames.get(t.device_id) : undefined}
              selected={selected.has(t.id)}
              onSelect={(v) => toggle(t.id, v)}
              onDelete={(x) => setPendingDelete([x])}
            />
          ))}
        </div>
      )}
      <CleanupDialog
        open={!!pendingDelete}
        items={pendingDelete ?? []}
        onClose={() => setPendingDelete(null)}
        onConfirm={async () => {
          const ok = await deleteTransfers(pendingDelete ?? []);
          if (ok) setSelected(new Set());
        }}
      />
    </div>
  );
}
