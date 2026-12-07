// Checks that each R2 account accepts browser (presigned) uploads: sets the bucket CORS rule
// (GET/HEAD/PUT from any origin), sends a tiny file the way the admin's browser does, verifies
// it, then deletes it. Run once (and after adding a bucket); until then the admin falls back to
// the slower server upload.
// Usage: npm run check:direct
import { initStorage } from '../src/services/storage/index.js';

const sm = initStorage();
let failed = 0;
for (const p of sm.ordered.filter((x) => x.direct)) {
  const key = `${sm.folder}/_check/direct-${Date.now()}.mp3`;
  try {
    try {
      await p.allowBrowserUploads();
      console.log(`  ${p.id}: CORS rule set`);
    } catch (err) {
      // Object Read & Write tokens cannot change bucket settings: the rule can be added in the
      // Cloudflare dashboard instead (R2 > bucket > Settings > CORS policy). Test it anyway.
      console.log(`  ${p.id}: could not set CORS with this token (${err.message}); checking the existing rule`);
    }
    const { url, headers } = await p.presignPut(key, 'audio/mpeg');
    const pre = await fetch(url, {
      method: 'OPTIONS',
      headers: { Origin: 'https://sachin-music-admin.vercel.app', 'Access-Control-Request-Method': 'PUT', 'Access-Control-Request-Headers': 'content-type,cache-control' },
    });
    if (!pre.ok || !pre.headers.get('access-control-allow-origin')) {
      throw new Error(`browser uploads are blocked (CORS preflight ${pre.status}). Add the CORS policy to this bucket in the Cloudflare dashboard`);
    }
    const body = Buffer.from('ID3 direct upload check');
    const put = await fetch(url, { method: 'PUT', headers, body });
    if (!put.ok) throw new Error(`PUT failed (${put.status}): ${(await put.text()).slice(0, 200)}`);
    const head = await p.head(key);
    if (head?.size !== body.length) throw new Error('uploaded object not found');
    console.log(`✔ ${p.id}: CORS set, browser upload works`);
  } catch (err) {
    failed++;
    console.log(`✖ ${p.id}: ${err.message}`);
  } finally {
    await p.destroy(key).catch(() => {});
  }
}
process.exit(failed ? 1 : 0);
