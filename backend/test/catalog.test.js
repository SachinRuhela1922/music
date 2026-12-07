import './helpers/setup.js';
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { createApp } from '../src/app.js';
import { Admin } from '../src/models/Admin.js';
import { Song } from '../src/models/Song.js';
import { Artist } from '../src/models/Artist.js';
import { MediaAsset } from '../src/models/MediaAsset.js';
import { StorageManager, setStorageManager } from '../src/services/storage/storageManager.js';
import { startDB, stopDB, clearDB } from './helpers/db.js';
import { fakeProvider } from './helpers/fakeProvider.js';

const app = createApp();
let p1, adminAuth, userAuth;

before(startDB);
after(stopDB);
beforeEach(async () => {
  await clearDB();
  p1 = fakeProvider(1);
  const sm = new StorageManager([p1, fakeProvider(2)], { sleep: async () => {} });
  setStorageManager(sm);
  await sm.syncAccounts();
  await Admin.create({ name: 'Root', email: 'root@x.com', role: 'super_admin', passwordHash: await bcrypt.hash('adminpass1', 10) });
  const a = await request(app).post('/api/admin/auth/login').send({ email: 'root@x.com', password: 'adminpass1' }).expect(200);
  adminAuth = { Authorization: `Bearer ${a.body.accessToken}` };
  const u = await request(app).post('/api/auth/register').send({ name: 'Lis', email: 'lis@x.com', password: 'listen123' }).expect(201);
  userAuth = { Authorization: `Bearer ${u.body.accessToken}` };
});

const mp3 = (seed = Math.random()) => Buffer.concat([Buffer.from('ID3\x04\x00\x00\x00\x00\x00\x00'), Buffer.from(String(seed).repeat(40))]);
const jpg = (seed = Math.random()) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(String(seed).repeat(20))]);

function createSong(fields, { cover = true, audio = mp3() } = {}) {
  let r = request(app).post('/api/admin/songs').set(adminAuth);
  for (const [k, v] of Object.entries({ isPublished: 'true', ...fields })) r = r.field(k, String(v));
  r = r.attach('audio', audio, 'track.mp3');
  if (cover) r = r.attach('cover', typeof cover === 'object' ? cover : jpg(), 'cover.jpg');
  return r;
}

test('admin creates songs; artists/albums are linked; mapping and artwork stored', async () => {
  const sharedCover = jpg('album-art');
  const a = await createSong({ songName: 'Morning Light', artistName: 'Asha Rao', albumTitle: 'First Rays', genre: 'Pop', language: 'Hindi', allowDownload: 'true' }, { cover: sharedCover }).expect(201);
  const b = await createSong({ songName: 'Evening Glow', artistName: 'asha rao', albumTitle: 'first rays', genre: 'Pop', language: 'Hindi' }, { cover: sharedCover }).expect(201);
  assert.equal(a.body.song.storageAccountId, 'cloudinary-1');
  assert.equal(a.body.song.artist, b.body.song.artist, 'same artist (case-insensitive)');
  assert.equal(a.body.song.album, b.body.song.album, 'same album');
  assert.equal(a.body.song.coverAsset, b.body.song.coverAsset, 'identical cover reused, not stored twice');
  assert.equal(await MediaAsset.countDocuments({ kind: 'image' }), 1);
  const artist = await Artist.findById(a.body.song.artist);
  assert.equal(artist.songCount, 2);
  assert.ok(artist.imageUrl, 'artist image falls back to a song cover');

  // validation
  await createSong({ songName: '', artistName: 'X' }).expect(400);
  await createSong({ songName: 'No audio', artistName: 'X' }, { audio: Buffer.from('not audio') }).expect(400);
  const dup = await request(app).post('/api/admin/songs').set(adminAuth).field('songName', 'x').field('artistName', 'y');
  assert.equal(dup.status, 400);
  assert.equal(await Song.countDocuments(), 2);
});

