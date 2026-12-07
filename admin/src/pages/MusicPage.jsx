import { useDeferredValue, useMemo, useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Download, FileAudio, Music, Pencil, Plus, Search, Trash2, UploadCloud } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Badge, Button, Card, ConfirmDialog, EmptyState, ErrorState, Skeleton } from '../components/ui/index.jsx';
import { cn, formatDuration, formatNumber } from '../utils/format.js';
import SongFormModal from '../music/SongFormModal.jsx';

const selectCls = 'h-9 rounded-lg border border-border bg-surface-2 px-2 text-sm';

export default function MusicPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const deferredQ = useDeferredValue(q.trim());
  const [filters, setFilters] = useState({ genre: '', language: '', artist: '', published: '' });
  const [selected, setSelected] = useState(new Set());
  const [editing, setEditing] = useState(undefined); // undefined = closed, null = create
  const [fromAsset, setFromAsset] = useState(null);
  const unlinked = useQuery({ queryKey: ['unlinked-audio'], queryFn: () => api('/admin/songs/unlinked-audio'), enabled: can('music:write') });
  const [confirm, setConfirm] = useState(null);

  const options = useQuery({ queryKey: ['song-filters'], queryFn: () => api('/admin/songs/filters') });
  const params = useMemo(() => {
    const p = new URLSearchParams({ limit: '25' });
    if (deferredQ) p.set('q', deferredQ);
    for (const [k, v] of Object.entries(filters)) if (v) p.set(k, v);
    return p.toString();
  }, [deferredQ, filters]);

  const list = useInfiniteQuery({
    queryKey: ['songs', params],
    queryFn: ({ pageParam }) => api(`/admin/songs?${params}${pageParam ? `&cursor=${pageParam}` : ''}`),
    initialPageParam: null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const songs = list.data?.pages.flatMap((p) => p.items) ?? [];

  const refresh = () => ['songs', 'overview', 'storage', 'song-filters', 'unlinked-audio'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  const publish = useMutation({
    mutationFn: ({ id, isPublished }) => api(`/admin/songs/${id}`, { method: 'PATCH', body: { isPublished } }),
    onSuccess: (_d, v) => { toast.success(v.isPublished ? 'Published' : 'Unpublished'); refresh(); },
    onError: (e) => toast.error(e.message),
  });
  const bulk = useMutation({
    mutationFn: ({ action, ids }) => api(action === 'delete' ? '/admin/songs/bulk-delete' : `/admin/songs/bulk/${action}`, { method: 'POST', body: { ids } }),
    onSuccess: (_d, v) => { toast.success(`${v.ids.length} song(s) ${v.action === 'delete' ? 'deleted' : `${v.action}ed`}`); setSelected(new Set()); setConfirm(null); refresh(); },
    onError: (e) => { toast.error(e.message); setConfirm(null); },
  });
  const importAll = useMutation({
    mutationFn: () => api('/admin/songs/import-unlinked', { method: 'POST' }),
    onSuccess: (d) => { toast.success(`${d.created} song(s) added to the app${d.failed ? `, ${d.failed} failed` : ''}`); refresh(); },
    onError: (e) => toast.error(e.message),
  });
  const del = useMutation({
    mutationFn: (id) => api(`/admin/songs/${id}`, { method: 'DELETE' }),
    onSuccess: () => { toast.success('Song deleted (audio and cover removed from storage)'); setConfirm(null); refresh(); },
    onError: (e) => { toast.error(e.message); setConfirm(null); },
  });

  const toggle = (id) => setSelected((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  });
  const allSelected = songs.length > 0 && songs.every((s) => selected.has(s._id));
  const ids = [...selected];

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold">Music</h2>
          <p className="mt-1 text-sm text-muted">Songs, with the exact storage account each file lives in.</p>
        </div>
        {can('music:write') && (
          <div className="flex gap-2">
            <Link to="/bulk-upload"><Button variant="secondary"><UploadCloud className="size-4" /> Bulk upload</Button></Link>
            <Button onClick={() => setEditing(null)}><Plus className="size-4" /> Add song</Button>
          </div>
        )}
      </div>

      {unlinked.data?.items.length > 0 && (
        <Card className="flex flex-wrap items-center gap-3 border-amber-500/40 px-4 py-3">
          <FileAudio className="size-5 text-amber-400" />
          <p className="mr-auto text-sm">
            <span className="font-medium">{unlinked.data.items.length} uploaded audio file{unlinked.data.items.length > 1 ? 's are' : ' is'} not a song yet</span>
            <span className="block text-xs text-muted">Files uploaded from Storage don’t appear in the app until you add song details. Latest: {unlinked.data.items[0].originalName}</span>
          </p>
          <Button loading={importAll.isPending} onClick={() => importAll.mutate()}>Add all to app</Button>
          <Button variant="secondary" onClick={() => { setFromAsset(unlinked.data.items[0]._id); setEditing(null); }}>Create song manually</Button>
        </Card>
      )}

      <Card className="flex flex-wrap items-center gap-3 p-3">
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search song, artist or album" aria-label="Search songs"
            className="h-9 w-full rounded-lg border border-border bg-surface-2 pl-9 pr-3 text-sm focus:border-accent focus:outline-none" />
        </div>
        <select aria-label="Filter by artist" className={selectCls} value={filters.artist} onChange={(e) => setFilters({ ...filters, artist: e.target.value })}>
          <option value="">All artists</option>{options.data?.artists.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        <select aria-label="Filter by genre" className={selectCls} value={filters.genre} onChange={(e) => setFilters({ ...filters, genre: e.target.value })}>
          <option value="">All genres</option>{options.data?.genres.map((g) => <option key={g}>{g}</option>)}
        </select>
        <select aria-label="Filter by language" className={selectCls} value={filters.language} onChange={(e) => setFilters({ ...filters, language: e.target.value })}>
          <option value="">All languages</option>{options.data?.languages.map((l) => <option key={l}>{l}</option>)}
        </select>
        <select aria-label="Filter by status" className={selectCls} value={filters.published} onChange={(e) => setFilters({ ...filters, published: e.target.value })}>
          <option value="">Any status</option><option value="true">Published</option><option value="false">Unpublished</option>
        </select>
      </Card>

      {selected.size > 0 && (
        <Card className="flex flex-wrap items-center gap-2 border-accent/40 px-4 py-2.5">
          <span className="mr-auto text-sm">{selected.size} selected</span>
          {can('music:publish') && <>
            <Button variant="secondary" className="h-8" onClick={() => bulk.mutate({ action: 'publish', ids })}>Publish</Button>
            <Button variant="secondary" className="h-8" onClick={() => bulk.mutate({ action: 'unpublish', ids })}>Unpublish</Button>
          </>}
          {can('music:delete') && <Button variant="danger" className="h-8" onClick={() => setConfirm({ bulk: true })}>Delete</Button>}
          <Button variant="ghost" className="h-8" onClick={() => setSelected(new Set())}>Clear</Button>
        </Card>
      )}

      <Card className="overflow-hidden">
        {list.error ? <ErrorState error={list.error} onRetry={list.refetch} /> : list.isLoading ? (
          <div className="space-y-2 p-4">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-12" />)}</div>
        ) : songs.length === 0 ? (
          <EmptyState icon={Music} title={deferredQ || Object.values(filters).some(Boolean) ? 'No songs match' : 'No songs yet'}
            description="Add a song with its MP3 and cover. It appears in the app once published."
            action={can('music:write') && <Button onClick={() => setEditing(null)}><Plus className="size-4" /> Add song</Button>} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th className="w-10 px-4 py-3"><input type="checkbox" aria-label="Select all" checked={allSelected}
                    onChange={() => setSelected(allSelected ? new Set() : new Set(songs.map((s) => s._id)))} /></th>
                  <th className="px-2 py-3 font-medium">Song</th>
                  <th className="px-4 py-3 font-medium">Album</th>
                  <th className="px-4 py-3 font-medium">Genre · Lang</th>
                  <th className="px-4 py-3 font-medium">Length</th>
                  <th className="px-4 py-3 font-medium">Storage</th>
                  <th className="px-4 py-3 font-medium">Plays</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {songs.map((s) => (
                  <tr key={s._id} className={cn('hover:bg-surface-2/40', selected.has(s._id) && 'bg-accent/5')}>
                    <td className="px-4 py-2"><input type="checkbox" aria-label={`Select ${s.songName}`} checked={selected.has(s._id)} onChange={() => toggle(s._id)} /></td>
                    <td className="px-2 py-2">
                      <div className="flex items-center gap-3">
                        {s.thumbUrl ? <img src={s.thumbUrl} alt="" loading="lazy" className="size-10 rounded object-cover" />
                          : <div className="grid size-10 place-items-center rounded bg-surface-2"><Music className="size-4 text-zinc-600" /></div>}
                        <div className="min-w-0">
                          <p className="truncate font-medium">{s.songName}</p>
                          <p className="truncate text-xs text-muted">{s.artistName}</p>
                        </div>
                      </div>
                    </td>
                    <td className="max-w-40 truncate px-4 py-2 text-zinc-300">{s.albumTitle || '—'}</td>
                    <td className="px-4 py-2 text-zinc-300">{[s.genre, s.language].filter(Boolean).join(' · ') || '—'}</td>
                    <td className="px-4 py-2 tabular-nums">{formatDuration(s.duration)}</td>
                    <td className="px-4 py-2"><span className="font-mono text-xs">{s.storageAccountId}</span></td>
                    <td className="px-4 py-2 tabular-nums">{formatNumber(s.playCount)}</td>
                    <td className="px-4 py-2">
                      <div className="flex flex-col items-start gap-1">
                        <button disabled={!can('music:publish') || publish.isPending} onClick={() => publish.mutate({ id: s._id, isPublished: !s.isPublished })} title="Toggle publish">
                          <Badge tone={s.isPublished ? 'success' : 'neutral'}>{s.isPublished ? 'published' : 'draft'}</Badge>
                        </button>
                        {s.allowDownload && <span className="flex items-center gap-1 text-xs text-muted"><Download className="size-3" />offline</span>}
                      </div>
                    </td>
                    <td className="px-4 py-2">
                      <div className="flex justify-end gap-1">
                        {can('music:write') && <button className="rounded-md p-2 text-zinc-400 hover:bg-surface-2 hover:text-white" aria-label={`Edit ${s.songName}`} onClick={() => setEditing(s)}><Pencil className="size-4" /></button>}
                        {can('music:delete') && <button className="rounded-md p-2 text-zinc-400 hover:bg-danger/10 hover:text-danger" aria-label={`Delete ${s.songName}`} onClick={() => setConfirm({ song: s })}><Trash2 className="size-4" /></button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {list.hasNextPage && (
          <div className="flex justify-center border-t border-border p-3">
            <Button variant="secondary" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>Load more</Button>
          </div>
        )}
      </Card>

      {editing !== undefined && <SongFormModal open song={editing} initialAssetId={fromAsset} options={options.data} onClose={() => { setEditing(undefined); setFromAsset(null); }} />}
      <ConfirmDialog
        open={Boolean(confirm)} danger title={confirm?.bulk ? `Delete ${selected.size} songs` : 'Delete song'}
        message={confirm?.bulk
          ? `Delete ${selected.size} songs? Their audio and cover files are removed from storage. This cannot be undone.`
          : confirm && `Delete “${confirm.song.songName}”? Its audio and cover are removed from ${confirm.song.storageAccountId}, and it disappears from every playlist. This cannot be undone.`}
        confirmLabel="Delete" loading={del.isPending || bulk.isPending}
        onCancel={() => setConfirm(null)}
        onConfirm={() => (confirm.bulk ? bulk.mutate({ action: 'delete', ids }) : del.mutate(confirm.song._id))}
      />
    </div>
  );
}
