import crypto from 'node:crypto';
import { StorageAccount } from '../../models/StorageAccount.js';
import { MediaAsset } from '../../models/MediaAsset.js';
import { UploadHistory } from '../../models/UploadHistory.js';
import { DeletionJob } from '../../models/DeletionJob.js';
import { getSetting } from '../../models/SystemSetting.js';
import { ApiError } from '../../utils/ApiError.js';

const MAX_UPLOAD_TRIES_PER_ACCOUNT = 2;
const MAX_DELETE_ATTEMPTS = 10;
const DELETE_LOCK_MS = 5 * 60 * 1000;

/**
 * Pools several independent storage accounts. Nothing here assumes a shared quota:
 * each account has its own health, usage and threshold, and the pooling decision is ours.
 */
export class StorageManager {
  constructor(providers, { folder = 'music-platform', sleep } = {}) {
    this.providers = new Map(providers.map((p) => [p.id, p]));
    this.ordered = [...providers].sort((a, b) => a.priority - b.priority);
    this.folder = folder;
    this.sleep = sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  provider(accountId) {
    return this.providers.get(accountId) ?? null;
  }

  // ---------- account registry ----------

  /** Create/refresh the storageAccounts documents from configuration. */
  async syncAccounts() {
    for (const p of this.ordered) {
      await StorageAccount.updateOne(
        { accountId: p.id },
        {
          $set: {
            provider: p.provider,
            label: p.label,
            bucketName: p.bucketName,
            priority: p.priority,
            configured: true,
            thresholdPercent: p.thresholdPercent,
            capacityBytes: p.capacityBytes ?? null,
            acceptsUploads: p.acceptsUploads !== false,
          },
        },
        { upsert: true },
      );
    }
    // Accounts removed from config stay in the DB (their files still exist) but are flagged.
    await StorageAccount.updateMany({ accountId: { $nin: [...this.providers.keys()] } }, { $set: { configured: false } });
  }

  /** Usage percentage used for selection, with a flag when it includes our own estimate. */
  static usageOf(acc) {
    const u = acc.usage || {};
    const pending = acc.bytesSinceSnapshot || 0;
    const parts = [];
    if (u.creditsUsedPercent != null) {
      // Credits cover storage + bandwidth + transformations; storage added since the snapshot is not in it yet.
      let pct = u.creditsUsedPercent;
      if (pending && u.creditsLimit) pct += (pending / 1024 ** 3 / u.creditsLimit) * 100; // 1 credit ≈ 1 GB storage
      parts.push(pct);
    }
    if (acc.capacityBytes) parts.push((((u.storageBytes ?? acc.storedBytes ?? 0) + pending) / acc.capacityBytes) * 100);
    const percent = parts.length ? Math.max(...parts) : null;
    return { percent: percent == null ? null : Math.round(percent * 100) / 100, estimated: pending > 0 || !acc.usage };
  }

  static availability(acc, { fileSize = 0 } = {}) {
    if (!acc.configured) return { ok: false, reason: 'not configured' };
    if (acc.status === 'unhealthy') return { ok: false, reason: `unavailable (${acc.lastError || 'connection failed'})` };
    const { percent } = StorageManager.usageOf(acc);
    if (percent != null && percent >= acc.thresholdPercent) {
      return { ok: false, reason: `usage ${percent}% reached threshold ${acc.thresholdPercent}%` };
    }
    if (acc.usage?.maxFileBytes && fileSize > acc.usage.maxFileBytes) {
      return { ok: false, reason: `file exceeds this plan's ${Math.round(acc.usage.maxFileBytes / 1048576)} MB limit` };
    }
    return { ok: true };
  }

  async listAccounts() {
    const docs = await StorageAccount.find().sort({ priority: 1 }).lean();
    return docs.map((d) => ({ ...d, computedUsage: StorageManager.usageOf(d), availability: StorageManager.availability(d) }));
  }

  // ---------- health & usage ----------

  async testConnection(accountId) {
    const p = this.provider(accountId);
    if (!p) throw ApiError.notFound('Storage account is not configured');
    const started = Date.now();
    try {
      await p.ping();
      await StorageAccount.updateOne(
        { accountId },
        { $set: { status: 'healthy', lastError: null, lastCheckedAt: new Date(), latencyMs: Date.now() - started } },
      );
      return { ok: true, latencyMs: Date.now() - started };
    } catch (err) {
      await this.markUnhealthy(accountId, err);
      return { ok: false, error: err.message };
    }
  }

  async refreshUsage(accountId) {
    const p = this.provider(accountId);
    if (!p) throw ApiError.notFound('Storage account is not configured');
    try {
      const usage = await p.usage();
      await StorageAccount.updateOne(
        { accountId },
        {
          $set: {
            usage: { ...usage, fetchedAt: new Date() },
            bytesSinceSnapshot: 0,
            status: 'healthy',
            lastError: null,
            lastCheckedAt: new Date(),
          },
        },
      );
      return { ok: true };
    } catch (err) {
      await this.markUnhealthy(accountId, err);
      return { ok: false, error: err.message };
    }
  }

  async refreshAll() {
    const results = {};
    for (const p of this.ordered) results[p.id] = await this.refreshUsage(p.id);
    return results;
  }

  async markUnhealthy(accountId, err) {
    await StorageAccount.updateOne(
      { accountId },
      { $set: { status: 'unhealthy', lastError: (err?.authError ? 'invalid credentials: ' : '') + (err?.message || 'error').slice(0, 300), lastCheckedAt: new Date() } },
    );
  }

  // ---------- selection ----------

  /**
   * Pick the account for a new upload.
   * - manualAccountId (per request) or settings.manualAccountId (when auto-select is off) pins one account;
   *   if that account is unavailable we fail loudly rather than silently using another one.
   * - Otherwise: the first account by priority that is reachable and under its threshold.
   */
  async selectAccount({ fileSize = 0, manualAccountId = null, exclude = [] } = {}) {
    const settings = await getSetting('storage');
    const pinned = manualAccountId || (!settings.autoSelect ? settings.manualAccountId : null);
    // Legacy accounts (Cloudinary once R2 is set up) keep serving their files but take no new uploads.
    const uploadable = [...this.providers.values()].filter((p) => p.acceptsUploads !== false).map((p) => p.id);
    const docs = await StorageAccount.find({ accountId: { $in: uploadable } }).sort({ priority: 1 }).lean();

    if (pinned) {
      const acc = docs.find((d) => d.accountId === pinned);
      if (!acc) throw new ApiError(503, `Selected storage account "${pinned}" is not configured`, { code: 'STORAGE_UNAVAILABLE' });
      const a = StorageManager.availability(acc, { fileSize });
      if (!a.ok || exclude.includes(pinned)) {
        throw new ApiError(503, `Selected storage account "${acc.label}" is ${a.reason || 'failing'}. Choose another account or enable automatic selection.`, { code: 'STORAGE_UNAVAILABLE' });
      }
      return { accountId: acc.accountId, pinned: true };
    }

    const reasons = [];
    for (const acc of docs) {
      if (exclude.includes(acc.accountId)) { reasons.push(`${acc.label}: upload failed`); continue; }
      const a = StorageManager.availability(acc, { fileSize });
      if (a.ok) return { accountId: acc.accountId, pinned: false };
      reasons.push(`${acc.label}: ${a.reason}`);
    }
    if (!docs.length) reasons.push('no storage accounts are configured');
    throw new ApiError(503, `No storage account is available. ${reasons.join('; ')}.`, { code: 'STORAGE_UNAVAILABLE', details: reasons });
  }

  // ---------- upload ----------

  /**
   * Upload a local file. Tries the selected account (with a retry for transient errors);
   * on failure moves on to the next eligible account unless an account was pinned.
   */
  async uploadAudio(args) {
    return this.uploadMedia({ ...args, kind: 'audio' });
  }

  /** Images (artwork): an identical image already stored is reused instead of rejected. */
  async uploadImage(args) {
    return this.uploadMedia({ ...args, kind: 'image' });
  }

  async uploadMedia({ kind = 'audio', filePath, originalName, fileSize, checksum, adminId, manualAccountId = null }) {
    const started = Date.now();
    const existing = await MediaAsset.findOne({ checksum, status: 'stored' }).lean();
    if (existing && kind === 'image' && existing.kind === 'image') return existing;
    if (existing) {
      await UploadHistory.create({ admin: adminId, asset: existing._id, originalName, fileSize, status: 'duplicate', error: 'Identical file already stored' });
      throw ApiError.conflict('This exact file has already been uploaded', { code: 'DUPLICATE_FILE', details: { assetId: existing._id } });
    }

    const exclude = [];
    let attempts = 0;
    for (;;) {
      const { accountId, pinned } = await this.selectAccount({ fileSize, manualAccountId, exclude });
      const p = this.provider(accountId);
      const publicId = `${Date.now().toString(36)}-${crypto.randomBytes(6).toString('hex')}`;

      let lastErr;
      for (let i = 0; i < MAX_UPLOAD_TRIES_PER_ACCOUNT; i++) {
        attempts++;
        try {
          const res = await p.upload(filePath, {
            publicId,
            folder: `${this.folder}/${kind === 'image' ? 'covers' : 'audio'}`,
            resourceType: kind === 'image' ? 'image' : 'video',
          });
          return await this.recordUpload({ kind, accountId, provider: p, res, checksum, originalName, fileSize, adminId, attempts, started });
        } catch (err) {
          if (err.code === 'DUPLICATE_FILE') throw err;
          // The file itself could not be processed: another account would fail the same way.
          if (err.mediaError) throw ApiError.badRequest(err.message, { code: 'INVALID_MEDIA' });
          lastErr = err;
          if (!err.transient) break;
          if (i + 1 < MAX_UPLOAD_TRIES_PER_ACCOUNT) await this.sleep(500 * (i + 1));
        }
      }

      if (lastErr.transient || lastErr.authError) await this.markUnhealthy(accountId, lastErr);
      await UploadHistory.create({
        admin: adminId, storageAccountId: accountId, originalName, fileSize, status: 'failed',
        error: lastErr.message?.slice(0, 500), attempts, durationMs: Date.now() - started,
      });
      if (pinned) throw new ApiError(502, `Upload to ${p.label} failed: ${lastErr.message}`, { code: 'UPLOAD_FAILED' });
      exclude.push(accountId);
    }
  }

  // ---------- direct (browser -> storage) uploads ----------

  /**
   * Choose an account for a file the browser will upload itself, and sign the upload URLs.
   * Returns null when the chosen account cannot take direct uploads (then the server-side
   * upload is used). `files` = [{ key: 'audio', ext: 'mp3', contentType, folder }, ...]; all
   * files of one call go to the same account under one id.
   */
  async prepareDirect({ fileSize = 0, manualAccountId = null, files }) {
    const { accountId } = await this.selectAccount({ fileSize, manualAccountId });
    const p = this.provider(accountId);
    if (!p?.direct) return null;
    const id = `${Date.now().toString(36)}-${crypto.randomBytes(6).toString('hex')}`;
    const out = {};
    for (const f of files) {
      const objectKey = `${this.folder}/${f.folder}/${id}${f.suffix || ''}.${f.ext}`;
      out[f.key] = { objectKey, ...(await p.presignPut(objectKey, f.contentType)) };
    }
    return { accountId, files: out };
  }

  /**
   * Record a file the browser uploaded directly, after checking it really is in storage.
   * Same result as uploadMedia(); an identical stored file gives DUPLICATE_FILE.
   */
  async recordDirect({ kind = 'audio', accountId, objectKey, format, duration = null, bitrate = null, checksum, originalName, fileSize, adminId }) {
    const p = this.provider(accountId);
    if (!p?.direct) throw ApiError.badRequest('This storage account does not take direct uploads', { code: 'STORAGE_UNAVAILABLE' });
    const started = Date.now();
    const found = await p.head(objectKey);
    if (!found) throw ApiError.badRequest('The file did not reach storage. Upload it again.', { code: 'UPLOAD_MISSING' });
    if (fileSize && found.size !== fileSize) {
      throw ApiError.badRequest('The stored file is incomplete. Upload it again.', { code: 'UPLOAD_INCOMPLETE' });
    }
    const existing = await MediaAsset.findOne({ checksum, status: 'stored' }).lean();
    if (existing) {
      await DeletionJob.create({ storageProvider: p.provider, storageAccountId: accountId, objectKey, resourceType: kind === 'image' ? 'image' : 'video', deliveryType: 'upload', reason: 'duplicate_direct_upload' });
      if (kind === 'image') return existing;
      throw ApiError.conflict('This exact file has already been uploaded', { code: 'DUPLICATE_FILE', details: { assetId: existing._id } });
    }
    const res = {
      objectKey, publicUrl: p.url(objectKey), bytes: found.size, format, duration, bitrate,
      resourceType: kind === 'image' ? 'image' : 'video', deliveryType: 'upload',
    };
    return this.recordUpload({ kind, accountId, provider: p, res, checksum, originalName, fileSize: found.size, adminId, attempts: 1, started });
  }

  async recordUpload({ kind = 'audio', accountId, provider, res, checksum, originalName, fileSize, adminId, attempts, started }) {
    let asset;
    try {
      asset = await MediaAsset.create({
        kind,
        storageProvider: provider.provider,
        storageAccountId: accountId,
        bucketName: provider.bucketName,
        objectKey: res.objectKey,
        resourceType: res.resourceType,
        deliveryType: res.deliveryType,
        publicUrl: res.publicUrl,
        fileSize: res.bytes ?? fileSize,
        format: res.format,
        bitrate: res.bitrate,
        duration: res.duration,
        checksum,
        originalName,
        uploadedBy: adminId,
      });
    } catch (err) {
      // The object is in storage but we could not record it: queue its removal so it is not orphaned.
      await DeletionJob.create({
        storageProvider: provider.provider, storageAccountId: accountId, objectKey: res.objectKey,
        resourceType: res.resourceType, deliveryType: res.deliveryType, reason: 'orphan_after_failed_save',
      });
      if (err?.code === 11000) {
        const dup = ApiError.conflict('This exact file has already been uploaded', { code: 'DUPLICATE_FILE' });
        throw dup;
      }
      throw err;
    }

    const bytes = asset.fileSize || 0;
    await StorageAccount.updateOne(
      { accountId },
      { $inc: { fileCount: 1, storedBytes: bytes, bytesSinceSnapshot: bytes }, $set: { lastUploadAt: new Date(), status: 'healthy', lastError: null } },
    );
    await UploadHistory.create({
      admin: adminId, asset: asset._id, storageAccountId: accountId, originalName, fileSize: bytes,
      status: 'success', attempts, durationMs: Date.now() - started,
    });
    return asset;
  }

  // ---------- deletion ----------

  /** Mark an asset as deleting and queue the provider delete. Always uses the asset's own account. */
  async queueDelete(assetId, { adminId, reason = 'admin_delete' } = {}) {
    const asset = await MediaAsset.findOneAndUpdate(
      { _id: assetId, status: 'stored' },
      { $set: { status: 'deleting' } },
      { returnDocument: 'after' },
    );
    if (!asset) {
      const exists = await MediaAsset.exists({ _id: assetId });
      throw exists ? ApiError.conflict('This file is already being deleted') : ApiError.notFound('File not found');
    }
    return DeletionJob.create({
      asset: asset._id,
      storageProvider: asset.storageProvider,
      storageAccountId: asset.storageAccountId,
      objectKey: asset.objectKey,
      resourceType: asset.resourceType,
      deliveryType: asset.deliveryType,
      fileSize: asset.fileSize || 0,
      reason,
      requestedBy: adminId,
    });
  }

  /** Process due deletion jobs. Safe to run from several processes: each job is claimed atomically. */
  async processDeletionJobs({ limit = 20 } = {}) {
    let processed = 0;
    while (processed < limit) {
      const now = new Date();
      const job = await DeletionJob.findOneAndUpdate(
        {
          $or: [
            { status: 'pending', nextAttemptAt: { $lte: now } },
            { status: 'processing', lockedUntil: { $lte: now } }, // a crashed worker's job
          ],
        },
        { $set: { status: 'processing', lockedUntil: new Date(now.getTime() + DELETE_LOCK_MS) }, $inc: { attempts: 1 } },
        { sort: { nextAttemptAt: 1 }, returnDocument: 'after' },
      );
      if (!job) break;
      processed++;
      await this.runDeletion(job);
    }
    return processed;
  }

  async runDeletion(job) {
    const p = this.provider(job.storageAccountId);
    try {
      if (!p) throw Object.assign(new Error(`Account ${job.storageAccountId} is not configured`), { transient: true });
      await p.destroy(job.objectKey, { resourceType: job.resourceType, deliveryType: job.deliveryType });
      await DeletionJob.updateOne({ _id: job._id }, { $set: { status: 'done', completedAt: new Date(), lockedUntil: null, lastError: null } });
      if (job.asset) {
        const res = await MediaAsset.updateOne({ _id: job.asset, status: 'deleting' }, { $set: { status: 'deleted', deletedAt: new Date() } });
        if (res.modifiedCount) {
          await StorageAccount.updateOne(
            { accountId: job.storageAccountId },
            { $inc: { fileCount: -1, storedBytes: -(job.fileSize || 0), bytesSinceSnapshot: -(job.fileSize || 0) } },
          );
        }
      }
    } catch (err) {
      const giveUp = job.attempts >= MAX_DELETE_ATTEMPTS;
      const backoffMs = Math.min(2 ** job.attempts * 60_000, 6 * 60 * 60_000);
      await DeletionJob.updateOne(
        { _id: job._id },
        {
          $set: {
            status: giveUp ? 'failed' : 'pending',
            lastError: (err.message || 'error').slice(0, 500),
            nextAttemptAt: new Date(Date.now() + backoffMs),
            lockedUntil: null,
          },
        },
      );
    }
  }

  async retryDeletion(jobId) {
    const res = await DeletionJob.updateOne(
      { _id: jobId, status: 'failed' },
      { $set: { status: 'pending', nextAttemptAt: new Date(), attempts: 0 } },
    );
    if (!res.modifiedCount) throw ApiError.notFound('No failed deletion job with this id');
  }
}

// ---------- singleton ----------
let instance = null;

export function setStorageManager(manager) {
  instance = manager;
}

export function getStorageManager() {
  if (!instance) throw new Error('StorageManager has not been initialised');
  return instance;
}
