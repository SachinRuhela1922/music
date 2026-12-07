import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { createAudioPlayer, setAudioModeAsync, useAudioPlayerStatus } from 'expo-audio';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { api } from '../services/api';
import { kv, KEYS } from '../services/kv';
import { getLocalUri, loadIndex } from '../downloads/store';

/**
 * One audio player for the whole app, so playback survives navigation.
 * Two contexts: queue/actions (changes rarely) and playback status (changes ~2x per second),
 * so list screens do not re-render on every progress tick.
 */
const PlayerContext = createContext(null);
const StatusContext = createContext(null);

const MAX_PERSISTED_QUEUE = 200;
// Expo Go has no background-audio service, so lock-screen controls only exist in the real app (APK/dev build).
const LOCK_SCREEN_SUPPORTED = Constants.executionEnvironment !== ExecutionEnvironment.StoreClient;
const SPEEDS = [0.75, 1, 1.25, 1.5, 2];

function shuffled(list, keepFirst) {
  const rest = list.filter((s) => s.id !== keepFirst?.id);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  return keepFirst ? [keepFirst, ...rest] : rest;
}

export function PlayerProvider({ children }) {
  const player = useMemo(() => createAudioPlayer(null, { updateInterval: 500 }), []);
  const status = useAudioPlayerStatus(player);

  const [queue, setQueue] = useState([]);
  const [index, setIndex] = useState(-1);
  const [original, setOriginal] = useState(null); // queue order before shuffle
  const [repeat, setRepeat] = useState('off'); // off | all | one
  const [rate, setRate] = useState(1);
  const [volume, setVolumeState] = useState(1);
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState(null);
  const [loadingId, setLoadingId] = useState(null);
  const [wantPlay, setWantPlay] = useState(false);

  const current = index >= 0 ? queue[index] : null;
  const loadedId = useRef(null); // song id currently loaded into the player
  const pendingSeek = useRef(null);
  const restored = useRef(false);
  const urlCache = useRef(new Map());
  const randomPool = useRef({ at: 0, items: [] });
  const randomBusy = useRef(false);
  const playedIds = useRef(new Set()); // songs played this session (autoplay skips them)
  const queueRef = useRef(queue);
  queueRef.current = queue;
  const loadSeq = useRef(0);
  const loadAbort = useRef(null);
  const listen = useRef({ id: null, seconds: 0, lastTime: 0, reported: false });

  // ---------- audio session: background playback ----------
  useEffect(() => {
    setAudioModeAsync({ playsInSilentMode: true, shouldPlayInBackground: true, interruptionMode: 'doNotMix' }).catch(() => {});
    return () => player.remove();
  }, [player]);

  // ---------- restore last session (paused) ----------
  useEffect(() => {
    kv.get(KEYS.player).then((saved) => {
      if (saved?.queue?.length) {
        setQueue(saved.queue);
        setIndex(Math.min(saved.index ?? 0, saved.queue.length - 1));
        setRepeat(saved.repeat ?? 'off');
        setRate(saved.rate ?? 1);
        setOriginal(saved.original ?? null);
        pendingSeek.current = saved.position > 3 ? saved.position : null;
      }
      restored.current = true;
    });
  }, []);

  // ---------- persist queue & position ----------
  const persist = useCallback(() => {
    if (!restored.current) return;
    const start = Math.max(0, Math.min(index - 50, queue.length - MAX_PERSISTED_QUEUE));
    kv.set(KEYS.player, {
      queue: queue.slice(start, start + MAX_PERSISTED_QUEUE),
      index: index - start,
      original: original ? original.slice(0, MAX_PERSISTED_QUEUE) : null,
      repeat, rate,
      position: loadedId.current === current?.id ? player.currentTime : pendingSeek.current ?? 0,
    });
  }, [queue, index, original, repeat, rate, current, player]);

  useEffect(() => { persist(); }, [queue, index, repeat, rate, persist]);
  useEffect(() => {
    const t = setInterval(() => status.playing && persist(), 10_000);
    const sub = AppState.addEventListener('change', (s) => s !== 'active' && persist());
    return () => { clearInterval(t); sub.remove(); };
  }, [status.playing, persist]);

  // ---------- play counting (threshold, never on every tick) ----------
  const reportListen = useCallback((force = false) => {
    const l = listen.current;
    if (!l.id || l.reported) return;
    const song = queue.find((s) => s.id === l.id);
    const threshold = Math.min(30, (song?.duration || 60) * 0.5);
    if (l.seconds >= threshold || (force && l.seconds >= 5)) {
      l.reported = l.seconds >= threshold;
      api('/me/plays', { method: 'POST', body: { songId: l.id, listenedSeconds: Math.round(l.seconds) } }).catch(() => {});
      if (force) l.reported = true;
    }
  }, [queue]);

  useEffect(() => {
    const l = listen.current;
    if (!current || l.id !== current.id || !status.playing) { l.lastTime = status.currentTime; return; }
    const delta = status.currentTime - l.lastTime;
    if (delta > 0 && delta < 3) l.seconds += delta; // ignore seeks
    l.lastTime = status.currentTime;
    if (!l.reported) reportListen(false);
  }, [status.currentTime, status.playing, current, reportListen]);

  // ---------- loading a track ----------
  const resolveUrl = useCallback(async (song, signal) => {
    const local = await getLocalUri(song.id);
    if (local) return local;
    if (urlCache.current.has(song.id)) return urlCache.current.get(song.id);
    const res = await api(`/songs/${song.id}/stream`, { signal });
    urlCache.current.set(song.id, res.url);
    return res.url;
  }, []);

  const load = useCallback(async (song, { autoplay = true, startAt = null } = {}) => {
    const seq = ++loadSeq.current;
    loadAbort.current?.abort();
    const ac = new AbortController();
    loadAbort.current = ac;

    reportListen(true);
    listen.current = { id: song.id, seconds: 0, lastTime: startAt || 0, reported: false };
    playedIds.current.add(song.id);
    setError(null);
    setLoadingId(song.id);
    setWantPlay(autoplay);
    try {
      const uri = await resolveUrl(song, ac.signal);
      if (seq !== loadSeq.current) return;
      player.replace({ uri });
      loadedId.current = song.id;
      pendingSeek.current = startAt;
      player.setPlaybackRate(rate);
      player.volume = volume;
      player.muted = muted;
      if (autoplay) player.play();
      if (LOCK_SCREEN_SUPPORTED) try {
        // Lock screen / notification / browser media controls.
        player.setActiveForLockScreen(true, {
          title: song.songName, artist: song.artist?.name, albumTitle: song.album?.title ?? undefined, artworkUrl: song.coverUrl ?? undefined,
        }, { showSeekForward: true, showSeekBackward: true });
      } catch { /* not supported on this platform */ }
    } catch (err) {
      if (err?.name === 'AbortError' || seq !== loadSeq.current) return;
      urlCache.current.delete(song.id);
      loadedId.current = null;
      setWantPlay(false);
      setError(err.message || 'Could not play this song');
    } finally {
      if (seq === loadSeq.current) setLoadingId(null);
    }
  }, [player, rate, volume, muted, resolveUrl, reportListen]);

  // Recover if the native player stalls without loading (e.g. connection dropped mid-stream).
  useEffect(() => {
    if (!current || !wantPlay || loadingId || loadedId.current !== current.id || status.isLoaded || status.playing) return undefined;
    const t = setTimeout(() => {
      loadedId.current = null;
      urlCache.current.delete(current.id);
      setWantPlay(false);
      player.pause();
      setError('Could not load audio. Check connection and tap play.');
    }, 20_000);
    return () => clearTimeout(t);
  }, [current, wantPlay, loadingId, status.isLoaded, status.playing, player]);

  // Apply a pending seek once the new source is loaded (restore / resume position).
  useEffect(() => {
    if (status.isLoaded && pendingSeek.current != null && loadedId.current === current?.id) {
      const t = pendingSeek.current;
      pendingSeek.current = null;
      player.seekTo(t).catch(() => {});
    }
  }, [status.isLoaded, current, player]);

  // ---------- public actions ----------
  const playQueue = useCallback((songs, startIndex = 0, { shuffle = false } = {}) => {
    if (!songs?.length) return;
    let list = songs;
    let i = startIndex;
    if (shuffle) {
      list = shuffled(songs, songs[startIndex] && startIndex > 0 ? songs[startIndex] : null);
      i = 0;
      setOriginal(songs);
    } else {
      setOriginal(null);
    }
    setQueue(list);
    setIndex(i);
    load(list[i]);
  }, [load]);

  const playSong = useCallback((song) => playQueue([song], 0), [playQueue]);

  const goTo = useCallback((i) => {
    if (i < 0 || i >= queue.length) return;
    setIndex(i);
    load(queue[i]);
  }, [queue, load]);

  // Picks the next "autoplay" song: never one already in the queue or played this session, and
  // preferably by the same artist or in the same genre as the current song. Only when every
  // song has been heard does it start over (still skipping the current one and the recent ones).
  const pickRandomSong = useCallback(async (currentSong) => {
    let items = randomPool.current.items;
    if (!items.length || Date.now() - randomPool.current.at > 60_000) {
      try {
        const [fresh, popular] = await Promise.all([
          api('/songs?limit=50'),
          api('/songs?limit=50&sort=popular').catch(() => null),
        ]);
        const byId = new Map();
        for (const s of [...(fresh?.items || []), ...(popular?.items || [])]) byId.set(s.id, s);
        if (byId.size) {
          items = [...byId.values()];
          randomPool.current = { at: Date.now(), items };
        }
      } catch {
        const idx = await loadIndex();
        items = Object.values(idx).map((e) => e.song).filter(Boolean);
      }
    }
    if (!items.length) return null;
    const inQueue = new Set(queueRef.current.map((s) => s.id));
    let pool = items.filter((s) => !inQueue.has(s.id) && !playedIds.current.has(s.id));
    if (!pool.length) {
      // Everything has been played: start a new round, keeping the last few out.
      const recent = queueRef.current.slice(-Math.min(5, Math.floor(items.length / 2))).map((s) => s.id);
      playedIds.current = new Set();
      pool = items.filter((s) => s.id !== currentSong?.id && !recent.includes(s.id));
      if (!pool.length) pool = items.filter((s) => s.id !== currentSong?.id);
    }
    if (!pool.length) return null;
    const similar = currentSong
      ? pool.filter((s) => (s.artistName && s.artistName === currentSong.artistName) || (s.genre && s.genre === currentSong.genre))
      : [];
    const from = similar.length && Math.random() < 0.6 ? similar : pool;
    return from[Math.floor(Math.random() * from.length)];
  }, []);

  const playRandom = useCallback(async ({ prepend = false } = {}) => {
    if (randomBusy.current) return;
    randomBusy.current = true;
    const excludeId = current?.id;
    setError(null);
    setWantPlay(true);
    if (excludeId) setLoadingId(excludeId);
    try {
      const pick = await pickRandomSong(current);
      if (!pick) {
        if (excludeId) setLoadingId(null);
        if (!status.playing) setWantPlay(false);
        player.seekTo(0).catch(() => {});
        return;
      }
      if (prepend) {
        setQueue((q) => [pick, ...q]);
        setIndex(0);
      } else {
        const nextIdx = queueRef.current.length;
        setQueue((q) => [...q, pick]);
        setIndex(nextIdx);
      }
      load(pick);
    } finally {
      randomBusy.current = false;
    }
  }, [current, pickRandomSong, load, player, status.playing]);

  const next = useCallback(() => {
    if (!queue.length) return;
    if (index + 1 < queue.length) return goTo(index + 1);
    if (repeat === 'all' && queue.length > 1) return goTo(0);
    // End of the queue (manual Next or the last song finished): keep the music going with a
    // new song that hasn't been played yet.
    return playRandom({ prepend: false });
  }, [queue, index, repeat, goTo, playRandom]);

  const previous = useCallback(() => {
    if (index <= 0) {
      playRandom({ prepend: true });
      return;
    }
    if (status.currentTime > 3) {
      player.seekTo(0).catch(() => {});
      return;
    }
    goTo(index - 1);
  }, [status.currentTime, index, goTo, playRandom, player]);

  const togglePlay = useCallback(() => {
    if (!current) return;
    if (loadedId.current !== current.id || !status.isLoaded) {
      if (loadingId === current.id) return;
      const resumeAt = loadedId.current === current.id && status.currentTime > 0 ? status.currentTime : pendingSeek.current;
      load(current, { startAt: resumeAt });
      return;
    }
    if (status.playing) {
      setWantPlay(false);
      player.pause();
    } else {
      setError(null);
      setWantPlay(true);
      if (status.didJustFinish || (status.duration && status.currentTime >= status.duration - 0.5)) player.seekTo(0).catch(() => {});
      player.play();
    }
  }, [current, status, loadingId, player, load]);

  const seek = useCallback((sec) => {
    if (loadedId.current === current?.id) player.seekTo(sec).catch(() => {});
    else pendingSeek.current = sec;
  }, [player, current]);

  const toggleShuffle = useCallback(() => {
    if (!current) return;
    if (original) {
      const i = original.findIndex((s) => s.id === current.id);
      setQueue(original);
      setIndex(i < 0 ? 0 : i);
      setOriginal(null);
    } else {
      const upcoming = shuffled(queue, current);
      setOriginal(queue);
      setQueue(upcoming);
      setIndex(0);
    }
  }, [current, original, queue]);

  const cycleRepeat = useCallback(() => setRepeat((r) => (r === 'off' ? 'all' : r === 'all' ? 'one' : 'off')), []);

  const cycleRate = useCallback(() => {
    const nextRate = SPEEDS[(SPEEDS.indexOf(rate) + 1) % SPEEDS.length];
    setRate(nextRate);
    player.setPlaybackRate(nextRate);
  }, [rate, player]);

  const setVolume = useCallback((v) => {
    const vol = Math.max(0, Math.min(1, v));
    setVolumeState(vol);
    player.volume = vol;
    if (vol > 0 && muted) { setMuted(false); player.muted = false; }
  }, [player, muted]);

  const toggleMute = useCallback(() => {
    setMuted((m) => { player.muted = !m; return !m; });
  }, [player]);

  const addToQueue = useCallback((song) => {
    if (!queue.length) return playSong(song);
    // A song already waiting later in the queue is not added twice.
    if (queue.slice(index + 1).some((s) => s.id === song.id)) return;
    setQueue((q) => [...q, song]);
    setOriginal((o) => (o ? [...o, song] : o));
  }, [queue, index, playSong]);

  const playNext = useCallback((song) => {
    if (!queue.length) return playSong(song);
    if (song.id === queue[index]?.id) return;
    // Move it up if it was already waiting later in the queue, instead of duplicating it.
    setQueue((q) => [...q.slice(0, index + 1), song, ...q.slice(index + 1).filter((s) => s.id !== song.id)]);
    setOriginal((o) => (o ? [...o, song] : o));
  }, [queue, index, playSong]);

  const removeFromQueue = useCallback((i) => {
    if (i === index) return; // remove the playing track by skipping instead
    setQueue((q) => q.filter((_, k) => k !== i));
    if (i < index) setIndex((x) => x - 1);
  }, [index]);

  const clearQueue = useCallback(() => {
    loadSeq.current++;
    loadAbort.current?.abort();
    player.pause();
    if (LOCK_SCREEN_SUPPORTED) player.clearLockScreenControls?.();
    loadedId.current = null;
    setWantPlay(false);
    setLoadingId(null);
    setError(null);
    setQueue([]);
    setIndex(-1);
    setOriginal(null);
    kv.remove(KEYS.player);
  }, [player]);

  /** Keep queue entries in sync when a song changes elsewhere (e.g. liked). */
  const patchSong = useCallback((id, patch) => {
    setQueue((q) => q.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  }, []);

  // ---------- track end ----------
  const finishedFor = useRef(null);
  useEffect(() => {
    if (!status.didJustFinish || !current || finishedFor.current === `${current.id}:${index}`) return;
    finishedFor.current = `${current.id}:${index}`;
    reportListen(true);
    if (repeat === 'one') {
      listen.current = { id: current.id, seconds: 0, lastTime: 0, reported: false };
      player.seekTo(0).then(() => player.play()).catch(() => {});
    } else {
      next(true);
    }
  }, [status.didJustFinish, current, index, repeat, next, player, reportListen]);
  useEffect(() => { if (!status.didJustFinish) finishedFor.current = null; }, [status.didJustFinish]);

  const value = useMemo(() => ({
    queue, index, current, repeat, shuffle: Boolean(original), rate, volume, muted, error, loadingId,
    playQueue, playSong, goTo, next: () => next(false), previous, togglePlay, seek, toggleShuffle, cycleRepeat, cycleRate,
    setVolume, toggleMute, addToQueue, playNext, removeFromQueue, clearQueue, patchSong,
  }), [queue, index, current, repeat, original, rate, volume, muted, error, loadingId, playQueue, playSong, goTo, next, previous,
    togglePlay, seek, toggleShuffle, cycleRepeat, cycleRate, setVolume, toggleMute, addToQueue, playNext, removeFromQueue, clearQueue, patchSong]);

  const live = loadedId.current === current?.id;
  const statusValue = useMemo(() => ({
    playing: live && status.playing,
    buffering: loadingId === current?.id || (live && (status.isBuffering || (wantPlay && !status.playing && !status.isLoaded))),
    position: live ? status.currentTime : pendingSeek.current ?? 0,
    duration: (live && status.duration) || current?.duration || 0,
  }), [live, status.playing, status.isBuffering, status.isLoaded, status.currentTime, status.duration, loadingId, wantPlay, current]);

  return (
    <PlayerContext.Provider value={value}>
      <StatusContext.Provider value={statusValue}>{children}</StatusContext.Provider>
    </PlayerContext.Provider>
  );
}

export function usePlayer() {
  const ctx = useContext(PlayerContext);
  if (!ctx) throw new Error('usePlayer must be used inside PlayerProvider');
  return ctx;
}

export function usePlaybackStatus() {
  return useContext(StatusContext);
}
