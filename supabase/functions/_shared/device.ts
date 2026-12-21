// Device-token authentication for the Android notification listener, which runs while the app is
// closed and therefore has no fresh Supabase session. The token is issued by device-sync-token to a
// signed-in device; only its SHA-256 hash is stored, in device_credentials (service role only).
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.120.0';
import { HttpError, sha256Hex } from './http.ts';

export interface DeviceContext {
  userId: string;
  deviceId: string;
}

export function randomToken(bytes = 32): string {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function requireDevice(req: Request, admin: SupabaseClient): Promise<DeviceContext> {
  const token = req.headers.get('x-quickdrop-device-token') ?? '';
  if (token.length < 32 || token.length > 128) throw new HttpError(401, 'DEVICE_UNAUTHENTICATED', 'Missing or malformed device token');
  const hash = await sha256Hex(token);
  const { data, error } = await admin
    .from('device_credentials')
    .select('device_id, user_id, devices!inner(revoked_at)')
    .eq('sync_token_hash', hash)
    .maybeSingle<{ device_id: string; user_id: string; devices: { revoked_at: string | null } }>();
  if (error) throw new HttpError(500, 'DB_ERROR', error.message);
  if (!data || data.devices.revoked_at) throw new HttpError(401, 'DEVICE_UNAUTHENTICATED', 'Unknown or revoked device token');
  return { userId: data.user_id, deviceId: data.device_id };
}
