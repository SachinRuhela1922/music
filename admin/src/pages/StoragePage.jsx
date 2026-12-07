import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { HardDrive, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Button, Card, EmptyState, ErrorState, Skeleton } from '../components/ui/index.jsx';
import { formatBytes, formatNumber } from '../utils/format.js';
import AccountCard from '../storage/AccountCard.jsx';
import SelectionSettings from '../storage/SelectionSettings.jsx';
import UploadPanel from '../storage/UploadPanel.jsx';
import AssetsTable from '../storage/AssetsTable.jsx';
import { DeletionQueuePanel, UploadHistoryPanel } from '../storage/ActivityPanel.jsx';

function Stat({ label, value }) {
  return (
    <Card className="p-4">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-1.5 text-xl font-semibold tabular-nums">{value}</p>
    </Card>
  );
}

export default function StoragePage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['storage'], queryFn: () => api('/admin/storage'), refetchInterval: 60_000 });
  const refresh = useMutation({
    mutationFn: () => api('/admin/storage/refresh', { method: 'POST' }),
    onSuccess: ({ results }) => {
      const failed = Object.entries(results).filter(([, r]) => !r.ok);
      if (failed.length) toast.error(`Could not refresh: ${failed.map(([id, r]) => `${id} (${r.error})`).join(', ')}`);
      else toast.success('Usage refreshed');
      qc.invalidateQueries({ queryKey: ['storage'] });
    },
    onError: (e) => toast.error(e.message),
  });

  if (q.error) return <Card className="mx-auto max-w-6xl"><ErrorState error={q.error} onRetry={q.refetch} /></Card>;
  if (q.isLoading) return <div className="mx-auto max-w-6xl space-y-4"><Skeleton className="h-24" /><div className="grid gap-4 lg:grid-cols-2"><Skeleton className="h-80" /><Skeleton className="h-80" /></div></div>;

  const { accounts, settings, totals } = q.data;
  let target = null;
  if (!settings.autoSelect) target = settings.manualAccountId;
  else target = accounts.find((a) => a.configured && a.availability.ok)?.accountId ?? null;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold">Storage</h2>
          <p className="mt-1 text-sm text-muted">Each storage account (Cloudflare R2) is separate, with its own quota. The platform decides where each file goes; legacy Cloudinary accounts only serve the files already in them.</p>
        </div>
        <Button variant="secondary" loading={refresh.isPending} onClick={() => refresh.mutate()}><RefreshCw className="size-4" /> Refresh usage</Button>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Stored files" value={formatNumber(totals.files)} />
        <Stat label="Total stored" value={formatBytes(totals.bytes)} />
        <Stat label="Failed uploads" value={formatNumber(totals.failedUploads)} />
        <Stat label="Deletions pending / failed" value={`${totals.pendingDeletions} / ${totals.failedDeletions}`} />
      </div>

      {accounts.length === 0 ? (
        <Card><EmptyState icon={HardDrive} title="No storage accounts configured"
          description="Add R2_ACCOUNT_1_* and R2_ACCOUNT_2_* to the backend environment and restart the API." /></Card>
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            {accounts.map((a) => <AccountCard key={a.accountId} account={a} isTarget={a.accountId === target} />)}
          </div>
          <SelectionSettings settings={settings} accounts={accounts} />
          {!target && <p className="rounded-lg bg-danger/10 px-4 py-3 text-sm text-danger">No account can take uploads right now. Check the account errors above.</p>}
          {can('music:write') && <UploadPanel accounts={accounts} />}
        </>
      )}

      <AssetsTable />
      <div className="grid gap-4 lg:grid-cols-2">
        <UploadHistoryPanel />
        <DeletionQueuePanel />
      </div>
    </div>
  );
}
