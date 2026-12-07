import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { CheckCircle2, CircleAlert, CopyCheck, FolderUp, Loader2, Pause, Play, RotateCcw, Trash2, Upload, X } from 'lucide-react';
import { toast } from 'sonner';
import { api, apiUpload } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Badge, Button, Card, Input } from '../components/ui/index.jsx';
import { cn, formatBytes } from '../utils/format.js';

const EXT = /\.(mp3|m4a|wav|flac|ogg)$/i;
const MAX_BYTES = 100 * 1024 * 1024; // server limit (UPLOAD_MAX_AUDIO_MB)
// The server transcodes one file at a time; 2 in flight lets the next file upload while the
// previous one is being processed, without piling work onto the small API host.
const CONCURRENCY = 2;
// Gateway errors (server restarting, waking up or briefly overloaded) and dropped connections
// are retried automatically. Retrying is safe: the server recognises an already-stored file.
const RETRY_STATUSES = new Set([0, 502, 503, 504]);
const RETRY_DELAYS_MS = [5_000, 15_000, 30_000];
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
let seq = 0;

const STATUS = {
  queued: { label: 'Queued', tone: 'neutral' },
  uploading: { label: 'Uploading', tone: 'accent' },
  processing: { label: 'Saving song', tone: 'accent' },
  done: { label: 'Added', tone: 'success' },
  duplicate: { label: 'Already added', tone: 'neutral' },
  failed: { label: 'Failed', tone: 'danger' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

function DropZone({ onFiles, disabled }) {
  const [over, setOver] = useState(false);
  const files = useRef(null);
  const folder = useRef(null);
  const pick = (list) => { onFiles([...list]); };
  return (
    <div
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); if (!disabled) pick(e.dataTransfer.files); }}
      className={cn('flex flex-col items-center gap-3 rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors',
        over ? 'border-accent bg-accent/5' : 'border-border')}
    >
      <Upload className="size-8 text-muted" />
      <div>
        <p className="font-medium">Drop audio files here</p>
        <p className="text-sm text-muted">MP3, M4A, WAV, FLAC or OGG, up to 100 MB each. Every file becomes a song.</p>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        <Button variant="secondary" disabled={disabled} onClick={() => files.current?.click()}><Upload className="size-4" /> Choose files</Button>
        <Button variant="secondary" disabled={disabled} onClick={() => folder.current?.click()}><FolderUp className="size-4" /> Choose folder</Button>
      </div>
      <input ref={files} type="file" multiple accept=".mp3,.m4a,.wav,.flac,.ogg,audio/*" className="hidden"
        onChange={(e) => { pick(e.target.files); e.target.value = ''; }} />
      <input ref={folder} type="file" webkitdirectory="" directory="" multiple className="hidden"
        onChange={(e) => { pick(e.target.files); e.target.value = ''; }} />
    </div>
  );
}

