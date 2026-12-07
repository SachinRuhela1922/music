import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import multer from 'multer';
import { storageConfig } from '../../config/storage.js';
import { ApiError } from '../../utils/ApiError.js';

export const AUDIO_EXTENSIONS = ['.mp3', '.m4a', '.wav', '.flac', '.ogg'];
const TMP_DIR = storageConfig.tmpDir || path.join(os.tmpdir(), 'music-platform-uploads');
fs.mkdirSync(TMP_DIR, { recursive: true });

// Files go to a temp dir with a random name (the client filename is never used as a path).
export const audioUpload = multer({
  storage: multer.diskStorage({
    destination: TMP_DIR,
    filename: (_req, _file, cb) => cb(null, `${crypto.randomUUID()}.upload`),
  }),
  limits: { fileSize: storageConfig.maxAudioBytes, files: 1, fields: 10, fieldSize: 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!AUDIO_EXTENSIONS.includes(ext)) {
      return cb(ApiError.badRequest(`Unsupported file type "${ext || 'none'}". Allowed: ${AUDIO_EXTENSIONS.join(', ')}`, { code: 'INVALID_FILE_TYPE' }));
    }
    cb(null, true);
  },
});

// Turn multer errors into API errors.
export function handleUploadErrors(err, _req, _res, next) {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return next(new ApiError(413, `File is larger than ${Math.round(storageConfig.maxAudioBytes / 1048576)} MB`, { code: 'FILE_TOO_LARGE' }));
    }
    return next(ApiError.badRequest(err.message, { code: 'UPLOAD_ERROR' }));
  }
  next(err);
}

/** Check the file's real content (magic bytes), not just its extension. */
export async function detectAudioFormat(filePath) {
  const fh = await fsp.open(filePath, 'r');
  try {
    const buf = Buffer.alloc(12);
    const { bytesRead } = await fh.read(buf, 0, 12, 0);
    if (bytesRead < 4) return null;
    const ascii = (s, e) => buf.toString('latin1', s, e);
    if (ascii(0, 3) === 'ID3') return 'mp3';
    if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return 'mp3'; // MPEG audio frame sync
    if (ascii(0, 4) === 'fLaC') return 'flac';
    if (ascii(0, 4) === 'OggS') return 'ogg';
    if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE') return 'wav';
    if (ascii(4, 8) === 'ftyp') return 'm4a';
    return null;
  } finally {
    await fh.close();
  }
}

export function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    fs.createReadStream(filePath).on('error', reject).on('data', (d) => hash.update(d)).on('end', () => resolve(hash.digest('hex')));
  });
}

export async function removeTemp(file) {
  if (file?.path) await fsp.rm(file.path, { force: true }).catch(() => {});
}

// ---------- images (artwork) ----------
export const IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp'];
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // Cloudinary Free plan image limit

export async function detectImageFormat(filePath) {
  const fh = await fsp.open(filePath, 'r');
  try {
    const buf = Buffer.alloc(12);
    const { bytesRead } = await fh.read(buf, 0, 12, 0);
    if (bytesRead < 4) return null;
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
    if (buf.toString('hex', 0, 4) === '89504e47') return 'png';
    if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp';
    return null;
  } finally {
    await fh.close();
  }
}

// Song create/replace: optional "audio" and "cover" files in one multipart request.
export const songUpload = multer({
  storage: multer.diskStorage({
    destination: TMP_DIR,
    filename: (_req, _file, cb) => cb(null, `${crypto.randomUUID()}.upload`),
  }),
  limits: { fileSize: storageConfig.maxAudioBytes, files: 2, fields: 30, fieldSize: 25 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const allowed = file.fieldname === 'cover' ? IMAGE_EXTENSIONS : AUDIO_EXTENSIONS;
    if (!allowed.includes(ext)) {
      return cb(ApiError.badRequest(`Unsupported ${file.fieldname} file type "${ext || 'none'}". Allowed: ${allowed.join(', ')}`, { code: 'INVALID_FILE_TYPE' }));
    }
    cb(null, true);
  },
}).fields([{ name: 'audio', maxCount: 1 }, { name: 'cover', maxCount: 1 }]);

export async function removeTempFiles(files) {
  if (!files) return;
  const list = Array.isArray(files) ? files : Object.values(files).flat();
  await Promise.all(list.map(removeTemp));
}
