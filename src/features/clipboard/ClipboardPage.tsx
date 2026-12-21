import { ClipboardList, ClipboardPaste, Save } from 'lucide-react';
import { useMemo, useState } from 'react';
import { adapters } from '@/adapters';
import { CleanupDialog } from '@/components/CleanupDialog';
import { TransferCard } from '@/components/TransferCard';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, EmptyState, ErrorState, Input, PageHeader, Select, Skeleton, Tabs, Textarea } from '@/components/ui/primitives';
import { toast } from '@/components/ui/toast';
import { deleteTransfers } from '@/features/inbox/transferActions';
import { filterTransfers } from '@/features/inbox/useInboxFilters';
import { useTransfers } from '@/hooks/queries';
import { detectTextType } from '@/lib/contentDetect';
import { errorMessage } from '@/lib/utils';
import { enqueueText } from '@/services/outbox';
import type { Transfer } from '@/types/database';

type View = 'all' | 'url' | 'code' | 'text' | 'pinned';

/**
 * Clipboard inbox. QuickDrop never watches the clipboard in the background: content is only
 * captured when you press "Save clipboard" (or share it to QuickDrop).
 */
export function ClipboardPage() {
  const { data, isLoading, error, refetch } = useTransfers();
  const [view, setView] = useState<View>('all');
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<Transfer[] | null>(null);

  const snippets = useMemo(() => (data ?? []).filter((t) => t.content_type !== 'file'), [data]);
  const categories = useMemo(() => Array.from(new Set(snippets.map((t) => t.category).filter(Boolean) as string[])).sort(), [snippets]);
  const items = useMemo(() => {
    const list = filterTransfers(snippets, { q, type: view === 'all' ? 'all' : view });
    return category ? list.filter((t) => t.category === category) : list;
  }, [snippets, q, view, category]);

  const saveFromClipboard = async () => {
    setBusy(true);
    try {
      const text = await adapters.clipboard.readText();
      if (!text.trim()) return toast.info('Clipboard is empty or not accessible', 'Paste into the box below instead.');
      await enqueueText(text, { source: 'clipboard', type: detectTextType(text), category: category || null });
      toast.success('Clipboard saved');
    } catch (err) {
      toast.error('Could not read the clipboard', `${errorMessage(err)} — paste into the box below instead.`);
    } finally {
      setBusy(false);
    }
  };

  const saveDraft = async () => {
    try {
      await enqueueText(draft, { source: 'clipboard', category: category || null });
      setDraft('');
      toast.success('Snippet saved');
    } catch (err) {
      toast.error('Could not save', errorMessage(err));
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Clipboard" description="Snippets, links and code you chose to keep — available on every device." />
      <Card>
        <CardHeader>
          <CardTitle>Capture</CardTitle>
          <CardDescription>QuickDrop only reads your clipboard when you press the button. Nothing is monitored in the background.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void saveFromClipboard()} loading={busy}><ClipboardPaste /> Save clipboard</Button>
            <Input list="qd-categories" value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Category (optional)" className="h-10 w-56" aria-label="Category" />
            <datalist id="qd-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
          </div>
          <Textarea value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="…or paste / type a snippet here" rows={3} aria-label="Snippet" />
          <Button variant="secondary" disabled={!draft.trim()} onClick={() => void saveDraft()}><Save /> Save snippet</Button>
        </CardContent>
      </Card>
      <div className="flex flex-wrap items-center gap-2">
        <Tabs value={view} onChange={setView} items={[{ value: 'all', label: 'All' }, { value: 'url', label: 'Links' }, { value: 'code', label: 'Code' }, { value: 'text', label: 'Text' }, { value: 'pinned', label: 'Pinned' }]} />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search snippets…" className="h-9 w-52" aria-label="Search snippets" />
        {categories.length > 0 && (
          <Select value={category} onChange={(e) => setCategory(e.target.value)} className="h-9 w-44" aria-label="Filter by category">
            <option value="">All categories</option>
            {categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </Select>
        )}
      </div>
      {isLoading ? <Skeleton className="h-40" /> : error ? <ErrorState error={error} onRetry={() => void refetch()} /> : items.length === 0 ? (
        <EmptyState icon={<ClipboardList />} title="No snippets yet" description="Save your clipboard or share text to QuickDrop to keep it here." />
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">{items.map((t) => <TransferCard key={t.id} t={t} onDelete={(x) => setPendingDelete([x])} />)}</div>
      )}
      <CleanupDialog open={!!pendingDelete} items={pendingDelete ?? []} onClose={() => setPendingDelete(null)} onConfirm={() => deleteTransfers(pendingDelete ?? [])} />
    </div>
  );
}
