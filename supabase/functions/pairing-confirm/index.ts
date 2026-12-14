// Called by the newly paired device after it has a session: links the pairing record to the device.
import { adminClient, HttpError, json, readJson, requireUser, serve, UUID_RE } from '../_shared/http.ts';

serve(async (req) => {
  const admin = adminClient();
  const { user } = await requireUser(req, admin);
  const body = await readJson<{ pairingId?: string; deviceId?: string }>(req);
  if (!UUID_RE.test(body.pairingId ?? '') || !UUID_RE.test(body.deviceId ?? '')) {
    throw new HttpError(400, 'BAD_INPUT', 'pairingId and deviceId are required');
  }
  const { data: session } = await admin
    .from('device_pairing_sessions')
    .select('id, user_id, consumed_at, consumed_by_device_id')
    .eq('id', body.pairingId!)
    .maybeSingle();
  if (!session || session.user_id !== user.id || !session.consumed_at) throw new HttpError(404, 'PAIRING_INVALID', 'Pairing not found');
  if (session.consumed_by_device_id) throw new HttpError(409, 'PAIRING_USED', 'Pairing already confirmed');
  if (Date.now() - new Date(session.consumed_at).getTime() > 10 * 60_000) throw new HttpError(410, 'PAIRING_EXPIRED', 'Pairing confirmation window expired');

  const { data: device } = await admin.from('devices').select('id').eq('id', body.deviceId!).eq('user_id', user.id).is('revoked_at', null).maybeSingle();
  if (!device) throw new HttpError(404, 'DEVICE_NOT_FOUND', 'Device not registered');

  const { error } = await admin.rpc('qd_mark_pairing_device', { p_session: session.id, p_device: device.id });
  if (error) throw new HttpError(500, 'DB_ERROR', error.message);
  return json({ ok: true });
});
