import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileAudio, ImagePlus, X } from 'lucide-react';
import { toast } from 'sonner';
import { api, apiUpload } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Button, Input, Modal } from '../components/ui/index.jsx';
import { formatBytes } from '../utils/format.js';

const empty = {
  songName: '', artistName: '', albumTitle: '', genre: '', language: '', releaseDate: '',
  lyrics: '', description: '', isPublished: true, allowDownload: false,
};

function FilePick({ label, accept, file, onPick, icon: Icon, hint, preview }) {
  const ref = useRef(null);
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium text-zinc-300">{label}</p>
      <button type="button" onClick={() => ref.current?.click()}
        className="flex w-full items-center gap-3 rounded-lg border border-dashed border-border px-3 py-3 text-left text-sm hover:border-zinc-500">
        {preview ? <img src={preview} alt="" className="size-10 rounded object-cover" /> : <Icon className="size-5 text-zinc-500" />}
        <span className="min-w-0 flex-1 truncate">{file ? `${file.name} · ${formatBytes(file.size)}` : <span className="text-muted">Choose file…</span>}</span>
        {file && <X className="size-4 text-muted hover:text-white" onClick={(e) => { e.stopPropagation(); onPick(null); }} />}
      </button>
      {hint && <p className="text-xs text-muted">{hint}</p>}
      <input ref={ref} type="file" accept={accept} className="hidden" onChange={(e) => { onPick(e.target.files?.[0] ?? null); e.target.value = ''; }} />
    </div>
  );
}

const Check = ({ label, checked, onChange, disabled, hint }) => (
  <label className="flex items-start gap-2.5 text-sm">
    <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-accent)]" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    <span><span className="text-zinc-200">{label}</span>{hint && <span className="block text-xs text-muted">{hint}</span>}</span>
  </label>
);

/** Create (song = null) or edit an existing song. */
const nameFromFile = (n = '') => n.replace(/\.[a-z0-9]+$/i, '').replace(/\s*[-(]\s*(webmusic|pagalworld|mr-?jatt)[^)]*\)?/gi, '').replace(/[_]+/g, ' ').trim().slice(0, 160);

