// Offline test of the FCM sender: a throwaway RSA key, fetch intercepted, JWT signature verified.
import { sendDataMessage } from './fcm.ts';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}
const b64urlDecode = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));

Deno.test('signs a valid RS256 service-account JWT and sends a high-priority data message', async () => {
  const pair = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true, ['sign', 'verify'],
  );
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...pkcs8)).match(/.{1,64}/g)!.join('\n')}\n-----END PRIVATE KEY-----\n`;
  Deno.env.set('FIREBASE_SERVICE_ACCOUNT', JSON.stringify({ project_id: 'demo-proj', client_email: 'svc@demo-proj.iam.gserviceaccount.com', private_key: pem }));

  const calls: Array<{ url: string; init: RequestInit }> = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    if (String(url).startsWith('https://oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'ya29.test', expires_in: 3600 }), { status: 200 });
    }
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  try {
    const r1 = await sendDataMessage('device-fcm-token-xxxxxxxxxxxx', { type: 'wa_reply', requestId: 'abc' });
    const r2 = await sendDataMessage('device-fcm-token-xxxxxxxxxxxx', { type: 'wa_reply', requestId: 'def' });
    assert(r1.ok && r2.ok, 'both sends should succeed');
    assert(calls.filter((c) => c.url.includes('oauth2')).length === 1, 'OAuth token must be cached between sends');

    const assertion = new URLSearchParams(String(calls[0]!.init.body)).get('assertion')!;
    const [h, p, s] = assertion.split('.');
    const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', pair.publicKey, b64urlDecode(s!), new TextEncoder().encode(`${h}.${p}`));
    assert(valid, 'JWT signature must verify with the public key');
    const claims = JSON.parse(new TextDecoder().decode(b64urlDecode(p!)));
    assert(claims.iss === 'svc@demo-proj.iam.gserviceaccount.com', 'iss');
    assert(claims.scope === 'https://www.googleapis.com/auth/firebase.messaging', 'scope');
    assert(claims.aud === 'https://oauth2.googleapis.com/token', 'aud');

    const send = calls[1]!;
    assert(send.url === 'https://fcm.googleapis.com/v1/projects/demo-proj/messages:send', 'FCM endpoint');
    assert((send.init.headers as Record<string, string>).Authorization === 'Bearer ya29.test', 'bearer');
    const msg = JSON.parse(String(send.init.body)).message;
    assert(msg.token === 'device-fcm-token-xxxxxxxxxxxx' && msg.data.requestId === 'abc' && msg.android.priority === 'HIGH', 'message body');
    assert(!('notification' in msg), 'must be data-only');
  } finally {
    globalThis.fetch = realFetch;
  }
});

Deno.test('reports unregistered tokens', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL) =>
    String(url).includes('oauth2')
      ? new Response(JSON.stringify({ access_token: 't', expires_in: 3600 }))
      : new Response('{"error":{"status":"NOT_FOUND","details":[{"errorCode":"UNREGISTERED"}]}}', { status: 404 })) as typeof fetch;
  try {
    const r = await sendDataMessage('stale-token-xxxxxxxxxxxxxxxx', { type: 'wa_reply', requestId: 'x' });
    assert(!r.ok && r.unregistered, 'should flag unregistered');
  } finally {
    globalThis.fetch = realFetch;
  }
});
