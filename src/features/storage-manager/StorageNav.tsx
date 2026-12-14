import { NavLink } from 'react-router';
import { cn } from '@/lib/utils';

const LINKS = [
  { to: '/storage', label: 'Overview', end: true },
  { to: '/storage/large', label: 'Large files' },
  { to: '/storage/old', label: 'Old files' },
  { to: '/storage/duplicates', label: 'Duplicates' },
];

export function StorageNav() {
  return (
    <nav className="mb-5 flex gap-1 overflow-x-auto rounded-xl bg-muted p-1" aria-label="Storage manager">
      {LINKS.map((l) => (
        <NavLink key={l.to} to={l.to} end={l.end} className={({ isActive }) => cn('whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium', isActive ? 'bg-card shadow-sm' : 'text-muted-foreground hover:text-foreground')}>
          {l.label}
        </NavLink>
      ))}
    </nav>
  );
}
