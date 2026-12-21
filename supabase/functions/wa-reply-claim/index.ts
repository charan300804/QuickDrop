// The phone claims reply requests addressed to it (one by id after a push, or all queued ones).
import { requireDevice } from '../_shared/device.ts';
import { adminClient, HttpError, json, mapDbError, readJson, serve, UUID_RE } from '../_shared/http.ts';

serve(async (req) => {
  const admin = adminClient();
  const { userId, deviceId } = await requireDevice(req, admin);
  const { requestId } = await readJson<{ requestId?: string | null }>(req);
  if (requestId != null && !UUID_RE.test(requestId)) throw new HttpError(400, 'BAD_REQUEST_ID', 'Invalid requestId');
  const { data, error } = await admin.rpc('qd_claim_replies', { p_user: userId, p_device: deviceId, p_request: requestId ?? null });
  if (error) throw mapDbError(error.message);
  const replies = (data ?? []) as Array<{ id: string; conversation_label: string; message_text: string }>;
  return json({ replies: replies.map((r) => ({ id: r.id, conversationLabel: r.conversation_label, text: r.message_text })) });
});
