import { useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { LayoutDashboard, Shield, ScrollText, UserCircle, LogOut, Menu, X, Music2, HardDrive, ListMusic, UploadCloud } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { ROLE_LABELS, cn } from '../utils/format.js';

// Only screens that are implemented appear here. Music, upload, storage, analytics, etc.
// are added to this list in the phase that builds them.
const NAV = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, perm: 'dashboard:view', end: true },
  { to: '/music', label: 'Music', icon: ListMusic, perm: 'music:view' },
  { to: '/bulk-upload', label: 'Bulk Upload', icon: UploadCloud, perm: 'music:write' },
  { to: '/storage', label: 'Storage', icon: HardDrive, perm: 'storage:view' },
  { to: '/admins', label: 'Admins & Roles', icon: Shield, perm: 'admins:manage' },
  { to: '/audit-logs', label: 'Audit Log', icon: ScrollText, perm: 'audit:view' },
  { to: '/profile', label: 'Admin Profile', icon: UserCircle },
];

function Sidebar({ onNavigate }) {
  const { admin, can, logout } = useAuth();
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2.5 px-5 py-5">
        <div className="grid size-8 place-items-center rounded-lg bg-accent text-black"><Music2 className="size-4.5" /></div>
        <div>
          <p className="text-sm font-semibold leading-tight">Music Platform</p>
          <p className="text-xs text-muted">Admin</p>
        </div>
      </div>
      <nav className="flex-1 space-y-0.5 px-3">
        {NAV.filter((n) => !n.perm || can(n.perm)).map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to} to={to} end={end} onClick={onNavigate}
            className={({ isActive }) => cn(
              'flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors',
              isActive ? 'bg-surface-2 font-medium text-white' : 'text-zinc-400 hover:bg-surface-2/60 hover:text-zinc-100',
            )}
          >
            <Icon className="size-4" aria-hidden />{label}
          </NavLink>
        ))}
      </nav>
      <div className="border-t border-border p-3">
        <div className="mb-2 px-2">
          <p className="truncate text-sm font-medium">{admin?.name}</p>
          <p className="truncate text-xs text-muted">{ROLE_LABELS[admin?.role]}</p>
        </div>
        <button onClick={logout} className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-zinc-400 hover:bg-surface-2 hover:text-white">
          <LogOut className="size-4" aria-hidden /> Sign out
        </button>
      </div>
    </div>
  );
}

export default function AdminLayout() {
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  const current = NAV.find((n) => (n.end ? pathname === n.to : pathname.startsWith(n.to)));

  return (
    <div className="flex h-full">
      <aside className="hidden w-60 shrink-0 border-r border-border bg-surface lg:block"><Sidebar /></aside>

      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-black/60" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-64 border-r border-border bg-surface">
            <button className="absolute right-3 top-5 p-1 text-muted" onClick={() => setOpen(false)} aria-label="Close menu"><X className="size-5" /></button>
            <Sidebar onNavigate={() => setOpen(false)} />
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 items-center gap-3 border-b border-border px-4 lg:px-8">
          <button className="rounded-md p-1.5 text-zinc-300 hover:bg-surface-2 lg:hidden" onClick={() => setOpen(true)} aria-label="Open menu">
            <Menu className="size-5" />
          </button>
          <h1 className="text-sm font-medium text-zinc-300">{current?.label ?? ''}</h1>
        </header>
        <main className="flex-1 overflow-y-auto px-4 py-6 lg:px-8"><Outlet /></main>
      </div>
    </div>
  );
}
