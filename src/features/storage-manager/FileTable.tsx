import { Download, Eye, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { CleanupDialog } from '@/components/CleanupDialog';
import { FileIcon } from '@/components/FileIcon';
import { Button } from '@/components/ui/button';
import { Checkbox, EmptyState } from '@/components/ui/primitives';
import { deleteTransfers, downloadTransfer } from '@/features/inbox/transferActions';
import { formatLabel } from '@/lib/fileTypes';
import { formatBytes, formatDateTime } from '@/lib/utils';
import { sumBytes } from '@/services/storage';
import type { Transfer } from '@/types/database';

/** Multi-select file table with selection summary and cleanup confirmation. */
export function FileTable({ files, emptyTitle, preselected }: { files: Transfer[]; emptyTitle: string; preselected?: string[] }) {
  const [selected, setSelected] = useState<Set<string>>(new Set(preselected ?? []));
  const [confirm, setConfirm] = useState(false);
  const selectedFiles = useMemo(() => files.filter((f) => selected.has(f.id)), [files, selected]);
  const allSelected = files.length > 0 && selectedFiles.length === files.length;

  if (!files.length) return <EmptyState icon={<Trash2 />} title={emptyTitle} />;

  const toggle = (id: string, v: boolean) => setSelected((s) => { const n = new Set(s); if (v) n.add(id); else n.delete(id); return n; });

  return (
    <div className="space-y-3">
      <div className="sticky top-16 z-10 flex flex-wrap items-center gap-3 rounded-2xl border bg-card p-3 shadow-sm">
        <Checkbox checked={allSelected} onChange={(v) => setSelected(v ? new Set(files.map((f) => f.id)) : new Set())} label="Select all" />
        <span className="text-sm"><strong>{selectedFiles.length}</strong> selected · {formatBytes(sumBytes(selectedFiles))} occupied · recover ~{formatBytes(sumBytes(selectedFiles))}</span>
        <Button size="sm" variant="destructive" className="ml-auto" disabled={!selectedFiles.length} onClick={() => setConfirm(true)}><Trash2 /> Delete selected</Button>
      </div>
      <div className="overflow-x-auto rounded-2xl border bg-card">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="border-b text-left text-xs text-muted-foreground">
            <tr><th className="w-10 p-3" /><th className="p-3">File</th><th className="p-3">Format</th><th className="p-3">Uploaded</th><th className="p-3 text-right">Size</th><th className="w-24 p-3" /></tr>
          </thead>
          <tbody>
            {files.map((f) => (
              <tr key={f.id} className="border-b last:border-0 hover:bg-muted/40">
                <td className="p-3"><Checkbox checked={selected.has(f.id)} onChange={(v) => toggle(f.id, v)} label={`Select ${f.file_name}`} /></td>
                <td className="p-3"><div className="flex items-center gap-3"><FileIcon mime={f.mime_type} className="size-8" /><span className="max-w-xs truncate font-medium">{f.file_name}</span></div></td>
                <td className="p-3 text-muted-foreground">{formatLabel(f.mime_type, f.file_name)}</td>
                <td className="p-3 text-muted-foreground">{formatDateTime(f.created_at)}</td>
                <td className="p-3 text-right font-medium tabular-nums">{formatBytes(f.file_size_bytes)}</td>
                <td className="p-3">
                  <div className="flex justify-end gap-1">
                    <Link to={`/inbox/${f.id}`} className="rounded-lg p-1.5 hover:bg-muted" aria-label={`Preview ${f.file_name}`}><Eye className="size-4" /></Link>
                    <button className="rounded-lg p-1.5 hover:bg-muted" aria-label={`Download ${f.file_name}`} onClick={() => void downloadTransfer(f)}><Download className="size-4" /></button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <CleanupDialog open={confirm} items={selectedFiles} onClose={() => setConfirm(false)} onConfirm={async () => { if (await deleteTransfers(selectedFiles)) setSelected(new Set()); }} />
    </div>
  );
}
