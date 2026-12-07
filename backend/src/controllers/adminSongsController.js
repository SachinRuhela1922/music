import { Song } from '../models/Song.js';
import { Artist } from '../models/Artist.js';
import { Album } from '../models/Album.js';
import { MediaAsset } from '../models/MediaAsset.js';
import { Favorite, Playlist, ListeningHistory, Download } from '../models/Library.js';
import { ApiError } from '../utils/ApiError.js';
import { escapeRegex, searchKey } from '../utils/slug.js';
import { audit } from '../services/audit.js';
import { getStorageManager } from '../services/storage/index.js';
import { hasPermission, PERMISSIONS } from '../config/roles.js';
import {
  createSongFromAsset, importUnlinkedAudio, readTags, resolveNames, sameNameSongs, storageFields,
} from '../services/songImport.js';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { storageConfig } from '../config/storage.js';
import { noteUploadActivity } from '../services/media/optimize.js';
import {
  findOrCreateAlbum, findOrCreateArtist, imageVariant, prewarmStream, refreshAlbumStats, refreshArtistStats,
} from '../services/catalog.js';
import {
  detectAudioFormat, detectImageFormat, MAX_IMAGE_BYTES, removeTemp, removeTempFiles, sha256File,
} from '../services/upload/audioFile.js';

function adminSong(s) {
  return { ...s, id: s._id, thumbUrl: imageVariant(s.coverImageUrl, 120) };
}

// Store an uploaded file (already on disk) after validating its real content.
// An identical file that is already stored but not used by any song (e.g. uploaded from
// the Storage screen) is reused instead of being rejected as a duplicate.
async function storeAudio(req, file, accountId) {
  if (!(await detectAudioFormat(file.path))) throw ApiError.badRequest('The audio file content is not a supported audio format', { code: 'INVALID_FILE_CONTENT' });
  try {
    const asset = await getStorageManager().uploadAudio({
      filePath: file.path, originalName: file.originalname.slice(0, 255), fileSize: file.size,
      checksum: await sha256File(file.path), adminId: req.admin._id, manualAccountId: accountId ?? null,
    });
    asset.$locals.isNew = true;
    return asset;
  } catch (err) {
    const existingId = err.code === 'DUPLICATE_FILE' ? err.details?.assetId : null;
    if (!existingId) throw err;
    const free = await unlinkedAudio(existingId);
    if (free) return free;
    const owner = await Song.findOne({ audioAsset: existingId }).select('songName').lean();
    if (owner) throw ApiError.conflict(`This exact audio file is already used by the song "${owner.songName}"`, { code: 'DUPLICATE_FILE' });
    throw err;
  }
}

/** A stored audio file that no song uses yet, or null. */
async function unlinkedAudio(id) {
  const asset = await MediaAsset.findOne({ _id: id, kind: 'audio', status: 'stored' });
  if (!asset) return null;
  return (await Song.exists({ audioAsset: asset._id })) ? null : asset;
}

/** Audio files uploaded (e.g. from the Storage screen) that are not attached to a song yet. */
export async function listUnlinkedAudio(_req, res) {
  const used = await Song.distinct('audioAsset');
  const items = await MediaAsset.find({ kind: 'audio', status: 'stored', _id: { $nin: used } })
    .sort({ _id: -1 }).limit(200).select('originalName fileSize format duration storageAccountId createdAt').lean();
  res.json({ items });
}

async function storeCover(req, file, accountId) {
  if (file.size > MAX_IMAGE_BYTES) throw new ApiError(413, 'Cover image must be 10 MB or smaller', { code: 'FILE_TOO_LARGE' });
  if (!(await detectImageFormat(file.path))) throw ApiError.badRequest('Cover must be a JPG, PNG or WebP image', { code: 'INVALID_FILE_CONTENT' });
  return getStorageManager().uploadImage({
    filePath: file.path, originalName: file.originalname.slice(0, 255), fileSize: file.size,
    checksum: await sha256File(file.path), adminId: req.admin._id, manualAccountId: accountId ?? null,
  });
}


