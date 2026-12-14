// Authorises an upload: validates type/size, atomically reserves quota and creates the transfer row.
// The client may then PUT the object to the returned storage path; Storage RLS only accepts
// inserts for paths with an active reservation.
import { adminClient, HttpError, json, mapDbError, readJson, requireUser, serve, UUID_RE } from '../_shared/http.ts';

interface Body {
  clientId: string;
  deviceId?: string | null;
  fileName: string;
  sizeBytes: number;
  mimeType: string;
  contentHash?: string | null;
  source?: string;
}

const SOURCES = new Set(['upload', 'share', 'composer', 'capture', 'clipboard']);

serve(async (req) => {
  const admin = adminClient();
  const { user } = await requireUser(req, admin);
  const body = await readJson<Body>(req);

  if (!UUID_RE.test(body.clientId ?? '')) throw new HttpError(400, 'BAD_CLIENT_ID', 'clientId must be a UUID');
  if (body.deviceId && !UUID_RE.test(body.deviceId)) throw new HttpError(400, 'BAD_DEVICE_ID', 'deviceId must be a UUID');
  const fileName = String(body.fileName ?? '').trim();
  if (!fileName || fileName.length > 255) throw new HttpError(400, 'BAD_FILE_NAME', 'Invalid file name');
  const size = Number(body.sizeBytes);
  if (!Number.isSafeInteger(size) || size <= 0) throw new HttpError(400, 'QD_INVALID_SIZE', 'Invalid file size');
  const source = SOURCES.has(body.source ?? '') ? body.source : 'upload';

  let deviceId: string | null = null;
  if (body.deviceId) {
    const { data: dev } = await admin.from('devices').select('id').eq('id', body.deviceId).eq('user_id', user.id).is('revoked_at', null).maybeSingle();
    deviceId = dev?.id ?? null;
  }

  const { data, error } = await admin
    .rpc('qd_reserve_upload', {
      p_user: user.id,
      p_client_id: body.clientId,
      p_device_id: deviceId,
      p_file_name: fileName,
      p_bytes: size,
      p_mime: String(body.mimeType ?? ''),
      p_hash: body.contentHash ? String(body.contentHash).toLowerCase() : null,
      p_source: source,
      p_ttl_seconds: 900,
    })
    .single<{ transfer_id: string; storage_path: string; reservation_id: string; expires_at: string }>();
  if (error) throw mapDbError(error.message);

  return json({
    transferId: data.transfer_id,
    storagePath: data.storage_path,
    reservationId: data.reservation_id,
    expiresAt: data.expires_at,
    bucket: 'quickdrop-files',
  });
});
