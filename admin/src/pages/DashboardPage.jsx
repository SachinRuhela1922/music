import { useQuery } from '@tanstack/react-query';
import { Users, UserPlus, Activity, Shield, Database, Music, Mic2, Disc3, PlayCircle, Download, HardDrive, ListMusic, UploadCloud } from 'lucide-react';
import { api } from '../services/api.js';
import { Card, ErrorState, Skeleton } from '../components/ui/index.jsx';
import { ROLE_LABELS, formatBytes, formatDateTime, formatNumber } from '../utils/format.js';
import { useAuth } from '../context/AuthContext.jsx';

function Stat({ icon: Icon, label, value, hint }) {
  return (
    <Card className="p-5">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted">{label}</p>
        <Icon className="size-4 text-zinc-500" aria-hidden />
      </div>
      <p className="mt-3 text-2xl font-semibold tabular-nums">{value}</p>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </Card>
  );
}

export default function DashboardPage() {
  const { admin } = useAuth();
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['overview'],
    queryFn: () => api('/admin/overview'),
    refetchInterval: 60_000,
  });

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h2 className="text-2xl font-semibold">Welcome back, {admin?.name?.split(' ')[0]}</h2>
        <p className="mt-1 text-sm text-muted">Live figures from the database, refreshed every minute.</p>
      </div>

      {error ? (
        <Card><ErrorState error={error} onRetry={refetch} /></Card>
      ) : isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-28" />)}
        </div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Stat icon={Music} label="Songs" value={formatNumber(data.catalog.songs)} hint={`${formatNumber(data.catalog.published)} published`} />
            <Stat icon={Mic2} label="Artists" value={formatNumber(data.catalog.artists)} />
            <Stat icon={Disc3} label="Albums" value={formatNumber(data.catalog.albums)} />
            <Stat icon={ListMusic} label="Playlists" value={formatNumber(data.catalog.playlists)} />
            <Stat icon={PlayCircle} label="Total plays" value={formatNumber(data.activity.totalPlays)} hint={`${formatNumber(data.activity.playsLast30Days)} in last 30 days`} />
            <Stat icon={Download} label="Downloads" value={formatNumber(data.activity.totalDownloads)} />
            <Stat icon={HardDrive} label="Storage used" value={formatBytes(data.storage.bytes)} hint={`${formatNumber(data.storage.files)} files across accounts`} />
            <Stat icon={UploadCloud} label="Uploads" value={formatNumber(data.activity.uploads)} hint={`${formatNumber(data.activity.failedUploads)} failed`} />
            <Stat icon={Users} label="Total users" value={formatNumber(data.users.total)} />
            <Stat icon={UserPlus} label="New users" value={formatNumber(data.users.newLast30Days)} hint="Last 30 days" />
            <Stat icon={Activity} label="Active users" value={formatNumber(data.users.activeLast30Days)} hint="Signed in or refreshed in last 30 days" />
            <Stat icon={Shield} label="Admins" value={formatNumber(data.admins.total)} />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="p-5">
              <h3 className="text-sm font-semibold">Admins by role</h3>
              <ul className="mt-4 space-y-2">
                {Object.entries(ROLE_LABELS).map(([role, label]) => (
                  <li key={role} className="flex items-center justify-between text-sm">
                    <span className="text-zinc-300">{label}</span>
                    <span className="tabular-nums text-muted">{data.admins.byRole[role] ?? 0}</span>
                  </li>
                ))}
              </ul>
            </Card>
            <Card className="p-5">
              <h3 className="flex items-center gap-2 text-sm font-semibold"><Database className="size-4 text-zinc-500" /> System</h3>
              <dl className="mt-4 space-y-2 text-sm">
                <div className="flex justify-between"><dt className="text-zinc-300">Database</dt><dd className={data.system.database === 'connected' ? 'text-success' : 'text-danger'}>{data.system.database}</dd></div>
                <div className="flex justify-between"><dt className="text-zinc-300">Generated</dt><dd className="text-muted">{formatDateTime(data.system.generatedAt)}</dd></div>
              </dl>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
