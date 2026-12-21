// A signed-in device asks the phone to reply to a WhatsApp chat through WhatsApp's own notification
// Reply action. Records the request, then wakes the phone with a Firebase data message.
// When the reply was already sent on the phone itself, `localResult` records it without a push.
import { sendDataMessage } from '../_shared/fcm.ts';
import { adminClient, HttpError, json, readJson, requireUser, serve, UUID_RE } from '../_shared/http.ts';

interface Body {
  conversationLabel?: string;
  text?: string;
  sourceDeviceId?: string | null;
  localResult?: { ok: boolean; error?: string } | null;
}

serve(async (req) => {
  const admin = adminClient();
  const { user } = await requireUser(req, admin);
  const body = await readJson<Body>(req);
  const label = (body.conversationLabel ?? '').trim();
  const text = (body.text ?? '').trim();
  if (!label || label.length > 200) throw new HttpError(400, 'BAD_CONVERSATION', 'Invalid conversation');
  if (!text || text.length > 4000) throw new HttpError(400, 'BAD_TEXT', 'Reply must be 1–4000 characters');
  let source: string | null = null;
  if (body.sourceDeviceId && UUID_RE.test(body.sourceDeviceId)) {
    const { data: own } = await admin.from('devices').select('id').eq('id', body.sourceDeviceId).eq('user_id', user.id).is('revoked_at', null).maybeSingle();
    source = own?.id ?? null;
  }

  const { data: conv } = await admin
    .from('whatsapp_conversations')
    .select('reply_device_id, reply_ready_at')
    .eq('user_id', user.id)
    .eq('conversation_label', label)
    .maybeSingle<{ reply_device_id: string | null; reply_ready_at: string | null }>();
  if (body.localResult) {
    // Already handed to WhatsApp on the phone the user typed on: record it, whatever the server knew.
    const target = source ?? conv?.reply_device_id ?? null;
    const ok = !!body.localResult.ok;
    const { data, error } = await admin.from('whatsapp_reply_requests').insert({
      user_id: user.id, conversation_label: label, message_text: text, target_device_id: target, source_device_id: source,
      status: ok ? 'sent_to_whatsapp' : 'failed', error_code: ok ? null : (body.localResult.error ?? 'UNKNOWN').slice(0, 64),
      attempts: 1, sent_at: ok ? new Date().toISOString() : null,
    }).select('*').single();
    if (error) throw new HttpError(500, 'DB_ERROR', error.message);
    return json({ reply: data, push: 'not_needed' });
  }

  const target = conv?.reply_device_id ?? null;
  if (!target) throw new HttpError(409, 'NO_REPLY_DEVICE', 'No phone has a WhatsApp notification from this chat to reply to');

  const { data: reply, error } = await admin.from('whatsapp_reply_requests').insert({
    user_id: user.id, conversation_label: label, message_text: text, target_device_id: target, source_device_id: source,
  }).select('*').single();
  if (error) throw new HttpError(500, 'DB_ERROR', error.message);

  // Wake the phone. If push is unavailable the request stays queued and the phone claims it the next
  // time QuickDrop or its notification listener starts.
  const { data: cred } = await admin.from('device_credentials').select('fcm_token').eq('device_id', target).maybeSingle<{ fcm_token: string | null }>();
  let push: 'sent' | 'no_push_token' | 'not_configured' | 'failed' = 'no_push_token';
  if (cred?.fcm_token) {
    try {
      const r = await sendDataMessage(cred.fcm_token, { type: 'wa_reply', requestId: reply.id });
      if (r.ok) push = 'sent';
      else {
        push = 'failed';
        if (r.unregistered) await admin.from('device_credentials').update({ fcm_token: null }).eq('device_id', target);
      }
    } catch (err) {
      push = err instanceof HttpError && err.code === 'PUSH_NOT_CONFIGURED' ? 'not_configured' : 'failed';
      console.error('FCM send failed', err);
    }
  }
  return json({ reply, push });
});
