// Unlinks a device: marks it revoked and deletes its auth session so it can no longer refresh tokens.
// RLS (qd_session_revoked) blocks its remaining access token immediately.
import { adminClient, HttpError, json, readJson, requireUser, serve, UUID_RE } from '../_shared/http.ts';

serve(async (req) => {
  const admin = adminClient();
  const { user } = await requireUser(req, admin);
  const body = await readJson<{ deviceId?: string }>(req);
  if (!UUID_RE.test(body.deviceId ?? '')) throw new HttpError(400, 'BAD_DEVICE_ID', 'Invalid deviceId');
  const { data, error } = await admin.rpc('qd_revoke_device', { p_user: user.id, p_device: body.deviceId }).single();
  if (error) {
    if (error.message.includes('QD_NOT_FOUND')) throw new HttpError(404, 'NOT_FOUND', 'Device not found');
    throw new HttpError(500, 'DB_ERROR', error.message);
  }
  return json({ device: data });
});
