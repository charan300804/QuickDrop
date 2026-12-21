import { App as CapApp } from '@capacitor/app';
import { useEffect } from 'react';
import { isAndroid } from '@/adapters';
import { QuickDropNative } from '@/adapters/quickdropNative';
import { toast } from '@/components/ui/toast';
import { supabase } from '@/lib/supabase';
import { errorMessage } from '@/lib/utils';
import { heartbeat, registerThisDevice } from '@/services/devices';
import { onOutboxEvent, processOutbox, recoverInterruptedJobs } from '@/services/outbox';
import { qk, queryClient } from '@/services/queryClient';
import { useSessionStore } from '@/services/session';
import { catchUp, startSync, stopSync } from '@/services/sync';
import { drainNativeEvents, ensureDeviceSyncToken, purgeExpiredEvents } from '@/services/whatsapp';
import type { Device } from '@/types/database';
import { startShareReceiver } from '@/features/universal-capture/shareReceiver';
import { useReminders } from '@/hooks/useReminders';
import { router } from './router';

/** Wires authentication, device registration, realtime sync, the outbox and native bridges. */
export function Bootstrap() {
  const userId = useSessionStore((s) => s.session?.user.id ?? null);
  const device = useSessionStore((s) => s.device);
  useReminders();

  // Auth session
  useEffect(() => {
    const { setSession } = useSessionStore.getState();
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      setSession(session);
      if (event === 'PASSWORD_RECOVERY') void router.navigate('/reset-password');
      if (event === 'SIGNED_OUT') {
        useSessionStore.getState().setDevice(null);
        queryClient.clear();
      }
      if (isAndroid) {
        void QuickDropNative.setAccessToken({
          accessToken: session?.access_token ?? null,
          expiresAt: session?.expires_at ? session.expires_at * 1000 : null,
        }).catch(() => undefined);
      }
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  // Per-user lifecycle
  useEffect(() => {
    if (!userId) {
      stopSync();
      return;
    }
    let cancelled = false;
    registerThisDevice()
      .then((d) => !cancelled && useSessionStore.getState().setDevice(d))
      .catch(async (err) => {
        const msg = errorMessage(err);
        if (msg.includes('QD_DEVICE_REVOKED')) {
          toast.error('This device was unlinked', 'Sign in again to link it.');
          await supabase.auth.signOut({ scope: 'local' });
        } else {
          useSessionStore.getState().setDevice(null, msg);
        }
      });
    const stop = startSync(userId);
    void recoverInterruptedJobs().then(processOutbox);
    void purgeExpiredEvents().catch(() => undefined);
    const offOutbox = onOutboxEvent(({ type, job }) => {
      if (type === 'completed') void queryClient.invalidateQueries({ queryKey: qk.transfers });
      if (type === 'failed' && job.kind === 'file') toast.error(`Upload failed: ${job.fileName}`, job.lastError ?? undefined);
    });
    return () => {
      cancelled = true;
      offOutbox();
      stop();
    };
  }, [userId]);

  // Android: give this phone its device sync token once it is registered, so WhatsApp previews
  // upload and replies are sent while QuickDrop is closed.
  useEffect(() => {
    if (!isAndroid || !device) return;
    void ensureDeviceSyncToken().catch(() => undefined);
  }, [device]);

  // Heartbeat + revocation watch
  useEffect(() => {
    if (!device) return;
    const t = setInterval(() => void heartbeat(device.id).catch(() => undefined), 5 * 60_000);
    const unsub = queryClient.getQueryCache().subscribe((e) => {
      if (e.query.queryKey[0] !== qk.devices[0]) return;
      const list = e.query.state.data as Device[] | undefined;
      const me = list?.find((d) => d.id === device.id);
      if (me?.revoked_at) {
        toast.error('This device was unlinked from your account');
        void supabase.auth.signOut({ scope: 'local' });
      }
    });
    return () => {
      clearInterval(t);
      unsub();
    };
  }, [device]);

  // Android: share sheet, WhatsApp capture bridge, resume handling
  useEffect(() => {
    if (!isAndroid || !userId) return;
    const handles: Array<Promise<{ remove(): Promise<void> }>> = [];
    const stopShares = startShareReceiver();
    handles.push(QuickDropNative.addListener('whatsAppEvent', () => void drainNativeEvents().catch(() => undefined)));
    handles.push(
      CapApp.addListener('appStateChange', ({ isActive }) => {
        if (isActive) {
          catchUp();
          void drainNativeEvents().catch(() => undefined);
        }
      }),
    );
    void drainNativeEvents().catch(() => undefined);
    return () => {
      stopShares();
      handles.forEach((h) => void h.then((x) => x.remove()));
    };
  }, [userId]);

  return null;
}
