import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Card } from '../components/ui/index.jsx';
import { cn } from '../utils/format.js';

export default function SelectionSettings({ settings, accounts }) {
  const { can } = useAuth();
  const editable = can('storage:manage');
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (body) => api('/admin/storage/settings', { method: 'PATCH', body }),
    onSuccess: () => { toast.success('Storage selection updated'); qc.invalidateQueries({ queryKey: ['storage'] }); },
    onError: (e) => toast.error(e.message),
  });
  const configured = accounts.filter((a) => a.configured);

  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-sm font-semibold">Account selection</h3>
          <p className="mt-1 text-sm text-muted">
            {settings.autoSelect
              ? 'Automatic: new uploads go to the first healthy account below its threshold, in priority order.'
              : 'Manual: every new upload goes to the chosen account. If it is unavailable, uploads fail instead of using another account.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button" role="switch" aria-checked={settings.autoSelect} disabled={!editable || save.isPending}
            onClick={() => save.mutate(settings.autoSelect
              ? { autoSelect: false, manualAccountId: settings.manualAccountId || configured[0]?.accountId }
              : { autoSelect: true })}
            className="flex items-center gap-2 text-sm disabled:opacity-60"
          >
            <span className={cn('relative h-5 w-9 rounded-full transition-colors', settings.autoSelect ? 'bg-accent' : 'bg-zinc-700')}>
              <span className={cn('absolute top-0.5 size-4 rounded-full bg-white transition-all', settings.autoSelect ? 'left-4.5' : 'left-0.5')} />
            </span>
            Automatic
          </button>
          {!settings.autoSelect && (
            <select
              aria-label="Manual storage account" disabled={!editable || save.isPending}
              className="h-9 rounded-lg border border-border bg-surface-2 px-2 text-sm"
              value={settings.manualAccountId || ''} onChange={(e) => save.mutate({ manualAccountId: e.target.value })}
            >
              {configured.map((a) => <option key={a.accountId} value={a.accountId}>{a.label}</option>)}
            </select>
          )}
        </div>
      </div>
      {!editable && <p className="mt-3 text-xs text-muted">Only a Super Admin can change account selection.</p>}
    </Card>
  );
}
