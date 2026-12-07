import './helpers/setup.js';
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import ffmpeg from '@ffmpeg-installer/ffmpeg';
import { toStreamAudio, toStreamAudioVariants, toJpeg, removeFiles } from '../src/services/media/transcode.js';
import { audioVariantUrl, imageVariant } from '../src/services/catalog.js';
import { r2DerivedKey } from '../src/services/storage/providers/r2Provider.js';
import { storageConfig } from '../src/config/storage.js';
import { StorageManager, setStorageManager } from '../src/services/storage/storageManager.js';
import { migrateLegacyAssets } from '../src/services/storage/migrate.js';
import { MediaAsset } from '../src/models/MediaAsset.js';
import { Song } from '../src/models/Song.js';
import { Album } from '../src/models/Album.js';
import { createSongFromAsset } from '../src/services/songImport.js';
import { startDB, stopDB, clearDB } from './helpers/db.js';
import { fakeProvider } from './helpers/fakeProvider.js';

const tmp = (name) => path.join(os.tmpdir(), `r2test-${process.pid}-${name}`);
function makeWithFfmpeg(args, out) {
  const r = spawnSync(ffmpeg.path, ['-hide_banner', '-loglevel', 'error', '-y', ...args, out]);
  assert.equal(r.status, 0, String(r.stderr));
  return out;
}

test('audio is transcoded to seekable AAC (moov before mdat) and images to JPEG', async () => {
  const wav = makeWithFfmpeg(['-f', 'lavfi', '-i', 'anoisesrc=d=3:a=0.3'], tmp('in.wav'));
  const mp3 = makeWithFfmpeg(['-f', 'lavfi', '-i', 'anoisesrc=d=3:a=0.3', '-c:a', 'libmp3lame', '-b:a', '320k'], tmp('in.mp3'));
  const png = makeWithFfmpeg(['-f', 'lavfi', '-i', 'color=c=red:s=1600x1200', '-frames:v', '1'], tmp('in.png'));
  const outs = [];
  try {
    for (const input of [wav, mp3]) {
      const pair = await toStreamAudioVariants(input, [256, 128]);
      outs.push(...pair);
      assert.ok((await fs.stat(pair[0])).size > (await fs.stat(pair[1])).size, '256k file larger than 128k');
      const out = pair[1];
      const buf = await fs.readFile(out);
      const moov = buf.indexOf('moov');
      const mdat = buf.indexOf('mdat');
      assert.ok(moov > 0 && mdat > 0 && moov < mdat, 'index at the front (faststart)');
    }
    const thumb = await toJpeg(png, 300);
    outs.push(thumb);
    const head = await fs.readFile(thumb);
    assert.equal(head[0], 0xff);
    assert.equal(head[1], 0xd8);
    const probe = spawnSync(ffmpeg.path, ['-hide_banner', '-i', thumb]);
    assert.match(String(probe.stderr), /300x225/);

    await assert.rejects(toStreamAudio(png, 128), (e) => e.mediaError === true);
  } finally {
    await removeFiles(wav, mp3, png, ...outs);
  }
});

test('R2 URLs map to their stored variants; R2 accounts are read from env', () => {
  const acc = storageConfig.accounts.find((a) => a.id === 'r2-9');
  assert.ok(acc && acc.type === 'r2' && acc.acceptsUploads && acc.capacityBytes === 10 * 1024 ** 3);
  const url = 'https://pub-test.r2.dev/music/audio/abc.m4a';
  assert.equal(audioVariantUrl(url, 128), 'https://pub-test.r2.dev/music/audio/abc.128.m4a');
  assert.equal(audioVariantUrl(url, 256), url);
  assert.equal(audioVariantUrl(url, 192), url);
  const img = 'https://pub-test.r2.dev/music/covers/abc.jpg';
  assert.equal(imageVariant(img, 160), 'https://pub-test.r2.dev/music/covers/abc.300.jpg');
  assert.equal(imageVariant(img, 600), img);
  assert.equal(r2DerivedKey('music/audio/abc.m4a'), 'music/audio/abc.128.m4a');
  assert.equal(r2DerivedKey('music/covers/abc.jpg'), 'music/covers/abc.300.jpg');
});

