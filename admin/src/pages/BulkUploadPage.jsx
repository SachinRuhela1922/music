import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Check, CheckCircle2, CircleAlert, CopyCheck, FolderUp, Loader2, Pause, Play, RotateCcw, SkipForward, Trash2, TriangleAlert, Upload, X } from 'lucide-react';
import { toast } from 'sonner';
import { api, apiUpload } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Badge, Button, Card, Input } from '../components/ui/index.jsx';
import { cn, formatBytes } from '../utils/format.js';
import { inspectFile, putFile } from '../music/directUpload.js';

const EXT = /\.(mp3|m4a|wav|flac|ogg)$/i;
const MAX_BYTES = 100 * 1024 * 1024; // server limit (UPLOAD_MAX_AUDIO_MB)
// Files go straight from the browser to storage, so several can run at once.
const CONCURRENCY = 4;
// Gateway errors (server restarting, waking up or briefly overloaded) and dropped connections
// are retried automatically. Retrying is safe: the server recognises an already-stored file.
const RETRY_STATUSES = new Set([0, 502, 503, 504]);
const RETRY_DELAYS_MS = [5_000, 15_000, 30_000];
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
// Set when the browser cannot reach storage directly (e.g. CORS not set up yet): the rest of
// the batch then goes through the server, which is slower but always works.
let directBlocked = false;
const ACTIVE = ['checking', 'uploading', 'processing'];
let seq = 0;

