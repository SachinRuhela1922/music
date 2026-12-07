import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { parseFile } from 'music-metadata';
import { Song } from '../models/Song.js';
import { MediaAsset } from '../models/MediaAsset.js';
import { getStorageManager } from './storage/index.js';
import { findOrCreateAlbum, findOrCreateArtist, prewarmStream, refreshAlbumStats, refreshArtistStats } from './catalog.js';
import { storageConfig } from '../config/storage.js';
import { searchKey } from '../utils/slug.js';

export const UNKNOWN_ARTIST = 'Unknown Artist';

/** Permanent storage mapping copied from the asset onto the song. */
export function storageFields(asset) {
  return {
    audioAsset: asset._id, audioUrl: asset.publicUrl, storageProvider: asset.storageProvider,
    storageAccountId: asset.storageAccountId, bucketName: asset.bucketName, objectKey: asset.objectKey,
    deliveryType: asset.deliveryType, fileSize: asset.fileSize, format: asset.format, bitrate: asset.bitrate,
    duration: asset.duration ? Math.round(asset.duration * 10) / 10 : 0,
  };
}

const clean = (s, max = 160) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, max) : '') || null;

/**
 * Best-effort title/artist from a file name, for files without tags. Handles common patterns:
 *   "Artist - Title.mp3", "Title (Code) Artist A, Artist B-(Site.Club).mp3", "Title.mp3"
 */
export function guessFromFilename(name = '') {
  let base = path.basename(name).replace(/\.[a-z0-9]{2,5}$/i, '');
  base = base
    .replace(/[-_\s]*[([](?:[^)\]]*\.(?:com|club|in|net|org|info|co|me|io|pk|cc)|www\.[^)\]]*)[)\]]/gi, '') // -(Webmusic.Club)
    .replace(/\b(?:official|lyrical|lyrics|audio|video|hd|320kbps|128kbps)\b/gi, '')
    .replace(/_/g, ' ').replace(/\s+/g, ' ').trim().replace(/[-–]+$/, '').trim();

  const paren = base.match(/^(.+?)\s*\(([^)]*)\)\s*(.+)$/); // Title (xyz) Artists
  if (paren) return { songName: clean(paren[1]), artistName: clean(paren[3].replace(/^[-–\s]+/, '')) || UNKNOWN_ARTIST };
  const dash = base.split(/\s+[-–]\s+/);
  if (dash.length >= 2) return { songName: clean(dash.slice(1).join(' - ')), artistName: clean(dash[0]) || UNKNOWN_ARTIST };
  return { songName: clean(base) || 'Untitled', artistName: UNKNOWN_ARTIST };
}

/** Reads ID3/Vorbis/MP4 tags. Never throws: missing or broken tags just give empty fields. */
export async function readTags(filePath) {
  try {
    const { common, format } = await parseFile(filePath, { duration: false, skipCovers: false });
    const artists = common.artists?.length ? common.artists.join(', ') : common.artist;
    return {
      title: clean(common.title), artist: clean(artists), album: clean(common.album),
      genre: clean((common.genres ?? common.genre)?.[0], 60), language: clean(common.language, 60),
      year: common.year && common.year > 1900 && common.year < 2100 ? common.year : null,
      lyrics: clean(common.lyrics?.[0]?.text ?? (typeof common.lyrics?.[0] === 'string' ? common.lyrics[0] : ''), 20000),
      picture: common.picture?.[0] ?? null,
      duration: format.duration ?? null,
    };
  } catch {
    return {};
  }
}

const tmpDir = () => storageConfig.tmpDir || os.tmpdir();

async function storeEmbeddedCover(picture, adminId) {
  const ext = /png/i.test(picture.format) ? 'png' : /webp/i.test(picture.format) ? 'webp' : 'jpg';
  const data = Buffer.from(picture.data);
  if (data.length < 100 || data.length > 10 * 1024 * 1024) return null;
  const file = path.join(tmpDir(), `cover-${crypto.randomUUID()}.${ext}`);
  await fs.writeFile(file, data);
  try {
    return await getStorageManager().uploadImage({
      filePath: file, originalName: `embedded-cover.${ext}`, fileSize: data.length,
      checksum: crypto.createHash('sha256').update(data).digest('hex'), adminId,
    });
  } catch {
    return null; // a cover is optional; never fail the song for it
  } finally {
    await fs.rm(file, { force: true });
  }
}

/**
 * Creates the song record for an audio file that is already stored in Cloudinary, so it shows
 * in the app. Metadata comes from the file's tags, falling back to its name. Idempotent:
 * returns the existing song if this file already has one.
 */
/**
 * Song title and artist from tags, falling back to the file name. `overrides` (batch defaults
 * typed by the admin) win over both.
 */
