import { Laptop, Monitor, Pencil, QrCode, ScanLine, Smartphone, Tablet, Unlink } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Badge, EmptyState, ErrorState, Input, PageHeader, Skeleton } from '@/components/ui/primitives';
import { toast } from '@/components/ui/toast';
import { useDevices } from '@/hooks/queries';
import { errorMessage, formatDateTime, formatRelative } from '@/lib/utils';
import { renameDevice, revokeDevice } from '@/services/devices';
import { qk, queryClient } from '@/services/queryClient';
import { useSessionStore } from '@/services/session';
import type { Device } from '@/types/database';

const PLATFORM: Record<string, string> = { android: 'Android', ios: 'iOS', windows: 'Windows', macos: 'macOS', linux: 'Linux', web: 'Web browser' };

function DeviceIcon({ d }: { d: Device }) {
  const Icon = d.device_type === 'phone' ? Smartphone : d.device_type === 'tablet' ? Tablet : d.device_type === 'browser' ? Monitor : Laptop;
  return <span className="grid size-11 place-items-center rounded-2xl bg-secondary text-secondary-foreground"><Icon className="size-5" /></span>;
}

export function DevicesPage() {
  const navigate = useNavigate();
  const me = useSessionStore((s) => s.device);
  const { data, isLoading, error, refetch } = useDevices();
  const [revoking, setRevoking] = useState<Device | null>(null);
  const [renaming, setRenaming] = useState<Device | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  const active = (data ?? []).filter((d) => !d.revoked_at);
  const revoked = (data ?? []).filter((d) => d.revoked_at);

  const doRevoke = async () => {
    if (!revoking) return;
    setBusy(true);
    try {
      await revokeDevice(revoking.id);
      await queryClient.invalidateQueries({ queryKey: qk.devices });
      toast.success(`${revoking.device_name} unlinked`, 'Its session was ended and it can no longer access your data.');
      setRevoking(null);
    } catch (err) {
      toast.error('Could not unlink', errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const doRename = async () => {
    if (!renaming || !name.trim()) return;
    try {
      await renameDevice(renaming.id, name);
      await queryClient.invalidateQueries({ queryKey: qk.devices });
      setRenaming(null);
    } catch (err) {
      toast.error('Could not rename', errorMessage(err));
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Connected devices"
        description="Every device signed in to your account. Unlinking ends its session immediately."
        actions={<>
          <Button variant="outline" onClick={() => navigate('/pair/scan')}><ScanLine /> Scan code</Button>
          <Button onClick={() => navigate('/devices/pair')}><QrCode /> Link a device</Button>
        </>}
      />
      {isLoading ? <Skeleton className="h-48" /> : error ? <ErrorState error={error} onRetry={() => void refetch()} /> : active.length === 0 ? (
        <EmptyState icon={<Smartphone />} title="No devices" />
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {active.map((d) => {
            const online = Date.now() - new Date(d.last_active_at).getTime() < 10 * 60_000;
            return (
              <div key={d.id} className="flex items-start gap-3 rounded-2xl border bg-card p-4">
                <DeviceIcon d={d} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate font-medium">{d.device_name}</p>
                    {d.id === me?.id && <Badge>This device</Badge>}
                    <Badge tone={online ? 'success' : 'muted'}>{online ? 'Active' : 'Idle'}</Badge>
                  </div>
                  <dl className="mt-1 grid grid-cols-2 gap-x-3 text-xs text-muted-foreground">
                    <dt>Platform</dt><dd>{PLATFORM[d.platform]}{d.app_version ? ` · v${d.app_version}` : ''}</dd>
                    <dt>Last active</dt><dd>{formatRelative(d.last_active_at)}</dd>
                    <dt>Paired</dt><dd>{formatDateTime(d.paired_at)} {d.paired_via === 'qr' && '(QR)'}</dd>
                  </dl>
                </div>
                <div className="flex flex-col gap-1">
                  <Button size="icon-sm" variant="ghost" aria-label={`Rename ${d.device_name}`} onClick={() => { setRenaming(d); setName(d.device_name); }}><Pencil /></Button>
                  {d.id !== me?.id && <Button size="icon-sm" variant="ghost" className="text-destructive" aria-label={`Unlink ${d.device_name}`} onClick={() => setRevoking(d)}><Unlink /></Button>}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {revoked.length > 0 && (
        <div>
          <h2 className="mb-2 text-sm font-medium text-muted-foreground">Unlinked devices</h2>
          <ul className="space-y-1 text-sm text-muted-foreground">
            {revoked.map((d) => <li key={d.id}>{d.device_name} · {PLATFORM[d.platform]} · unlinked {formatDateTime(d.revoked_at)}</li>)}
          </ul>
        </div>
      )}
      <Dialog open={!!revoking} onClose={() => setRevoking(null)} title={`Unlink ${revoking?.device_name}?`}
        description="The device is signed out, its session is revoked and it immediately loses access to your transfers and files. You can link it again later by signing in."
        footer={<><Button variant="ghost" onClick={() => setRevoking(null)}>Cancel</Button><Button variant="destructive" loading={busy} onClick={() => void doRevoke()}><Unlink /> Unlink</Button></>} />
      <Dialog open={!!renaming} onClose={() => setRenaming(null)} title="Rename device"
        footer={<><Button variant="ghost" onClick={() => setRenaming(null)}>Cancel</Button><Button onClick={() => void doRename()}>Save</Button></>}>
        <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} aria-label="Device name" />
      </Dialog>
    </div>
  );
}