export default function BulkUploadPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [items, setItems] = useState([]); // { id, file, status, progress, error, song }
  const [running, setRunning] = useState(false);
  const [defaults, setDefaults] = useState({ artistName: '', albumTitle: '', genre: '', language: '', isPublished: true, allowDownload: true });
  const jobs = useRef(new Map()); // id -> { abort }
  const itemsRef = useRef(items);
  useEffect(() => { itemsRef.current = items; }, [items]);
  const options = useQuery({ queryKey: ['song-filters'], queryFn: () => api('/admin/songs/filters') });

  const update = (id, patch) => setItems((list) => list.map((it) => (it.id === id ? { ...it, ...patch } : it)));

  const addFiles = useCallback((files) => {
    const accepted = [];
    let skipped = 0;
    const known = new Set(itemsRef.current.map((i) => `${i.file.name}:${i.file.size}`));
    for (const f of files) {
      if (!EXT.test(f.name)) { skipped++; continue; }
      if (known.has(`${f.name}:${f.size}`)) continue;
      known.add(`${f.name}:${f.size}`);
      accepted.push({
        id: ++seq, file: f, progress: 0, song: null,
        status: f.size > MAX_BYTES ? 'failed' : 'queued',
        error: f.size > MAX_BYTES ? `Larger than ${formatBytes(MAX_BYTES)}` : null,
      });
    }
    if (skipped) toast(`${skipped} file(s) skipped (not audio)`);
    if (accepted.length) setItems((l) => [...l, ...accepted]);
  }, []);

  const runOne = useCallback(async (item) => {
    update(item.id, { status: 'uploading', progress: 0, error: null });
    const fields = {
      ...Object.fromEntries(Object.entries(defaults).filter(([, v]) => typeof v === 'string' && v.trim()).map(([k, v]) => [k, v.trim()])),
      isPublished: String(defaults.isPublished),
      allowDownload: String(defaults.allowDownload),
    };
    let cancelled = false;
    try {
      for (let attempt = 0; ; attempt++) {
        const job = apiUpload('/admin/songs/bulk-upload', {
          file: item.file, fields,
          onProgress: (p) => update(item.id, p >= 1 ? { progress: 1, status: 'processing' } : { progress: p, status: 'uploading' }),
        });
        jobs.current.set(item.id, { abort: () => { cancelled = true; job.abort(); } });
        try {
          const res = await job.promise;
          update(item.id, { status: res?.status === 'duplicate' ? 'duplicate' : 'done', progress: 1, song: res?.song ?? null, error: null });
          return;
        } catch (err) {
          if (err.cancelled || cancelled) { update(item.id, { status: 'cancelled' }); return; }
          if (!RETRY_STATUSES.has(err.status) || attempt >= RETRY_DELAYS_MS.length) {
            const busyMsg = RETRY_STATUSES.has(err.status) ? `Server busy or restarting (${err.status || 'network error'}). Try again in a minute.` : null;
            update(item.id, { status: 'failed', error: busyMsg || err.message || 'Upload failed' });
            return;
          }
          const wait = RETRY_DELAYS_MS[attempt];
          update(item.id, { status: 'processing', error: `Server busy (${err.status || 'network'}), retrying in ${wait / 1000}s…` });
          await sleep(wait);
          if (cancelled) { update(item.id, { status: 'cancelled' }); return; }
          update(item.id, { status: 'uploading', progress: 0, error: null });
        }
      }
    } finally {
      jobs.current.delete(item.id);
    }
  }, [defaults]);

  // Scheduler: keep up to CONCURRENCY uploads in flight while running.
  useEffect(() => {
    if (!running) return;
    const active = items.filter((i) => i.status === 'uploading' || i.status === 'processing').length;
    const queued = items.filter((i) => i.status === 'queued');
    if (!queued.length && !active) {
      // The scheduler drives real uploads (an external process), so it lives in an effect.
      // oxlint-disable-next-line react/set-state-in-effect
      setRunning(false);
      const done = items.filter((i) => i.status === 'done').length;
      const failed = items.filter((i) => i.status === 'failed').length;
      if (done || failed) toast[failed ? 'warning' : 'success'](`${done} song(s) added${failed ? `, ${failed} failed` : ''}`);
      ['songs', 'overview', 'storage', 'storage-assets', 'song-filters', 'unlinked-audio'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
      return;
    }
    queued.slice(0, Math.max(0, CONCURRENCY - active)).forEach((i) => {
      update(i.id, { status: 'uploading' }); // claim before the async start, so it is not picked twice
      runOne(i);
    });
  }, [items, running, runOne, qc]);

  const busy = items.some((i) => i.status === 'uploading' || i.status === 'processing');
  useEffect(() => {
    if (!busy) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy]);

  const counts = useMemo(() => items.reduce((c, i) => ({ ...c, [i.status]: (c[i.status] || 0) + 1 }), {}), [items]);
  const totalBytes = items.reduce((n, i) => n + i.file.size, 0);
  const doneBytes = items.reduce((n, i) => n + i.file.size * (['done', 'duplicate'].includes(i.status) ? 1 : i.status === 'uploading' || i.status === 'processing' ? i.progress : 0), 0);
  const pending = (counts.queued || 0);

  const cancelAll = () => {
    setRunning(false);
    setItems((l) => l.map((i) => (i.status === 'queued' ? { ...i, status: 'cancelled' } : i)));
    jobs.current.forEach((j) => j.abort());
  };
  const retryFailed = () => { setItems((l) => l.map((i) => (['failed', 'cancelled'].includes(i.status) && i.file.size <= MAX_BYTES ? { ...i, status: 'queued', error: null, progress: 0 } : i))); setRunning(true); };
  const clearFinished = () => setItems((l) => l.filter((i) => !['done', 'duplicate', 'cancelled'].includes(i.status)));
  const set = (k) => (e) => setDefaults((d) => ({ ...d, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  if (!can('music:write')) return <p className="text-muted">You don’t have permission to upload music.</p>;

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold">Bulk upload</h2>
          <p className="mt-1 text-sm text-muted">Upload many songs at once. Title, artist, album and cover are read from each file’s tags (or its name). Edit anything later on the <Link to="/music" className="text-accent hover:underline">Music</Link> page.</p>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
        <DropZone onFiles={addFiles} disabled={false} />
        <Card className="space-y-3 p-4">
          <p className="text-sm font-semibold">Apply to every file <span className="font-normal text-muted">(optional)</span></p>
          <Input label="Artist (overrides tags)" value={defaults.artistName} onChange={set('artistName')} list="bulk-artists" />
          <Input label="Album" value={defaults.albumTitle} onChange={set('albumTitle')} />
          <div className="grid grid-cols-2 gap-3">
            <Input label="Genre" value={defaults.genre} onChange={set('genre')} list="bulk-genres" />
            <Input label="Language" value={defaults.language} onChange={set('language')} list="bulk-languages" />
          </div>
          <datalist id="bulk-artists">{options.data?.artists?.map((a) => <option key={a.id} value={a.name} />)}</datalist>
          <datalist id="bulk-genres">{options.data?.genres?.map((g) => <option key={g} value={g} />)}</datalist>
          <datalist id="bulk-languages">{options.data?.languages?.map((l) => <option key={l} value={l} />)}</datalist>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={defaults.isPublished} disabled={!can('music:publish')} onChange={set('isPublished')} /> Publish immediately</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={defaults.allowDownload} onChange={set('allowDownload')} /> Allow offline download <span className="text-xs text-muted">(only if you hold the rights)</span></label>
        </Card>
      </div>

      {items.length > 0 && (
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
            <div className="mr-auto min-w-60 flex-1">
              <p className="text-sm">
                <span className="font-medium">{items.length} file(s)</span>
                <span className="text-muted"> · {formatBytes(totalBytes)} · {counts.done || 0} added · {counts.duplicate || 0} already added · {counts.failed || 0} failed · {pending} waiting</span>
              </p>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2">
                <div className="h-full bg-accent transition-[width]" style={{ width: `${totalBytes ? (doneBytes / totalBytes) * 100 : 0}%` }} />
              </div>
            </div>
            {running
              ? <Button variant="secondary" onClick={() => setRunning(false)}><Pause className="size-4" /> Pause</Button>
              : <Button disabled={!pending} onClick={() => setRunning(true)}><Play className="size-4" /> {busy ? 'Resume' : `Upload ${pending} file(s)`}</Button>}
            {(counts.failed || counts.cancelled) && !running ? <Button variant="secondary" onClick={retryFailed}><RotateCcw className="size-4" /> Retry failed</Button> : null}
            {(busy || pending > 0) && <Button variant="ghost" onClick={cancelAll}><X className="size-4" /> Cancel all</Button>}
            {!busy && <Button variant="ghost" onClick={clearFinished}>Clear finished</Button>}
          </div>
          <ul className="max-h-[55vh] divide-y divide-border overflow-y-auto">
            {items.map((i) => (
              <li key={i.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                <span className="w-5 shrink-0">
                  {i.status === 'done' ? <CheckCircle2 className="size-5 text-success" />
                    : i.status === 'duplicate' ? <CopyCheck className="size-5 text-muted" />
                      : i.status === 'failed' ? <CircleAlert className="size-5 text-danger" />
                        : ['uploading', 'processing'].includes(i.status) ? <Loader2 className="size-5 animate-spin text-accent" /> : null}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{i.song ? `${i.song.songName} — ${i.song.artistName}` : i.file.name}</p>
                  <p className={cn('truncate text-xs', i.status === 'failed' ? 'text-danger' : 'text-muted')}>
                    {i.error || (i.song ? `${i.file.name} · ${i.song.storageAccountId ?? ''}${i.song.isPublished === false ? ' · draft' : ''}` : formatBytes(i.file.size))}
                  </p>
                  {i.status === 'uploading' && (
                    <div className="mt-1 h-1 overflow-hidden rounded-full bg-surface-2"><div className="h-full bg-accent" style={{ width: `${i.progress * 100}%` }} /></div>
                  )}
                </div>
                <Badge tone={STATUS[i.status].tone}>{i.status === 'uploading' ? `${Math.round(i.progress * 100)}%` : STATUS[i.status].label}</Badge>
                {i.status === 'failed' && i.file.size <= MAX_BYTES && (
                  <button className="rounded p-1.5 text-muted hover:text-white" aria-label={`Retry ${i.file.name}`}
                    onClick={() => { update(i.id, { status: 'queued', error: null }); setRunning(true); }}><RotateCcw className="size-4" /></button>
                )}
                {['queued', 'failed', 'cancelled', 'done', 'duplicate'].includes(i.status) && (
                  <button className="rounded p-1.5 text-muted hover:text-white" aria-label={`Remove ${i.file.name} from list`}
                    onClick={() => setItems((l) => l.filter((x) => x.id !== i.id))}><Trash2 className="size-4" /></button>
                )}
                {['uploading', 'processing'].includes(i.status) && (
                  <button className="rounded p-1.5 text-muted hover:text-white" aria-label={`Cancel ${i.file.name}`} onClick={() => jobs.current.get(i.id)?.abort()}><X className="size-4" /></button>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