export default function SongFormModal({ open, song, onClose, options, initialAssetId = null }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const editing = Boolean(song);
  // Mounted fresh for every open, so state is initialised straight from the song.
  const [form, setForm] = useState(() => (song ? {
    ...empty, ...Object.fromEntries(Object.keys(empty).map((k) => [k, song[k] ?? empty[k]])),
    releaseDate: song.releaseDate ? String(song.releaseDate).slice(0, 10) : '',
  } : empty));
  const [audio, setAudio] = useState(null);
  // 'upload' a new file, or use an 'existing' file already uploaded from the Storage screen
  const [source, setSource] = useState(initialAssetId ? 'existing' : 'upload');
  const [assetId, setAssetId] = useState(initialAssetId ?? '');
  const unlinked = useQuery({ queryKey: ['unlinked-audio'], queryFn: () => api('/admin/songs/unlinked-audio'), enabled: !song });
  const pickAsset = (id) => {
    setAssetId(id);
    const a = unlinked.data?.items.find((x) => x._id === id);
    if (a && !form.songName) setForm((f) => ({ ...f, songName: nameFromFile(a.originalName) }));
  };
  const [cover, setCover] = useState(null);
  const [progress, setProgress] = useState(null);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);
  const job = useRef(null);
  const coverPreview = cover ? URL.createObjectURL(cover) : song?.thumbUrl || null;

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e?.target ? e.target.value : e }));
  const busy = progress !== null;

  function refresh() {
    ['songs', 'overview', 'storage', 'storage-assets', 'song-filters', 'unlinked-audio'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  }

  async function upload(path, method, files, fields) {
    const j = apiUpload(path, { method, files, fields, onProgress: setProgress });
    job.current = j;
    return j.promise;
  }

  async function submit(e) {
    e.preventDefault();
    setErrors({}); setError(null);
    try {
      if (!editing) {
        const useExisting = source === 'existing';
        if (useExisting ? !assetId : !audio) { setErrors({ audio: useExisting ? 'Choose an uploaded file' : 'Choose an audio file' }); return; }
        setProgress(0);
        await upload('/admin/songs', 'POST', { audio: useExisting ? null : audio, cover },
          { ...form, isPublished: String(form.isPublished), allowDownload: String(form.allowDownload), ...(useExisting ? { audioAssetId: assetId } : {}) });
        toast.success(`"${form.songName}" added`);
      } else {
        setProgress(0);
        const body = { ...form, releaseDate: form.releaseDate || undefined };
        if (!can('music:publish')) delete body.isPublished;
        await api(`/admin/songs/${song._id}`, { method: 'PATCH', body });
        if (cover) await upload(`/admin/songs/${song._id}/cover`, 'PUT', { cover });
        if (audio) await upload(`/admin/songs/${song._id}/audio`, 'PUT', { audio });
        toast.success('Song updated');
      }
      refresh();
      onClose();
    } catch (err) {
      if (err.cancelled) toast('Upload cancelled');
      else {
        setErrors(Object.fromEntries((Array.isArray(err.details) ? err.details : []).map((d) => [d.field, d.message])));
        setError(Array.isArray(err.details) ? null : err.message);
      }
    } finally {
      setProgress(null);
      job.current = null;
    }
  }

  const listId = (k) => `opts-${k}`;
  return (
    <Modal open={open} onClose={() => !busy && onClose()} title={editing ? `Edit “${song.songName}”` : 'Add song'} width="max-w-2xl"
      footer={<>
        {busy ? <Button variant="secondary" onClick={() => job.current?.abort()}>Cancel upload</Button> : <Button variant="secondary" onClick={onClose}>Close</Button>}
        <Button type="submit" form="song-form" loading={busy}>{editing ? 'Save changes' : 'Upload & save'}</Button>
      </>}>
      <form id="song-form" onSubmit={submit} className="grid max-h-[65vh] gap-4 overflow-y-auto pr-1 sm:grid-cols-2" noValidate>
        {!editing && (
          <div className="flex gap-2 sm:col-span-2" role="radiogroup" aria-label="Audio source">
            {[['upload', 'Upload new file'], ['existing', `Already uploaded${unlinked.data ? ` (${unlinked.data.items.length})` : ''}`]].map(([k, label]) => (
              <button key={k} type="button" role="radio" aria-checked={source === k} onClick={() => setSource(k)}
                className={`rounded-full border px-3 py-1.5 text-sm ${source === k ? 'border-accent bg-accent/15 text-white' : 'border-border text-muted hover:text-white'}`}>{label}</button>
            ))}
          </div>
        )}
        {!editing && source === 'existing' ? (
          <div className="space-y-1.5">
            <label htmlFor="asset" className="text-sm font-medium text-zinc-300">Uploaded audio file *</label>
            <select id="asset" value={assetId} onChange={(e) => pickAsset(e.target.value)}
              className="h-11 w-full rounded-lg border border-border bg-surface-2 px-3 text-sm focus:border-accent focus:outline-none">
              <option value="">{unlinked.isLoading ? 'Loading…' : unlinked.data?.items.length ? 'Choose a file…' : 'No unused uploaded files'}</option>
              {unlinked.data?.items.map((a) => <option key={a._id} value={a._id}>{a.originalName} · {formatBytes(a.fileSize)} · {a.storageAccountId}</option>)}
            </select>
            <p className={`text-xs ${errors.audio ? 'text-danger' : 'text-muted'}`}>{errors.audio || 'Files uploaded from the Storage screen that are not a song yet.'}</p>
          </div>
        ) : (
        <FilePick label={editing ? 'Replace audio (optional)' : 'Audio file *'} accept=".mp3,.m4a,.wav,.flac,.ogg,audio/*" file={audio} onPick={setAudio} icon={FileAudio}
          hint={errors.audio || (editing ? `Current: ${song.format?.toUpperCase()} · ${formatBytes(song.fileSize)} · ${song.storageAccountId}` : 'MP3, M4A, WAV, FLAC, OGG')} />
        )}
        <FilePick label={editing ? 'Replace cover (optional)' : 'Cover image'} accept=".jpg,.jpeg,.png,.webp,image/*" file={cover} onPick={setCover} icon={ImagePlus}
          preview={coverPreview} hint="JPG, PNG or WebP, up to 10 MB. Thumbnails are generated automatically." />
        <Input label="Song name *" value={form.songName} onChange={set('songName')} error={errors.songName} />
        <Input label="Artist *" value={form.artistName} onChange={set('artistName')} error={errors.artistName} list={listId('artists')} />
        <Input label="Album" value={form.albumTitle} onChange={set('albumTitle')} />
        <Input label="Release date" type="date" value={form.releaseDate} onChange={set('releaseDate')} />
        <Input label="Genre" value={form.genre} onChange={set('genre')} list={listId('genres')} />
        <Input label="Language" value={form.language} onChange={set('language')} list={listId('languages')} />
        <datalist id={listId('artists')}>{options?.artists?.map((a) => <option key={a.id} value={a.name} />)}</datalist>
        <datalist id={listId('genres')}>{options?.genres?.map((g) => <option key={g} value={g} />)}</datalist>
        <datalist id={listId('languages')}>{options?.languages?.map((l) => <option key={l} value={l} />)}</datalist>
        <div className="space-y-1.5 sm:col-span-2">
          <label className="text-sm font-medium text-zinc-300" htmlFor="lyrics">Lyrics</label>
          <textarea id="lyrics" rows={4} value={form.lyrics} onChange={set('lyrics')}
            className="w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm focus:border-accent focus:outline-none" />
        </div>
        <div className="space-y-3 sm:col-span-2">
          <Check label="Published" checked={form.isPublished} onChange={set('isPublished')} disabled={!can('music:publish')}
            hint="Visible in the app. Unpublished songs are kept but hidden." />
          <Check label="Allow offline download" checked={form.allowDownload} onChange={set('allowDownload')}
            hint="Only tick this when you hold the rights to distribute the song for offline use." />
        </div>
        {busy && (
          <div className="sm:col-span-2">
            <div className="h-1.5 overflow-hidden rounded-full bg-surface-2"><div className="h-full bg-accent transition-[width]" style={{ width: `${Math.round(progress * 100)}%` }} /></div>
            <p className="mt-1 text-xs text-muted">{progress < 1 ? `Uploading ${Math.round(progress * 100)}%` : 'Storing in Cloudinary…'}</p>
          </div>
        )}
        {error && <p role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger sm:col-span-2">{error}</p>}
      </form>
    </Modal>
  );
}
