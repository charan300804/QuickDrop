import { Navigate, Outlet, useLocation } from 'react-router';
import { Spinner } from '@/components/ui/primitives';
import { useSessionStore } from '@/services/session';

function FullScreenLoader() {
  return (
    <div className="grid min-h-full place-items-center">
      <Spinner className="size-8" />
    </div>
  );
}

export function RequireAuth() {
  const { session, ready } = useSessionStore();
  const location = useLocation();
  if (!ready) return <FullScreenLoader />;
  if (!session) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return <Outlet />;
}

export function RedirectIfAuthed() {
  const { session, ready } = useSessionStore();
  if (!ready) return <FullScreenLoader />;
  if (session) return <Navigate to="/" replace />;
  return <Outlet />;
}