test('public catalogue: pagination, unpublished hidden, no audio URLs in lists', async () => {
  for (let i = 0; i < 18; i++) await createSong({ songName: `Song ${i}`, artistName: `Artist ${i % 3}`, genre: i % 2 ? 'Rock' : 'Pop' }, { cover: false }).expect(201);
  await createSong({ songName: 'Hidden Draft', artistName: 'Artist 0', isPublished: 'false' }, { cover: false }).expect(201);

  const p1r = await request(app).get('/api/songs?limit=15').expect(200);
  assert.equal(p1r.body.items.length, 15);
  assert.ok(p1r.body.nextCursor);
  assert.equal(p1r.body.items[0].songName, 'Song 17');
  assert.doesNotMatch(JSON.stringify(p1r.body), /audioUrl|objectKey|cdn\.test/);
  const p2r = await request(app).get(`/api/songs?limit=15&cursor=${p1r.body.nextCursor}`).expect(200);
  assert.equal(p2r.body.items.length, 3);
  assert.equal(p2r.body.nextCursor, null);
  assert.ok(![...p1r.body.items, ...p2r.body.items].some((s) => s.songName === 'Hidden Draft'));

  const rock = await request(app).get('/api/songs?genre=Rock&limit=50').expect(200);
  assert.equal(rock.body.items.length, 9);

  const home = await request(app).get('/api/home').set(userAuth).expect(200);
  assert.equal(home.body.trending.length, 10);
  assert.equal(home.body.newReleases.length, 10);
  assert.equal(home.body.popularArtists.length, 3);
  assert.deepEqual(home.body.genres.map((g) => g.name).sort(), ['Pop', 'Rock']);
});

test('search: prefix, words across fields, sections, suggestions', async () => {
  await createSong({ songName: 'Kesariya', artistName: 'Arijit Singh', albumTitle: 'Brahmastra', genre: 'Bollywood', language: 'Hindi' }, { cover: false }).expect(201);
  await createSong({ songName: 'Kal Ho Naa Ho', artistName: 'Sonu Nigam', albumTitle: 'KHNH', genre: 'Bollywood', language: 'Hindi' }, { cover: false }).expect(201);
  await createSong({ songName: 'Blinding Lights', artistName: 'The Weekend Band', genre: 'Pop', language: 'English' }, { cover: false }).expect(201);

  let r = await request(app).get('/api/search?q=kes').expect(200);
  assert.deepEqual(r.body.songs.map((s) => s.songName), ['Kesariya']);
  r = await request(app).get('/api/search?q=arijit').expect(200);
  assert.equal(r.body.artists[0].name, 'Arijit Singh');
  assert.equal(r.body.songs[0].songName, 'Kesariya');
  r = await request(app).get('/api/search?q=Bollywood').expect(200);
  assert.equal(r.body.songs.length, 2);
  r = await request(app).get('/api/search?q=brahmastra').expect(200);
  assert.equal(r.body.albums[0].title, 'Brahmastra');
  r = await request(app).get('/api/search/suggest?q=k').expect(200);
  assert.ok(r.body.items.some((i) => i.text === 'Kesariya') && r.body.items.some((i) => i.text === 'Kal Ho Naa Ho'));
  r = await request(app).get('/api/search?q=').expect(200);
  assert.equal(r.body.songs.length, 0);
});

test('stream needs login and uses the song mapping; all songs are downloadable', async () => {
  const free = await createSong({ songName: 'Free Song', artistName: 'A', allowDownload: 'true' }, { cover: false }).expect(201);
  const defaultSong = await createSong({ songName: 'Default Song', artistName: 'A' }, { cover: false }).expect(201);
  assert.equal(defaultSong.body.song.allowDownload, true);
  await request(app).get(`/api/songs/${free.body.song._id}/stream`).expect(401);
  const s = await request(app).get(`/api/songs/${free.body.song._id}/stream`).set(userAuth).expect(200);
  assert.equal(s.body.url, free.body.song.audioUrl);
  const d = await request(app).post(`/api/songs/${free.body.song._id}/download`).set(userAuth).expect(200);
  assert.equal(d.body.url, free.body.song.audioUrl);
  const d2 = await request(app).post(`/api/songs/${defaultSong.body.song._id}/download`).set(userAuth).expect(200);
  assert.equal(d2.body.url, defaultSong.body.song.audioUrl);
  await request(app).post(`/api/songs/${free.body.song._id}/download`).set(userAuth).expect(200);
  assert.equal((await Song.findById(free.body.song._id)).downloadCount, 1, 'counted once per user');
  const dl = await request(app).get('/api/me/downloads').set(userAuth).expect(200);
  assert.equal(dl.body.items.length, 2);
});

