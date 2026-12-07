import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../services/api';
import { DIR, DOWNLOADS_SUPPORTED, ensureDir, FS, loadIndex, saveIndex, subscribe } from './store';

const DownloadsContext = createContext(null);
const CONCURRENCY = 2;

/**
 * Download manager: a queue processed 2 at a time, per-file progress, pause/resume,
 * retry, and an offline library. Only songs the server licenses for download are accepted.
 */
export function DownloadsProvider({ children }) {
  const [items, setItems] = useState({}); // completed downloads index
  const [jobs, setJobs] = useState({}); // songId -> { song, status: queued|downloading|paused|failed, progress, error }
  const resumables = useRef(new Map());
  const running = useRef(0);
  const active = useRef(new Set()); // ids with a running task (guards double start)
  const jobsRef = useRef(jobs);
  jobsRef.current = jobs;

  useEffect(() => {
    loadIndex().then(setItems);
    return subscribe(setItems);
  }, []);

  const update = (id, patch) => setJobs((j) => (j[id] ? { ...j, [id]: { ...j[id], ...patch } } : j));

  const runJob = useCallback(async (song) => {
    running.current++;
    active.current.add(song.id);
    update(song.id, { status: 'downloading', error: null });
    try {
      await ensureDir();
      // Licence check + grant on the server; returns the file URL.
      const grant = await api(`/songs/${song.id}/download`, { method: 'POST' });
      const ext = grant.format || 'mp3';
      const fileUri = `${DIR}${song.id}.${ext}`;
      let r = resumables.current.get(song.id);
      if (!r) {
        r = FS.createDownloadResumable(grant.url, fileUri, {}, ({ totalBytesWritten, totalBytesExpectedToWrite }) => {
          if (totalBytesExpectedToWrite > 0) update(song.id, { progress: totalBytesWritten / totalBytesExpectedToWrite });
        });
        resumables.current.set(song.id, r);
      }
      const result = jobsRef.current[song.id]?.resumeData ? await r.resumeAsync() : await r.downloadAsync();
      if (!result) return; // paused
      // Artwork for offline display.
      let artUri = null;
      if (song.thumbUrl) {
        artUri = `${DIR}${song.id}.art`;
        await FS.downloadAsync(song.thumbUrl, artUri).catch(() => { artUri = null; });
      }
      const info = await FS.getInfoAsync(result.uri, { size: true });
      const idx = await loadIndex();
      await saveIndex({ ...idx, [song.id]: { song: grant.song || song, uri: result.uri, artUri, size: info.size ?? grant.fileSize, downloadedAt: Date.now() } });
      resumables.current.delete(song.id);
      setJobs((j) => { const { [song.id]: _done, ...rest } = j; return rest; });
    } catch (err) {
      resumables.current.delete(song.id);
      update(song.id, { status: 'failed', error: err.code === 'DOWNLOAD_NOT_ALLOWED' ? 'Not licensed for download' : err.message || 'Download failed' });
    } finally {
      running.current--;
      active.current.delete(song.id);
      setJobs((j) => ({ ...j })); // let the scheduler pick the next job
    }
  }, []);

  // Scheduler: start queued jobs while under the concurrency limit.
  useEffect(() => {
    if (running.current >= CONCURRENCY) return;
    const next = Object.values(jobs).find((j) => j.status === 'queued' && !active.current.has(j.song.id));
    if (next) runJob(next.song);
  }, [jobs, runJob]);

  const download = useCallback((songs) => {
    if (!DOWNLOADS_SUPPORTED) return { added: 0, skipped: songs.length };
    const list = (Array.isArray(songs) ? songs : [songs]).filter((s) => s.allowDownload && !items[s.id] && !jobsRef.current[s.id]);
    if (list.length) {
      setJobs((j) => ({ ...j, ...Object.fromEntries(list.map((s) => [s.id, { song: s, status: 'queued', progress: 0 }])) }));
    }
    return { added: list.length, skipped: (Array.isArray(songs) ? songs.length : 1) - list.length };
  }, [items]);

  const pause = useCallback(async (id) => {
    const r = resumables.current.get(id);
    if (!r) return;
    const saved = await r.pauseAsync().catch(() => null);
    update(id, { status: 'paused', resumeData: saved?.resumeData ?? null });
  }, []);

  const resume = useCallback((id) => update(id, { status: 'queued' }), []);
  const retry = useCallback((id) => { resumables.current.delete(id); update(id, { status: 'queued', progress: 0, error: null, resumeData: null }); }, []);

  const cancel = useCallback(async (id) => {
    const r = resumables.current.get(id);
    if (r) await r.pauseAsync().catch(() => {});
    resumables.current.delete(id);
    setJobs((j) => { const { [id]: _gone, ...rest } = j; return rest; });
  }, []);

  const remove = useCallback(async (id) => {
    const idx = await loadIndex();
    const entry = idx[id];
    if (entry) {
      await FS.deleteAsync(entry.uri, { idempotent: true }).catch(() => {});
      if (entry.artUri) await FS.deleteAsync(entry.artUri, { idempotent: true }).catch(() => {});
    }
    const { [id]: _removed, ...rest } = idx;
    await saveIndex(rest);
  }, []);

  const removeAll = useCallback(async () => {
    if (DIR) await FS.deleteAsync(DIR, { idempotent: true }).catch(() => {});
    await saveIndex({});
  }, []);

  const value = useMemo(() => {
    const list = Object.values(items).sort((a, b) => b.downloadedAt - a.downloadedAt);
    return {
      supported: DOWNLOADS_SUPPORTED,
      items, list, jobs, jobList: Object.values(jobs),
      totalBytes: list.reduce((n, e) => n + (e.size || 0), 0),
      stateOf: (id) => (items[id] ? 'done' : jobs[id]?.status ?? null),
      progressOf: (id) => jobs[id]?.progress ?? 0,
      download, pause, resume, retry, cancel, remove, removeAll,
    };
  }, [items, jobs, download, pause, resume, retry, cancel, remove, removeAll]);

  return <DownloadsContext.Provider value={value}>{children}</DownloadsContext.Provider>;
}

export function useDownloads() {
  const ctx = useContext(DownloadsContext);
  if (!ctx) throw new Error('useDownloads must be used inside DownloadsProvider');
  return ctx;
}
