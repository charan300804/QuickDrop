import { useEffect } from 'react';
import { useNavigate } from 'react-router';
import { Spinner } from '@/components/ui/primitives';
import { useSessionStore } from '@/services/session';

/** Landing route after email verification; supabase-js exchanges the code automatically. */
export function AuthCallbackPage() {
  const navigate = useNavigate();
  const { session, ready } = useSessionStore();
  useEffect(() => {
    if (ready) navigate(session ? '/' : '/login', { replace: true });
  }, [ready, session, navigate]);
  return <div className="grid min-h-full place-items-center"><Spinner className="size-8" /></div>;
}
