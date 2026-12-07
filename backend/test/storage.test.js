import './helpers/setup.js';
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { createApp } from '../src/app.js';
import { Admin } from '../src/models/Admin.js';
import { MediaAsset } from '../src/models/MediaAsset.js';
import { StorageAccount } from '../src/models/StorageAccount.js';
import { UploadHistory } from '../src/models/UploadHistory.js';
import { DeletionJob } from '../src/models/DeletionJob.js';
import { StorageManager, setStorageManager } from '../src/services/storage/storageManager.js';
import { startDB, stopDB, clearDB } from './helpers/db.js';
import { fakeProvider, transientError, authError } from './helpers/fakeProvider.js';

const app = createApp();
let p1, p2, sm;

before(startDB);
after(stopDB);
beforeEach(async () => {
  await clearDB();
  p1 = fakeProvider(1);
  p2 = fakeProvider(2);
  sm = new StorageManager([p1, p2], { sleep: async () => {} });
  setStorageManager(sm);
  await sm.syncAccounts();
});

// Minimal valid MP3 header (ID3) + random tail so each call has a distinct checksum.
const mp3 = (seed = Math.random()) => Buffer.concat([Buffer.from('ID3\x04\x00\x00\x00\x00\x00\x00'), Buffer.from(String(seed).repeat(50))]);

async function adminToken(role = 'super_admin') {
  const email = `${role}@x.com`;
  await Admin.create({ name: role, email, role, passwordHash: await bcrypt.hash('adminpass1', 10) });
  const res = await request(app).post('/api/admin/auth/login').send({ email, password: 'adminpass1' }).expect(200);
  return { Authorization: `Bearer ${res.body.accessToken}` };
}
const upload = (auth, buf = mp3(), name = 'song.mp3', fields = {}) => {
  let r = request(app).post('/api/admin/storage/uploads').set(auth);
  for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
  return r.attach('file', buf, name);
};

test('uploads go to account 1 first and the mapping is stored', async () => {
  const auth = await adminToken();
  const res = await upload(auth).expect(201);
  const a = res.body.asset;
  assert.equal(a.storageAccountId, 'cloudinary-1');
  assert.equal(a.bucketName, 'cloud1');
  assert.equal(a.storageProvider, 'cloudinary');
  assert.ok(a.objectKey.startsWith('music-platform/audio/'));
  assert.equal(a.fileSize, 1234);
  assert.equal(p1.calls.upload, 1);
  assert.equal(p2.calls.upload, 0);
  const acc = await StorageAccount.findOne({ accountId: 'cloudinary-1' });
  assert.equal(acc.fileCount, 1);
  assert.equal(acc.bytesSinceSnapshot, 1234);
  assert.equal(await UploadHistory.countDocuments({ status: 'success' }), 1);
});

test('when account 1 reaches its threshold, account 2 is used', async () => {
  const auth = await adminToken();
  p1.usageValue = { ...p1.usageValue, creditsUsedPercent: 90 };
  await sm.refreshAll();
  const res = await upload(auth).expect(201);
  assert.equal(res.body.asset.storageAccountId, 'cloudinary-2');
});

test('own capacity budget also counts, including bytes uploaded since the last snapshot', async () => {
  await StorageAccount.updateOne({ accountId: 'cloudinary-1' }, { $set: { capacityBytes: 2000, bytesSinceSnapshot: 1800 } });
  const acc = await StorageAccount.findOne({ accountId: 'cloudinary-1' }).lean();
  const u = StorageManager.usageOf(acc);
  assert.equal(u.percent, 90);
  assert.equal(u.estimated, true);
  assert.equal((await sm.selectAccount()).accountId, 'cloudinary-2');
});

test('a transient failure on account 1 retries, then fails over to account 2', async () => {
  const auth = await adminToken();
  p1.failUpload = transientError();
  const res = await upload(auth).expect(201);
  assert.equal(res.body.asset.storageAccountId, 'cloudinary-2');
  assert.equal(p1.calls.upload, 2); // retried once
  const acc1 = await StorageAccount.findOne({ accountId: 'cloudinary-1' });
  assert.equal(acc1.status, 'unhealthy');
  assert.equal(await UploadHistory.countDocuments({ status: 'failed', storageAccountId: 'cloudinary-1' }), 1);
  // Unhealthy account is skipped next time without being tried.
  await upload(auth).expect(201);
  assert.equal(p1.calls.upload, 2);
});

test('when both accounts fail, a clear 503 is returned', async () => {
  const auth = await adminToken();
  p1.failUpload = authError();
  p2.failUpload = transientError();
  const res = await upload(auth).expect(503);
  assert.equal(res.body.error.code, 'STORAGE_UNAVAILABLE');
  assert.match(res.body.error.message, /No storage account is available/);
  assert.equal(await MediaAsset.countDocuments(), 0);
  const acc1 = await StorageAccount.findOne({ accountId: 'cloudinary-1' });
  assert.match(acc1.lastError, /invalid credentials/);
});

