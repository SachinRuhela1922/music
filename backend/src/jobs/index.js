import { getStorageManager } from '../services/storage/index.js';
import { importUnlinkedAudio } from '../services/songImport.js';
import { optimizePending } from '../services/media/optimize.js';

const timers = [];

function every(ms, name, fn) {
  let running = false;
  const tick = async () => {
    if (running) return; // never overlap
    running = true;
    try { await fn(); } catch (err) { console.error(`[jobs] ${name} failed:`, err.message); } finally { running = false; }
  };
  timers.push(setInterval(tick, ms).unref());
  return tick;
}

export async function startJobs() {
  const sm = getStorageManager();
  await sm.syncAccounts();
  // Health + usage on boot (in the background so a slow provider never blocks startup).
  sm.refreshAll().catch((err) => console.error('[jobs] initial storage refresh failed:', err.message));
  // Any stored audio file without a song (e.g. uploaded before auto-create) becomes a song.
  importUnlinkedAudio()
    .then((r) => r.length && console.log(`[jobs] created ${r.filter((x) => x.created).length} song(s) from uploaded files`))
    .catch((err) => console.error('[jobs] song import failed:', err.message));
  every(30_000, 'deletion-queue', () => sm.processDeletionJobs());
  // Browser uploads that need converting for streaming, one file at a time.
  every(60_000, 'audio-optimize', () => optimizePending());
  // Browser uploads need a CORS rule on each R2 bucket: set it once with npm run check:direct.
  // Cloudinary's Admin API is rate limited (hourly), so usage is refreshed sparingly.
  every(15 * 60_000, 'storage-usage', () => sm.refreshAll());
}

export function stopJobs() {
  timers.splice(0).forEach(clearInterval);
}
