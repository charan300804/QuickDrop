// Receives WhatsApp notification previews captured on the phone (device-token auth, works while the
// app is closed). Deduplicated on notification key; also maintains the conversation list.
import { requireDevice } from '../_shared/device.ts';
import { adminClient, json, mapDbError, readJson, serve } from '../_shared/http.ts';

serve(async (req) => {
  const admin = adminClient();
  const { userId, deviceId } = await requireDevice(req, admin);
  const { events } = await readJson<{ events?: unknown }>(req);
  const { data, error } = await admin.rpc('qd_wa_ingest', { p_user: userId, p_device: deviceId, p_events: events ?? null });
  if (error) throw mapDbError(error.message);
  return json({ stored: data ?? 0 });
});
