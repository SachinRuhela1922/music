import { Platform } from 'react-native';
import * as FS from 'expo-file-system/legacy';
import { kv, KEYS } from '../services/kv';

// Downloaded files live in the app's private document directory, indexed in AsyncStorage.
export const DOWNLOADS_SUPPORTED = Platform.OS !== 'web' && Boolean(FS.documentDirectory);
export const DIR = DOWNLOADS_SUPPORTED ? `${FS.documentDirectory}downloads/` : null;

let index = null; // { [songId]: { song, uri, artUri, size, downloadedAt } }
const listeners = new Set();

export async function loadIndex() {
  if (index) return index;
  index = (await kv.get(KEYS.downloads, {})) || {};
  return index;
}

export async function saveIndex(next) {
  index = next;
  await kv.set(KEYS.downloads, next);
  listeners.forEach((l) => l(next));
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Local file for a song if it has been downloaded and still exists on disk. */
export async function getLocalUri(songId) {
  if (!DOWNLOADS_SUPPORTED) return null;
  const idx = await loadIndex();
  const entry = idx[songId];
  if (!entry) return null;
  const info = await FS.getInfoAsync(entry.uri).catch(() => ({ exists: false }));
  return info.exists ? entry.uri : null;
}

export async function ensureDir() {
  if (!DOWNLOADS_SUPPORTED) return;
  const info = await FS.getInfoAsync(DIR);
  if (!info.exists) await FS.makeDirectoryAsync(DIR, { intermediates: true });
}

export { FS };
