// Shared helpers for QuickDrop Edge Functions (Deno runtime).
import { createClient, type SupabaseClient, type User } from 'npm:@supabase/supabase-js@2.120.0';

export const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-quickdrop-device-token',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

export function errorResponse(code: string, message: string, status = 400): Response {
  return json({ error: { code, message } }, status);
}

export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

function env(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new HttpError(500, 'SERVER_MISCONFIGURED', `Missing ${name}`);
  return value;
}

/** Service-role client. Only ever exists server-side inside Edge Functions. */
export function adminClient(): SupabaseClient {
  return createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export interface AuthContext {
  user: User;
  sessionId: string | null;
  token: string;
}

function decodeJwtPayload(token: string): Record<string, unknown> {
  const part = token.split('.')[1] ?? '';
  const padded = part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=');
  return JSON.parse(atob(padded));
}

/** Validates the caller's JWT with Supabase Auth and rejects revoked devices. */
export async function requireUser(req: Request, admin: SupabaseClient): Promise<AuthContext> {
  const auth = req.headers.get('Authorization') ?? '';
  const token = auth.replace(/^Bearer\s+/i, '');
  if (!token) throw new HttpError(401, 'UNAUTHENTICATED', 'Missing bearer token');
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) throw new HttpError(401, 'UNAUTHENTICATED', 'Invalid or expired session');
  const payload = decodeJwtPayload(token);
  const sessionId = typeof payload.session_id === 'string' ? payload.session_id : null;
  if (sessionId) {
    const { data: revoked } = await admin
      .from('devices')
      .select('id')
      .eq('user_id', data.user.id)
      .eq('session_id', sessionId)
      .not('revoked_at', 'is', null)
      .limit(1);
    if (revoked && revoked.length > 0) throw new HttpError(401, 'DEVICE_REVOKED', 'This device has been unlinked');
  }
  return { user: data.user, sessionId, token };
}

/** Optional auth: returns null when no Authorization header with a user token is present. */
export async function optionalUser(req: Request, admin: SupabaseClient): Promise<AuthContext | null> {
  const auth = req.headers.get('Authorization') ?? '';
  const token = auth.replace(/^Bearer\s+/i, '');
  if (!token) return null;
  try {
    const payload = decodeJwtPayload(token);
    if (payload.role !== 'authenticated') return null; // anon key
  } catch {
    return null;
  }
  return await requireUser(req, admin);
}

export async function readJson<T>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    throw new HttpError(400, 'BAD_JSON', 'Request body must be JSON');
  }
}

/** Maps QD_* exceptions raised by the SQL functions to HTTP errors. */
export function mapDbError(message: string | undefined): HttpError {
  const m = message ?? '';
  const table: Array<[string, number, string]> = [
    ['QD_TOO_MANY_UPLOADS', 429, 'Too many uploads in progress. Wait for the current ones to finish.'],
    ['QD_QUOTA_EXCEEDED', 413, 'Storage quota would be exceeded. Free up space in Storage Manager.'],
    ['QD_FILE_TOO_LARGE', 413, 'File exceeds the maximum allowed size.'],
    ['QD_MIME_NOT_ALLOWED', 415, 'This file type is not allowed.'],
    ['QD_INVALID_SIZE', 400, 'Invalid file size.'],
    ['QD_INVALID_HASH', 400, 'Invalid SHA-256 checksum.'],
    ['QD_ALREADY_COMPLETED', 409, 'This upload has already completed.'],
    ['QD_OBJECT_MISSING', 409, 'The uploaded object was not found in storage.'],
    ['QD_SIZE_MISMATCH', 413, 'The uploaded file is bigger than the size that was reserved for it.'],
    ['QD_NOT_FOUND', 404, 'Not found.'],
    ['QD_BAD_EVENTS', 400, 'events must be an array.'],
    ['QD_TOO_MANY_EVENTS', 413, 'Send at most 200 events per request.'],
  ];
  for (const [code, status, text] of table) if (m.includes(code)) return new HttpError(status, code, text);
  return new HttpError(500, 'DB_ERROR', m || 'Database error');
}

export function serve(handler: (req: Request) => Promise<Response>): void {
  Deno.serve(async (req) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
    if (req.method !== 'POST') return errorResponse('METHOD_NOT_ALLOWED', 'Use POST', 405);
    try {
      return await handler(req);
    } catch (err) {
      if (err instanceof HttpError) return errorResponse(err.code, err.message, err.status);
      console.error(err);
      return errorResponse('INTERNAL', 'Unexpected server error', 500);
    }
  });
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
