import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { MediaAsset } from '../../models/MediaAsset.js';
import { StorageAccount } from '../../models/StorageAccount.js';
import { DeletionJob } from '../../models/DeletionJob.js';
import { Song } from '../../models/Song.js';
import { Album } from '../../models/Album.js';
import { Artist } from '../../models/Artist.js';
import { Playlist } from '../../models/Library.js';
import { storageFields } from '../songImport.js';
import { getStorageManager } from './storageManager.js';

// Moves files from legacy accounts (Cloudinary) to the accounts that take uploads (R2).
// Per file: copy -> record the new asset -> repoint every song/album/artist/playlist -> retire the
// old asset. The old copy is kept unless deleteOld is set (then a deletion job removes it).

async function download(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(10 * 60_000) });
  if (!res.ok) throw new Error(`download failed (${res.status})`);
  const file = path.join(os.tmpdir(), `mig-${crypto.randomBytes(6).toString('hex')}`);
  await fs.writeFile(file, Buffer.from(await res.arrayBuffer()));
  return file;
}

export async function migrateAsset(asset, { deleteOld = false, fetchFile = download } = {}) {
  const sm = getStorageManager();
  const kind = asset.kind;
  const file = await fetchFile(asset.publicUrl);
  try {
    const { size } = await fs.stat(file);
    const { accountId } = await sm.selectAccount({ fileSize: size });
    const p = sm.provider(accountId);
    const publicId = `${Date.now().toString(36)}-${crypto.randomBytes(6).toString('hex')}`;
    const res = await p.upload(file, {
      publicId,
      folder: `${sm.folder}/${kind === 'image' ? 'covers' : 'audio'}`,
      resourceType: kind === 'image' ? 'image' : 'video',
    });

    // Retire the old asset first: the checksum index allows one stored asset per file.
    await MediaAsset.updateOne({ _id: asset._id, status: 'stored' }, { $set: { status: 'migrated' } });
    let fresh;
    try {
      fresh = await sm.recordUpload({
        kind, accountId, provider: p, res, checksum: asset.checksum, originalName: asset.originalName,
        fileSize: res.bytes, adminId: asset.uploadedBy, attempts: 1, started: Date.now(),
      });
    } catch (err) {
      await MediaAsset.updateOne({ _id: asset._id, status: 'migrated' }, { $set: { status: 'stored' } });
      throw err;
    }

    const oldUrl = asset.publicUrl;
    if (kind === 'audio') {
      const songs = await Song.find({ audioAsset: asset._id }).select('_id duration').lean();
      for (const s of songs) {
        const set = storageFields(fresh);
        if (!set.duration) delete set.duration; // keep the known duration
        await Song.updateOne({ _id: s._id }, { $set: set });
      }
    } else {
      await Song.updateMany({ coverAsset: asset._id }, { $set: { coverAsset: fresh._id, coverImageUrl: fresh.publicUrl } });
    }
    // Copied URLs (album covers, artist images, playlist covers).
    await Song.updateMany({ coverImageUrl: oldUrl }, { $set: { coverImageUrl: fresh.publicUrl } });
    await Album.updateMany({ coverImageUrl: oldUrl }, { $set: { coverImageUrl: fresh.publicUrl } });
    await Artist.updateMany({ imageUrl: oldUrl }, { $set: { imageUrl: fresh.publicUrl } });
    await Playlist.updateMany({ coverImageUrl: oldUrl }, { $set: { coverImageUrl: fresh.publicUrl } });

    if (deleteOld) {
      await DeletionJob.create({
        storageProvider: asset.storageProvider, storageAccountId: asset.storageAccountId, objectKey: asset.objectKey,
        resourceType: asset.resourceType, deliveryType: asset.deliveryType, fileSize: asset.fileSize || 0, reason: 'migrated',
      });
      await StorageAccount.updateOne(
        { accountId: asset.storageAccountId },
        { $inc: { fileCount: -1, storedBytes: -(asset.fileSize || 0) } },
      );
    }
    return fresh;
  } finally {
    await fs.rm(file, { force: true }).catch(() => {});
  }
}

/** Migrate every stored file that lives on an account which no longer takes uploads. */
export async function migrateLegacyAssets({ deleteOld = false, limit = 10_000, log = () => {}, fetchFile } = {}) {
  const sm = getStorageManager();
  const legacy = [...sm.providers.values()].filter((p) => p.acceptsUploads === false).map((p) => p.id);
  const targets = [...sm.providers.values()].filter((p) => p.acceptsUploads !== false);
  if (!targets.length) throw new Error('No storage account takes uploads: configure the R2 accounts first.');
  const assets = await MediaAsset.find({ status: 'stored', storageAccountId: { $in: legacy } }).sort({ createdAt: 1 }).limit(limit).lean();
  const result = { total: assets.length, migrated: 0, failed: [] };
  for (const [i, asset] of assets.entries()) {
    try {
      const fresh = await migrateAsset(asset, { deleteOld, fetchFile });
      result.migrated++;
      log(`[${i + 1}/${assets.length}] ${asset.originalName || asset.objectKey} -> ${fresh.storageAccountId}`);
    } catch (err) {
      result.failed.push({ id: String(asset._id), name: asset.originalName, error: err.message });
      log(`[${i + 1}/${assets.length}] FAILED ${asset.originalName || asset.objectKey}: ${err.message}`);
    }
  }
  return result;
}
