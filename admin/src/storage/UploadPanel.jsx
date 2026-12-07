import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { FileAudio, RotateCcw, UploadCloud, X } from 'lucide-react';
import { toast } from 'sonner';
import { apiUpload } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Button, Card } from '../components/ui/index.jsx';
import { cn, formatBytes } from '../utils/format.js';

const ACCEPT = '.mp3,.m4a,.wav,.flac,.ogg,audio/*';
const EXT = /\.(mp3|m4a|wav|flac|ogg)$/i;

export default function UploadPanel({ accounts }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const inputRef = useRef(null);
  const ctrl = useRef(null);
  const [file, setFile] = useState(null);
  const [accountId, setAccountId] = useState('');
  const [state, setState] = useState({ status: 'idle', progress: 0, error: null });
  const [drag, setDrag] = useState(false);

  function pick(f) {
    if (!f) return;
    if (!EXT.test(f.name)) { toast.error('Choose an MP3, M4A, WAV, FLAC or OGG file'); return; }
    setFile(f);
    setState({ status: 'ready', progress: 0, error: null });
  }

  async function start() {
    setState({ status: 'uploading', progress: 0, error: null });
    const job = apiUpload('/admin/storage/uploads', {
      file, fields: { accountId },
      onProgress: (p) => setState((s) => ({ ...s, progress: p })),
    });
    ctrl.current = job;
    try {
      const { asset, song } = await job.promise;
      toast.success(song
        ? `“${song.songName}” by ${song.artistName} ${song.isPublished ? 'is now live in the app' : 'saved as a draft'} (${asset.storageAccountId}). Edit details on the Music page.`
        : `Uploaded to ${asset.storageAccountId}`);
      ['songs', 'overview', 'unlinked-audio'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
      setState({ status: 'done', progress: 1, error: null });
      setFile(null);
      qc.invalidateQueries({ queryKey: ['storage'] });
      qc.invalidateQueries({ queryKey: ['storage-assets'] });
      qc.invalidateQueries({ queryKey: ['storage-history'] });
    } catch (err) {
      if (err.cancelled) setState({ status: 'ready', progress: 0, error: null });
      else {
        setState({ status: 'failed', progress: 0, error: err.message });
        qc.invalidateQueries({ queryKey: ['storage-history'] });
        qc.invalidateQueries({ queryKey: ['storage'] });
      }
    } finally {
      ctrl.current = null;
    }
  }

  const uploading = state.status === 'uploading';

  return (
    <Card className="p-5">
      <h3 className="text-sm font-semibold">Upload audio</h3>
      <p className="mt-1 text-sm text-muted">Stores one file in Cloudinary and records where it lives. Bulk upload and song details come with Music Management.</p>

      <div
        role="button" tabIndex={0}
        onClick={() => !uploading && inputRef.current?.click()}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && !uploading && inputRef.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); if (!uploading) pick(e.dataTransfer.files?.[0]); }}
        className={cn(
          'mt-4 flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-4 py-8 text-center transition-colors',
          drag ? 'border-accent bg-accent/5' : 'border-border hover:border-zinc-500',
        )}
      >
        {file ? <FileAudio className="size-7 text-accent" /> : <UploadCloud className="size-7 text-zinc-500" />}
        {file ? (
          <p className="text-sm"><span className="font-medium">{file.name}</span> <span className="text-muted">· {formatBytes(file.size)}</span></p>
        ) : (
          <p className="text-sm text-zinc-300">Drop an audio file here or <span className="text-accent">browse</span></p>
        )}
        <p className="text-xs text-muted">MP3, M4A, WAV, FLAC, OGG</p>
        <input ref={inputRef} type="file" accept={ACCEPT} className="hidden" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
      </div>

      {uploading && (
        <div className="mt-4 space-y-1">
          <div className="h-1.5 overflow-hidden rounded-full bg-surface-2">
            <div className="h-full bg-accent transition-[width]" style={{ width: `${Math.round(state.progress * 100)}%` }} />
          </div>
          <p className="text-xs text-muted">{state.progress < 1 ? `Sending ${Math.round(state.progress * 100)}%` : 'Storing in Cloudinary…'}</p>
        </div>
      )}
      {state.status === 'failed' && <p role="alert" className="mt-4 rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">{state.error}</p>}

      <div className="mt-4 flex flex-wrap items-center gap-3">
        {can('storage:manage') && (
          <select aria-label="Storage account for this upload" value={accountId} onChange={(e) => setAccountId(e.target.value)} disabled={uploading}
            className="h-9 rounded-lg border border-border bg-surface-2 px-2 text-sm">
            <option value="">Account: use selection setting</option>
            {accounts.filter((a) => a.configured).map((a) => <option key={a.accountId} value={a.accountId}>{a.label}</option>)}
          </select>
        )}
        <div className="ml-auto flex gap-2">
          {uploading ? (
            <Button variant="secondary" onClick={() => ctrl.current?.abort()}><X className="size-4" /> Cancel</Button>
          ) : state.status === 'failed' ? (
            <Button onClick={start}><RotateCcw className="size-4" /> Retry</Button>
          ) : (
            <Button onClick={start} disabled={!file}><UploadCloud className="size-4" /> Upload</Button>
          )}
        </div>
      </div>
    </Card>
  );
}
