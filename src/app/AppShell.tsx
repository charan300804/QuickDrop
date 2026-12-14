import { ClipboardList, HardDrive, Home, Inbox, LogOut, MessageCircle, Monitor, Plus, Search, Settings, Smartphone } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router';
import { Logo } from '@/components/Logo';
import { StorageMeter } from '@/components/StorageMeter';
import { StorageBanner } from '@/components/StorageBanner';
import { SyncIndicator } from '@/components/SyncIndicator';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/primitives';
import { supabase } from '@/lib/supabase';
import { cn } from '@/lib/utils';
import { useSessionStore } from '@/services/session';
import { isAndroid } from '@/adapters';

const NAV = [
  { to: '/', label: 'Dashboard', icon: Home, end: true },
  { to: '/inbox', label: 'Inbox', icon: Inbox },
  { to: '/whatsapp', label: 'WhatsApp', icon: MessageCircle },
  { to: '/clipboard', label: 'Clipboard', icon: ClipboardList },
  { to: '/storage', label: 'Storage', icon: HardDrive },
  { to: '/devices', label: 'Devices', icon: isAndroid ? Smartphone : Monitor },
  { to: '/settings', label: 'Settings', icon: Settings },
];

const MOBILE_NAV = [NAV[0]!, NAV[1]!, { to: '/send', label: 'Send', icon: Plus, primary: true }, NAV[2]!, NAV[4]!];

export function AppShell() {
  const email = useSessionStore((s) => s.session?.user.email);
  const navigate = useNavigate();
  const [q, setQ] = useState('');

  const onSearch = (e: FormEvent) => {
    e.preventDefault();
    navigate(`/inbox?q=${encodeURIComponent(q.trim())}`);
  };

  return (
    <div className="flex min-h-full">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col border-r bg-sidebar p-4 md:flex">
        <div className="mb-6 flex items-center gap-2 px-2">
          <Logo className="size-8" />
          <div>
            <p className="font-semibold leading-tight">QuickDrop</p>
            <p className="text-xs text-muted-foreground">Personal bridge</p>
          </div>
        </div>
        <Button className="mb-4 w-full" onClick={() => navigate('/send')}>
          <Plus /> Send content
        </Button>
        <nav className="flex flex-col gap-1" aria-label="Main">
          {NAV.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                cn('flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition-colors', isActive ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted hover:text-foreground')
              }
            >
              <Icon className="size-4" /> {label}
            </NavLink>
          ))}
        </nav>
        <div className="mt-auto space-y-3">
          <StorageMeter compact />
          <div className="flex items-center justify-between gap-2 rounded-xl border bg-card p-2.5">
            <div className="min-w-0">
              <p className="truncate text-xs font-medium">{email}</p>
              <SyncIndicator />
            </div>
            <Button variant="ghost" size="icon-sm" aria-label="Sign out" onClick={() => void supabase.auth.signOut({ scope: 'local' })}>
              <LogOut />
            </Button>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="safe-top sticky top-0 z-20 border-b bg-background/85 backdrop-blur">
          <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4">
            <div className="flex items-center gap-2 md:hidden">
              <Logo className="size-7" />
              <span className="font-semibold">QuickDrop</span>
            </div>
            <form onSubmit={onSearch} className="relative ml-auto w-full max-w-md md:ml-0" role="search">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search transfers…" className="h-9 pl-9" aria-label="Search transfers" />
            </form>
            <div className="hidden md:block"><SyncIndicator /></div>
            <NavLink to="/settings" className="rounded-lg p-2 text-muted-foreground hover:bg-muted md:hidden" aria-label="Settings">
              <Settings className="size-5" />
            </NavLink>
          </div>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 pb-28 pt-6 md:pb-10">
          <StorageBanner />
          <Outlet />
        </main>
      </div>

      {/* Mobile bottom navigation */}
      <nav className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t bg-card/95 backdrop-blur md:hidden" aria-label="Main">
        <div className="grid grid-cols-5">
          {MOBILE_NAV.map(({ to, label, icon: Icon, ...rest }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              className={({ isActive }) => cn('flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium', isActive ? 'text-primary' : 'text-muted-foreground')}
            >
              {'primary' in rest ? (
                <span className="-mt-5 grid size-12 place-items-center rounded-2xl bg-primary text-primary-foreground shadow-lg shadow-primary/30">
                  <Icon className="size-6" />
                </span>
              ) : (
                <Icon className="size-5" />
              )}
              {label}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
}
