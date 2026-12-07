import { useState } from 'react';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, FileAudio, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Button, Card, ConfirmDialog, EmptyState, ErrorState, Skeleton } from '../components/ui/index.jsx';
import { formatBytes, formatDateTime, formatDuration } from '../utils/format.js';

export default function AssetsTable() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [toDelete, setToDelete] = useState(null);
  const q = useInfiniteQuery({
    queryKey: ['storage-assets'],
    queryFn: ({ pageParam }) => api(`/admin/storage/assets?limit=20${pageParam ? `&cursor=${pageParam}` : ''}`),
    initialPageParam: null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const del = useMutation({
    mutationFn: (id) => api(`/admin/storage/assets/${id}`, { method: 'DELETE' }),
    onSuccess: ({ job }) => {
      if (job.status === 'done') toast.success('File deleted from storage');
      else toast.warning(`Delete queued, will retry: ${job.lastError || 'provider error'}`);
      setToDelete(null);
      ['storage', 'storage-assets', 'storage-deletions'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
    },
    onError: (e) => { toast.error(e.message); setToDelete(null); },
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <Card className="overflow-hidden">
      <div className="border-b border-border px-5 py-4"><h3 className="text-sm font-semibold">Stored audio files</h3></div>
      {q.error ? <ErrorState error={q.error} onRetry={q.refetch} /> : q.isLoading ? (
        <div className="space-y-2 p-4">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-10" />)}</div>
      ) : items.length === 0 ? (
        <EmptyState icon={FileAudio} title="No files stored yet" description="Uploaded audio appears here with the exact account it lives in." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="px-4 py-3 font-medium">File</th>
                <th className="px-4 py-3 font-medium">Account</th>
                <th className="px-4 py-3 font-medium">Size</th>
                <th className="px-4 py-3 font-medium">Length</th>
                <th className="px-4 py-3 font-medium">Uploaded</th>
                <th className="px-4 py-3 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {items.map((a) => (
                <tr key={a._id} className="hover:bg-surface-2/40">
                  <td className="max-w-xs px-4 py-2.5">
                    <p className="truncate font-medium" title={a.originalName}>{a.originalName}</p>
                    <p className="truncate font-mono text-xs text-muted" title={a.objectKey}>{a.objectKey}</p>
                  </td>
                  <td className="px-4 py-2.5"><span className="font-mono text-xs">{a.storageAccountId}</span><p className="text-xs text-muted">{a.bucketName}</p></td>
                  <td className="px-4 py-2.5 tabular-nums">{formatBytes(a.fileSize)}</td>
                  <td className="px-4 py-2.5 tabular-nums">{formatDuration(a.duration)}</td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-muted">{formatDateTime(a.createdAt)}</td>
                  <td className="px-4 py-2.5">
                    <div className="flex justify-end gap-1">
                      <a href={a.publicUrl} target="_blank" rel="noreferrer noopener" className="rounded-md p-2 text-zinc-400 hover:bg-surface-2 hover:text-white" aria-label="Open file">
                        <ExternalLink className="size-4" />
                      </a>
                      {can('music:delete') && (
                        <button onClick={() => setToDelete(a)} className="rounded-md p-2 text-zinc-400 hover:bg-danger/10 hover:text-danger" aria-label={`Delete ${a.originalName}`}>
                          <Trash2 className="size-4" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {q.hasNextPage && (
        <div className="flex justify-center border-t border-border p-3">
          <Button variant="secondary" loading={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>Load more</Button>
        </div>
      )}
      <ConfirmDialog
        open={Boolean(toDelete)} danger title="Delete file"
        message={toDelete && `Delete "${toDelete.originalName}" from ${toDelete.storageAccountId}? The file is removed from Cloudinary and cannot be recovered.`}
        confirmLabel="Delete" loading={del.isPending}
        onCancel={() => setToDelete(null)} onConfirm={() => del.mutate(toDelete._id)}
      />
    </Card>
  );
}
