// Firebase Cloud Messaging HTTP v1, without extra dependencies: the service-account JWT is signed
// with WebCrypto (RS256) and exchanged for an OAuth access token, which is cached until it expires.
// Configure with the Supabase function secret FIREBASE_SERVICE_ACCOUNT (the service-account JSON).
import { HttpError } from './http.ts';

interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

let cached: { token: string; exp: number } | null = null;

function b64url(data: ArrayBuffer | Uint8Array | string): string {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function serviceAccount(): ServiceAccount {
  const raw = Deno.env.get('FIREBASE_SERVICE_ACCOUNT');
  if (!raw) throw new HttpError(503, 'PUSH_NOT_CONFIGURED', 'Push messaging is not configured on the server');
  try {
    const sa = JSON.parse(raw) as ServiceAccount;
    if (!sa.project_id || !sa.client_email || !sa.private_key) throw new Error('incomplete');
    return sa;
  } catch {
    throw new HttpError(500, 'PUSH_MISCONFIGURED', 'FIREBASE_SERVICE_ACCOUNT is not a valid service-account JSON');
  }
}

async function accessToken(sa: ServiceAccount): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (cached && cached.exp - 60 > now) return cached.token;
  const pem = sa.private_key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  }));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${header}.${claims}`));
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${header}.${claims}.${b64url(sig)}` }),
  });
  if (!res.ok) throw new HttpError(502, 'PUSH_AUTH_FAILED', `Google token exchange failed (${res.status})`);
  const body = await res.json() as { access_token: string; expires_in: number };
  cached = { token: body.access_token, exp: now + body.expires_in };
  return body.access_token;
}

export type PushResult = { ok: true } | { ok: false; unregistered: boolean; status: number };

/** Sends a high-priority data-only message (wakes the app's FirebaseMessagingService). */
export async function sendDataMessage(fcmToken: string, data: Record<string, string>): Promise<PushResult> {
  const sa = serviceAccount();
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await accessToken(sa)}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { token: fcmToken, data, android: { priority: 'HIGH', ttl: '3600s' } } }),
  });
  if (res.ok) return { ok: true };
  const text = await res.text();
  return { ok: false, unregistered: res.status === 404 || text.includes('UNREGISTERED'), status: res.status };
}