/** Queue deletion of an asset unless something else still uses it (covers can be shared). */
async function releaseAsset(assetId, { adminId, excludeSongId } = {}) {
  if (!assetId) return;
  const asset = await MediaAsset.findById(assetId).lean();
  if (!asset || asset.status !== 'stored') return;
  if (asset.kind === 'image') {
    const stillUsed = await Song.exists({ coverAsset: assetId, _id: { $ne: excludeSongId } });
    if (stillUsed) return;
  }
  await getStorageManager().queueDelete(assetId, { adminId, reason: 'song_change' });
}

function requireStorageChoice(req, accountId) {
  if (accountId && !hasPermission(req.admin.role, PERMISSIONS.STORAGE_MANAGE)) {
    throw ApiError.forbidden('Only a Super Admin can choose the storage account');
  }
}

// ---------- create ----------
export async function createSong(req, res) {
  const audio = req.files?.audio?.[0];
  const cover = req.files?.cover?.[0];
  const created = [];
  try {
    const body = req.valid.body;
    if (!audio && !body.audioAssetId) throw ApiError.badRequest('An audio file is required', { code: 'NO_FILE' });
    requireStorageChoice(req, body.accountId);
    if (body.isPublished && !hasPermission(req.admin.role, PERMISSIONS.MUSIC_PUBLISH)) throw ApiError.forbidden('You cannot publish songs');

    let audioAsset;
    if (audio) {
      audioAsset = await storeAudio(req, audio, body.accountId);
      if (audioAsset.$locals.isNew) created.push(audioAsset._id); // never roll back a reused file
    } else {
      audioAsset = await unlinkedAudio(body.audioAssetId);
      if (!audioAsset) throw ApiError.badRequest('That uploaded file was not found or is already used by another song', { code: 'ASSET_UNAVAILABLE' });
    }
    const coverAsset = cover ? await storeCover(req, cover, body.accountId) : null;
    if (coverAsset) created.push(coverAsset._id);

    const artist = await findOrCreateArtist(body.artistName);
    const album = await findOrCreateAlbum(body.albumTitle, artist._id, { releaseDate: body.releaseDate ?? null, genre: body.genre ?? null });

    const song = await Song.create({
      songName: body.songName,
      artist: artist._id, artistName: artist.name,
      album: album?._id ?? null, albumTitle: album?.title ?? null,
      genre: body.genre ?? null, language: body.language ?? null, releaseDate: body.releaseDate ?? null,
      lyrics: body.lyrics ?? '', description: body.description ?? '',
      coverImageUrl: coverAsset?.publicUrl ?? album?.coverImageUrl ?? null, coverAsset: coverAsset?._id ?? null,
      ...storageFields(audioAsset),
      isPublished: Boolean(body.isPublished), allowDownload: body.allowDownload ?? true,
      createdBy: req.admin._id,
    });
    created.length = 0; // owned by the song now
    prewarmStream(song.audioUrl);
    await Promise.all([refreshArtistStats(artist._id), refreshAlbumStats(album?._id)]);
    await audit(req, { action: 'song.create', targetType: 'song', targetId: song._id, metadata: { songName: song.songName, accountId: song.storageAccountId } });
    res.status(201).json({ song: adminSong(song.toObject()) });
  } catch (err) {
    // Roll back anything stored for a song that was not created (a new duplicate cover is harmless to keep, but clean anyway).
    for (const id of created) await releaseAsset(id, { adminId: req.admin._id }).catch(() => {});
    throw err;
  } finally {
    await removeTempFiles(req.files);
  }
}