test('manual selection pins an account and never silently falls back', async () => {
  const auth = await adminToken();
  await request(app).patch('/api/admin/storage/settings').set(auth).send({ autoSelect: false }).expect(400);
  await request(app).patch('/api/admin/storage/settings').set(auth).send({ autoSelect: false, manualAccountId: 'cloudinary-2' }).expect(200);
  const res = await upload(auth).expect(201);
  assert.equal(res.body.asset.storageAccountId, 'cloudinary-2');

  p2.failUpload = transientError();
  const fail = await upload(auth).expect(502);
  assert.equal(fail.body.error.code, 'UPLOAD_FAILED');
  assert.equal(p1.calls.upload, 0);
  const again = await upload(auth).expect(503); // account 2 is now marked unhealthy
  assert.match(again.body.error.message, /Account 2/);
});

test('per-upload account choice: super admin only', async () => {
  const sa = await adminToken('super_admin');
  const res = await upload(sa, mp3(), 'a.mp3', { accountId: 'cloudinary-2' }).expect(201);
  assert.equal(res.body.asset.storageAccountId, 'cloudinary-2');
  const mm = await adminToken('music_manager');
  await upload(mm, mp3(), 'b.mp3', { accountId: 'cloudinary-2' }).expect(403);
  await upload(mm, mp3(), 'c.mp3').expect(201);
  const viewer = await adminToken('viewer');
  await upload(viewer).expect(403);
  await request(app).patch('/api/admin/storage/settings').set(mm).send({ autoSelect: true }).expect(403);
});

test('duplicate files are rejected', async () => {
  const auth = await adminToken();
  const buf = mp3('same');
  await upload(auth, buf).expect(201);
  const dup = await upload(auth, buf, 'copy.mp3').expect(409);
  assert.equal(dup.body.error.code, 'DUPLICATE_FILE');
  assert.equal(p1.calls.upload, 1);
});

test('file validation: extension and real content', async () => {
  const auth = await adminToken();
  const bad = await upload(auth, Buffer.from('just some text pretending'), 'fake.mp3').expect(400);
  assert.equal(bad.body.error.code, 'INVALID_FILE_CONTENT');
  const ext = await upload(auth, mp3(), 'run.exe').expect(400);
  assert.equal(ext.body.error.code, 'INVALID_FILE_TYPE');
  await request(app).post('/api/admin/storage/uploads').set(auth).expect(400);
  assert.equal(p1.calls.upload, 0);
});

test('delete uses the original account and removes the object', async () => {
  const auth = await adminToken();
  const res = await upload(auth, mp3(), 'x.mp3', { accountId: 'cloudinary-2' }).expect(201);
  const asset = res.body.asset;
  assert.equal(p2.objects.size, 1);
  const del = await request(app).delete(`/api/admin/storage/assets/${asset._id}`).set(auth).expect(202);
  assert.equal(del.body.job.status, 'done');
  assert.equal(p2.objects.size, 0);
  assert.equal(p1.calls.destroy, 0);
  assert.equal((await MediaAsset.findById(asset._id)).status, 'deleted');
  assert.equal((await StorageAccount.findOne({ accountId: 'cloudinary-2' })).fileCount, 0);
  await request(app).delete(`/api/admin/storage/assets/${asset._id}`).set(auth).expect(409);
});

test('failed deletes are retried with backoff and can be retried manually', async () => {
  const auth = await adminToken();
  const res = await upload(auth).expect(201);
  p1.failDestroy = transientError();
  const del = await request(app).delete(`/api/admin/storage/assets/${res.body.asset._id}`).set(auth).expect(202);
  assert.equal(del.body.job.status, 'pending');
  assert.equal(del.body.job.attempts, 1);
  assert.ok(new Date(del.body.job.nextAttemptAt) > new Date());
  assert.equal((await MediaAsset.findById(res.body.asset._id)).status, 'deleting');

  // Simulate exhausting retries, then a manual retry after the provider recovers.
  await DeletionJob.updateOne({ _id: del.body.job._id }, { $set: { status: 'failed' } });
  p1.failDestroy = null;
  const retry = await request(app).post(`/api/admin/storage/deletions/${del.body.job._id}/retry`).set(auth).expect(200);
  assert.equal(retry.body.job.status, 'done');
  assert.equal((await MediaAsset.findById(res.body.asset._id)).status, 'deleted');
});

test('overview reports accounts, settings and totals; connection test updates status', async () => {
  const auth = await adminToken('viewer');
  p2.failPing = authError();
  const t1 = await request(app).post('/api/admin/storage/accounts/cloudinary-1/test').set(auth).expect(200);
  assert.equal(t1.body.ok, true);
  const t2 = await request(app).post('/api/admin/storage/accounts/cloudinary-2/test').set(auth).expect(200);
  assert.equal(t2.body.ok, false);
  await request(app).post('/api/admin/storage/accounts/cloudinary-9/test').set(auth).expect(404);
  const o = await request(app).get('/api/admin/storage').set(auth).expect(200);
  assert.equal(o.body.accounts.length, 2);
  assert.equal(o.body.accounts[0].status, 'healthy');
  assert.equal(o.body.accounts[1].status, 'unhealthy');
  assert.equal(o.body.accounts[1].availability.ok, false);
  assert.equal(o.body.settings.autoSelect, true);
  assert.equal(o.body.totals.files, 0);
  // Credentials never leave the server.
  assert.doesNotMatch(JSON.stringify(o.body), /apiSecret|api_secret|apiKey/);
});
