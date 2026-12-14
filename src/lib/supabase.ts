import { createClient } from '@supabase/supabase-js';
import { env } from './env';

/**
 * The browser/native client only ever uses the public anon key. Privileged operations go
 * through Edge Functions that hold the service-role key server-side.
 */
export const supabase = createClient(env.supabaseUrl || 'http://localhost:54321', env.supabaseAnonKey || 'missing-anon-key', {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    flowType: 'pkce',
    storageKey: 'quickdrop-auth',
  },
  realtime: { params: { eventsPerSecond: 10 } },
});

export const BUCKET = 'quickdrop-files';
