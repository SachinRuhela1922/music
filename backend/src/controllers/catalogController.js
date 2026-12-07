import mongoose from 'mongoose';
import { Song } from '../models/Song.js';
import { Artist } from '../models/Artist.js';
import { Album } from '../models/Album.js';
import { ArtistFollow, Download, ListeningHistory, Playlist } from '../models/Library.js';
import { ApiError } from '../utils/ApiError.js';
import { escapeRegex, searchKey } from '../utils/slug.js';
import { getStorageManager } from '../services/storage/index.js';
import {
  albumItem, artistItem, likedSetFor, playlistItem, PUBLIC_SONG_FIELDS, songDetail, songItems, audioVariantUrl, DOWNLOAD_BITRATE, STREAM_BITRATES } from '../services/catalog.js';

const PUBLISHED = { isPublished: true };

// Opaque cursor for (sortValue, _id) pagination: stable even when sort values tie.
const encodeCursor = (v, id) => Buffer.from(JSON.stringify([v, String(id)])).toString('base64url');
function decodeCursor(c) {
  try {
    const [v, id] = JSON.parse(Buffer.from(c, 'base64url').toString());
    if (!mongoose.isValidObjectId(id)) throw new Error();
    return { v, id: new mongoose.Types.ObjectId(id) };
  } catch {
    throw ApiError.badRequest('Invalid cursor');
  }
}

/** Generic cursor pagination over songs. sort: "new" (by _id) or "popular" (by playCount, _id). */
async function pageSongs(filter, { limit, cursor, sort = 'new' }, user) {
  const q = { ...PUBLISHED, ...filter };
  if (cursor) {
    const c = decodeCursor(cursor);
    if (sort === 'popular') q.$or = [{ playCount: { $lt: c.v } }, { playCount: c.v, _id: { $lt: c.id } }];
    else q._id = { $lt: c.id };
  }
  const sortSpec = sort === 'popular' ? { playCount: -1, _id: -1 } : { _id: -1 };
  const docs = await Song.find(q).sort(sortSpec).limit(limit + 1).select(PUBLIC_SONG_FIELDS).lean();
  const hasMore = docs.length > limit;
  if (hasMore) docs.pop();
  const last = docs[docs.length - 1];
  return {
    items: await songItems(docs, user),
    nextCursor: hasMore ? encodeCursor(sort === 'popular' ? last.playCount : 0, last._id) : null,
  };
}

async function publishedSong(id) {
  if (!mongoose.isValidObjectId(id)) throw ApiError.notFound('Song not found');
  const song = await Song.findOne({ _id: id, ...PUBLISHED }).lean();
  if (!song) throw ApiError.notFound('Song not found');
  return song;
}

// ---------- songs ----------
export async function listSongs(req, res) {
  const { limit, cursor } = req.valid.query;
  const { genre, language, sort } = req.query;
  const filter = {};
  if (genre) filter.genre = String(genre).slice(0, 60);
  if (language) filter.language = String(language).slice(0, 40);
  res.json(await pageSongs(filter, { limit, cursor, sort: sort === 'popular' ? 'popular' : 'new' }, req.user));
}

export async function getSong(req, res) {
  const song = await publishedSong(req.params.id);
  const liked = await likedSetFor(req.user, [song]);
  res.json({ song: songDetail(song, liked) });
}

/** Resolve the playable URL from the song's permanent storage mapping. Audio bytes come from the CDN. */
export async function streamSong(req, res) {
  const song = await publishedSong(req.params.id);
  const provider = getStorageManager().provider(song.storageAccountId);
  const quality = req.user?.preferences?.playbackQuality ?? 'auto';
  let url = audioVariantUrl(song.audioUrl, STREAM_BITRATES[quality] ?? STREAM_BITRATES.auto);
  let format = url === song.audioUrl ? song.format : 'm4a';
  if (song.deliveryType && song.deliveryType !== 'upload') {
    format = song.format;
    if (!provider) throw new ApiError(503, 'Storage account for this song is not configured', { code: 'STORAGE_UNAVAILABLE' });
    url = provider.url(song.objectKey, { resourceType: 'video', deliveryType: song.deliveryType, format: song.format });
  }
  res.set('Cache-Control', 'private, max-age=300');
  res.json({ url, format, duration: song.duration, fileSize: song.fileSize });
}

