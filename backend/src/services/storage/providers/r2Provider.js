import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import {
  S3Client, HeadBucketCommand, HeadObjectCommand, ListObjectsV2Command, DeleteObjectsCommand, PutObjectCommand, GetObjectCommand, PutBucketCorsCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Upload } from '@aws-sdk/lib-storage';
import { parseFile } from 'music-metadata';
import {
  toStreamAudioVariants, toJpeg, removeFiles, MAIN_AUDIO_KBPS, LITE_AUDIO_KBPS, COVER_SIZE, THUMB_SIZE,
} from '../../media/transcode.js';
import { storageConfig } from '../../../config/storage.js';
import { createLimiter } from '../../../utils/semaphore.js';

// One provider object per Cloudflare R2 account (S3-compatible API). Each account has its own
// client and credentials, so accounts can never mix.
//
// R2 serves files as they are, so media is prepared before upload:
//   audio  -> <key>.m4a (AAC 256 kbps, seekable) + <key>.128.m4a (light variant)
//   image  -> <key>.jpg (max 1000 px)            + <key>.300.jpg (thumbnail)
// Derived files share the main key, so delete and URL helpers can always find them.

const CACHE = 'public, max-age=31536000, immutable';

// Shared by every R2 account: several songs uploaded at once (bulk upload) are processed one
// after another instead of all together, which ran the small server out of memory (HTTP 502).
const mediaSlot = createLimiter(storageConfig.mediaConcurrency || 1);

export const r2DerivedKey = (objectKey) =>
  objectKey.replace(/\.m4a$/i, `.${LITE_AUDIO_KBPS}.m4a`).replace(/\.jpg$/i, `.${THUMB_SIZE}.jpg`);

function normalizeError(err) {
  if (err?.mediaError) return err; // a broken/unsupported file: not the account's fault
  const status = err?.$metadata?.httpStatusCode;
  const name = err?.name || err?.Code;
  const out = new Error(
    name === 'NoSuchBucket' ? 'Bucket not found' : name === 'InvalidAccessKeyId' || name === 'SignatureDoesNotMatch' ? 'Access key rejected' : err?.message || 'Storage provider error',
  );
  out.httpCode = status;
  out.transient = !status || status >= 500 || status === 429;
  out.authError = status === 401 || status === 403 || name === 'InvalidAccessKeyId' || name === 'SignatureDoesNotMatch';
  return out;
}

