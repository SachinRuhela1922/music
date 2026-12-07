// Live check of every configured R2 account, without touching the database:
//   npm run check:r2
// Per account: connect -> convert + upload a 5-second test tone -> play it from the public URL
// (including a seek-style range request, both qualities) -> upload a test cover -> delete all.
// Prints no credentials.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import ffmpeg from '@ffmpeg-installer/ffmpeg';
import { storageConfig } from '../src/config/storage.js';
import { createR2Provider, r2DerivedKey } from '../src/services/storage/providers/r2Provider.js';

const accounts = storageConfig.accounts.filter((a) => a.type === 'r2');
if (!accounts.length) {
  console.error('No R2 account configured. Fill in R2_ACCOUNT_1_* (and R2_ACCOUNT_2_*) in backend/.env.');
  process.exit(1);
}

const tmp = (n) => path.join(os.tmpdir(), `r2check-${process.pid}-${n}`);
const make = (args, out) => {
  const r = spawnSync(ffmpeg.path, ['-hide_banner', '-loglevel', 'error', '-y', ...args, out]);
  if (r.status !== 0) throw new Error(String(r.stderr));
  return out;
};
const tone = make(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=5', '-c:a', 'libmp3lame', '-b:a', '320k'], tmp('tone.mp3'));
const cover = make(['-f', 'lavfi', '-i', 'color=c=purple:s=1200x1200', '-frames:v', '1'], tmp('cover.png'));

async function fetchCheck(url, range) {
  const res = await fetch(url, { headers: range ? { Range: range } : {}, signal: AbortSignal.timeout(30_000) });
  await res.arrayBuffer();
  return `${res.status} ${res.headers.get('content-type') || ''}`.trim();
}

let failed = 0;
for (const a of accounts) {
  const p = createR2Provider(a);
  console.log(`\n${a.label} (${a.id}, bucket "${a.bucket}")`);
  const step = async (name, fn) => {
    const t = Date.now();
    try {
      const r = await fn();
      console.log(`  ok    ${name}${r ? `: ${r}` : ''} (${Date.now() - t} ms)`);
      return true;
    } catch (err) {
      failed++;
      console.log(`  FAIL  ${name}: ${err.message}`);
      return false;
    }
  };
  if (!(await step('connect', () => p.ping()))) continue;
  let audio;
  let img;
  await step('convert + upload audio', async () => {
    audio = await p.upload(tone, { publicId: `check-${Date.now()}`, folder: `${storageConfig.folder}/_check`, resourceType: 'video' });
    return `${audio.objectKey}, ${Math.round(audio.bytes / 1024)} KB, ${audio.duration?.toFixed(1)} s`;
  });
  if (audio) {
    const lite = audio.publicUrl.replace(/\.m4a$/, '.128.m4a');
    await step('play from public URL', async () => {
      const s = await fetchCheck(audio.publicUrl);
      if (!s.startsWith('200')) throw new Error(`${s} — is the bucket's Public Development URL enabled and PUBLIC_URL correct?`);
      return s;
    });
    await step('seek (range request)', async () => {
      const s = await fetchCheck(audio.publicUrl, 'bytes=20000-');
      if (!s.startsWith('206')) throw new Error(s);
      return s;
    });
    await step('128 kbps copy', async () => {
      const s = await fetchCheck(lite);
      if (!s.startsWith('200')) throw new Error(s);
      return s;
    });
  }
  await step('cover image + thumbnail', async () => {
    img = await p.upload(cover, { publicId: `check-${Date.now()}`, folder: `${storageConfig.folder}/_check`, resourceType: 'image' });
    const s = await fetchCheck(img.publicUrl.replace(/\.jpg$/, '.300.jpg'));
    if (!s.startsWith('200')) throw new Error(s);
    return s;
  });
  await step('usage', async () => {
    const u = await p.usage();
    return `${u.resources} objects, ${(u.storageBytes / 1024 ** 2).toFixed(2)} MB of ${a.capacityBytes / 1024 ** 3} GB`;
  });
  await step('delete test files', async () => {
    for (const o of [audio, img].filter(Boolean)) {
      await p.destroy(o.objectKey);
      const s = await fetchCheck(`${a.publicUrl.replace(/\/$/, '')}/${r2DerivedKey(o.objectKey)}`);
      if (!s.startsWith('404')) throw new Error(`still reachable after delete (${s}); CDN cache may take a moment`);
    }
  });
}
await fs.rm(tone, { force: true });
await fs.rm(cover, { force: true });
console.log(failed ? `\n${failed} check(s) failed.` : '\nAll R2 checks passed.');
process.exit(failed ? 1 : 0);