/** Licence check, then a download grant. No artificial per-user limits. */
export async function downloadSong(req, res) {
  const song = await publishedSong(req.params.id);
  if (!song.allowDownload) throw ApiError.forbidden('This song is not licensed for offline download', { code: 'DOWNLOAD_NOT_ALLOWED' });
  const existing = await Download.findOneAndUpdate(
    { user: req.user._id, song: song._id },
    { $inc: { count: 1 }, $set: { lastDownloadedAt: new Date() } },
    { upsert: true, returnDocument: 'before' },
  );
  if (!existing) await Song.updateOne({ _id: song._id }, { $inc: { downloadCount: 1 } });
  const liked = await likedSetFor(req.user, [song]);
  // Offline files use the seekable AAC/M4A variant too (local MP3s without a seek header can't be seeked on Android).
  const url = song.deliveryType && song.deliveryType !== 'upload' ? song.audioUrl : audioVariantUrl(song.audioUrl, DOWNLOAD_BITRATE);
  res.json({ url, fileSize: song.fileSize, format: url === song.audioUrl ? song.format : 'm4a', song: songDetail(song, liked) });
}

// ---------- home ----------
export async function home(req, res) {
  const user = req.user;
  const [trending, newReleases, artists, albums, genres, playlists] = await Promise.all([
    Song.find(PUBLISHED).sort({ playCount: -1, _id: -1 }).limit(10).select(PUBLIC_SONG_FIELDS).lean(),
    Song.find(PUBLISHED).sort({ _id: -1 }).limit(10).select(PUBLIC_SONG_FIELDS).lean(),
    Artist.find({ songCount: { $gt: 0 } }).sort({ followerCount: -1, totalPlays: -1 }).limit(10).lean(),
    Album.find({ songCount: { $gt: 0 } }).sort({ _id: -1 }).limit(10).populate('artist', 'name').lean(),
    Song.aggregate([{ $match: { ...PUBLISHED, genre: { $ne: null } } }, { $group: { _id: '$genre', count: { $sum: 1 } } }, { $sort: { count: -1 } }, { $limit: 12 }]),
    Playlist.find({ isPublic: true, songCount: { $gt: 0 } }).sort({ songCount: -1, updatedAt: -1 }).limit(10).lean(),
  ]);

  let recentlyPlayed = [];
  let recommended = [];
  if (user) {
    recentlyPlayed = await recentSongs(user, 10);
    recommended = await recommendFor(user, 10);
  }
  res.json({
    recentlyPlayed,
    trending: await songItems(trending, user),
    newReleases: await songItems(newReleases, user),
    recommended,
    popularArtists: artists.map(artistItem),
    albums: albums.map(albumItem),
    genres: genres.map((g) => ({ name: g._id, count: g.count })),
    featuredPlaylists: playlists.map((p) => playlistItem(p)),
  });
}

export async function recentSongs(user, limit = 20) {
  const rows = await ListeningHistory.aggregate([
    { $match: { user: user._id } },
    { $sort: { playedAt: -1 } },
    { $limit: 200 },
    { $group: { _id: '$song', playedAt: { $first: '$playedAt' } } },
    { $sort: { playedAt: -1 } },
    { $limit: limit },
  ]);
  const songs = await Song.find({ _id: { $in: rows.map((r) => r._id) }, ...PUBLISHED }).select(PUBLIC_SONG_FIELDS).lean();
  const byId = new Map(songs.map((s) => [String(s._id), s]));
  const ordered = rows.map((r) => byId.get(String(r._id))).filter(Boolean);
  return songItems(ordered, user);
}

/** Simple content-based picks: genres/artists the user plays and likes, excluding recent plays. */
async function recommendFor(user, limit) {
  const recent = await ListeningHistory.find({ user: user._id }).sort({ playedAt: -1 }).limit(100).select('song').lean();
  const recentIds = [...new Set(recent.map((r) => String(r.song)))];
  const seeds = await Song.find({ _id: { $in: recentIds.slice(0, 30) } }).select('genre artist').lean();
  const genres = [...new Set(seeds.map((s) => s.genre).filter(Boolean))];
  const artists = [...new Set(seeds.map((s) => String(s.artist)))];
  const exclude = recentIds.map((id) => new mongoose.Types.ObjectId(id));
  let picks = [];
  if (genres.length || artists.length) {
    picks = await Song.find({
      ...PUBLISHED, _id: { $nin: exclude },
      $or: [{ genre: { $in: genres } }, { artist: { $in: artists } }],
    }).sort({ playCount: -1 }).limit(limit).select(PUBLIC_SONG_FIELDS).lean();
  }
  if (picks.length < limit) {
    const more = await Song.find({ ...PUBLISHED, _id: { $nin: [...exclude, ...picks.map((p) => p._id)] } })
      .sort({ playCount: -1, _id: -1 }).limit(limit - picks.length).select(PUBLIC_SONG_FIELDS).lean();
    picks = picks.concat(more);
  }
  return songItems(picks, user);
}