// ---------- list / read ----------
export async function listSongs(req, res) {
  const { limit, cursor, q, artist, album, genre, language, published, accountId } = req.valid.query;
  const filter = {};
  if (q) {
    const rx = new RegExp(escapeRegex(searchKey(q)));
    filter.$or = [{ nameKey: rx }, { artistName: new RegExp(escapeRegex(q), 'i') }, { albumTitle: new RegExp(escapeRegex(q), 'i') }];
  }
  if (artist) filter.artist = artist;
  if (album) filter.album = album;
  if (genre) filter.genre = genre;
  if (language) filter.language = language;
  if (published) filter.isPublished = published === 'true';
  if (accountId) filter.storageAccountId = accountId;
  if (cursor) filter._id = { $lt: cursor };
  const items = await Song.find(filter).sort({ _id: -1 }).limit(limit + 1).select('-lyrics').lean();
  const hasMore = items.length > limit;
  if (hasMore) items.pop();
  res.json({ items: items.map(adminSong), nextCursor: hasMore ? items[items.length - 1]._id : null });
}

export async function getSong(req, res) {
  const song = await Song.findById(req.valid.params.id).lean();
  if (!song) throw ApiError.notFound('Song not found');
  res.json({ song: adminSong(song) });
}

export async function filterOptions(_req, res) {
  const [genres, languages, artists, accounts] = await Promise.all([
    Song.distinct('genre'), Song.distinct('language'),
    Artist.find().sort({ name: 1 }).limit(500).select('name').lean(),
    Song.distinct('storageAccountId'),
  ]);
  res.json({
    genres: genres.filter(Boolean).sort(), languages: languages.filter(Boolean).sort(),
    artists: artists.map((a) => ({ id: a._id, name: a.name })), accounts: accounts.sort(),
  });
}

// ---------- update ----------
export async function updateSong(req, res) {
  const song = await Song.findById(req.valid.params.id);
  if (!song) throw ApiError.notFound('Song not found');
  const b = req.valid.body;
  if (b.isPublished !== undefined && b.isPublished !== song.isPublished && !hasPermission(req.admin.role, PERMISSIONS.MUSIC_PUBLISH)) {
    throw ApiError.forbidden('You cannot publish or unpublish songs');
  }
  const metaKeys = Object.keys(b).filter((k) => k !== 'isPublished');
  if (metaKeys.length && !hasPermission(req.admin.role, PERMISSIONS.MUSIC_WRITE)) throw ApiError.forbidden('You cannot edit songs');

  const oldArtist = song.artist;
  const oldAlbum = song.album;
  if (b.artistName && b.artistName !== song.artistName) {
    const artist = await findOrCreateArtist(b.artistName);
    song.artist = artist._id;
    song.artistName = artist.name;
  }
  if (b.albumTitle !== undefined || (b.artistName && song.albumTitle)) {
    const title = b.albumTitle !== undefined ? b.albumTitle : song.albumTitle;
    const album = await findOrCreateAlbum(title, song.artist, { genre: b.genre ?? song.genre });
    song.album = album?._id ?? null;
    song.albumTitle = album?.title ?? null;
  }
  for (const k of ['songName', 'genre', 'language', 'releaseDate', 'lyrics', 'description', 'isPublished', 'allowDownload']) {
    if (b[k] !== undefined) song[k] = b[k];
  }
  await song.save();
  await Promise.all([
    refreshArtistStats(song.artist), String(oldArtist) !== String(song.artist) && refreshArtistStats(oldArtist),
    refreshAlbumStats(song.album), String(oldAlbum) !== String(song.album) && refreshAlbumStats(oldAlbum),
  ]);
  await audit(req, { action: 'song.update', targetType: 'song', targetId: song._id, metadata: { fields: Object.keys(b) } });
  res.json({ song: adminSong(song.toObject()) });
}

