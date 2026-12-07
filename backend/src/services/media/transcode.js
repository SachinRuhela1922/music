import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import ffmpeg from '@ffmpeg-installer/ffmpeg';

// Server-side media processing for storage that cannot transform files on the fly (R2).
//
// Audio becomes AAC in an MP4 container with the index ("moov") at the front: players can
// seek anywhere with a single range request, which plain CBR MP3s without a Xing header
// do not allow on Android. Two bitrates are stored: the main file and a light one.

export const MAIN_AUDIO_KBPS = 256;
export const LITE_AUDIO_KBPS = 128;
export const COVER_SIZE = 1000;
export const THUMB_SIZE = 300;

function run(args, { timeoutMs = 10 * 60_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg.path, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...args], { windowsHide: true });
    // Lowest CPU priority: on a small host the API must stay responsive while files convert.
    try { os.setPriority(child.pid, 19); } catch { /* not permitted here: run at normal priority */ }
    let stderr = '';
    child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-2000); });
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.on('error', (err) => { clearTimeout(timer); reject(err); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) return resolve();
      const err = new Error(`Could not process the file: ${stderr.trim().split('\n').pop() || `ffmpeg exited with ${code}`}`);
      err.transient = false;
      err.mediaError = true;
      reject(err);
    });
  });
}

const tmpFile = (ext) => path.join(os.tmpdir(), `mp-${Date.now().toString(36)}-${crypto.randomBytes(5).toString('hex')}${ext}`);

/**
 * Audio file -> seekable AAC (.m4a, faststart), one output per bitrate, decoding the input once.
 * Returns the output paths in the same order.
 */
export async function toStreamAudioVariants(input, bitrates) {
  const outs = bitrates.map(() => tmpFile('.m4a'));
  const args = ['-threads', '1', '-i', input];
  bitrates.forEach((kbps, i) => {
    args.push(
      '-map', '0:a:0', '-vn', '-map_metadata', '-1',
      '-c:a', 'aac', '-b:a', `${kbps}k`, '-ac', '2', '-ar', '44100',
      '-movflags', '+faststart', '-f', 'mp4', outs[i],
    );
  });
  try {
    await run(args);
  } catch (err) {
    await removeFiles(...outs);
    throw err;
  }
  return outs;
}

export async function toStreamAudio(input, kbps) {
  return (await toStreamAudioVariants(input, [kbps]))[0];
}

/** Image -> JPEG no larger than `size` px on its longest side. Returns the output path. */
export async function toJpeg(input, size) {
  const out = tmpFile('.jpg');
  await run([
    '-i', input, '-frames:v', '1',
    '-vf', `scale='min(${size},iw)':'min(${size},ih)':force_original_aspect_ratio=decrease`,
    '-q:v', '3', out,
  ]);
  return out;
}

export async function removeFiles(...files) {
  await Promise.all(files.filter(Boolean).map((f) => fs.rm(f, { force: true }).catch(() => {})));
}
