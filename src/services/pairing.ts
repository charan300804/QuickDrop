import { supabase } from '@/lib/supabase';
import { callFunction } from './api';
import { registerThisDevice } from './devices';
import { useSessionStore } from './session';

export const PAIR_PREFIX = 'quickdrop://pair?t=';

export interface PairingTicket {
  pairingId: string;
  token: string;
  expiresAt: string;
  ttlSeconds: number;
}

export async function createPairing(deviceId: string | null): Promise<PairingTicket> {
  return callFunction<PairingTicket>('pairing-create', { deviceId });
}

export function pairingQrValue(token: string): string {
  return `${PAIR_PREFIX}${token}`;
}

/** Accepts the raw QR value or a pasted token. */
export function parsePairingCode(value: string): string | null {
  const v = value.trim();
  const token = v.startsWith(PAIR_PREFIX) ? v.slice(PAIR_PREFIX.length) : v;
  return /^[A-Za-z0-9_-]{40,64}$/.test(token) ? token : null;
}

interface RedeemResponse {
  pairingId: string;
  alreadySignedIn: boolean;
  email?: string;
  otpTokenHash?: string;
}

/**
 * Redeem a scanned pairing code. If not signed in, the server returns a one-time token hash which
 * we exchange for this device's own session; then the device is registered and the pairing confirmed.
 */
export async function redeemPairing(token: string): Promise<{ signedInNow: boolean }> {
  const res = await callFunction<RedeemResponse>('pairing-redeem', { token });
  let signedInNow = false;
  if (!res.alreadySignedIn) {
    if (!res.otpTokenHash) throw new Error('Pairing response incomplete');
    const { error } = await supabase.auth.verifyOtp({ token_hash: res.otpTokenHash, type: 'magiclink' });
    if (error) throw error;
    signedInNow = true;
  }
  const device = await registerThisDevice('qr');
  useSessionStore.getState().setDevice(device);
  await callFunction('pairing-confirm', { pairingId: res.pairingId, deviceId: device.id });
  return { signedInNow };
}