// ---------- legacy accounts & migration (fake providers, real DB) ----------
before(startDB);
after(stopDB);
let legacy, r2, sm;
beforeEach(async () => {
  await clearDB();
  legacy = fakeProvider(1);
  r2 = fakeProvider(2, { id: 'r2-1', provider: 'r2', label: 'R2 1', bucketName: 'bucket1' });
  sm = new StorageManager([legacy, r2], { sleep: async () => {} });
  setStorageManager(sm);
  await sm.syncAccounts();
});

const file = async (content) => {
  const f = tmp(`up-${Math.random()}`);
  await fs.writeFile(f, content);
  return f;
};

test('uploads skip accounts that no longer take uploads', async () => {
  legacy.acceptsUploads = false;
  await sm.syncAccounts();
  const f = await file('audio-a');
  const asset = await sm.uploadAudio({ filePath: f, originalName: 'a.mp3', fileSize: 7, checksum: 'sum-a' });
  assert.equal(asset.storageAccountId, 'r2-1');
  await fs.rm(f);
});

test('migration copies files to R2 and repoints songs and albums; re-run is a no-op', async () => {
  const f = await file('audio-b');
  const old = await sm.uploadAudio({ filePath: f, originalName: 'Artist - Song.mp3', fileSize: 7, checksum: 'sum-b' });
  const oldCover = await sm.uploadImage({ filePath: f, originalName: 'c.jpg', fileSize: 7, checksum: 'sum-c' });
  assert.equal(old.storageAccountId, 'cloudinary-1');
  const { song } = await createSongFromAsset(old, { publish: true, overrides: { albumTitle: 'LP' } });
  await Song.updateOne({ _id: song._id }, { $set: { coverAsset: oldCover._id, coverImageUrl: oldCover.publicUrl } });
  await Album.updateOne({ _id: song.album }, { $set: { coverImageUrl: oldCover.publicUrl } });

  legacy.acceptsUploads = false; // R2 configured: Cloudinary becomes legacy
  const fetchFile = async () => file('downloaded');
  const r = await migrateLegacyAssets({ fetchFile });
  assert.deepEqual([r.total, r.migrated, r.failed.length], [2, 2, 0]);

  const s = await Song.findById(song._id).lean();
  assert.equal(s.storageAccountId, 'r2-1');
  assert.notEqual(String(s.audioAsset), String(old._id));
  assert.equal(s.duration, song.duration, 'duration kept');
  assert.match(s.coverImageUrl, /bucket2|bucket1|cdn\.test|res\.cloudinary/);
  assert.notEqual(s.coverImageUrl, oldCover.publicUrl);
  assert.equal((await Album.findById(song.album).lean()).coverImageUrl, s.coverImageUrl);
  assert.equal((await MediaAsset.findById(old._id)).status, 'migrated');
  assert.equal(legacy.objects.size, 2, 'old copies kept without --delete-old');

  const again = await migrateLegacyAssets({ fetchFile });
  assert.equal(again.total, 0);
  await fs.rm(f);
});

test('migration with deleteOld removes the Cloudinary copies', async () => {
  const f = await file('audio-d');
  const old = await sm.uploadAudio({ filePath: f, originalName: 'x.mp3', fileSize: 7, checksum: 'sum-d' });
  await createSongFromAsset(old, { publish: true });
  legacy.acceptsUploads = false;
  const r = await migrateLegacyAssets({ deleteOld: true, fetchFile: async () => file('dl') });
  assert.equal(r.migrated, 1);
  await sm.processDeletionJobs();
  assert.equal(legacy.objects.size, 0);
  await fs.rm(f);
});

test('R2 account ids (r2-1) are accepted by the storage validators', async () => {
  const { storageSettingsSchema, accountParam } = await import('../src/validators/storage.js');
  assert.ok(storageSettingsSchema.safeParse({ autoSelect: false, manualAccountId: 'r2-1' }).success);
  assert.ok(accountParam.safeParse({ accountId: 'r2-2' }).success);
  assert.ok(accountParam.safeParse({ accountId: 'cloudinary-1' }).success);
  assert.ok(!accountParam.safeParse({ accountId: '../x' }).success);
});