export async function recommendations(req, res) {
  if (!req.user) {
    const top = await Song.find(PUBLISHED).sort({ playCount: -1 }).limit(20).select(PUBLIC_SONG_FIELDS).lean();
    return res.json({ items: await songItems(top, null) });
  }
  res.json({ items: await recommendFor(req.user, 20) });
}

export async function genres(_req, res) {
  const rows = await Song.aggregate([
    { $match: { ...PUBLISHED, genre: { $ne: null } } },
    { $group: { _id: '$genre', count: { $sum: 1 } } },
    { $sort: { count: -1 } },
  ]);
  res.json({ items: rows.map((g) => ({ name: g._id, count: g.count })) });
}

// ---------- albums ----------
export async function listAlbums(req, res) {
  const { limit, cursor } = req.valid.query;
  const filter = { songCount: { $gt: 0 } };
  if (cursor) filter._id = { $lt: decodeCursor(cursor).id };
  const docs = await Album.find(filter).sort({ _id: -1 }).limit(limit + 1).populate('artist', 'name').lean();
  const hasMore = docs.length > limit;
  if (hasMore) docs.pop();
  res.json({ items: docs.map(albumItem), nextCursor: hasMore ? encodeCursor(0, docs[docs.length - 1]._id) : null });
}

export async function getAlbum(req, res) {
  if (!mongoose.isValidObjectId(req.params.id)) throw ApiError.notFound('Album not found');
  const album = await Album.findById(req.params.id).populate('artist', 'name').lean();
  if (!album) throw ApiError.notFound('Album not found');
  const songs = await Song.find({ album: album._id, ...PUBLISHED }).sort({ _id: 1 }).select(PUBLIC_SONG_FIELDS).lean();
  res.json({ album: albumItem(album), songs: await songItems(songs, req.user) });
}

// ---------- artists ----------
export async function listArtists(req, res) {
  const { limit, cursor } = req.valid.query;
  const filter = { songCount: { $gt: 0 } };
  if (cursor) filter._id = { $lt: decodeCursor(cursor).id };
  const docs = await Artist.find(filter).sort({ _id: -1 }).limit(limit + 1).lean();
  const hasMore = docs.length > limit;
  if (hasMore) docs.pop();
  res.json({ items: docs.map(artistItem), nextCursor: hasMore ? encodeCursor(0, docs[docs.length - 1]._id) : null });
}

export async function getArtist(req, res) {
  if (!mongoose.isValidObjectId(req.params.id)) throw ApiError.notFound('Artist not found');
  const artist = await Artist.findById(req.params.id).lean();
  if (!artist) throw ApiError.notFound('Artist not found');
  const [top, albums, following] = await Promise.all([
    Song.find({ artist: artist._id, ...PUBLISHED }).sort({ playCount: -1 }).limit(20).select(PUBLIC_SONG_FIELDS).lean(),
    Album.find({ artist: artist._id, songCount: { $gt: 0 } }).sort({ releaseDate: -1, _id: -1 }).lean(),
    req.user ? ArtistFollow.exists({ user: req.user._id, artist: artist._id }) : null,
  ]);
  res.json({
    artist: { ...artistItem(artist), following: Boolean(following) },
    topSongs: await songItems(top, req.user),
    albums: albums.map((a) => albumItem({ ...a, artist: { _id: artist._id, name: artist.name } })),
  });
}

export async function followArtist(req, res) {
  const artist = await Artist.findById(req.params.id).select('_id');
  if (!artist) throw ApiError.notFound('Artist not found');
  const follow = req.method === 'PUT';
  if (follow) {
    const r = await ArtistFollow.updateOne({ user: req.user._id, artist: artist._id }, { $setOnInsert: { user: req.user._id, artist: artist._id } }, { upsert: true });
    if (r.upsertedCount) await Artist.updateOne({ _id: artist._id }, { $inc: { followerCount: 1 } });
  } else {
    const r = await ArtistFollow.deleteOne({ user: req.user._id, artist: artist._id });
    if (r.deletedCount) await Artist.updateOne({ _id: artist._id }, { $inc: { followerCount: -1 } });
  }
  res.json({ following: follow });
}