const STATUS = {
  queued: { label: 'Queued', tone: 'neutral' },
  checking: { label: 'Checking', tone: 'accent' },
  approval: { label: 'Needs approval', tone: 'warning' },
  skipped: { label: 'Skipped', tone: 'neutral' },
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
        <p className="text-sm text-muted">MP3, M4A, WAV, FLAC or OGG, up to 100 MB each. Every file becomes a song. A file whose song name already exists waits for your approval.</p>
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
    update(item.id, { status: 'checking', progress: 0, error: null, conflict: null });
    const fields = Object.fromEntries(Object.entries(defaults).filter(([, v]) => typeof v === 'string' && v.trim()).map(([k, v]) => [k, v.trim()]));
    const flags = { isPublished: defaults.isPublished, allowDownload: defaults.allowDownload, allowDuplicateName: Boolean(item.approved) };
    let cancelled = false;
    let current = null; // the request in flight, for cancel
    jobs.current.set(item.id, { abort: () => { cancelled = true; current?.abort(); } });

    const finish = (res) => {
      if (res?.status === 'name_exists') {
        update(item.id, { status: 'approval', progress: 0, conflict: { songName: res.songName, artistName: res.artistName, matches: res.matches } });
      } else {
        update(item.id, { status: res?.status === 'duplicate' ? 'duplicate' : 'done', progress: 1, song: res?.song ?? null, error: null, via: res?.via, saveMs: res?.saveMs });
      }
    };
    const onProgress = (p) => update(item.id, p >= 1 ? { progress: 1, status: 'processing' } : { progress: p, status: 'uploading' });

    // Slow path: the server receives, converts and stores the file.
    const viaServer = async () => {
      const job = apiUpload('/admin/songs/bulk-upload', {
        file: item.file, fields: { ...fields, ...Object.fromEntries(Object.entries(flags).map(([k, v]) => [k, String(v)])) }, onProgress,
      });
      current = job;
      const res = await job.promise;
      return res && { ...res, via: 'server' };
    };

    // Fast path: the browser sends the file straight to storage.
    const direct = async () => {
      const info = await inspectFile(item.file);
      if (cancelled) throw Object.assign(new Error('Upload cancelled'), { cancelled: true });
      const prep = await api('/admin/songs/direct/prepare', {
        method: 'POST',
        body: { ...fields, ...flags, fileName: item.file.name, fileSize: item.file.size, checksum: info.checksum, tags: info.tags, withCover: Boolean(info.cover) },
      });
      if (prep.status === 'server') return viaServer();
      if (prep.status !== 'ready') return prep; // duplicate / name_exists
      update(item.id, { status: 'uploading' });
      const audio = putFile(prep.audio, item.file, (p) => update(item.id, { progress: Math.min(p, 0.99) }));
      current = audio;
      await audio.promise;
      let coverChecksum;
      if (info.cover && prep.cover && prep.coverThumb) {
        try {
          await Promise.all([putFile(prep.cover, info.cover.main).promise, putFile(prep.coverThumb, info.cover.thumb).promise]);
          coverChecksum = info.cover.checksum;
        } catch { /* a cover is optional */ }
      }
      update(item.id, { status: 'processing', progress: 1 });
      const saveStart = performance.now();
      const res = await api('/admin/songs/direct/complete', {
        method: 'POST',
        body: { ...fields, ...flags, token: prep.token, tags: info.tags, coverChecksum, needsOptimize: info.needsOptimize },
      });
      return { ...res, via: 'direct', saveMs: Math.round(performance.now() - saveStart) };
    };

    try {
      for (let attempt = 0; ; attempt++) {
        try {
          let res;
          if (directBlocked) res = await viaServer();
          else {
            try {
              res = await direct();
            } catch (err) {
              if (!err.storage || err.status !== 0 || cancelled) throw err;
              // The browser could not reach storage at all (usually CORS): use the server instead.
              directBlocked = true;
              toast.warning('Direct upload to storage is blocked, using the slower server upload. Run "npm run check:direct" in backend to fix.');
              update(item.id, { status: 'uploading', progress: 0 });
              res = await viaServer();
            }
          }
          finish(res);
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
          update(item.id, { status: 'checking', progress: 0, error: null });
        }
      }
    } finally {
      jobs.current.delete(item.id);
    }
  }, [defaults]);

  const approve = (ids) => { setItems((l) => l.map((i) => (ids.includes(i.id) ? { ...i, status: 'queued', approved: true, conflict: null } : i))); setRunning(true); };
  const skip = (ids) => setItems((l) => l.map((i) => (ids.includes(i.id) ? { ...i, status: 'skipped', conflict: null } : i)));

  // Scheduler: keep up to CONCURRENCY uploads in flight while running.
  useEffect(() => {
    if (!running) return;
    const active = items.filter((i) => ACTIVE.includes(i.status)).length;
    const queued = items.filter((i) => i.status === 'queued');
    if (!queued.length && !active) {
      // The scheduler drives real uploads (an external process), so it lives in an effect.
      // oxlint-disable-next-line react/set-state-in-effect
      setRunning(false);
      const done = items.filter((i) => i.status === 'done').length;
      const failed = items.filter((i) => i.status === 'failed').length;
      const waiting = items.filter((i) => i.status === 'approval').length;
      if (done || failed || waiting) {
        toast[failed || waiting ? 'warning' : 'success'](`${done} song(s) added${failed ? `, ${failed} failed` : ''}${waiting ? `, ${waiting} waiting for your approval (same name exists)` : ''}`);
      }
      ['songs', 'overview', 'storage', 'storage-assets', 'song-filters', 'unlinked-audio'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
      return;
    }
    queued.slice(0, Math.max(0, CONCURRENCY - active)).forEach((i) => {
      update(i.id, { status: 'uploading' }); // claim before the async start, so it is not picked twice
      runOne(i);
    });
  }, [items, running, runOne, qc]);

  const busy = items.some((i) => ACTIVE.includes(i.status));
  useEffect(() => {
    if (!busy) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy]);

  const counts = useMemo(() => items.reduce((c, i) => ({ ...c, [i.status]: (c[i.status] || 0) + 1 }), {}), [items]);
  const totalBytes = items.reduce((n, i) => n + i.file.size, 0);
  const doneBytes = items.reduce((n, i) => n + i.file.size * (['done', 'duplicate'].includes(i.status) ? 1 : ACTIVE.includes(i.status) ? i.progress : 0), 0);
  const pending = (counts.queued || 0);
  const needApproval = items.filter((i) => i.status === 'approval').map((i) => i.id);

  const cancelAll = () => {
    setRunning(false);
    setItems((l) => l.map((i) => (i.status === 'queued' ? { ...i, status: 'cancelled' } : i)));
    jobs.current.forEach((j) => j.abort());
  };
  const retryFailed = () => { setItems((l) => l.map((i) => (['failed', 'cancelled'].includes(i.status) && i.file.size <= MAX_BYTES ? { ...i, status: 'queued', error: null, progress: 0 } : i))); setRunning(true); };
  const clearFinished = () => setItems((l) => l.filter((i) => !['done', 'duplicate', 'cancelled', 'skipped'].includes(i.status)));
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
                <span className="text-muted"> · {formatBytes(totalBytes)} · {counts.done || 0} added · {counts.duplicate || 0} already added · {counts.failed || 0} failed{needApproval.length ? ` · ${needApproval.length} need approval` : ''} · {pending} waiting</span>
              </p>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2">
                <div className="h-full bg-accent transition-[width]" style={{ width: `${totalBytes ? (doneBytes / totalBytes) * 100 : 0}%` }} />
              </div>
            </div>
            {running
              ? <Button variant="secondary" onClick={() => setRunning(false)}><Pause className="size-4" /> Pause</Button>
              : <Button disabled={!pending} onClick={() => setRunning(true)}><Play className="size-4" /> {busy ? 'Resume' : `Upload ${pending} file(s)`}</Button>}
            {needApproval.length > 0 && <Button variant="secondary" onClick={() => approve(needApproval)}><Check className="size-4" /> Approve all ({needApproval.length})</Button>}
            {needApproval.length > 0 && <Button variant="ghost" onClick={() => skip(needApproval)}><SkipForward className="size-4" /> Skip all</Button>}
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
                        : i.status === 'approval' ? <TriangleAlert className="size-5 text-warning" />
                        : ACTIVE.includes(i.status) ? <Loader2 className="size-5 animate-spin text-accent" /> : null}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{i.song ? `${i.song.songName} — ${i.song.artistName}` : i.file.name}</p>
                  <p className={cn('truncate text-xs', i.status === 'failed' ? 'text-danger' : 'text-muted')}>
                    {i.error || (i.song ? `${i.file.name} · ${i.song.storageAccountId ?? ''}${i.song.isPublished === false ? ' · draft' : ''}${i.via ? ` · ${i.via === 'direct' ? 'direct upload' : 'server upload (slow)'}` : ''}${i.saveMs != null ? ` · saved in ${(i.saveMs / 1000).toFixed(1)}s` : ''}` : formatBytes(i.file.size))}
                  </p>
                  {i.status === 'approval' && i.conflict && (
                    <p className="truncate text-xs text-warning">
                      “{i.conflict.songName}” ({i.conflict.artistName}) — already added: {i.conflict.matches.map((m) => `${m.songName} by ${m.artistName}${m.isPublished ? '' : ' (draft)'}`).join('; ')}
                    </p>
                  )}
                  {i.status === 'uploading' && (
                    <div className="mt-1 h-1 overflow-hidden rounded-full bg-surface-2"><div className="h-full bg-accent" style={{ width: `${i.progress * 100}%` }} /></div>
                  )}
                </div>
                <Badge tone={STATUS[i.status].tone}>{i.status === 'uploading' ? `${Math.round(i.progress * 100)}%` : STATUS[i.status].label}</Badge>
                {i.status === 'approval' && (
                  <>
                    <Button variant="secondary" className="h-7 px-2 text-xs" onClick={() => approve([i.id])}><Check className="size-3.5" /> Approve</Button>
                    <Button variant="ghost" className="h-7 px-2 text-xs" onClick={() => skip([i.id])}>Skip</Button>
                  </>
                )}
                {i.status === 'failed' && i.file.size <= MAX_BYTES && (
                  <button className="rounded p-1.5 text-muted hover:text-white" aria-label={`Retry ${i.file.name}`}
                    onClick={() => { update(i.id, { status: 'queued', error: null }); setRunning(true); }}><RotateCcw className="size-4" /></button>
                )}
                {['queued', 'failed', 'cancelled', 'done', 'duplicate', 'skipped', 'approval'].includes(i.status) && (
                  <button className="rounded p-1.5 text-muted hover:text-white" aria-label={`Remove ${i.file.name} from list`}
                    onClick={() => setItems((l) => l.filter((x) => x.id !== i.id))}><Trash2 className="size-4" /></button>
                )}
                {ACTIVE.includes(i.status) && (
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
