import { ArrowRight, BellRing, HardDrive, Inbox, MessageCircle, Monitor, Plus, Smartphone } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { CleanupDialog } from '@/components/CleanupDialog';
import { StorageMeter } from '@/components/StorageMeter';
import { TransferCard } from '@/components/TransferCard';
import { UploadQueue } from '@/components/UploadQueue';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, EmptyState, ErrorState, PageHeader, Skeleton } from '@/components/ui/primitives';
import { DropZone } from '@/features/file-transfer/DropZone';
import { useDevices, useTransfers, useWaEvents } from '@/hooks/queries';
import { formatRelative } from '@/lib/utils';
import { useSessionStore } from '@/services/session';
import type { Transfer } from '@/types/database';
import { deleteTransfers } from './transferActions';

export function DashboardPage() {
  const navigate = useNavigate();
  const thisDevice = useSessionStore((s) => s.device);
  const { data: transfers, isLoading, error, refetch } = useTransfers();
  const { data: devices } = useDevices();
  const { data: waEvents } = useWaEvents();
  const [pendingDelete, setPendingDelete] = useState<Transfer[] | null>(null);

  const recent = useMemo(() => (transfers ?? []).slice(0, 5), [transfers]);
  const reminders = useMemo(() => (transfers ?? []).filter((t) => t.remind_at && new Date(t.remind_at).getTime() <= Date.now() + 86400_000).slice(0, 5), [transfers]);
  const activeDevices = (devices ?? []).filter((d) => !d.revoked_at);
  const deviceNames = new Map((devices ?? []).map((d) => [d.id, d.device_name]));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dashboard"
        description={thisDevice ? `You're on ${thisDevice.device_name}` : 'Your personal information bridge across devices.'}
        actions={<Button onClick={() => navigate('/send')}><Plus /> Send content</Button>}
      />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <Card>
            <CardHeader><CardTitle>Quick upload</CardTitle></CardHeader>
            <CardContent><DropZone compact /></CardContent>
          </Card>
          <UploadQueue />
          <div>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-semibold">Recent transfers</h2>
              <Link to="/inbox" className="flex items-center gap-1 text-sm text-primary hover:underline">View all <ArrowRight className="size-4" /></Link>
            </div>
            {isLoading ? (
              <div className="space-y-3">{[0, 1].map((i) => <Skeleton key={i} className="h-24" />)}</div>
            ) : error ? (
              <ErrorState error={error} onRetry={() => void refetch()} />
            ) : recent.length === 0 ? (
              <EmptyState icon={<Inbox />} title="Nothing here yet" description="Send something from this device or your phone to see it here instantly." />
            ) : (
              <div className="space-y-3">
                {recent.map((t) => <TransferCard key={t.id} t={t} deviceName={t.device_id ? deviceNames.get(t.device_id) : undefined} onDelete={(x) => setPendingDelete([x])} />)}
              </div>
            )}
          </div>
        </div>
        <div className="space-y-5">
          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle className="flex items-center gap-2"><HardDrive className="size-4" /> Storage</CardTitle>
              <Link to="/storage" className="text-sm text-primary hover:underline">Manage</Link>
            </CardHeader>
            <CardContent><StorageMeter /></CardContent>
          </Card>
          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle>Devices</CardTitle>
              <Link to="/devices/pair" className="text-sm text-primary hover:underline">Link device</Link>
            </CardHeader>
            <CardContent className="space-y-3">
              {activeDevices.length === 0 && <p className="text-sm text-muted-foreground">No devices yet.</p>}
              {activeDevices.slice(0, 4).map((d) => {
                const online = Date.now() - new Date(d.last_active_at).getTime() < 10 * 60_000;
                const Icon = d.device_type === 'phone' || d.device_type === 'tablet' ? Smartphone : Monitor;
                return (
                  <div key={d.id} className="flex items-center gap-3">
                    <Icon className="size-4 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate text-sm">{d.device_name}{d.id === thisDevice?.id && ' (this device)'}</span>
                    <span className={online ? 'text-xs text-success' : 'text-xs text-muted-foreground'}>{online ? 'Active' : formatRelative(d.last_active_at)}</span>
                  </div>
                );
              })}
            </CardContent>
          </Card>
          {reminders.length > 0 && (
            <Card>
              <CardHeader><CardTitle className="flex items-center gap-2"><BellRing className="size-4" /> Follow-ups</CardTitle></CardHeader>
              <CardContent className="space-y-2">
                {reminders.map((t) => (
                  <Link key={t.id} to={`/inbox/${t.id}`} className="block truncate text-sm hover:underline">
                    {t.file_name ?? t.message_text?.slice(0, 60)} <span className="text-xs text-muted-foreground">· {formatRelative(t.remind_at)}</span>
                  </Link>
                ))}
              </CardContent>
            </Card>
          )}
          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle className="flex items-center gap-2"><MessageCircle className="size-4" /> WhatsApp</CardTitle>
              <Link to="/whatsapp" className="text-sm text-primary hover:underline">Open</Link>
            </CardHeader>
            <CardContent className="space-y-2">
              {(waEvents ?? []).slice(0, 3).map((e) => (
                <Link key={e.id} to={`/whatsapp/conversation/${encodeURIComponent(e.conversation_label)}`} className="block rounded-lg p-1 hover:bg-muted">
                  <p className="truncate text-sm font-medium">{e.conversation_label}</p>
                  <p className="truncate text-xs text-muted-foreground">{e.message_preview ?? '(no preview available)'}</p>
                </Link>
              ))}
              {!waEvents?.length && <p className="text-sm text-muted-foreground">No synced WhatsApp notifications yet.</p>}
            </CardContent>
          </Card>
        </div>
      </div>
      <CleanupDialog open={!!pendingDelete} items={pendingDelete ?? []} onClose={() => setPendingDelete(null)} onConfirm={() => deleteTransfers(pendingDelete ?? [])} />
    </div>
  );
}
