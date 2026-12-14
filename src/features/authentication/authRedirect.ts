import { isWeb } from '@/adapters';
import { env } from '@/lib/env';

/** Where Supabase email links (verification / recovery) should land. Native apps use the hosted PWA. */
export function authRedirectBase(): string {
  if (isWeb) return window.location.origin + window.location.pathname;
  return env.publicAppUrl || window.location.origin;
}
