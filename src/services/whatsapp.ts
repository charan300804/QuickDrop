import { isAndroid } from '@/adapters';
import { QuickDropNative } from '@/adapters/quickdropNative';
import { env } from '@/lib/env';
import { supabase } from '@/lib/supabase';
import type {
  ReplyStatus,
  UserPreferences,
  WhatsAppConversation,
  WhatsAppEvent,
  WhatsAppReplyRequest,
  WhatsAppSyncRule,
} from '@/types/database';
import { ApiError, callFunction } from './api';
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

export async function fetchConversations(): Promise<WhatsAppConversation[]> {
  const { data, error } = await supabase
    .from('whatsapp_conversations')
    .select('*')
    .order('last_message_at', { ascending: false, nullsFirst: false })
    .limit(500);
  if (error) throw error;
  return data as WhatsAppConversation[];
}

export async function fetchReplies(limit = 500): Promise<WhatsAppReplyRequest[]> {
  const { data, error } = await supabase
    .from('whatsapp_reply_requests')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return data as WhatsAppReplyRequest[];
}

export async function deleteConversation(label: string): Promise<void> {
  const del = (table: string) => supabase.from(table).delete().eq('conversation_label', label);
  for (const table of ['whatsapp_notification_events', 'whatsapp_reply_requests', 'whatsapp_conversations']) {
    const { error } = await del(table);
    if (error) throw error;
  }
}

// ---------------------------------------------------------------------------
// Replies from QuickDrop
// ---------------------------------------------------------------------------

/** How a reply is shown. Never claims delivery: the furthest state is "handed to WhatsApp". */
export function replyStatusLabel(r: Pick<WhatsAppReplyRequest, 'status' | 'error_code'>): string {
  switch (r.status) {
    case 'queued':
      return 'Waiting for your phone';
    case 'sending':
      return 'Sending from your phone…';
    case 'sent_to_whatsapp':
      return 'Sent to WhatsApp on your phone';
    case 'failed':
      return `Not sent: ${replyErrorText(r.error_code)}`;
  }
}

export function replyErrorText(code: string | null): string {
  switch (code) {
    case 'NO_ACTIVE_NOTIFICATION':
      return 'your phone has no recent notification from this chat. Wait for their next message, or reply in WhatsApp.';
    case 'NO_CONFIRMATION':
      return "your phone didn't confirm it. Check WhatsApp before sending again.";
    case 'SYNC_PAUSED':
      return 'WhatsApp sync is paused or off on your phone.';
    case 'DEVICE_REVOKED':
      return 'the phone was unlinked.';
    case 'SEND_FAILED':
      return 'WhatsApp refused the reply.';
    default:
      return 'something went wrong on your phone.';
  }
}

export const isFinalReply = (status: ReplyStatus) => status === 'sent_to_whatsapp' || status === 'failed';

export interface SendReplyResult {
  reply: WhatsAppReplyRequest;
  /** How the phone was reached: directly on this phone, by push, or it will pick it up later. */
  push: 'not_needed' | 'sent' | 'no_push_token' | 'not_configured' | 'failed';
}

/**
 * Reply to a WhatsApp chat from QuickDrop. On the phone that holds the chat's notification, the reply
 * goes straight through WhatsApp's Reply action; anywhere else the phone is asked to send it.
 */
export async function sendReply(label: string, text: string): Promise<SendReplyResult> {
  const body = { conversationLabel: label, text: text.trim(), sourceDeviceId: currentDeviceId() };
  if (isAndroid) {
    const { labels } = await QuickDropNative.getReplyableConversations();
    if (labels.includes(label)) {
      const local = await QuickDropNative.sendWhatsAppReply({ label, text: body.text });
      try {
        const res = await callFunction<SendReplyResult>('wa-reply-send', { ...body, localResult: { ok: local.ok, error: local.error } });
        mergeReply(res.reply);
        return res;
      } catch (err) {
        if (!local.ok) throw err;
        throw new ApiError('SENT_NOT_RECORDED', 'WhatsApp has it, but QuickDrop could not add it to this chat’s history.');
      }
    }
  }
  const res = await callFunction<SendReplyResult>('wa-reply-send', body);
  mergeReply(res.reply);
  return res;
}

function mergeReply(r: WhatsAppReplyRequest) {
  queryClient.setQueryData<WhatsAppReplyRequest[]>(qk.waReplies, (list) => [r, ...(list ?? []).filter((x) => x.id !== r.id)]);
}

/** One line in a chat thread: an incoming preview, or a reply sent from QuickDrop. */
export type ThreadItem =
  | { kind: 'incoming'; id: string; at: string; sender: string; text: string | null; event: WhatsAppEvent }
  | { kind: 'reply'; id: string; at: string; text: string; reply: WhatsAppReplyRequest };

export function buildThread(label: string, events: WhatsAppEvent[], replies: WhatsAppReplyRequest[]): ThreadItem[] {
  const items: ThreadItem[] = [
    ...events
      .filter((e) => e.conversation_label === label)
      .map((e): ThreadItem => ({ kind: 'incoming', id: e.id, at: e.received_at, sender: e.sender_label, text: e.message_preview, event: e })),
    ...replies
      .filter((r) => r.conversation_label === label)
      .map((r): ThreadItem => ({ kind: 'reply', id: r.id, at: r.sent_at ?? r.created_at, text: r.message_text, reply: r })),
  ];
  return items.sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
}

/** Can a reply be sent to this chat from QuickDrop right now? */
export function replyAvailability(conv: WhatsAppConversation | undefined): { ok: boolean; reason: string | null } {
  if (!conv) return { ok: false, reason: 'No message from this chat has reached QuickDrop yet.' };
  if (!conv.reply_device_id || !conv.reply_ready_at) {
    return { ok: false, reason: 'Your phone has no recent WhatsApp notification from this chat to reply to. Replying works again after their next message.' };
  }
  return { ok: true, reason: null };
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
    captureMode: prefs?.whatsapp_capture_mode === 'selected' ? 'selected' : 'all',
    rules: rules.map((r) => ({ id: r.id, label: r.conversation_label, mode: r.mode, enabled: r.enabled })),
    supabaseUrl: env.supabaseUrl,
    anonKey: env.supabaseAnonKey,
    userId,
    deviceId: currentDeviceId(),
  });
}

/**
 * Make sure this phone has its device sync token, so captured previews upload and replies are sent
 * while QuickDrop is closed. Issued once per device; a new one replaces the old.
 */
export async function ensureDeviceSyncToken(force = false): Promise<void> {
  if (!isAndroid) return;
  const deviceId = currentDeviceId();
  if (!deviceId) return;
  if (!force) {
    const { present } = await QuickDropNative.hasDeviceSyncToken();
    if (present) return;
  }
  const { token } = await callFunction<{ token: string }>('device-sync-token', { deviceId });
  await QuickDropNative.setDeviceSyncToken({ token });
}

/** Upload natively captured events now (the phone also does this on its own in the background). */
export async function drainNativeEvents(): Promise<void> {
  if (!isAndroid || !currentUserId()) return;
  await QuickDropNative.flushWhatsAppQueue();
}