export async function replaceCover(req, res) {
  const cover = req.files?.cover?.[0];
  try {
    if (!cover) throw ApiError.badRequest('Attach an image in the "cover" field', { code: 'NO_FILE' });
    const song = await Song.findById(req.valid.params.id);
    if (!song) throw ApiError.notFound('Song not found');
    const asset = await storeCover(req, cover);
    const old = song.coverAsset;
    song.coverAsset = asset._id;
    song.coverImageUrl = asset.publicUrl;
    await song.save();
    if (old && String(old) !== String(asset._id)) await releaseAsset(old, { adminId: req.admin._id, excludeSongId: song._id });
    await Promise.all([refreshAlbumStats(song.album), refreshArtistStats(song.artist)]);
    await audit(req, { action: 'song.replace_cover', targetType: 'song', targetId: song._id });
    res.json({ song: adminSong(song.toObject()) });
  } finally {
    await removeTempFiles(req.files);
  }
}

export async function replaceAudio(req, res) {
  const audio = req.files?.audio?.[0];
  try {
    if (!audio) throw ApiError.badRequest('Attach an audio file in the "audio" field', { code: 'NO_FILE' });
    const song = await Song.findById(req.valid.params.id);
    if (!song) throw ApiError.notFound('Song not found');
    const asset = await storeAudio(req, audio);
    const old = song.audioAsset;
    Object.assign(song, storageFields(asset));
    await song.save();
    await releaseAsset(old, { adminId: req.admin._id });
    await audit(req, { action: 'song.replace_audio', targetType: 'song', targetId: song._id, metadata: { accountId: asset.storageAccountId } });
    res.json({ song: adminSong(song.toObject()) });
  } finally {
    await removeTempFiles(req.files);
  }
}

// ---------- delete ----------
async function deleteOne(req, song) {
  await Song.deleteOne({ _id: song._id });
  await Promise.all([
    Favorite.deleteMany({ song: song._id }),
    Download.deleteMany({ song: song._id }),
    ListeningHistory.deleteMany({ song: song._id }),
    Playlist.updateMany({ 'songs.song': song._id }, [
      { $set: { songs: { $filter: { input: '$songs', cond: { $ne: ['$$this.song', song._id] } } } } },
      { $set: { songCount: { $size: '$songs' } } },
    ], { updatePipeline: true }),
  ]);
  await releaseAsset(song.audioAsset, { adminId: req.admin._id });
  await releaseAsset(song.coverAsset, { adminId: req.admin._id, excludeSongId: song._id });
  await Promise.all([refreshArtistStats(song.artist), refreshAlbumStats(song.album)]);
  // Remove catalogue entries left empty.
  if (song.album && !(await Song.exists({ album: song.album }))) await Album.deleteOne({ _id: song.album });
  if (!(await Song.exists({ artist: song.artist }))) await Artist.deleteOne({ _id: song.artist });
}

export async function deleteSong(req, res) {
  const song = await Song.findById(req.valid.params.id).lean();
  if (!song) throw ApiError.notFound('Song not found');
  await deleteOne(req, song);
  await getStorageManager().processDeletionJobs({ limit: 5 });
  await audit(req, { action: 'song.delete', targetType: 'song', targetId: song._id, metadata: { songName: song.songName, accountId: song.storageAccountId } });
  res.status(204).end();
}

export async function bulkDelete(req, res) {
  const songs = await Song.find({ _id: { $in: req.valid.body.ids } }).lean();
  for (const s of songs) await deleteOne(req, s);
  await getStorageManager().processDeletionJobs({ limit: 50 });
  await audit(req, { action: 'song.bulk_delete', metadata: { count: songs.length } });
  res.json({ deleted: songs.length });
}

export async function bulkPublish(req, res) {
  const publish = req.path.endsWith('/publish');
  const songs = await Song.find({ _id: { $in: req.valid.body.ids } }).select('artist album').lean();
  await Song.updateMany({ _id: { $in: songs.map((s) => s._id) } }, { $set: { isPublished: publish } });
  const artists = [...new Set(songs.map((s) => String(s.artist)))];
  const albums = [...new Set(songs.filter((s) => s.album).map((s) => String(s.album)))];
  await Promise.all([...artists.map(refreshArtistStats), ...albums.map(refreshAlbumStats)]);
  await audit(req, { action: publish ? 'song.bulk_publish' : 'song.bulk_unpublish', metadata: { count: songs.length } });
  res.json({ updated: songs.length });
}

