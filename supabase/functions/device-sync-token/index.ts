// Issues the long-lived sync token for the caller's own Android device. Re-issuing replaces the
// previous token. Only its SHA-256 hash is stored; revoking the device deletes it.
import { randomToken } from '../_shared/device.ts';
import { adminClient, HttpError, json, readJson, requireUser, serve, sha256Hex, UUID_RE } from '../_shared/http.ts';

serve(async (req) => {
  const admin = adminClient();
  const { user } = await requireUser(req, admin);
  const body = await readJson<{ deviceId?: string }>(req);
  if (!UUID_RE.test(body.deviceId ?? '')) throw new HttpError(400, 'BAD_DEVICE_ID', 'Invalid deviceId');
  const { data: device } = await admin
    .from('devices')
    .select('id, platform')
    .eq('id', body.deviceId!)
    .eq('user_id', user.id)
    .is('revoked_at', null)
    .maybeSingle<{ id: string; platform: string }>();
  if (!device) throw new HttpError(404, 'NOT_FOUND', 'Device not found');
  if (device.platform !== 'android') throw new HttpError(400, 'NOT_ANDROID', 'Only the Android app needs a sync token');

  const token = randomToken();
  const { error } = await admin.from('device_credentials').upsert(
    { device_id: device.id, user_id: user.id, sync_token_hash: await sha256Hex(token), updated_at: new Date().toISOString() },
    { onConflict: 'device_id' },
  );
  if (error) throw new HttpError(500, 'DB_ERROR', error.message);
  return json({ token });
});
