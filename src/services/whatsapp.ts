import { isAndroid } from '@/adapters';
import { QuickDropNative, type NativeWhatsAppEvent } from '@/adapters/quickdropNative';
import { env } from '@/lib/env';
import { supabase } from '@/lib/supabase';
import type { UserPreferences, WhatsAppEvent, WhatsAppSyncRule } from '@/types/database';
import { qk, queryClient } from './queryClient';
import { currentDeviceId, currentUserId } from './session';

export async function fetchRules(): Promise<WhatsAppSyncRule[]> {
  const { data, error } = await supabase.from('whatsapp_sync_rules').select('*').order('conversation_label');
  if (error) throw error;
  return data as WhatsAppSyncRule[];
}

export type RuleInput = Pick<WhatsAppSyncRule, 'conversation_label'> &
  Partial<Pick<WhatsAppSyncRule, 'display_name' | 'phone_e164' | 'mode' | 'enabled' | 'is_group'>>;

export async function upsertRule(input: RuleInput): Promise<WhatsAppSyncRule> {
  const { data, error } = await supabase
    .from('whatsapp_sync_rules')
    .upsert({ ...input, conversation_label: input.conversation_label.trim() }, { onConflict: 'user_id,conversation_label' })
    .select('*')
    .single();
  if (error) throw error;
  return data as WhatsAppSyncRule;
}

export async function updateRule(id: string, patch: Partial<RuleInput>): Promise<void> {
  const { error } = await supabase.from('whatsapp_sync_rules').update(patch).eq('id', id);
  if (error) throw error;
}

export async function deleteRule(id: string): Promise<void> {
  const { error } = await supabase.from('whatsapp_sync_rules').delete().eq('id', id);
  if (error) throw error;
}

export async function fetchEvents(limit = 1000): Promise<WhatsAppEvent[]> {
  const { data, error } = await supabase
    .from('whatsapp_notification_events')
    .select('*')
    .order('received_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return data as WhatsAppEvent[];
}

export async function deleteEvents(filter: { ids?: string[]; ruleId?: string; all?: boolean }): Promise<void> {
  let q = supabase.from('whatsapp_notification_events').delete();
  if (filter.ids) q = q.in('id', filter.ids);
  else if (filter.ruleId) q = q.eq('sync_rule_id', filter.ruleId);
  else if (filter.all) q = q.not('id', 'is', null);
  else return;
  const { error } = await q;
  if (error) throw error;
}

export async function purgeExpiredEvents(): Promise<number> {
  const { data, error } = await supabase.rpc('qd_purge_expired_whatsapp_events');
  if (error) throw error;
  return Number(data ?? 0);
}

/** Group events into conversations for the WhatsApp inbox. */
export interface Conversation {
  label: string;
  rule: WhatsAppSyncRule | null;
  events: WhatsAppEvent[];
  last: WhatsAppEvent;
}

export function groupConversations(events: WhatsAppEvent[], rules: WhatsAppSyncRule[]): Conversation[] {
  const byLabel = new Map<string, WhatsAppEvent[]>();
  for (const e of events) {
    const list = byLabel.get(e.conversation_label) ?? [];
    list.push(e);
    byLabel.set(e.conversation_label, list);
  }
  const ruleByLabel = new Map(rules.map((r) => [r.conversation_label, r]));
  return Array.from(byLabel, ([label, list]) => {
    list.sort((a, b) => a.received_at.localeCompare(b.received_at));
    return { label, rule: ruleByLabel.get(label) ?? null, events: list, last: list[list.length - 1]! };
  }).sort((a, b) => b.last.received_at.localeCompare(a.last.received_at));
}

// ---------------------------------------------------------------------------
// Android native bridge
// ---------------------------------------------------------------------------

/** Push the current rules / switches to the native NotificationListenerService. */
export async function pushNativeConfig(prefs: UserPreferences | null | undefined, rules: WhatsAppSyncRule[]): Promise<void> {
  if (!isAndroid) return;
  const userId = currentUserId();
  if (!userId) return;
  await QuickDropNative.configureWhatsAppSync({
    enabled: !!prefs?.whatsapp_sync_enabled,
    paused: !!prefs?.whatsapp_sync_paused,
    rules: rules.map((r) => ({ id: r.id, label: r.conversation_label, mode: r.mode, enabled: r.enabled })),
    supabaseUrl: env.supabaseUrl,
    anonKey: env.supabaseAnonKey,
    userId,
    deviceId: currentDeviceId(),
  });
}

function toRow(e: NativeWhatsAppEvent, userId: string) {
  return {
    user_id: userId,
    device_id: currentDeviceId(),
    sync_rule_id: e.ruleId,
    conversation_label: e.conversationLabel.slice(0, 200),
    sender_label: (e.senderLabel || e.conversationLabel).slice(0, 200),
    sender_identity: e.senderIdentity?.slice(0, 300) ?? null,
    message_preview: e.messagePreview?.slice(0, 4000) ?? null,
    source_app: e.sourceApp === 'com.whatsapp.w4b' ? 'com.whatsapp.w4b' : 'com.whatsapp',
    notification_key: e.notificationKey.slice(0, 300),
    received_at: new Date(e.receivedAt).toISOString(),
    captured_at: new Date(e.capturedAt).toISOString(),
  };
}

/** Upload natively captured events (deduplicated by notification_key) and acknowledge them. */
export async function drainNativeEvents(): Promise<number> {
  if (!isAndroid) return 0;
  const userId = currentUserId();
  if (!userId) return 0;
  const { events } = await QuickDropNative.getPendingWhatsAppEvents();
  if (!events.length) return 0;
  const { error } = await supabase
    .from('whatsapp_notification_events')
    .upsert(events.map((e) => toRow(e, userId)), { onConflict: 'user_id,notification_key', ignoreDuplicates: true });
  if (error) throw error;
  await QuickDropNative.ackWhatsAppEvents({ keys: events.map((e) => e.notificationKey) });
  void queryClient.invalidateQueries({ queryKey: qk.waEvents });
  return events.length;
}
