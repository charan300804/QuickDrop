// Redeems a pairing token scanned from a QR code.
// - Token must exist, be unexpired and unused; it is consumed atomically (single use).
// - If the scanning device is already signed in, it must be the same account.
// - If it is not signed in, a one-time email OTP token hash is issued so the device can
//   establish its own Supabase session (supabase.auth.verifyOtp). No password is transferred.
import { adminClient, HttpError, json, optionalUser, readJson, serve, sha256Hex } from '../_shared/http.ts';

serve(async (req) => {
  const admin = adminClient();
  const body = await readJson<{ token?: string }>(req);
  const token = String(body.token ?? '');
  if (!/^[A-Za-z0-9_-]{40,64}$/.test(token)) throw new HttpError(400, 'BAD_TOKEN', 'Invalid pairing code');

  const caller = await optionalUser(req, admin);
  const tokenHash = await sha256Hex(token);

  // Peek first so a signed-in user of a *different* account cannot burn someone else's token.
  const { data: peek } = await admin
    .from('device_pairing_sessions')
    .select('id, user_id, expires_at, consumed_at')
    .eq('token_hash', tokenHash)
    .maybeSingle();
  if (!peek) throw new HttpError(404, 'PAIRING_INVALID', 'This pairing code is not valid.');
  if (peek.consumed_at) throw new HttpError(410, 'PAIRING_USED', 'This pairing code has already been used.');
  if (new Date(peek.expires_at).getTime() <= Date.now()) throw new HttpError(410, 'PAIRING_EXPIRED', 'This pairing code has expired.');
  if (caller && caller.user.id !== peek.user_id) {
    throw new HttpError(403, 'PAIRING_ACCOUNT_MISMATCH', 'This code belongs to a different QuickDrop account. Sign out first.');
  }

  const { data: consumed, error } = await admin.rpc('qd_consume_pairing', { p_token_hash: tokenHash }).single<{ id: string | null; user_id: string | null }>();
  if (error) throw new HttpError(500, 'DB_ERROR', error.message);
  if (!consumed?.id) throw new HttpError(410, 'PAIRING_USED', 'This pairing code has expired or was already used.');

  if (caller) {
    return json({ pairingId: consumed.id, alreadySignedIn: true });
  }

  const { data: userData, error: userErr } = await admin.auth.admin.getUserById(consumed.user_id!);
  if (userErr || !userData.user?.email) throw new HttpError(500, 'USER_LOOKUP_FAILED', 'Could not complete pairing');
  const { data: link, error: linkErr } = await admin.auth.admin.generateLink({ type: 'magiclink', email: userData.user.email });
  if (linkErr || !link.properties?.hashed_token) throw new HttpError(500, 'LINK_FAILED', 'Could not complete pairing');

  return json({
    pairingId: consumed.id,
    alreadySignedIn: false,
    email: userData.user.email,
    otpTokenHash: link.properties.hashed_token,
  });
});