test('plays count only after the threshold and are de-duplicated', async () => {
  const s = (await createSong({ songName: 'Long Song', artistName: 'B' }, { cover: false }).expect(201)).body.song;
  let r = await request(app).post('/api/me/plays').set(userAuth).send({ songId: s._id, listenedSeconds: 5 }).expect(201);
  assert.equal(r.body.counted, false);
  r = await request(app).post('/api/me/plays').set(userAuth).send({ songId: s._id, listenedSeconds: 31 }).expect(200);
  assert.equal(r.body.counted, true);
  r = await request(app).post('/api/me/plays').set(userAuth).send({ songId: s._id, listenedSeconds: 60 }).expect(200);
  assert.equal(r.body.duplicate, true);
  assert.equal((await Song.findById(s._id)).playCount, 1);
  const recent = await request(app).get('/api/me/recently-played').set(userAuth).expect(200);
  assert.equal(recent.body.items[0].songName, 'Long Song');
  const home = await request(app).get('/api/home').set(userAuth).expect(200);
  assert.equal(home.body.recentlyPlayed.length, 1);
});

test('likes, follows and playlists', async () => {
  const a = (await createSong({ songName: 'One', artistName: 'C' }, { cover: false })).body.song;
  const b = (await createSong({ songName: 'Two', artistName: 'C' }, { cover: false })).body.song;
  const c = (await createSong({ songName: 'Three', artistName: 'C' }, { cover: false })).body.song;

  await request(app).put(`/api/me/favorites/${a._id}`).set(userAuth).expect(200);
  await request(app).put(`/api/me/favorites/${a._id}`).set(userAuth).expect(200); // idempotent
  const fav = await request(app).get('/api/me/favorites').set(userAuth).expect(200);
  assert.equal(fav.body.total, 1);
  assert.equal((await Song.findById(a._id)).likeCount, 1);
  const detail = await request(app).get(`/api/songs/${a._id}`).set(userAuth).expect(200);
  assert.equal(detail.body.song.liked, true);
  await request(app).delete(`/api/me/favorites/${a._id}`).set(userAuth).expect(200);
  assert.equal((await Song.findById(a._id)).likeCount, 0);

  await request(app).put(`/api/artists/${a.artist}/follow`).set(userAuth).expect(200);
  const art = await request(app).get(`/api/artists/${a.artist}`).set(userAuth).expect(200);
  assert.equal(art.body.artist.following, true);
  assert.equal(art.body.artist.followerCount, 1);
  assert.equal(art.body.topSongs.length, 3);

  const pl = (await request(app).post('/api/playlists').set(userAuth).send({ name: 'Road Trip' }).expect(201)).body.playlist;
  for (const s of [a, b, c]) await request(app).post(`/api/playlists/${pl.id}/songs`).set(userAuth).send({ songId: s._id }).expect(201);
  await request(app).post(`/api/playlists/${pl.id}/songs`).set(userAuth).send({ songId: a._id }).expect(409);
  await request(app).put(`/api/playlists/${pl.id}/order`).set(userAuth).send({ songIds: [c._id, a._id, b._id] }).expect(200);
  let got = await request(app).get(`/api/playlists/${pl.id}`).set(userAuth).expect(200);
  assert.deepEqual(got.body.songs.map((s) => s.songName), ['Three', 'One', 'Two']);
  await request(app).delete(`/api/playlists/${pl.id}/songs/${a._id}`).set(userAuth).expect(200);

  // private playlists are hidden from others; public ones are visible but read-only
  const other = (await request(app).post('/api/auth/register').send({ name: 'O', email: 'o@x.com', password: 'other1234' })).body.accessToken;
  await request(app).get(`/api/playlists/${pl.id}`).set({ Authorization: `Bearer ${other}` }).expect(404);
  await request(app).patch(`/api/playlists/${pl.id}`).set(userAuth).send({ isPublic: true }).expect(200);
  got = await request(app).get(`/api/playlists/${pl.id}`).set({ Authorization: `Bearer ${other}` }).expect(200);
  assert.equal(got.body.playlist.isOwner, false);
  await request(app).post(`/api/playlists/${pl.id}/songs`).set({ Authorization: `Bearer ${other}` }).send({ songId: a._id }).expect(403);
  const mine = await request(app).get('/api/me/playlists').set(userAuth).expect(200);
  assert.equal(mine.body.items[0].songCount, 2);
});