// ---------- search ----------
// Two index-backed strategies, never a collection scan per keystroke:
//  - anchored prefix match on normalised keys (uses the nameKey/titleKey indexes)
//  - $text search on the text indexes (whole words, ranked)
async function searchSongs(q, limit, skip = 0) {
  const key = searchKey(q);
  const prefix = new RegExp(`^${escapeRegex(key)}`);
  const [byPrefix, byText] = await Promise.all([
    Song.find({ ...PUBLISHED, nameKey: prefix }).sort({ playCount: -1 }).limit(limit + skip).select(PUBLIC_SONG_FIELDS).lean(),
    Song.find({ ...PUBLISHED, $text: { $search: q } }, { score: { $meta: 'textScore' } })
      .sort({ score: { $meta: 'textScore' }, playCount: -1 }).limit(limit + skip).select(PUBLIC_SONG_FIELDS).lean(),
  ]);
  const seen = new Set();
  const merged = [...byPrefix, ...byText].filter((s) => (seen.has(String(s._id)) ? false : seen.add(String(s._id))));
  return merged.slice(skip, skip + limit);
}

export async function search(req, res) {
  const q = String(req.query.q || '').trim().slice(0, 100);
  if (!q) return res.json({ songs: [], artists: [], albums: [], playlists: [] });
  const type = req.query.type;
  const limit = Math.min(Number(req.query.limit) || (type ? 20 : 6), 50);
  const page = Math.max(Number(req.query.page) || 0, 0);
  const key = searchKey(q);
  const prefix = new RegExp(`^${escapeRegex(key)}`);

  const want = (t) => !type || type === t;
  const [songs, artists, albums, playlists] = await Promise.all([
    want('songs') ? searchSongs(q, limit + 1, page * limit) : [],
    want('artists')
      ? Artist.find({ songCount: { $gt: 0 }, $or: [{ nameKey: prefix }, { $text: { $search: q } }] }).sort({ followerCount: -1 }).skip(page * limit).limit(limit + 1).lean().catch(() => Artist.find({ nameKey: prefix }).limit(limit).lean())
      : [],
    want('albums')
      ? Album.find({ songCount: { $gt: 0 }, $or: [{ titleKey: prefix }, { $text: { $search: q } }] }).skip(page * limit).limit(limit + 1).populate('artist', 'name').lean().catch(() => Album.find({ titleKey: prefix }).limit(limit).populate('artist', 'name').lean())
      : [],
    want('playlists')
      ? Playlist.find({ isPublic: true, songCount: { $gt: 0 }, $or: [{ nameKey: prefix }, { $text: { $search: q } }] }).skip(page * limit).limit(limit + 1).lean().catch(() => Playlist.find({ isPublic: true, nameKey: prefix }).limit(limit).lean())
      : [],
  ]);
  const cut = (arr) => ({ list: arr.slice(0, limit), more: arr.length > limit });
  const s = cut(songs); const ar = cut(artists); const al = cut(albums); const pl = cut(playlists);
  res.json({
    query: q,
    songs: await songItems(s.list, req.user),
    artists: ar.list.map(artistItem),
    albums: al.list.map(albumItem),
    playlists: pl.list.map((p) => playlistItem(p)),
    hasMore: { songs: s.more, artists: ar.more, albums: al.more, playlists: pl.more },
    page,
  });
}

/** Typeahead: prefix-only (index range scans), tiny payload. */
export async function suggest(req, res) {
  const q = searchKey(String(req.query.q || '').slice(0, 60));
  if (q.length < 1) return res.json({ items: [] });
  const prefix = new RegExp(`^${escapeRegex(q)}`);
  const [songs, artists, albums] = await Promise.all([
    Song.find({ ...PUBLISHED, nameKey: prefix }).sort({ playCount: -1 }).limit(5).select('songName artistName').lean(),
    Artist.find({ nameKey: prefix, songCount: { $gt: 0 } }).limit(3).select('name').lean(),
    Album.find({ titleKey: prefix, songCount: { $gt: 0 } }).limit(3).select('title').lean(),
  ]);
  res.set('Cache-Control', 'public, max-age=60');
  res.json({
    items: [
      ...songs.map((s) => ({ type: 'song', id: s._id, text: s.songName, subtext: s.artistName })),
      ...artists.map((a) => ({ type: 'artist', id: a._id, text: a.name })),
      ...albums.map((a) => ({ type: 'album', id: a._id, text: a.title })),
    ],
  });
}
