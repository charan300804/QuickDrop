import type { StorageSnapshot } from '@/types/database';
import { formatBytes } from '@/lib/utils';

/** Small area chart of stored bytes over the last 30 days (from storage_usage_snapshots). */
export function UsageHistory({ snapshots }: { snapshots: StorageSnapshot[] }) {
  if (snapshots.length < 2) return <p className="text-sm text-muted-foreground">Usage history builds up as you use QuickDrop.</p>;
  const W = 600, H = 140, P = 8;
  const t0 = new Date(snapshots[0]!.taken_at).getTime();
  const t1 = new Date(snapshots[snapshots.length - 1]!.taken_at).getTime();
  const maxQuota = Math.max(...snapshots.map((s) => Number(s.quota_bytes)));
  const x = (t: number) => P + ((t - t0) / Math.max(1, t1 - t0)) * (W - 2 * P);
  const y = (b: number) => H - P - (b / Math.max(1, maxQuota)) * (H - 2 * P);
  const pts = snapshots.map((s) => `${x(new Date(s.taken_at).getTime()).toFixed(1)},${y(Number(s.used_bytes)).toFixed(1)}`);
  const last = snapshots[snapshots.length - 1]!;
  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-36 w-full" role="img" aria-label={`Storage used over time, currently ${formatBytes(last.used_bytes)}`}>
        <line x1={P} x2={W - P} y1={y(maxQuota * 0.8)} y2={y(maxQuota * 0.8)} stroke="var(--warning)" strokeDasharray="4 4" strokeWidth="1" />
        <polygon points={`${P},${H - P} ${pts.join(' ')} ${x(t1)},${H - P}`} fill="var(--primary)" opacity="0.12" />
        <polyline points={pts.join(' ')} fill="none" stroke="var(--primary)" strokeWidth="2" strokeLinejoin="round" />
      </svg>
      <figcaption className="mt-1 flex justify-between text-xs text-muted-foreground">
        <span>{new Date(t0).toLocaleDateString()}</span>
        <span>dashed line = 80% warning level</span>
        <span>{new Date(t1).toLocaleDateString()}</span>
      </figcaption>
    </figure>
  );
}
