// The phone reports whether it handed the reply to WhatsApp's notification Reply action.
import { requireDevice } from '../_shared/device.ts';
import { adminClient, HttpError, json, mapDbError, readJson, serve, UUID_RE } from '../_shared/http.ts';

const ERROR_CODES = new Set(['NO_ACTIVE_NOTIFICATION', 'SEND_FAILED', 'SYNC_PAUSED', 'UNKNOWN']);

serve(async (req) => {
  const admin = adminClient();
  const { userId, deviceId } = await requireDevice(req, admin);
  const body = await readJson<{ requestId?: string; ok?: boolean; error?: string }>(req);
  if (!UUID_RE.test(body.requestId ?? '')) throw new HttpError(400, 'BAD_REQUEST_ID', 'Invalid requestId');
  const code = body.ok ? null : ERROR_CODES.has(body.error ?? '') ? body.error : 'UNKNOWN';
  const { data, error } = await admin.rpc('qd_finish_reply', {
    p_user: userId, p_device: deviceId, p_request: body.requestId, p_ok: !!body.ok, p_error: code,
  }).single();
  if (error) throw mapDbError(error.message);
  return json({ reply: data });
});
