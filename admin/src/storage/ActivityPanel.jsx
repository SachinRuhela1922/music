import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Badge, Button, Card, ErrorState, Skeleton } from '../components/ui/index.jsx';
import { cn, formatBytes, timeAgo } from '../utils/format.js';

const TONE = { success: 'success', failed: 'danger', duplicate: 'warning', rejected: 'warning', pending: 'warning', processing: 'accent', done: 'success' };

function Tabs({ value, onChange, options }) {
  return (
    <div className="flex gap-1 rounded-lg bg-surface-2 p-1 text-xs">
      {options.map(([v, l]) => (
        <button key={v} onClick={() => onChange(v)} className={cn('rounded-md px-2.5 py-1', value === v ? 'bg-surface text-white' : 'text-muted hover:text-zinc-200')}>{l}</button>
      ))}
    </div>
  );
}

export function UploadHistoryPanel() {
  const [status, setStatus] = useState('');
  const q = useQuery({
    queryKey: ['storage-history', status],
    queryFn: () => api(`/admin/storage/uploads?limit=15${status ? `&status=${status}` : ''}`),
  });
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-3">
        <h3 className="text-sm font-semibold">Recent uploads</h3>
        <Tabs value={status} onChange={setStatus} options={[['', 'All'], ['failed', 'Failed'], ['success', 'Success']]} />
      </div>
      {q.error ? <ErrorState error={q.error} onRetry={q.refetch} /> : q.isLoading ? <div className="p-4"><Skeleton className="h-24" /></div> : (
        q.data.items.length === 0 ? <p className="px-5 py-8 text-center text-sm text-muted">Nothing here yet.</p> : (
          <ul className="divide-y divide-border">
            {q.data.items.map((h) => (
              <li key={h._id} className="flex items-start justify-between gap-3 px-5 py-2.5 text-sm">
                <div className="min-w-0">
                  <p className="truncate">{h.originalName}</p>
                  <p className="text-xs text-muted">
                    {h.storageAccountId || 'no account'} · {formatBytes(h.fileSize)} · {h.admin?.name || 'unknown'} · {timeAgo(h.createdAt)}
                  </p>
                  {h.error && <p className="mt-0.5 text-xs text-danger">{h.error}</p>}
                </div>
                <Badge tone={TONE[h.status]}>{h.status}</Badge>
              </li>
            ))}
          </ul>
        )
      )}
    </Card>
  );
}

export function DeletionQueuePanel() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [status, setStatus] = useState('failed');
  const q = useQuery({
    queryKey: ['storage-deletions', status],
    queryFn: () => api(`/admin/storage/deletions?limit=15${status ? `&status=${status}` : ''}`),
  });
  const retry = useMutation({
    mutationFn: (id) => api(`/admin/storage/deletions/${id}/retry`, { method: 'POST' }),
    onSuccess: ({ job }) => {
      if (job.status === 'done') toast.success('Deleted');
      else toast.warning(`Still failing: ${job.lastError}`);
      ['storage', 'storage-deletions', 'storage-assets'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-3">
        <h3 className="text-sm font-semibold">Deletion queue</h3>
        <Tabs value={status} onChange={setStatus} options={[['failed', 'Failed'], ['pending', 'Pending'], ['done', 'Done']]} />
      </div>
      {q.error ? <ErrorState error={q.error} onRetry={q.refetch} /> : q.isLoading ? <div className="p-4"><Skeleton className="h-24" /></div> : (
        q.data.items.length === 0 ? <p className="px-5 py-8 text-center text-sm text-muted">No {status} deletions.</p> : (
          <ul className="divide-y divide-border">
            {q.data.items.map((j) => (
              <li key={j._id} className="flex items-start justify-between gap-3 px-5 py-2.5 text-sm">
                <div className="min-w-0">
                  <p className="truncate font-mono text-xs">{j.objectKey}</p>
                  <p className="text-xs text-muted">{j.storageAccountId} · {j.attempts} attempt(s) · {timeAgo(j.updatedAt)}{j.reason !== 'admin_delete' ? ` · ${j.reason}` : ''}</p>
                  {j.lastError && <p className="mt-0.5 text-xs text-danger">{j.lastError}</p>}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Badge tone={TONE[j.status]}>{j.status}</Badge>
                  {j.status === 'failed' && can('storage:manage') && (
                    <Button variant="secondary" className="h-7 px-2.5 text-xs" loading={retry.isPending && retry.variables === j._id} onClick={() => retry.mutate(j._id)}>Retry</Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )
      )}
    </Card>
  );
}
