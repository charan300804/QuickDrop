// Creates a short-lived (120 s), single-use pairing token. Only its SHA-256 hash is stored.
import { adminClient, HttpError, json, readJson, requireUser, serve, sha256Hex, UUID_RE } from '../_shared/http.ts';

const TTL_SECONDS = 120;

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

serve(async (req) => {
  const admin = adminClient();
  const { user } = await requireUser(req, admin);
  const body = await readJson<{ deviceId?: string }>(req).catch(() => ({} as { deviceId?: string }));
  let deviceId: string | null = null;
  if (body.deviceId) {
    if (!UUID_RE.test(body.deviceId)) throw new HttpError(400, 'BAD_DEVICE_ID', 'Invalid deviceId');
    const { data } = await admin.from('devices').select('id').eq('id', body.deviceId).eq('user_id', user.id).is('revoked_at', null).maybeSingle();
    deviceId = data?.id ?? null;
  }

  const token = randomToken();
  const tokenHash = await sha256Hex(token);
  const { data, error } = await admin
    .rpc('qd_create_pairing', { p_user: user.id, p_device: deviceId, p_token_hash: tokenHash, p_ttl_seconds: TTL_SECONDS })
    .single<{ id: string; expires_at: string }>();
  if (error) throw new HttpError(500, 'DB_ERROR', error.message);

  return json({ pairingId: data.id, token, expiresAt: data.expires_at, ttlSeconds: TTL_SECONDS });
});