test('admin: edit, unpublish, delete removes storage objects and references', async () => {
  const s = (await createSong({ songName: 'Temp', artistName: 'Solo Artist', albumTitle: 'Only' }).expect(201)).body.song;
  await request(app).put(`/api/me/favorites/${s._id}`).set(userAuth).expect(200);
  const pl = (await request(app).post('/api/playlists').set(userAuth).send({ name: 'P' })).body.playlist;
  await request(app).post(`/api/playlists/${pl.id}/songs`).set(userAuth).send({ songId: s._id }).expect(201);

  const e = await request(app).patch(`/api/admin/songs/${s._id}`).set(adminAuth).send({ songName: 'Renamed', genre: 'Jazz' }).expect(200);
  assert.equal(e.body.song.songName, 'Renamed');
  await request(app).patch(`/api/admin/songs/${s._id}`).set(adminAuth).send({ isPublished: false }).expect(200);
  await request(app).get(`/api/songs/${s._id}`).expect(404);

  assert.equal(p1.objects.size, 2); // audio + cover
  await request(app).delete(`/api/admin/songs/${s._id}`).set(adminAuth).expect(204);
  assert.equal(p1.objects.size, 0, 'audio and cover deleted from the original account');
  assert.equal(await Artist.countDocuments(), 0, 'empty artist removed');
  const got = await request(app).get(`/api/playlists/${pl.id}`).set(userAuth).expect(200);
  assert.equal(got.body.songs.length, 0);
  assert.equal(got.body.playlist.songCount, 0);

  const ov = await request(app).get('/api/admin/overview').set(adminAuth).expect(200);
  assert.equal(ov.body.catalog.songs, 0);
  assert.equal(ov.body.users.total, 1);
});

function id3(frames) {
  // Minimal ID3v2.3 tag with text frames, followed by fake MPEG bytes.
  const body = Buffer.concat(Object.entries(frames).map(([id, text]) => {
    const data = Buffer.concat([Buffer.from([0]), Buffer.from(text, 'latin1')]);
    const h = Buffer.alloc(10); h.write(id, 0); h.writeUInt32BE(data.length, 4);
    return Buffer.concat([h, data]);
  }));
  const size = body.length;
  const syncsafe = Buffer.from([(size >> 21) & 0x7f, (size >> 14) & 0x7f, (size >> 7) & 0x7f, size & 0x7f]);
  return Buffer.concat([Buffer.from('ID3'), Buffer.from([3, 0, 0]), syncsafe, body, Buffer.alloc(400, 0)]);
}

test('file-name guessing', async () => {
  const { guessFromFilename } = await import('../src/services/songImport.js');
  assert.deepEqual(guessFromFilename('Nache Re Bangla (DeSu7) Ishan Mitra, Sohini Saha-(Webmusic.Club).mp3'), { songName: 'Nache Re Bangla', artistName: 'Ishan Mitra, Sohini Saha' });
  assert.deepEqual(guessFromFilename('Arijit Singh - Kesariya.mp3'), { songName: 'Kesariya', artistName: 'Arijit Singh' });
  assert.deepEqual(guessFromFilename('my_track.wav'), { songName: 'my track', artistName: 'Unknown Artist' });
});

