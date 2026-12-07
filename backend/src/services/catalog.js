import mongoose from 'mongoose';
import { Artist } from '../models/Artist.js';
import { Album } from '../models/Album.js';
import { Song } from '../models/Song.js';
import { Favorite } from '../models/Library.js';
import { searchKey } from '../utils/slug.js';
import { storageConfig } from '../config/storage.js';

// Public URL prefixes of the R2 buckets: their files have pre-made variants (see r2Provider).
const R2_BASES = storageConfig.accounts.filter((a) => a.type === 'r2').map((a) => `${a.publicUrl.replace(/\/$/, '')}/`);
const isR2 = (url) => R2_BASES.some((b) => url.startsWith(b));

// ---------- artists / albums ----------

export async function findOrCreateArtist(name) {
  const key = searchKey(name);
  const existing = await Artist.findOne({ nameKey: key });
  if (existing) return existing;
  try {
    return await Artist.create({ name: name.trim() });
  } catch (err) {
    if (err?.code === 11000) return Artist.findOne({ nameKey: key }); // created concurrently
    throw err;
  }
}

export async function findOrCreateAlbum(title, artistId, extra = {}) {
  if (!title?.trim()) return null;
  const key = searchKey(title);
  const existing = await Album.findOne({ artist: artistId, titleKey: key });
  if (existing) return existing;
  try {
    return await Album.create({ title: title.trim(), artist: artistId, ...extra });
  } catch (err) {
    if (err?.code === 11000) return Album.findOne({ artist: artistId, titleKey: key });
    throw err;
  }
}

/** Recompute denormalised counters (cheap: indexed counts). */
export async function refreshArtistStats(artistId) {
  if (!artistId) return;
  const [songCount, plays, latest] = await Promise.all([
    Song.countDocuments({ artist: artistId, isPublished: true }),
    Song.aggregate([{ $match: { artist: new mongoose.Types.ObjectId(String(artistId)) } }, { $group: { _id: null, p: { $sum: '$playCount' } } }]),
    Song.findOne({ artist: artistId, coverImageUrl: { $ne: null } }).sort({ _id: -1 }).select('coverImageUrl').lean(),
  ]);
  const update = { songCount, totalPlays: plays[0]?.p ?? 0 };
  const artist = await Artist.findById(artistId).select('imageUrl imageFromSong').lean();
  if (artist && (!artist.imageUrl || artist.imageFromSong)) {
    update.imageUrl = latest?.coverImageUrl ?? null;
    update.imageFromSong = true;
  }
  await Artist.updateOne({ _id: artistId }, { $set: update });
}

export async function refreshAlbumStats(albumId) {
  if (!albumId) return;
  const [songCount, withCover] = await Promise.all([
    Song.countDocuments({ album: albumId, isPublished: true }),
    Song.findOne({ album: albumId, coverImageUrl: { $ne: null } }).sort({ _id: 1 }).select('coverImageUrl').lean(),
  ]);
  const album = await Album.findById(albumId).select('coverImageUrl').lean();
  const set = { songCount };
  if (!album?.coverImageUrl && withCover) set.coverImageUrl = withCover.coverImageUrl;
  await Album.updateOne({ _id: albumId }, { $set: set });
}

// ---------- artwork URLs ----------

/** Compressed thumbnails: the R2 300 px copy, or a Cloudinary transformation; other URLs unchanged. */
export function imageVariant(url, size = 300) {
  if (!url) return null;
  if (isR2(url)) return size <= 320 ? url.replace(/\.jpg$/i, '.300.jpg') : url;
  const marker = '/image/upload/';
  const i = url.indexOf(marker);
  if (!url.includes('res.cloudinary.com') || i === -1) return url;
  return `${url.slice(0, i + marker.length)}c_fill,w_${size},h_${size},q_auto,f_auto/${url.slice(i + marker.length)}`;
}

// ---------- serializers (never include audio URLs or storage credentials) ----------

