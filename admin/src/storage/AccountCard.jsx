import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Cloud, PlugZap } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../services/api.js';
import { Badge, Button, Card } from '../components/ui/index.jsx';
import { cn, formatBytes, formatNumber, timeAgo } from '../utils/format.js';

const STATUS_TONE = { healthy: 'success', unhealthy: 'danger', unknown: 'neutral' };

function UsageBar({ percent, threshold }) {
  const p = Math.min(percent ?? 0, 100);
  const color = percent == null ? 'bg-zinc-600' : percent >= threshold ? 'bg-danger' : percent >= threshold * 0.8 ? 'bg-warning' : 'bg-accent';
  return (
    <div className="relative h-2 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuenow={p} aria-valuemin={0} aria-valuemax={100}>
      <div className={cn('h-full rounded-full transition-[width]', color)} style={{ width: `${p}%` }} />
      <div className="absolute inset-y-0 w-px bg-zinc-300/70" style={{ left: `${threshold}%` }} title={`Switch threshold ${threshold}%`} />
    </div>
  );
}

export default function AccountCard({ account: a, isTarget }) {
  const qc = useQueryClient();
  const test = useMutation({
    mutationFn: () => api(`/admin/storage/accounts/${a.accountId}/test`, { method: 'POST' }),
    onSuccess: (r) => {
      if (r.ok) toast.success(`${a.label}: connected (${r.latencyMs} ms)`);
      else toast.error(`${a.label}: ${r.error}`);
      qc.invalidateQueries({ queryKey: ['storage'] });
    },
    onError: (e) => toast.error(e.message),
  });
  const u = a.usage || {};
  const { percent, estimated } = a.computedUsage;
  const isR2 = a.provider === 'r2';
  const legacy = a.acceptsUploads === false;

  return (
    <Card className="flex flex-col gap-4 p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="grid size-9 place-items-center rounded-lg bg-surface-2"><Cloud className="size-4 text-accent" /></div>
          <div>
            <p className="font-semibold">{a.label}</p>
            <p className="font-mono text-xs text-muted">{a.accountId} · {a.bucketName}</p>
          </div>
        </div>
        <div className="flex flex-col items-end gap-1">
          <Badge tone={STATUS_TONE[a.status]}>{a.status}</Badge>
          {isTarget && <Badge tone="accent">next uploads</Badge>}
          {!a.configured && <Badge tone="warning">not configured</Badge>}
          {legacy && a.configured && <Badge tone="neutral">legacy · existing files only</Badge>}
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex items-baseline justify-between text-sm">
          <span className="text-zinc-300">Usage</span>
          <span className="tabular-nums">
            {percent == null ? '—' : `${percent}%`}
            {estimated && percent != null && <span className="ml-1 text-xs text-warning">estimated</span>}
          </span>
        </div>
        <UsageBar percent={percent} threshold={a.thresholdPercent} />
        <p className="text-xs text-muted">
          Switches to the next account at {a.thresholdPercent}%.
          {u.creditsLimit != null && ` Credits ${u.creditsUsed ?? 0} / ${u.creditsLimit} (${u.plan || 'plan'}).`}
          {a.capacityBytes ? ` ${isR2 ? 'Capacity' : 'Own budget'} ${formatBytes(a.capacityBytes)}.` : ''}
        </p>
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        <dt className="text-muted">Storage ({isR2 ? 'bucket' : 'Cloudinary'})</dt><dd className="text-right tabular-nums">{formatBytes(u.storageBytes)}{isR2 && u.resources != null ? ` · ${formatNumber(u.resources)} objects` : ''}</dd>
        {!isR2 && <><dt className="text-muted">Bandwidth (month)</dt><dd className="text-right tabular-nums">{formatBytes(u.bandwidthBytes)}</dd></>}
        <dt className="text-muted">Files from this platform</dt><dd className="text-right tabular-nums">{formatNumber(a.fileCount)} · {formatBytes(a.storedBytes)}</dd>
        {!isR2 && <><dt className="text-muted">Max file size</dt><dd className="text-right tabular-nums">{formatBytes(u.maxFileBytes)}</dd></>}
        <dt className="text-muted">Provider figures as of</dt><dd className="text-right">{u.reportedAt ? timeAgo(u.reportedAt) : 'not fetched'}</dd>
        <dt className="text-muted">Last checked</dt><dd className="text-right">{timeAgo(a.lastCheckedAt)}{a.latencyMs ? ` · ${a.latencyMs} ms` : ''}</dd>
      </dl>

      {a.lastError && <p className="rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger">{a.lastError}</p>}
      {!legacy && !a.availability.ok && !a.lastError && <p className="rounded-lg bg-warning/10 px-3 py-2 text-xs text-warning">Not used for new uploads: {a.availability.reason}</p>}

      <Button variant="secondary" className="mt-auto" loading={test.isPending} onClick={() => test.mutate()} disabled={!a.configured}>
        <PlugZap className="size-4" /> Test connection
      </Button>
    </Card>
  );
}
