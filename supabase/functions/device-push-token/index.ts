// Stores the phone's Firebase Cloud Messaging token so laptop replies can wake it.
import { requireDevice } from '../_shared/device.ts';
import { adminClient, HttpError, json, readJson, serve } from '../_shared/http.ts';

serve(async (req) => {
  const admin = adminClient();
  const { deviceId } = await requireDevice(req, admin);
  const { fcmToken } = await readJson<{ fcmToken?: string | null }>(req);
  if (fcmToken !== null && (typeof fcmToken !== 'string' || fcmToken.length < 20 || fcmToken.length > 4096)) {
    throw new HttpError(400, 'BAD_TOKEN', 'Invalid FCM token');
  }
  const { error } = await admin
    .from('device_credentials')
    .update({ fcm_token: fcmToken, updated_at: new Date().toISOString() })
    .eq('device_id', deviceId);
  if (error) throw new HttpError(500, 'DB_ERROR', error.message);
  return json({ ok: true });
});