test('uploading from the Storage screen saves a song (Cloudinary URL in MongoDB) that shows in the app', async () => {
  const audio = id3({ TIT2: 'Tagged Title', TPE1: 'Tag Artist', TALB: 'Tag Album', TCON: 'Folk' });
  const up = await request(app).post('/api/admin/storage/uploads').set(adminAuth).attach('file', audio, 'whatever.mp3').expect(201);
  assert.equal(up.body.song.songName, 'Tagged Title', 'title from ID3 tags');
  assert.equal(up.body.song.artistName, 'Tag Artist');
  const song = await Song.findById(up.body.song._id).lean();
  assert.match(song.audioUrl, /^https:\/\//, 'Cloudinary URL stored in MongoDB');
  assert.equal(String(song.audioAsset), String(up.body.asset._id));
  assert.equal(song.albumTitle, 'Tag Album');
  assert.equal(song.genre, 'Folk');

  const noTags = await request(app).post('/api/admin/storage/uploads').set(adminAuth)
    .attach('file', mp3('untagged'), 'Nache Re Bangla (DeSu7) Ishan Mitra, Sohini Saha-(Webmusic.Club).mp3').expect(201);
  assert.equal(noTags.body.song.songName, 'Nache Re Bangla');
  assert.equal(noTags.body.song.artistName, 'Ishan Mitra, Sohini Saha');

  const list = await request(app).get('/api/songs').expect(200);
  assert.deepEqual(list.body.items.map((x) => x.songName).sort(), ['Nache Re Bangla', 'Tagged Title']);
  const s = await request(app).get(`/api/songs/${song._id}/stream`).set(userAuth).expect(200);
  assert.equal(s.body.url, song.audioUrl);

  // The same file can't be added as a second song.
  const again = await createSong({ songName: 'Dup', artistName: 'X' }, { audio, cover: false }).expect(409);
  assert.match(again.body.error.message, /already used by the song "Tagged Title"/);
});

test('files stored before auto-create are imported into songs', async () => {
  const { importUnlinkedAudio } = await import('../src/services/songImport.js');
  const sm = (await import('../src/services/storage/storageManager.js')).getStorageManager();
  const buf = mp3('legacy');
  const fsP = await import('node:fs/promises');
  const tmp = `${(await import('node:os')).tmpdir()}/legacy-${Date.now()}.mp3`;
  await fsP.writeFile(tmp, buf);
  const crypto = await import('node:crypto');
  const asset = await sm.uploadAudio({ filePath: tmp, originalName: 'Old Artist - Old Song.mp3', fileSize: buf.length,
    checksum: crypto.createHash('sha256').update(buf).digest('hex'), adminId: null });
  await fsP.rm(tmp, { force: true });
  assert.equal(await Song.countDocuments(), 0);

  const r = await request(app).post('/api/admin/songs/import-unlinked').set(adminAuth).expect(200);
  assert.equal(r.body.created, 1);
  const song = await Song.findOne({ audioAsset: asset._id }).lean();
  assert.equal(song.songName, 'Old Song');
  assert.equal(song.artistName, 'Old Artist');
  assert.equal(song.isPublished, true);
  const again = await importUnlinkedAudio();
  assert.equal(again.length, 0, 'idempotent');
});

test('streams use a seekable AAC/M4A Cloudinary variant', async () => {
  const { audioVariantUrl } = await import('../src/services/catalog.js');
  const u = 'https://res.cloudinary.com/demo/video/upload/v17/music/audio/2026/12/abc.mp3';
  assert.equal(audioVariantUrl(u, 192), 'https://res.cloudinary.com/demo/video/upload/br_192k/v17/music/audio/2026/12/abc.m4a');
  assert.equal(audioVariantUrl('https://cdn.test/a.mp3', 192), 'https://cdn.test/a.mp3', 'other hosts untouched');
});

test('bulk upload: each file becomes a song with batch defaults; duplicates reported', async () => {
  const up = (buf, name, fields = {}) => {
    let r = request(app).post('/api/admin/songs/bulk-upload').set(adminAuth);
    for (const [k, v] of Object.entries(fields)) r = r.field(k, String(v));
    return r.attach('file', buf, name);
  };
  const defaults = { genre: 'Bhajan', language: 'Hindi', albumTitle: 'Morning Set', allowDownload: 'true' };
  const a = await up(id3({ TIT2: 'Om Song', TPE1: 'Singer A' }), 'x.mp3', defaults).expect(201);
  const b = await up(mp3('bulk-b'), 'Singer B - Second Song.mp3', defaults).expect(201);
  assert.equal(a.body.status, 'created');
  assert.equal(a.body.song.songName, 'Om Song');
  assert.equal(b.body.song.songName, 'Second Song');
  assert.equal(b.body.song.artistName, 'Singer B');
  const s = await Song.findById(b.body.song._id).lean();
  assert.equal(s.genre, 'Bhajan');
  assert.equal(s.language, 'Hindi');
  assert.equal(s.albumTitle, 'Morning Set');
  assert.equal(s.allowDownload, true);
  assert.equal(s.isPublished, true);

  const dup = await up(mp3('bulk-b'), 'again.mp3').expect(200);
  assert.equal(dup.body.status, 'duplicate');
  assert.equal(dup.body.song.songName, 'Second Song');
  await up(Buffer.from('not audio at all'), 'bad.mp3').expect(400);
  const draft = await up(mp3('bulk-c'), 'Draft.mp3', { isPublished: 'false' }).expect(201);
  assert.equal(draft.body.song.isPublished, false);
  assert.equal(await Song.countDocuments(), 3);
});

test('bulk upload: a song with an existing name waits for approval', async () => {
  const up = (buf, name, fields = {}) => {
    let r = request(app).post('/api/admin/songs/bulk-upload').set(adminAuth);
    for (const [k, v] of Object.entries(fields)) r = r.field(k, String(v));
    return r.attach('file', buf, name);
  };
  await up(mp3('n1'), 'Singer A - Tum Hi Ho.mp3').expect(201);
  const held = await up(mp3('n2'), 'Singer B -  tum hi  HO.mp3').expect(200);
  assert.equal(held.body.status, 'name_exists');
  assert.equal(held.body.matches[0].artistName, 'Singer A');
  assert.equal(await Song.countDocuments(), 1, 'not added before approval');
  assert.equal(p1.calls.upload, 1, 'file not stored before approval');
  const ok = await up(mp3('n2'), 'Singer B - Tum Hi Ho.mp3', { allowDuplicateName: 'true' }).expect(201);
  assert.equal(ok.body.song.artistName, 'Singer B');
  assert.equal(await Song.countDocuments(), 2);
});

test('direct upload: browser stores the file, server records it and creates the song', async () => {
  // A provider that takes direct uploads (like R2): the "browser" writes into `stored`.
  const stored = new Map();
  const direct = fakeProvider(1, {
    id: 'r2-1', provider: 'r2', direct: true,
    async presignPut(key, contentType) { return { url: `https://put.test/${key}`, headers: { 'Content-Type': contentType }, publicUrl: `https://cdn.test/${key}` }; },
    async head(key) { return stored.has(key) ? { size: stored.get(key) } : null; },
    url: (key) => `https://cdn.test/${key}`,
  });
  const sm = new StorageManager([direct], { sleep: async () => {} });
  setStorageManager(sm);
  await sm.syncAccounts();
  const sum = (c) => c.repeat(64);
  const keyOf = (url) => url.replace('https://put.test/', '');

  const prep = await request(app).post('/api/admin/songs/direct/prepare').set(adminAuth)
    .send({ fileName: 'x.mp3', fileSize: 5000, checksum: sum('a'), tags: { title: 'Kesariya', artist: 'Arijit' }, withCover: true, genre: 'Pop' }).expect(200);
  assert.equal(prep.body.status, 'ready');
  assert.match(prep.body.audio.url, /\/audio\/.+\.mp3$/);
  assert.match(prep.body.coverThumb.url, /\.300\.jpg$/);

  // complete before the file arrived -> rejected
  await request(app).post('/api/admin/songs/direct/complete').set(adminAuth).send({ token: prep.body.token, tags: {} }).expect(400);
  stored.set(keyOf(prep.body.audio.url), 5000);
  stored.set(keyOf(prep.body.cover.url), 900);
  const done = await request(app).post('/api/admin/songs/direct/complete').set(adminAuth)
    .send({ token: prep.body.token, tags: { title: 'Kesariya', artist: 'Arijit', duration: 268.4 }, coverChecksum: sum('c'), needsOptimize: true, genre: 'Pop' }).expect(201);
  assert.equal(done.body.song.songName, 'Kesariya');
  assert.equal(done.body.song.storageAccountId, 'r2-1');
  const song = await Song.findById(done.body.song._id).lean();
  assert.equal(song.genre, 'Pop');
  assert.equal(song.duration, 268.4);
  assert.match(song.coverImageUrl, /\.jpg$/);
  const audio = await MediaAsset.findById(song.audioAsset).lean();
  assert.equal(audio.optimize, 'pending', 'queued for background conversion');
  assert.equal(direct.calls.upload, 0, 'server never handled the bytes');

  // same file again -> duplicate; same name -> needs approval; tampered token -> rejected
  const again = await request(app).post('/api/admin/songs/direct/prepare').set(adminAuth)
    .send({ fileName: 'y.mp3', fileSize: 5000, checksum: sum('a'), tags: {} }).expect(200);
  assert.equal(again.body.status, 'duplicate');
  const same = await request(app).post('/api/admin/songs/direct/prepare').set(adminAuth)
    .send({ fileName: 'z.mp3', fileSize: 10, checksum: sum('b'), tags: { title: 'kesariya ' } }).expect(200);
  assert.equal(same.body.status, 'name_exists');
  const approved = await request(app).post('/api/admin/songs/direct/prepare').set(adminAuth)
    .send({ fileName: 'z.mp3', fileSize: 10, checksum: sum('b'), tags: { title: 'Kesariya' }, allowDuplicateName: true }).expect(200);
  assert.equal(approved.body.status, 'ready');
  await request(app).post('/api/admin/songs/direct/complete').set(adminAuth).send({ token: `${approved.body.token}x`, tags: {} }).expect(400);
});

test('direct prepare falls back to the server upload for accounts without direct uploads', async () => {
  const r = await request(app).post('/api/admin/songs/direct/prepare').set(adminAuth)
    .send({ fileName: 'x.mp3', fileSize: 10, checksum: 'd'.repeat(64), tags: {} }).expect(200);
  assert.equal(r.body.status, 'server');
});

test('background optimize converts a pending direct upload and repoints the song', async () => {
  const { optimizeNext } = await import('../src/services/media/optimize.js');
  const fs = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const a = await request(app).post('/api/admin/songs/bulk-upload').set(adminAuth).attach('file', mp3('opt'), 'Singer - Opt.mp3').expect(201);
  const song = await Song.findById(a.body.song._id).lean();
  await MediaAsset.updateOne({ _id: song.audioAsset }, { $set: { optimize: 'pending' } });
  const fetchFile = async () => { const f = path.join(os.tmpdir(), `opt-test-${Date.now()}`); await fs.writeFile(f, 'x'); return f; };
  assert.equal(await optimizeNext({ fetchFile }), null, "waits while uploads are active");
  const fresh = await optimizeNext({ fetchFile, force: true });
  assert.ok(fresh);
  const after = await Song.findById(song._id).lean();
  assert.equal(String(after.audioAsset), String(fresh._id));
  assert.equal((await MediaAsset.findById(song.audioAsset).lean()).status, 'migrated');
  assert.equal(await optimizeNext({ fetchFile, force: true }), null, "nothing left");
});