export function songItem(s, likedSet) {
  const artistId = s.artist?._id ?? s.artist;
  const albumId = s.album?._id ?? s.album;
  return {
    id: s._id,
    songName: s.songName,
    artist: { id: artistId, name: s.artistName },
    album: albumId ? { id: albumId, title: s.albumTitle } : null,
    genre: s.genre,
    language: s.language,
    duration: s.duration,
    coverUrl: imageVariant(s.coverImageUrl, 600),
    thumbUrl: imageVariant(s.coverImageUrl, 160),
    allowDownload: true,
    playCount: s.playCount ?? 0,
    liked: likedSet ? likedSet.has(String(s._id)) : undefined,
  };
}

export function songDetail(s, likedSet) {
  return { ...songItem(s, likedSet), lyrics: s.lyrics || '', description: s.description || '', releaseDate: s.releaseDate, likeCount: s.likeCount ?? 0 };
}

export function artistItem(a) {
  return {
    id: a._id, name: a.name, slug: a.slug, bio: a.bio, songCount: a.songCount, followerCount: a.followerCount,
    imageUrl: imageVariant(a.imageUrl, 600), thumbUrl: imageVariant(a.imageUrl, 200),
  };
}

export function albumItem(a) {
  const artist = a.artist && a.artist.name ? { id: a.artist._id, name: a.artist.name } : { id: a.artist };
  return {
    id: a._id, title: a.title, slug: a.slug, artist, songCount: a.songCount, releaseDate: a.releaseDate, genre: a.genre,
    coverUrl: imageVariant(a.coverImageUrl, 600), thumbUrl: imageVariant(a.coverImageUrl, 300),
  };
}

export function playlistItem(p, { includeOwner = true } = {}) {
  return {
    id: p._id, name: p.name, description: p.description, isPublic: p.isPublic, songCount: p.songCount,
    owner: includeOwner ? { id: p.owner?._id ?? p.owner, name: p.ownerName } : undefined,
    coverUrl: imageVariant(p.coverImageUrl, 300), updatedAt: p.updatedAt,
  };
}

/** Set of song ids (strings) the user liked, for annotating lists in one query. */
export async function likedSetFor(user, songs) {
  if (!user || !songs.length) return null;
  const favs = await Favorite.find({ user: user._id, song: { $in: songs.map((s) => s._id) } }).select('song').lean();
  return new Set(favs.map((f) => String(f.song)));
}

export async function songItems(songs, user) {
  const liked = await likedSetFor(user, songs);
  return songs.map((s) => songItem(s, liked));
}

export const PUBLIC_SONG_FIELDS =
  'songName artist artistName album albumTitle genre language duration coverImageUrl allowDownload playCount';

// ---------- playback delivery ----------
// Many MP3s (especially CBR files without a Xing/Info header) cannot be seeked by Android's
// ExoPlayer, and WAV/FLAC are too large to stream. Cloudinary transcodes on first request
// (then caches on its CDN) to AAC in an MP4 container with the index at the front: seekable on
// every player, range-request friendly, and smaller.
export const STREAM_BITRATES = { normal: 128, auto: 192, high: 256 };
export const DOWNLOAD_BITRATE = 256;

export function audioVariantUrl(url, kbps = STREAM_BITRATES.auto) {
  // R2: files are stored pre-transcoded at 256 kbps plus a 128 kbps copy.
  if (url && isR2(url)) return kbps <= 128 ? url.replace(/\.m4a$/i, '.128.m4a') : url;
  if (!url || !/res\.cloudinary\.com\/[^/]+\/video\/upload\//.test(url)) return url; // other hosts: as stored
  return url
    .replace('/video/upload/', `/video/upload/br_${kbps}k/`)
    .replace(/\.[a-z0-9]{2,5}(\?.*)?$/i, '.m4a$1');
}

/** Ask the CDN to create the default stream variant now, so the first play starts instantly. */
export function prewarmStream(url) {
  const variant = audioVariantUrl(url);
  if (!variant || variant === url || isR2(url) || process.env.NODE_ENV === 'test') return;
  fetch(variant, { headers: { Range: 'bytes=0-1' }, signal: AbortSignal.timeout(120_000) }).catch(() => {});
}
