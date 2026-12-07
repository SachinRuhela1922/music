import mongoose from 'mongoose';
import { Song } from '../models/Song.js';
import { Artist } from '../models/Artist.js';
import { ArtistFollow, Download, Favorite, ListeningHistory, Playlist } from '../models/Library.js';
import { User } from '../models/User.js';
import { ApiError } from '../utils/ApiError.js';
import { artistItem, playlistItem, PUBLIC_SONG_FIELDS, songItems } from '../services/catalog.js';
import { recentSongs } from './catalogController.js';

const oid = (id) => new mongoose.Types.ObjectId(String(id));

async function requirePublishedSong(id) {
  if (!mongoose.isValidObjectId(id)) throw ApiError.notFound('Song not found');
  const song = await Song.findOne({ _id: id, isPublished: true }).select('_id artist duration coverImageUrl').lean();
  if (!song) throw ApiError.notFound('Song not found');
  return song;
}

// ---------- likes ----------
export async function likeSong(req, res) {
  const song = await requirePublishedSong(req.params.songId);
  const r = await Favorite.updateOne({ user: req.user._id, song: song._id }, { $setOnInsert: { user: req.user._id, song: song._id } }, { upsert: true });
  if (r.upsertedCount) await Song.updateOne({ _id: song._id }, { $inc: { likeCount: 1 } });
  res.json({ liked: true });
}

export async function unlikeSong(req, res) {
  if (!mongoose.isValidObjectId(req.params.songId)) throw ApiError.notFound('Song not found');
  const r = await Favorite.deleteOne({ user: req.user._id, song: req.params.songId });
  if (r.deletedCount) await Song.updateOne({ _id: req.params.songId }, { $inc: { likeCount: -1 } });
  res.json({ liked: false });
}

export async function listFavorites(req, res) {
  const { limit, cursor } = req.valid.query;
  const filter = { user: req.user._id };
  if (cursor) {
    if (!mongoose.isValidObjectId(cursor)) throw ApiError.badRequest('Invalid cursor');
    filter._id = { $lt: cursor };
  }
  const favs = await Favorite.find(filter).sort({ _id: -1 }).limit(limit + 1).lean();
  const hasMore = favs.length > limit;
  if (hasMore) favs.pop();
  const songs = await Song.find({ _id: { $in: favs.map((f) => f.song) }, isPublished: true }).select(PUBLIC_SONG_FIELDS).lean();
  const byId = new Map(songs.map((s) => [String(s._id), s]));
  const ordered = favs.map((f) => byId.get(String(f.song))).filter(Boolean);
  const items = (await songItems(ordered, null)).map((s) => ({ ...s, liked: true }));
  res.json({ items, nextCursor: hasMore ? favs[favs.length - 1]._id : null, total: await Favorite.countDocuments({ user: req.user._id }) });
}

// ---------- plays & history ----------
// The client reports a play when the listener passes the threshold (30 s, or half of a short song),
// never on every progress tick. The server re-checks the threshold and de-duplicates.
export async function recordPlay(req, res) {
  const song = await requirePublishedSong(req.body?.songId);
  const listened = Math.max(0, Math.min(Number(req.body?.listenedSeconds) || 0, 24 * 3600));
  const threshold = Math.min(30, (song.duration || 60) * 0.5);
  const counted = listened >= threshold;

  // Same song reported again within its own length: treat as the same play (retry, double report).
  const windowStart = new Date(Date.now() - Math.max(song.duration || 0, 30) * 1000);
  const recent = await ListeningHistory.findOne({ user: req.user._id, song: song._id, playedAt: { $gte: windowStart } }).sort({ playedAt: -1 });
  if (recent) {
    if (counted && !recent.counted) {
      recent.counted = true;
      recent.listenedSeconds = Math.max(recent.listenedSeconds, listened);
      await recent.save();
      await Promise.all([Song.updateOne({ _id: song._id }, { $inc: { playCount: 1 } }), Artist.updateOne({ _id: song.artist }, { $inc: { totalPlays: 1 } })]);
      return res.json({ counted: true });
    }
    recent.listenedSeconds = Math.max(recent.listenedSeconds, listened);
    await recent.save();
    return res.json({ counted: false, duplicate: true });
  }
  await ListeningHistory.create({ user: req.user._id, song: song._id, artist: song.artist, listenedSeconds: listened, counted });
  if (counted) await Promise.all([Song.updateOne({ _id: song._id }, { $inc: { playCount: 1 } }), Artist.updateOne({ _id: song.artist }, { $inc: { totalPlays: 1 } })]);
  await User.updateOne({ _id: req.user._id }, { $set: { lastActiveAt: new Date() } });
  res.status(201).json({ counted });
}

export async function recentlyPlayed(req, res) {
  res.json({ items: await recentSongs(req.user, Math.min(Number(req.query.limit) || 30, 50)) });
}

export async function history(req, res) {
  const { limit, cursor } = req.valid.query;
  const filter = { user: req.user._id };
  if (cursor) {
    if (!mongoose.isValidObjectId(cursor)) throw ApiError.badRequest('Invalid cursor');
    filter._id = { $lt: cursor };
  }
  const rows = await ListeningHistory.find(filter).sort({ _id: -1 }).limit(limit + 1).lean();
  const hasMore = rows.length > limit;
  if (hasMore) rows.pop();
  const songs = await Song.find({ _id: { $in: rows.map((r) => r.song) }, isPublished: true }).select(PUBLIC_SONG_FIELDS).lean();
  const items = await songItems(songs, req.user);
  const byId = new Map(items.map((s) => [String(s.id), s]));
  res.json({
    items: rows.filter((r) => byId.has(String(r.song))).map((r) => ({ id: r._id, playedAt: r.playedAt, listenedSeconds: r.listenedSeconds, song: byId.get(String(r.song)) })),
    nextCursor: hasMore ? rows[rows.length - 1]._id : null,
  });
}

