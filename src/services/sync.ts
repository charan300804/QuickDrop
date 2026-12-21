import type { RealtimeChannel, RealtimePostgresChangesPayload } from '@supabase/supabase-js';
import { create } from 'zustand';
import { supabase } from '@/lib/supabase';
import type { Device, Transfer, WhatsAppConversation, WhatsAppEvent, WhatsAppReplyRequest, WhatsAppSyncRule } from '@/types/database';
import { processOutbox } from './outbox';
import { qk, queryClient } from './queryClient';
import { mergeTransfer, removeTransfers } from './transfers';

export type SyncStatus = 'offline' | 'connecting' | 'live' | 'error';

interface SyncState {
  status: SyncStatus;
  lastSyncedAt: number | null;
  setStatus(s: SyncStatus): void;
}

export const useSyncStore = create<SyncState>((set) => ({
  status: 'connecting',
  lastSyncedAt: null,
  setStatus: (status) => set((prev) => ({ status, lastSyncedAt: status === 'live' ? Date.now() : prev.lastSyncedAt })),
}));

type Row = { id: string; updated_at?: string };

function mergeById<T extends Row>(list: T[] | undefined, row: T, sort?: (a: T, b: T) => number): T[] {
  const current = list ?? [];
  const i = current.findIndex((r) => r.id === row.id);
  if (i >= 0) {
    const existing = current[i]!;
    if (existing.updated_at && row.updated_at && existing.updated_at > row.updated_at) return current;
    const copy = current.slice();
    copy[i] = row;
    return copy;
  }
  const next = [row, ...current];
  return sort ? next.sort(sort) : next;
}

function handle<T extends Row>(
  payload: RealtimePostgresChangesPayload<T>,
  key: readonly unknown[],
  sort?: (a: T, b: T) => number,
) {
  if (payload.eventType === 'DELETE') {
    const id = (payload.old as Partial<T>).id;
    if (id) queryClient.setQueryData<T[]>(key, (list) => list?.filter((r) => r.id !== id));
    return;
  }
  queryClient.setQueryData<T[]>(key, (list) => (list ? mergeById(list, payload.new as T, sort) : list));
}

let channel: RealtimeChannel | null = null;
let everSubscribed = false;
let usageTimer: ReturnType<typeof setTimeout> | null = null;

function refreshUsageSoon() {
  if (usageTimer) clearTimeout(usageTimer);
  usageTimer = setTimeout(() => void queryClient.invalidateQueries({ queryKey: qk.usage }), 1500);
}

/** Re-fetch everything that may have changed while disconnected. */
export function catchUp() {
  void queryClient.invalidateQueries();
  void processOutbox();
}

export function startSync(userId: string): () => void {
  stopSync();
  const filter = `user_id=eq.${userId}`;
  useSyncStore.getState().setStatus(navigator.onLine === false ? 'offline' : 'connecting');

  channel = supabase
    .channel(`qd-user-${userId}`)
    .on<Transfer>('postgres_changes', { event: '*', schema: 'public', table: 'transfers', filter }, (p) => {
      if (p.eventType === 'DELETE') {
        const id = (p.old as Partial<Transfer>).id;
        if (id) queryClient.setQueryData<Transfer[]>(qk.transfers, (l) => (l ? removeTransfers(l, [id]) : l));
      } else {
        queryClient.setQueryData<Transfer[]>(qk.transfers, (l) => (l ? mergeTransfer(l, p.new as Transfer) : l));
        queryClient.setQueryData(qk.transfer((p.new as Transfer).id), p.new);
      }
      refreshUsageSoon();
    })
    // DELETE events cannot be filtered server-side; they only carry the primary key, so listen unfiltered.
    .on<Transfer>('postgres_changes', { event: 'DELETE', schema: 'public', table: 'transfers' }, (p) => {
      const id = (p.old as Partial<Transfer>).id;
      if (id) queryClient.setQueryData<Transfer[]>(qk.transfers, (l) => (l ? removeTransfers(l, [id]) : l));
      refreshUsageSoon();
    })
    .on<Device>('postgres_changes', { event: '*', schema: 'public', table: 'devices', filter }, (p) => handle(p, qk.devices))
    .on<WhatsAppSyncRule>('postgres_changes', { event: '*', schema: 'public', table: 'whatsapp_sync_rules', filter }, (p) =>
      handle(p, qk.waRules, (a, b) => a.conversation_label.localeCompare(b.conversation_label)),
    )
    .on<WhatsAppEvent>('postgres_changes', { event: '*', schema: 'public', table: 'whatsapp_notification_events', filter }, (p) =>
      handle(p, qk.waEvents, (a, b) => b.received_at.localeCompare(a.received_at)),
    )
    .on<WhatsAppEvent>('postgres_changes', { event: 'DELETE', schema: 'public', table: 'whatsapp_notification_events' }, (p) => {
      const id = (p.old as Partial<WhatsAppEvent>).id;
      if (id) queryClient.setQueryData<WhatsAppEvent[]>(qk.waEvents, (l) => l?.filter((e) => e.id !== id));
    })
    .on<WhatsAppConversation>('postgres_changes', { event: '*', schema: 'public', table: 'whatsapp_conversations', filter }, (p) =>
      handle(p, qk.waConversations, (a, b) => (b.last_message_at ?? '').localeCompare(a.last_message_at ?? '')),
    )
    .on<WhatsAppReplyRequest>('postgres_changes', { event: '*', schema: 'public', table: 'whatsapp_reply_requests', filter }, (p) =>
      handle(p, qk.waReplies, (a, b) => b.created_at.localeCompare(a.created_at)),
    )
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'storage_usage_snapshots', filter }, () => {
      void queryClient.invalidateQueries({ queryKey: qk.usage });
      void queryClient.invalidateQueries({ queryKey: qk.snapshots });
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'storage_settings', filter }, () => {
      void queryClient.invalidateQueries({ queryKey: qk.storageSettings });
      void queryClient.invalidateQueries({ queryKey: qk.usage });
    })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'device_pairing_sessions', filter }, (p) => {
      queryClient.setQueryData(qk.pairing((p.new as { id: string }).id), p.new);
      void queryClient.invalidateQueries({ queryKey: qk.devices });
    })
    .subscribe((status) => {
      const set = useSyncStore.getState().setStatus;
      if (status === 'SUBSCRIBED') {
        set('live');
        // On every (re)subscription fetch anything missed while disconnected.
        if (everSubscribed) catchUp();
        everSubscribed = true;
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        set(navigator.onLine === false ? 'offline' : 'error');
      } else if (status === 'CLOSED') {
        set('offline');
      }
    });

  const onOnline = () => {
    useSyncStore.getState().setStatus('connecting');
    catchUp();
  };
  const onOffline = () => useSyncStore.getState().setStatus('offline');
  const onVisible = () => {
    if (document.visibilityState === 'visible') catchUp();
  };
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);
  document.addEventListener('visibilitychange', onVisible);

  return () => {
    window.removeEventListener('online', onOnline);
    window.removeEventListener('offline', onOffline);
    document.removeEventListener('visibilitychange', onVisible);
    stopSync();
  };
}

export function stopSync() {
  if (channel) {
    void supabase.removeChannel(channel);
    channel = null;
  }
  everSubscribed = false;
}