// ---------- artists ----------
export async function listArtists(req, res) {
  const q = req.query.q ? String(req.query.q).slice(0, 100) : '';
  const filter = q ? { nameKey: new RegExp(escapeRegex(searchKey(q))) } : {};
  const items = await Artist.find(filter).sort({ name: 1 }).limit(200).lean();
  res.json({ items: items.map((a) => ({ ...a, id: a._id, thumbUrl: imageVariant(a.imageUrl, 120) })) });
}

export async function updateArtist(req, res) {
  const artist = await Artist.findById(req.valid.params.id);
  if (!artist) throw ApiError.notFound('Artist not found');
  const { name, bio } = req.valid.body;
  if (bio !== undefined) artist.bio = bio;
  if (name && name !== artist.name) {
    const clash = await Artist.findOne({ nameKey: searchKey(name), _id: { $ne: artist._id } });
    if (clash) throw ApiError.conflict('Another artist already has this name');
    artist.name = name;
    await artist.save();
    await Song.updateMany({ artist: artist._id }, { $set: { artistName: name } });
  } else {
    await artist.save();
  }
  await audit(req, { action: 'artist.update', targetType: 'artist', targetId: artist._id });
  res.json({ artist: { ...artist.toObject(), id: artist._id } });
}

/** Creates songs for every stored audio file that has none (e.g. uploaded before auto-create existed). */
export async function importUnlinked(req, res) {
  const results = await importUnlinkedAudio({ adminId: req.admin._id });
  const created = results.filter((r) => r.created);
  if (created.length) await audit(req, { action: 'song.import', targetType: 'song', metadata: { count: created.length } });
  res.json({ created: created.length, failed: results.filter((r) => r.error).length, items: results });
}

/**
 * Bulk upload: one audio file per request (the admin app runs several in parallel, with per-file
 * progress and retry). The file is stored in Cloudinary and immediately becomes a song; details
 * come from the file's tags or name, plus the batch defaults. Re-uploading a file that is already
 * a song is reported as a duplicate instead of failing.
 */
export async function bulkUploadOne(req, res) {
  noteUploadActivity();
  const file = req.file;
  try {
    if (!file) throw ApiError.badRequest('Attach an audio file in the "file" field', { code: 'NO_FILE' });
    const b = req.valid.body;
    requireStorageChoice(req, b.accountId);
    if (!(await detectAudioFormat(file.path))) throw ApiError.badRequest('Not a supported audio file (MP3, M4A, WAV, FLAC, OGG)', { code: 'INVALID_FILE_CONTENT' });
    const publish = b.isPublished !== false && hasPermission(req.admin.role, PERMISSIONS.MUSIC_PUBLISH);
    const overrides = { artistName: b.artistName, albumTitle: b.albumTitle, genre: b.genre, language: b.language, allowDownload: b.allowDownload };
    const tags = await readTags(file.path);

    // Same exact file already a song?
    const checksum = await sha256File(file.path);
    const sameFile = await MediaAsset.findOne({ checksum, status: 'stored' }).select('_id').lean();
    const owner = sameFile && await Song.findOne({ audioAsset: sameFile._id }).select('songName artistName storageAccountId').lean();
    if (owner) return res.json({ status: 'duplicate', song: owner });
    // Another song with the same name: wait for the admin's approval.
    if (!b.allowDuplicateName) {
      const held = await nameConflict(tags, file.originalname, overrides);
      if (held) return res.json(held);
    }

    let asset;
    try {
      asset = await getStorageManager().uploadAudio({
        filePath: file.path, originalName: file.originalname.slice(0, 255), fileSize: file.size,
        checksum, adminId: req.admin._id, manualAccountId: b.accountId ?? null,
      });
    } catch (err) {
      const existingId = err.code === 'DUPLICATE_FILE' ? err.details?.assetId : null;
      if (!existingId) throw err;
      const taken = await Song.findOne({ audioAsset: existingId }).select('songName artistName storageAccountId').lean();
      if (taken) return res.json({ status: 'duplicate', song: taken });
      asset = await MediaAsset.findById(existingId); // stored earlier but never became a song
    }

    const { song } = await createSongFromAsset(asset, { tags, adminId: req.admin._id, publish, overrides });
    await audit(req, { action: 'song.create', targetType: 'song', targetId: song._id, metadata: { songName: song.songName, source: 'bulk-upload', accountId: song.storageAccountId } });
    res.status(201).json({ status: 'created', song: createdSong(song) });
  } finally {
    await removeTemp(file);
  }
}

