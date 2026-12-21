import { zodResolver } from '@hookform/resolvers/zod';
import { RefreshCw } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, ErrorState, Field, Input, PageHeader, Progress, Skeleton, Switch } from '@/components/ui/primitives';
import { toast } from '@/components/ui/toast';
import { useSnapshots, useStorageSettings, useTransfers, useUsage } from '@/hooks/queries';
import { useStorageLevel } from '@/hooks/useStorageLevel';
import { errorMessage, formatBytes } from '@/lib/utils';
import { qk, queryClient } from '@/services/queryClient';
import { useSessionStore } from '@/services/session';
import { cleanupFiles, completedFiles, estimateRecoverable, findDuplicates, olderThan, saveStorageSettings, sumBytes } from '@/services/storage';
import { StorageNav } from './StorageNav';
import { UsageHistory } from './UsageHistory';

const GB = 1024 ** 3;
const MB = 1024 ** 2;

const settingsSchema = z
  .object({
    quotaGb: z.coerce.number().min(0.01).max(10_000),
    maxFileMb: z.coerce.number().min(1).max(5_000),
    warning: z.coerce.number().int().min(1).max(99),
    critical: z.coerce.number().int().min(2).max(100),
    clear: z.coerce.number().int().min(1).max(98),
    expiryDays: z.union([z.literal(''), z.coerce.number().int().min(1).max(3650)]),
  })
  .refine((v) => v.clear < v.warning && v.warning < v.critical, { path: ['warning'], message: 'Need clear < warning < critical' });
type SettingsValues = z.input<typeof settingsSchema>;

function Metric({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-2xl border bg-card p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums">{value}</p>
      {sub && <p className="mt-0.5 truncate text-xs text-muted-foreground">{sub}</p>}
    </div>
  );
}

