import { getStorageManager } from '../services/storage/index.js';
import { MediaAsset } from '../models/MediaAsset.js';
import { UploadHistory } from '../models/UploadHistory.js';
import { DeletionJob } from '../models/DeletionJob.js';
import { StorageAccount } from '../models/StorageAccount.js';
import { getSetting, setSetting } from '../models/SystemSetting.js';
import { ApiError } from '../utils/ApiError.js';
import { hasPermission, PERMISSIONS } from '../config/roles.js';
import { audit } from '../services/audit.js';
import { detectAudioFormat, removeTemp, sha256File } from '../services/upload/audioFile.js';
import { createSongFromAsset } from '../services/songImport.js';

function page(items, limit) {
  const hasMore = items.length > limit;
  if (hasMore) items.pop();
  return { items, nextCursor: hasMore ? items[items.length - 1]._id : null };
}

export async function overview(_req, res) {
  const sm = getStorageManager();
  const [accounts, settings, totals, failedUploads, pendingDeletions, failedDeletions] = await Promise.all([
    sm.listAccounts(),
    getSetting('storage'),
    MediaAsset.aggregate([{ $match: { status: 'stored' } }, { $group: { _id: null, files: { $sum: 1 }, bytes: { $sum: '$fileSize' } } }]),
    UploadHistory.countDocuments({ status: 'failed' }),
    DeletionJob.countDocuments({ status: { $in: ['pending', 'processing'] } }),
    DeletionJob.countDocuments({ status: 'failed' }),
  ]);
  res.json({
    accounts,
    settings,
    totals: { files: totals[0]?.files ?? 0, bytes: totals[0]?.bytes ?? 0, failedUploads, pendingDeletions, failedDeletions },
  });
}

export async function testConnection(req, res) {
  const result = await getStorageManager().testConnection(req.valid.params.accountId);
  await audit(req, { action: 'storage.test_connection', targetType: 'storageAccount', targetId: req.valid.params.accountId, success: result.ok });
  res.json(result);
}

export async function refreshUsage(_req, res) {
  res.json({ results: await getStorageManager().refreshAll() });
}

export async function updateSettings(req, res) {
  const changes = req.valid.body;
  if (changes.manualAccountId) {
    const exists = await StorageAccount.exists({ accountId: changes.manualAccountId, configured: true });
    if (!exists) throw ApiError.badRequest('Unknown storage account');
  }
  const current = await getSetting('storage');
  const next = { ...current, ...changes };
  if (!next.autoSelect && !next.manualAccountId) throw ApiError.badRequest('Choose an account when automatic selection is off');
  const saved = await setSetting('storage', changes, req.admin._id);
  await audit(req, { action: 'storage.settings_update', metadata: { before: current, after: saved } });
  res.json({ settings: saved });
}

export async function uploadAudio(req, res) {
  const file = req.file;
  try {
    if (!file) throw ApiError.badRequest('Attach an audio file in the "file" field', { code: 'NO_FILE' });
    const { accountId } = req.valid.body;
    if (accountId && !hasPermission(req.admin.role, PERMISSIONS.STORAGE_MANAGE)) {
      throw ApiError.forbidden('Only a Super Admin can choose the storage account');
    }
    const format = await detectAudioFormat(file.path);
    if (!format) {
      await UploadHistory.create({ admin: req.admin._id, originalName: file.originalname, fileSize: file.size, status: 'rejected', error: 'Not a valid audio file' });
      throw ApiError.badRequest('The file content is not a supported audio format', { code: 'INVALID_FILE_CONTENT' });
    }
    const checksum = await sha256File(file.path);
    const asset = await getStorageManager().uploadAudio({
      filePath: file.path,
      originalName: file.originalname.slice(0, 255),
      fileSize: file.size,
      checksum,
      adminId: req.admin._id,
      manualAccountId: accountId ?? null,
    });
    await audit(req, { action: 'storage.upload', targetType: 'mediaAsset', targetId: asset._id, metadata: { accountId: asset.storageAccountId, bytes: asset.fileSize } });
    // Every uploaded audio file becomes a song (title/artist/album/cover from its tags, else its
    // file name), so it is saved in MongoDB with its Cloudinary URL and shows in the app.
    const { song } = await createSongFromAsset(asset, {
      filePath: file.path, adminId: req.admin._id, publish: hasPermission(req.admin.role, PERMISSIONS.MUSIC_PUBLISH),
    });
    await audit(req, { action: 'song.create', targetType: 'song', targetId: song._id, metadata: { songName: song.songName, source: 'storage-upload' } });
    res.status(201).json({ asset, song: { _id: song._id, songName: song.songName, artistName: song.artistName, isPublished: song.isPublished, audioUrl: song.audioUrl } });
  } finally {
    await removeTemp(file);
  }
}

export async function listAssets(req, res) {
  const { limit, cursor, accountId, status } = req.valid.query;
  const filter = { status };
  if (accountId) filter.storageAccountId = accountId;
  if (cursor) filter._id = { $lt: cursor };
  const items = await MediaAsset.find(filter).sort({ _id: -1 }).limit(limit + 1).lean();
  res.json(page(items, limit));
}

export async function deleteAsset(req, res) {
  const job = await getStorageManager().queueDelete(req.valid.params.id, { adminId: req.admin._id });
  await audit(req, { action: 'storage.delete', targetType: 'mediaAsset', targetId: req.valid.params.id, metadata: { accountId: job.storageAccountId } });
  // Process right away; if it fails the worker retries with backoff.
  await getStorageManager().processDeletionJobs({ limit: 1 });
  const fresh = await DeletionJob.findById(job._id).lean();
  res.status(202).json({ job: fresh });
}

export async function uploadHistory(req, res) {
  const { limit, cursor, status } = req.valid.query;
  const filter = {};
  if (status) filter.status = status;
  if (cursor) filter._id = { $lt: cursor };
  const items = await UploadHistory.find(filter).sort({ _id: -1 }).limit(limit + 1).populate('admin', 'name email').lean();
  res.json(page(items, limit));
}

export async function listDeletions(req, res) {
  const { limit, status } = req.valid.query;
  const items = await DeletionJob.find(status ? { status } : {}).sort({ updatedAt: -1 }).limit(limit).lean();
  res.json({ items });
}

export async function retryDeletion(req, res) {
  await getStorageManager().retryDeletion(req.valid.params.id);
  await audit(req, { action: 'storage.retry_deletion', targetType: 'deletionJob', targetId: req.valid.params.id });
  await getStorageManager().processDeletionJobs({ limit: 5 });
  res.json({ job: await DeletionJob.findById(req.valid.params.id).lean() });
}