const createdSong = (song) => ({
  _id: song._id, songName: song.songName, artistName: song.artistName, albumTitle: song.albumTitle, isPublished: song.isPublished,
  storageAccountId: song.storageAccountId, duration: song.duration, thumbUrl: imageVariant(song.coverImageUrl, 120),
});

/** { status: 'name_exists', ... } when songs with this file's resolved title already exist. */
async function nameConflict(tags, fileName, overrides) {
  const names = resolveNames(tags, fileName, overrides);
  const matches = await sameNameSongs(names.songName);
  if (!matches.length) return null;
  return {
    status: 'name_exists', songName: names.songName, artistName: names.artistName,
    matches: matches.map((m) => ({ _id: m._id, songName: m.songName, artistName: m.artistName, albumTitle: m.albumTitle, isPublished: m.isPublished })),
  };
}

// ---------- direct uploads: the browser sends the file straight to storage (R2) ----------
//
// 1. prepare  -> duplicate / same-name checks, then signed upload URLs + a token
// 2. browser  -> PUT the audio (and the resized cover) to storage
// 3. complete -> verify the objects exist, record them, create the song
// The server never touches the audio bytes, so a song is added in seconds. Files that need
// converting for streaming are converted afterwards in the background (services/media/optimize).

const AUDIO_TYPES = { mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', flac: 'audio/flac', ogg: 'audio/ogg' };
const DIRECT_AUD = 'direct-upload';

export async function directPrepare(req, res) {
  noteUploadActivity();
  const b = req.valid.body;
  requireStorageChoice(req, b.accountId);
  if (b.fileSize > storageConfig.maxAudioBytes) {
    throw new ApiError(413, `File is larger than ${Math.round(storageConfig.maxAudioBytes / 1048576)} MB`, { code: 'FILE_TOO_LARGE' });
  }
  const sameFile = await MediaAsset.findOne({ checksum: b.checksum, status: 'stored' }).select('_id').lean();
  if (sameFile) {
    const owner = await Song.findOne({ audioAsset: sameFile._id }).select('songName artistName storageAccountId').lean();
    if (owner) return res.json({ status: 'duplicate', song: owner });
    return res.json({ status: 'server' }); // stored but not a song yet: the server path links it
  }
  const overrides = { artistName: b.artistName };
  if (!b.allowDuplicateName) {
    const held = await nameConflict(b.tags, b.fileName, overrides);
    if (held) return res.json(held);
  }

  const ext = b.fileName.split('.').pop().toLowerCase();
  const files = [{ key: 'audio', folder: 'audio', ext, contentType: AUDIO_TYPES[ext] }];
  if (b.withCover) {
    files.push({ key: 'cover', folder: 'covers', ext: 'jpg', contentType: 'image/jpeg' });
    files.push({ key: 'coverThumb', folder: 'covers', suffix: '.300', ext: 'jpg', contentType: 'image/jpeg' });
  }
  const prepared = await getStorageManager().prepareDirect({ fileSize: b.fileSize, manualAccountId: b.accountId ?? null, files });
  if (!prepared) return res.json({ status: 'server' });

  const token = jwt.sign(
    {
      acc: prepared.accountId, key: prepared.files.audio.objectKey, cov: prepared.files.cover?.objectKey ?? null,
      sum: b.checksum, size: b.fileSize, name: b.fileName.slice(0, 255), fmt: ext,
    },
    env.JWT_ADMIN_ACCESS_SECRET,
    { subject: String(req.admin._id), audience: DIRECT_AUD, expiresIn: '2h', algorithm: 'HS256' },
  );
  const pick = (f) => f && { url: f.url, headers: f.headers };
  res.json({
    status: 'ready', token, accountId: prepared.accountId,
    audio: pick(prepared.files.audio), cover: pick(prepared.files.cover), coverThumb: pick(prepared.files.coverThumb),
  });
}

export async function directComplete(req, res) {
  noteUploadActivity();
  const started = Date.now();
  const b = req.valid.body;
  let t;
  try {
    t = jwt.verify(b.token, env.JWT_ADMIN_ACCESS_SECRET, { audience: DIRECT_AUD, subject: String(req.admin._id), algorithms: ['HS256'] });
  } catch {
    throw ApiError.badRequest('Upload expired. Upload the file again.', { code: 'UPLOAD_TOKEN_INVALID' });
  }
  const sm = getStorageManager();
  const publish = b.isPublished !== false && hasPermission(req.admin.role, PERMISSIONS.MUSIC_PUBLISH);
  const overrides = { artistName: b.artistName, albumTitle: b.albumTitle, genre: b.genre, language: b.language, allowDownload: b.allowDownload };

  // Audio and cover are checked and recorded at the same time.
  const coverJob = t.cov && b.coverChecksum
    ? sm.recordDirect({
      kind: 'image', accountId: t.acc, objectKey: t.cov, format: 'jpg', checksum: b.coverChecksum,
      originalName: 'embedded-cover.jpg', adminId: req.admin._id,
    }).catch(() => null) // a cover is optional; never fail the song for it
    : Promise.resolve(null);

  let asset;
  try {
    asset = await sm.recordDirect({
      kind: 'audio', accountId: t.acc, objectKey: t.key, format: t.fmt, checksum: t.sum, originalName: t.name, fileSize: t.size,
      duration: b.tags.duration ?? null, bitrate: b.tags.bitrate ?? null, adminId: req.admin._id,
    });
  } catch (err) {
    const existingId = err.code === 'DUPLICATE_FILE' ? err.details?.assetId : null;
    if (!existingId) { await coverJob; throw err; }
    const taken = await Song.findOne({ audioAsset: existingId }).select('songName artistName storageAccountId').lean();
    if (taken) { await coverJob; return res.json({ status: 'duplicate', song: taken }); }
    asset = await MediaAsset.findById(existingId);
  }
  const stored = Date.now();
  const needsOptimize = b.needsOptimize || ['wav', 'flac'].includes(t.fmt);
  const [coverAsset] = await Promise.all([
    coverJob,
    needsOptimize ? MediaAsset.updateOne({ _id: asset._id, optimize: null }, { $set: { optimize: 'pending' } }) : null,
  ]);

  const { song } = await createSongFromAsset(asset, { tags: b.tags, coverAsset, adminId: req.admin._id, publish, overrides, deferStats: true });
  const ms = Date.now() - started;
  res.status(201).json({ status: 'created', song: createdSong(song), timing: { ms, storageMs: stored - started } });

  // After the response: nothing below changes what the admin sees.
  console.log(`[upload] direct ${t.name}: ${ms} ms (storage check ${stored - started} ms)`);
  audit(req, { action: 'song.create', targetType: 'song', targetId: song._id, metadata: { songName: song.songName, source: 'direct-upload', accountId: song.storageAccountId } });
}