export function StorageOverviewPage() {
  const userId = useSessionStore((s) => s.session?.user.id)!;
  const { data, isLoading, error, refetch, isFetching } = useUsage(true);
  const { data: settings } = useStorageSettings();
  const { data: transfers = [] } = useTransfers();
  const { data: snapshots = [] } = useSnapshots();
  const { level } = useStorageLevel();
  const [orphanConfirm, setOrphanConfirm] = useState(false);

  const files = useMemo(() => completedFiles(transfers), [transfers]);
  const largest = useMemo(() => files.reduce<(typeof files)[number] | null>((a, f) => (!a || (f.file_size_bytes ?? 0) > (a.file_size_bytes ?? 0) ? f : a), null), [files]);
  const dups = useMemo(() => findDuplicates(files), [files]);
  const old90 = useMemo(() => olderThan(files, 90), [files]);
  const expired = useMemo(() => files.filter((f) => f.expires_at && new Date(f.expires_at).getTime() < Date.now()), [files]);

  const { register, handleSubmit, formState } = useForm<SettingsValues>({
    resolver: zodResolver(settingsSchema),
    values: settings
      ? {
          quotaGb: +(settings.quota_bytes / GB).toFixed(2), maxFileMb: Math.round(settings.max_file_bytes / MB),
          warning: settings.warning_percent, critical: settings.critical_percent, clear: settings.clear_percent,
          expiryDays: settings.default_expiry_days ?? '',
        }
      : undefined,
  });

  const saveSettings = handleSubmit(async (raw) => {
    const v = settingsSchema.parse(raw);
    try {
      await saveStorageSettings(userId, {
        quota_bytes: Math.round(v.quotaGb * GB), max_file_bytes: Math.round(v.maxFileMb * MB),
        warning_percent: v.warning, critical_percent: v.critical, clear_percent: v.clear,
        default_expiry_days: v.expiryDays === '' ? null : v.expiryDays,
      });
      await queryClient.invalidateQueries({ queryKey: qk.storageSettings });
      await queryClient.invalidateQueries({ queryKey: qk.usage });
      toast.success('Storage settings saved');
    } catch (err) {
      toast.error('Could not save settings', errorMessage(err));
    }
  });

  const cleanOrphans = async () => {
    try {
      const res = await cleanupFiles([], (data?.orphans ?? []).map((o) => o.name));
      toast.success(`Removed ${res.deletedObjects} orphaned object(s)`);
      await queryClient.invalidateQueries({ queryKey: qk.usage });
    } catch (err) {
      toast.error('Cleanup failed', errorMessage(err));
    }
    setOrphanConfirm(false);
  };

  const u = data?.usage;
  const tone = level === 'normal' ? 'primary' : level === 'warning' ? 'warning' : 'danger';

  return (
    <div>
      <PageHeader
        title="Storage"
        description="Authoritative usage, calculated server-side from the actual stored objects."
        actions={<Button variant="outline" onClick={() => void refetch()} loading={isFetching}><RefreshCw /> Recalculate</Button>}
      />
      <StorageNav />
      {isLoading ? <Skeleton className="h-64" /> : error || !u ? <ErrorState error={error} onRetry={() => void refetch()} /> : (
        <div className="space-y-5">
          <Card>
            <CardContent className="space-y-3 pt-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-3xl font-semibold tabular-nums">{u.percent.toFixed(1)}%</p>
                <Badge tone={level === 'normal' ? 'success' : level === 'warning' ? 'warning' : 'danger'}>
                  {level === 'normal' ? 'Normal' : level === 'warning' ? 'Warning' : level === 'critical' ? 'Critical' : 'Full — uploads blocked'}
                </Badge>
              </div>
              <Progress value={u.percent} tone={tone} className="h-3" label="Storage used" />
              <p className="text-sm text-muted-foreground">{formatBytes(u.usedBytes)} used of {formatBytes(u.quotaBytes)} · warnings at {u.warningPercent}% and {u.criticalPercent}%, cleared below {u.clearPercent}%</p>
            </CardContent>
          </Card>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Metric label="Total quota" value={formatBytes(u.quotaBytes)} />
            <Metric label="Used" value={formatBytes(u.usedBytes)} />
            <Metric label="Available" value={formatBytes(Math.max(0, u.quotaBytes - u.usedBytes))} sub={u.reservedBytes ? `${formatBytes(u.reservedBytes)} reserved by uploads in progress` : undefined} />
            <Metric label="Stored files" value={String(u.objectCount)} />
            <Metric label="Largest file" value={formatBytes(u.largestBytes)} sub={largest?.file_name ?? undefined} />
            <Metric label="Estimated recoverable" value={formatBytes(estimateRecoverable(files, u.orphanBytes))} sub="duplicates, >90 days, orphans" />
            <Metric label="Duplicates" value={String(dups.reduce((a, g) => a + g.files.length - 1, 0))} sub={formatBytes(dups.reduce((a, g) => a + g.recoverableBytes, 0))} />
            <Metric label="Max file size" value={formatBytes(u.maxFileBytes)} />
          </div>

          <Card>
            <CardHeader><CardTitle>Cleanup recommendations</CardTitle><CardDescription>Suggestions only — QuickDrop never deletes your files automatically.</CardDescription></CardHeader>
            <CardContent className="space-y-2 text-sm">
              {dups.length > 0 && <Link to="/storage/duplicates" className="block rounded-xl border p-3 hover:bg-muted">Remove {dups.reduce((a, g) => a + g.files.length - 1, 0)} duplicate copies to free {formatBytes(dups.reduce((a, g) => a + g.recoverableBytes, 0))}</Link>}
              {old90.length > 0 && <Link to="/storage/old" className="block rounded-xl border p-3 hover:bg-muted">Review {old90.length} files older than 90 days ({formatBytes(sumBytes(old90))})</Link>}
              {expired.length > 0 && <Link to="/storage/old" className="block rounded-xl border p-3 hover:bg-muted">{expired.length} files passed their optional expiry date ({formatBytes(sumBytes(expired))}) — review them</Link>}
              {u.orphanCount > 0 && (
                <button type="button" onClick={() => setOrphanConfirm(true)} className="block w-full rounded-xl border p-3 text-left hover:bg-muted">
                  {u.orphanCount} incomplete upload object(s) with no inbox item ({formatBytes(u.orphanBytes)}) — remove
                </button>
              )}
              <Link to="/storage/large" className="block rounded-xl border p-3 hover:bg-muted">Review the largest files</Link>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Usage history (30 days)</CardTitle></CardHeader>
            <CardContent><UsageHistory snapshots={snapshots} /></CardContent>
          </Card>
        </div>
      )}

      <Card className="mt-5">
        <CardHeader>
          <CardTitle>Storage settings</CardTitle>
          <CardDescription>Defaults match the Supabase Free plan (1 GB, 50 MB per file). Raise the quota only if your plan allows it — the bucket limit on the server still applies.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={saveSettings} className="grid grid-cols-1 gap-4 sm:grid-cols-3" noValidate>
            <Field label="Quota (GB)" htmlFor="quota" error={formState.errors.quotaGb?.message}><Input id="quota" type="number" step="0.01" {...register('quotaGb')} /></Field>
            <Field label="Max file size (MB)" htmlFor="maxfile" error={formState.errors.maxFileMb?.message}><Input id="maxfile" type="number" {...register('maxFileMb')} /></Field>
            <Field label="Default expiry (days)" htmlFor="expiry" hint="Optional. Marks new files for review; never auto-deletes." error={formState.errors.expiryDays?.message}><Input id="expiry" type="number" placeholder="none" {...register('expiryDays')} /></Field>
            <Field label="Warning at (%)" htmlFor="warn" error={formState.errors.warning?.message}><Input id="warn" type="number" {...register('warning')} /></Field>
            <Field label="Critical at (%)" htmlFor="crit" error={formState.errors.critical?.message}><Input id="crit" type="number" {...register('critical')} /></Field>
            <Field label="Clear warning below (%)" htmlFor="clear" error={formState.errors.clear?.message}><Input id="clear" type="number" {...register('clear')} /></Field>
            <div className="flex items-center justify-between gap-3 sm:col-span-2">
              <span className="text-sm">Storage alert notifications</span>
              <Switch label="Storage alert notifications" checked={settings?.notifications_enabled ?? true} onCheckedChange={(v) => void saveStorageSettings(userId, { notifications_enabled: v }).then(() => queryClient.invalidateQueries({ queryKey: qk.storageSettings }))} />
            </div>
            <Button type="submit" loading={formState.isSubmitting}>Save settings</Button>
          </form>
        </CardContent>
      </Card>

      <Dialog
        open={orphanConfirm}
        onClose={() => setOrphanConfirm(false)}
        title="Remove incomplete uploads?"
        description="These objects were uploaded but never finished, so they have no inbox entry. They will be permanently deleted."
        footer={<><Button variant="ghost" onClick={() => setOrphanConfirm(false)}>Cancel</Button><Button variant="destructive" onClick={() => void cleanOrphans()}>Delete</Button></>}
      >
        <ul className="max-h-48 space-y-1 overflow-y-auto text-sm">
          {(data?.orphans ?? []).map((o) => <li key={o.name} className="flex justify-between gap-2"><span className="truncate">{o.name.split('/').pop()}</span><span className="text-muted-foreground">{formatBytes(o.size_bytes)}</span></li>)}
        </ul>
      </Dialog>
    </div>
  );
}