export function resolveNames(tags = {}, originalName = '', overrides = {}) {
  const guess = guessFromFilename(originalName);
  // Tags copied from video sites look like "Title | Code | Actor | @singer | …" with the label as
  // artist. Then the file name is the better source; otherwise just keep the first "|" segment.
  const junkTags = Boolean(tags.title && tags.title.includes('|'));
  const useName = junkTags && guess.artistName !== UNKNOWN_ARTIST;
  const tagTitle = tags.title ? clean(tags.title.split('|')[0]) : null;
  return {
    songName: overrides.songName || (useName ? guess.songName : tagTitle) || guess.songName,
    artistName: overrides.artistName || (useName ? guess.artistName : clean(tags.artist)) || guess.artistName,
  };
}

/** Songs that already use this title (case, accents and spacing ignored). */
export function sameNameSongs(songName, { limit = 5 } = {}) {
  const key = searchKey(songName);
  if (!key) return [];
  return Song.find({ nameKey: key }).sort({ _id: -1 }).limit(limit).select('songName artistName albumTitle isPublished').lean();
}

/**
 * Creates the song record for an audio file that is already in storage, so it shows in the app.
 * Metadata comes from `tags` (read by the caller), else from the file at `filePath`, else from
 * the file name. Idempotent: returns the existing song if this file already has one.
 */
export async function createSongFromAsset(asset, { filePath = null, tags: givenTags = null, coverAsset = null, adminId = null, publish = true, overrides = {}, deferStats = false } = {}) {
  const existing = await Song.findOne({ audioAsset: asset._id });
  if (existing) return { song: existing, created: false };

  const tags = givenTags || (filePath ? await readTags(filePath) : {});
  const { songName, artistName } = resolveNames(tags, asset.originalName, overrides);

  const artist = await findOrCreateArtist(artistName);
  const releaseDate = tags.year ? new Date(Date.UTC(tags.year, 0, 1)) : null;
  const genre = overrides.genre || tags.genre || null;
  const language = overrides.language || tags.language || null;
  const albumTitle = overrides.albumTitle || tags.album;
  const album = albumTitle ? await findOrCreateAlbum(albumTitle, artist._id, { releaseDate, genre }) : null;
  const cover = coverAsset || (tags.picture ? await storeEmbeddedCover(tags.picture, adminId) : null);

  const fields = storageFields(asset);
  if (!fields.duration && tags.duration) fields.duration = Math.round(tags.duration * 10) / 10;

  let song;
  try {
    song = await Song.create({
      songName, artist: artist._id, artistName: artist.name,
      album: album?._id ?? null, albumTitle: album?.title ?? null,
      genre, language, releaseDate,
      lyrics: tags.lyrics ?? '', description: '',
      coverImageUrl: cover?.publicUrl ?? album?.coverImageUrl ?? null, coverAsset: cover?._id ?? null,
      ...fields,
      isPublished: Boolean(publish), allowDownload: overrides.allowDownload ?? true,
      createdBy: adminId,
    });
  } catch (err) {
    if (err.code === 11000) return { song: await Song.findOne({ audioAsset: asset._id }), created: false }; // created concurrently
    throw err;
  }
  const stats = Promise.all([refreshArtistStats(artist._id), refreshAlbumStats(album?._id)]);
  // Song counts and artist/album artwork are display stats: a caller in a hurry may skip the wait.
  if (deferStats) stats.catch((err) => console.error('[songs] stats refresh failed:', err.message));
  else await stats;
  prewarmStream(song.audioUrl);
  return { song, created: true };
}

/** Downloads a stored file to a temp path so its tags can be read. Returns null on failure. */
async function downloadToTemp(asset) {
  const provider = getStorageManager().provider(asset.storageAccountId);
  let url = asset.publicUrl;
  if (asset.deliveryType && asset.deliveryType !== 'upload' && provider) {
    url = provider.url(asset.objectKey, { resourceType: 'video', deliveryType: asset.deliveryType, format: asset.format });
  }
  if (!url) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    if (!res.ok) return null;
    const file = path.join(tmpDir(), `import-${crypto.randomUUID()}.${asset.format || 'mp3'}`);
    await fs.writeFile(file, Buffer.from(await res.arrayBuffer()));
    return file;
  } catch {
    return null;
  }
}

/** Turns every stored audio file that has no song yet into a published song. */
export async function importUnlinkedAudio({ adminId = null } = {}) {
  const used = await Song.distinct('audioAsset');
  const assets = await MediaAsset.find({ kind: 'audio', status: 'stored', _id: { $nin: used } }).sort({ _id: 1 }).limit(500);
  const results = [];
  for (const asset of assets) {
    const file = await downloadToTemp(asset);
    try {
      const { song, created } = await createSongFromAsset(asset, { filePath: file, adminId });
      results.push({ assetId: asset._id, songId: song._id, songName: song.songName, artistName: song.artistName, created });
    } catch (err) {
      results.push({ assetId: asset._id, error: err.message });
    } finally {
      if (file) await fs.rm(file, { force: true });
    }
  }
  return results;
}
