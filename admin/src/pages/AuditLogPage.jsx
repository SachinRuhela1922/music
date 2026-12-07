import { useInfiniteQuery } from '@tanstack/react-query';
import { ScrollText } from 'lucide-react';
import { api } from '../services/api.js';
import { Badge, Button, Card, EmptyState, ErrorState, Skeleton } from '../components/ui/index.jsx';
import { formatDateTime } from '../utils/format.js';

export default function AuditLogPage() {
  const q = useInfiniteQuery({
    queryKey: ['audit-logs'],
    queryFn: ({ pageParam }) => api(`/admin/audit-logs?limit=25${pageParam ? `&cursor=${pageParam}` : ''}`),
    initialPageParam: null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h2 className="text-2xl font-semibold">Audit log</h2>
        <p className="mt-1 text-sm text-muted">Sign-ins and admin actions, newest first.</p>
      </div>
      <Card className="overflow-hidden">
        {q.error ? <ErrorState error={q.error} onRetry={q.refetch} /> : q.isLoading ? (
          <div className="space-y-2 p-4">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-10" />)}</div>
        ) : items.length === 0 ? <EmptyState icon={ScrollText} title="No activity yet" /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">Time</th>
                  <th className="px-4 py-3 font-medium">Actor</th>
                  <th className="px-4 py-3 font-medium">Action</th>
                  <th className="px-4 py-3 font-medium">Result</th>
                  <th className="px-4 py-3 font-medium">IP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {items.map((l) => (
                  <tr key={l._id}>
                    <td className="whitespace-nowrap px-4 py-2.5 text-muted">{formatDateTime(l.createdAt)}</td>
                    <td className="px-4 py-2.5">{l.actorEmail || l.actorType}</td>
                    <td className="px-4 py-2.5 font-mono text-xs">{l.action}{l.metadata?.reason ? ` · ${l.metadata.reason}` : ''}</td>
                    <td className="px-4 py-2.5"><Badge tone={l.success ? 'success' : 'danger'}>{l.success ? 'success' : 'failed'}</Badge></td>
                    <td className="px-4 py-2.5 font-mono text-xs text-muted">{l.ip}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {q.hasNextPage && (
        <div className="flex justify-center">
          <Button variant="secondary" loading={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>Load more</Button>
        </div>
      )}
    </div>
  );
}