export function createR2Provider(account) {
  const client = new S3Client({
    region: 'auto',
    endpoint: `https://${account.accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: account.accessKeyId, secretAccessKey: account.secretAccessKey },
    maxAttempts: 3,
  });
  const publicBase = account.publicUrl.replace(/\/$/, '');
  const urlFor = (key) => `${publicBase}/${key.split('/').map(encodeURIComponent).join('/')}`;

  async function put(key, filePath, contentType) {
    const upload = new Upload({
      client,
      params: { Bucket: account.bucket, Key: key, Body: fs.createReadStream(filePath), ContentType: contentType, CacheControl: CACHE },
      queueSize: 2, // parts buffered in memory: 2 x 5 MB per file
      partSize: 5 * 1024 * 1024,
    });
    await upload.done();
    return (await fsp.stat(filePath)).size;
  }

  return {
    id: account.id,
    provider: 'r2',
    label: account.label,
    bucketName: account.bucket,
    priority: account.priority,
    thresholdPercent: account.thresholdPercent,
    capacityBytes: account.capacityBytes,
    acceptsUploads: true,

    /** Files can be sent straight from the browser to this account (presigned PUT). */
    direct: true,

    /** A short-lived URL the admin's browser PUTs one file to, and the headers it must send. */
    async presignPut(key, contentType, { expiresIn = 3600 } = {}) {
      const headers = { 'Content-Type': contentType, 'Cache-Control': CACHE };
      const url = await getSignedUrl(
        client,
        new PutObjectCommand({ Bucket: account.bucket, Key: key, ContentType: contentType, CacheControl: CACHE }),
        { expiresIn, signableHeaders: new Set(['content-type', 'cache-control']) },
      );
      return { url, headers, publicUrl: urlFor(key) };
    },

    /** Size of a stored object, or null when it does not exist. */
    async head(key) {
      try {
        const res = await client.send(new HeadObjectCommand({ Bucket: account.bucket, Key: key }));
        return { size: res.ContentLength ?? 0, contentType: res.ContentType };
      } catch (err) {
        if (err?.$metadata?.httpStatusCode === 404 || err?.name === 'NotFound') return null;
        throw normalizeError(err);
      }
    },

    /** Downloads an object to a local file. */
    async download(key, filePath) {
      try {
        const res = await client.send(new GetObjectCommand({ Bucket: account.bucket, Key: key }));
        await pipeline(res.Body, fs.createWriteStream(filePath));
      } catch (err) {
        throw normalizeError(err);
      }
    },

    /** Lets browsers PUT presigned uploads (and read files) from any origin. */
    async allowBrowserUploads() {
      try {
        await client.send(new PutBucketCorsCommand({
          Bucket: account.bucket,
          CORSConfiguration: {
            CORSRules: [{
              AllowedOrigins: ['*'], AllowedMethods: ['GET', 'HEAD', 'PUT'], AllowedHeaders: ['*'],
              ExposeHeaders: ['ETag', 'Content-Length', 'Content-Range'], MaxAgeSeconds: 86400,
            }],
          },
        }));
      } catch (err) {
        throw normalizeError(err);
      }
    },

    async ping() {
      try {
        await client.send(new HeadBucketCommand({ Bucket: account.bucket }));
      } catch (err) {
        throw normalizeError(err);
      }
    },

    /** Real stored size and object count, from listing the bucket. */
    async usage() {
      try {
        let bytes = 0;
        let objects = 0;
        let token;
        do {
          const page = await client.send(new ListObjectsV2Command({ Bucket: account.bucket, ContinuationToken: token, MaxKeys: 1000 }));
          for (const o of page.Contents || []) { bytes += o.Size || 0; objects++; }
          token = page.IsTruncated ? page.NextContinuationToken : undefined;
        } while (token);
        return {
          plan: 'Cloudflare R2', reportedAt: new Date(), storageBytes: bytes, bandwidthBytes: null,
          creditsUsed: null, creditsLimit: null, creditsUsedPercent: null, resources: objects, maxFileBytes: null,
        };
      } catch (err) {
        throw normalizeError(err);
      }
    },

    upload(filePath, opts) {
      return mediaSlot(() => this.uploadNow(filePath, opts));
    },

    /** Transcodes (audio) or resizes (image) a local file, then stores it. Use upload(). */
    async uploadNow(filePath, { publicId, folder, resourceType = 'video' }) {
      const isImage = resourceType === 'image';
      const base = `${folder}/${publicId}`;
      const mainKey = `${base}${isImage ? '.jpg' : '.m4a'}`;
      const derivedKey = r2DerivedKey(mainKey);
      let main;
      let derived;
      try {
        if (isImage) {
          main = await toJpeg(filePath, COVER_SIZE);
          derived = await toJpeg(filePath, THUMB_SIZE);
        } else {
          [main, derived] = await toStreamAudioVariants(filePath, [MAIN_AUDIO_KBPS, LITE_AUDIO_KBPS]);
        }
        const type = isImage ? 'image/jpeg' : 'audio/mp4';
        const mainBytes = await put(mainKey, main, type);
        const derivedBytes = await put(derivedKey, derived, type);
        let duration = null;
        if (!isImage) {
          const meta = await parseFile(main, { duration: true }).catch(() => null);
          duration = meta?.format?.duration ?? null;
        }
        return {
          objectKey: mainKey,
          publicUrl: urlFor(mainKey),
          bytes: mainBytes + derivedBytes,
          format: isImage ? 'jpg' : 'm4a',
          duration,
          bitrate: isImage ? null : MAIN_AUDIO_KBPS * 1000,
          resourceType: isImage ? 'image' : 'video',
          deliveryType: 'upload',
        };
      } catch (err) {
        throw normalizeError(err);
      } finally {
        await removeFiles(main, derived);
      }
    },

    /** Deletes the main object and its derived file. Deleting a missing key is not an error. */
    async destroy(objectKey) {
      try {
        const keys = [...new Set([objectKey, r2DerivedKey(objectKey)])];
        const res = await client.send(new DeleteObjectsCommand({ Bucket: account.bucket, Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true } }));
        if (res.Errors?.length) {
          const e = new Error(`Delete failed: ${res.Errors[0].Message || res.Errors[0].Code}`);
          e.transient = true;
          throw e;
        }
        return 'ok';
      } catch (err) {
        throw err.transient !== undefined ? err : normalizeError(err);
      }
    },

    url(objectKey) {
      return urlFor(objectKey);
    },
  };
}