export async function clearHistory(req, res) {
  await ListeningHistory.deleteMany({ user: req.user._id });
  res.status(204).end();
}

// ---------- following & downloads ----------
export async function following(req, res) {
  const follows = await ArtistFollow.find({ user: req.user._id }).sort({ _id: -1 }).limit(200).lean();
  const artists = await Artist.find({ _id: { $in: follows.map((f) => f.artist) } }).lean();
  res.json({ items: artists.map(artistItem) });
}

export async function downloads(req, res) {
  const rows = await Download.find({ user: req.user._id }).sort({ lastDownloadedAt: -1 }).limit(500).lean();
  const songs = await Song.find({ _id: { $in: rows.map((r) => r.song) }, isPublished: true }).select(PUBLIC_SONG_FIELDS).lean();
  res.json({ items: await songItems(songs, req.user) });
}

// ---------- playlists ----------
async function loadPlaylist(id, user, { write = false } = {}) {
  if (!mongoose.isValidObjectId(id)) throw ApiError.notFound('Playlist not found');
  const p = await Playlist.findById(id);
  if (!p) throw ApiError.notFound('Playlist not found');
  const isOwner = user && p.owner.equals(user._id);
  if (write && !isOwner) throw ApiError.forbidden('Only the owner can change this playlist');
  if (!p.isPublic && !isOwner) throw ApiError.notFound('Playlist not found');
  return { p, isOwner };
}

async function refreshCover(p) {
  const first = p.songs[0];
  if (!first) { p.coverImageUrl = null; return; }
  const s = await Song.findById(first.song).select('coverImageUrl').lean();
  p.coverImageUrl = s?.coverImageUrl ?? null;
}

export async function myPlaylists(req, res) {
  const items = await Playlist.find({ owner: req.user._id }).sort({ updatedAt: -1 }).limit(200).select('-songs').lean();
  res.json({ items: items.map((p) => playlistItem(p, { includeOwner: false })) });
}

export async function publicPlaylists(req, res) {
  const items = await Playlist.find({ isPublic: true, songCount: { $gt: 0 } }).sort({ songCount: -1, updatedAt: -1 }).limit(50).select('-songs').lean();
  res.json({ items: items.map((p) => playlistItem(p)) });
}

export async function createPlaylist(req, res) {
  const { name, description, isPublic } = req.valid.body;
  const count = await Playlist.countDocuments({ owner: req.user._id });
  if (count >= 500) throw ApiError.badRequest('You have reached the maximum of 500 playlists');
  const p = await Playlist.create({ name, description: description ?? '', isPublic: Boolean(isPublic), owner: req.user._id, ownerName: req.user.name });
  res.status(201).json({ playlist: playlistItem(p.toObject(), { includeOwner: false }) });
}

export async function getPlaylist(req, res) {
  const { p, isOwner } = await loadPlaylist(req.params.id, req.user);
  const ids = p.songs.map((s) => s.song);
  const songs = await Song.find({ _id: { $in: ids }, isPublished: true }).select(PUBLIC_SONG_FIELDS).lean();
  const items = await songItems(songs, req.user);
  const byId = new Map(items.map((s) => [String(s.id), s]));
  res.json({
    playlist: { ...playlistItem(p.toObject()), isOwner },
    songs: p.songs.map((e) => byId.get(String(e.song))).filter(Boolean),
  });
}

export async function updatePlaylist(req, res) {
  const { p } = await loadPlaylist(req.params.id, req.user, { write: true });
  const { name, description, isPublic } = req.valid.body;
  if (name !== undefined) p.name = name;
  if (description !== undefined) p.description = description;
  if (isPublic !== undefined) p.isPublic = isPublic;
  await p.save();
  res.json({ playlist: playlistItem(p.toObject(), { includeOwner: false }) });
}

export async function deletePlaylist(req, res) {
  const { p } = await loadPlaylist(req.params.id, req.user, { write: true });
  await p.deleteOne();
  res.status(204).end();
}

export async function addToPlaylist(req, res) {
  const { p } = await loadPlaylist(req.params.id, req.user, { write: true });
  const song = await requirePublishedSong(req.valid.body.songId);
  if (p.songs.some((s) => s.song.equals(song._id))) throw ApiError.conflict('Song is already in this playlist', { code: 'ALREADY_IN_PLAYLIST' });
  p.songs.push({ song: song._id });
  if (p.songs.length === 1) p.coverImageUrl = song.coverImageUrl ?? null;
  await p.save();
  res.status(201).json({ playlist: playlistItem(p.toObject(), { includeOwner: false }) });
}

export async function removeFromPlaylist(req, res) {
  const { p } = await loadPlaylist(req.params.id, req.user, { write: true });
  const before = p.songs.length;
  p.songs = p.songs.filter((s) => String(s.song) !== req.params.songId);
  if (p.songs.length === before) throw ApiError.notFound('Song is not in this playlist');
  await refreshCover(p);
  await p.save();
  res.json({ playlist: playlistItem(p.toObject(), { includeOwner: false }) });
}

export async function reorderPlaylist(req, res) {
  const { p } = await loadPlaylist(req.params.id, req.user, { write: true });
  const order = req.valid.body.songIds;
  const current = new Map(p.songs.map((s) => [String(s.song), s]));
  if (order.length !== current.size || !order.every((id) => current.has(id))) {
    throw ApiError.badRequest('songIds must contain exactly the songs in the playlist');
  }
  p.songs = order.map((id) => current.get(id));
  await refreshCover(p);
  await p.save();
  res.json({ playlist: playlistItem(p.toObject(), { includeOwner: false }) });
}

export { oid };
