import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { MediaAsset } from '../../models/MediaAsset.js';
import { migrateAsset } from '../storage/migrate.js';
import { storageConfig } from '../../config/storage.js';

// Songs uploaded straight from the browser are playable at once in their original format.
// Files marked optimize: 'pending' are converted afterwards, one at a time, into the usual
// seekable AAC pair (256 + 128 kbps); the song is repointed and the original removed.

const STALE_MS = 30 * 60_000; // a conversion interrupted by a restart is picked up again
const QUIET_MS = 3 * 60_000;

// Converting takes all the CPU of a small host, which made uploads crawl. Upload requests call
// noteUploadActivity(); conversions wait until no upload happened for QUIET_MS.
let lastUploadAt = 0;
export const noteUploadActivity = () => { lastUploadAt = Date.now(); };
const uploadsActive = () => Date.now() - lastUploadAt < QUIET_MS;

async function streamToTemp(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15 * 60_000) });
  if (!res.ok || !res.body) throw new Error(`download failed (${res.status})`);
  const file = path.join(storageConfig.tmpDir || os.tmpdir(), `opt-${crypto.randomBytes(6).toString('hex')}`);
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(file));
  return file;
}

/** Converts the next pending file. Returns the new asset, or null when there was nothing to do. */
export async function optimizeNext({ fetchFile = streamToTemp, force = false } = {}) {
  if (!force && uploadsActive()) return null;
  const asset = await MediaAsset.findOneAndUpdate(
    {
      kind: 'audio', status: 'stored',
      $or: [{ optimize: 'pending' }, { optimize: 'running', optimizeStartedAt: { $lt: new Date(Date.now() - STALE_MS) } }],
    },
    { $set: { optimize: 'running', optimizeStartedAt: new Date() } },
    { sort: { _id: 1 }, returnDocument: 'after' },
  ).lean();
  if (!asset) return null;
  try {
    const fresh = await migrateAsset(asset, { deleteOld: true, fetchFile });
    console.log(`[optimize] ${asset.originalName || asset.objectKey} -> ${fresh.objectKey}`);
    return fresh;
  } catch (err) {
    await MediaAsset.updateOne({ _id: asset._id, status: 'stored' }, { $set: { optimize: 'failed' } });
    console.error(`[optimize] ${asset.originalName || asset.objectKey} failed:`, err.message);
    return null;
  }
}

/** Converts pending files until none are left. */
export async function optimizePending(opts) {
  let n = 0;
  while (await optimizeNext(opts)) n++;
  return n;
}

