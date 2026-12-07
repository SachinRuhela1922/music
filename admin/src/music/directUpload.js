// Browser side of direct uploads: everything the server used to do with the file (read tags,
// checksum, embedded cover) happens here, then the file goes straight to storage (R2) with a
// signed URL. The API only records it, so a song is added in seconds.

const clean = (s, max = 200) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, max) : '') || undefined;

async function sha256(blob) {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Tags from the file (ID3 / Vorbis / MP4). Never throws: broken tags give empty fields. */
async function readTags(file) {
  try {
    const { parseBlob } = await import('music-metadata');
    const { common, format } = await parseBlob(file, { duration: true, skipCovers: false });
    const lyric = common.lyrics?.[0];
    return {
      tags: {
        title: clean(common.title), artist: clean(common.artists?.length ? common.artists.join(', ') : common.artist, 160),
        album: clean(common.album, 160), genre: clean(common.genre?.[0], 60), language: clean(common.language, 60),
        year: common.year > 1900 && common.year < 2100 ? common.year : undefined,
        lyrics: clean(typeof lyric === 'string' ? lyric : lyric?.text, 20000),
        duration: format.duration ? Math.round(format.duration * 10) / 10 : undefined,
        bitrate: format.bitrate ? Math.round(format.bitrate) : undefined,
      },
      picture: common.picture?.[0] ?? null,
    };
  } catch {
    return { tags: {}, picture: null };
  }
}

/**
 * Android's player can only seek in an MP3 that has a Xing/Info/VBRI header (most encoders
 * write one). Files without it are converted on the server in the background.
 */
async function mp3NeedsConversion(file) {
  try {
    const head = new Uint8Array(await file.slice(0, 10).arrayBuffer());
    let offset = 0;
    if (head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33) { // "ID3"
      offset = 10 + ((head[6] & 0x7f) << 21 | (head[7] & 0x7f) << 14 | (head[8] & 0x7f) << 7 | (head[9] & 0x7f)) + (head[5] & 0x10 ? 10 : 0);
    }
    const buf = new Uint8Array(await file.slice(offset, offset + 16384).arrayBuffer());
    let sync = -1;
    for (let i = 0; i < buf.length - 1; i++) if (buf[i] === 0xff && (buf[i + 1] & 0xe0) === 0xe0) { sync = i; break; }
    if (sync < 0) return true;
    const text = new TextDecoder('latin1').decode(buf.slice(sync, sync + 200));
    return !/Xing|Info|VBRI/.test(text);
  } catch {
    return true;
  }
}

/** Embedded cover -> JPEG 1000 px + 300 px thumbnail (same as the server produced). */
async function coverImages(picture) {
  if (!picture?.data?.length || picture.data.length > 10 * 1024 * 1024) return null;
  try {
    const bitmap = await createImageBitmap(new Blob([picture.data], { type: picture.format || 'image/jpeg' }));
    const render = (size) => {
      const scale = Math.min(1, size / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      return new Promise((resolve) => { canvas.toBlob(resolve, 'image/jpeg', 0.85); });
    };
    const [main, thumb] = await Promise.all([render(1000), render(300)]);
    bitmap.close?.();
    if (!main || !thumb) return null;
    return { main, thumb, checksum: await sha256(main) };
  } catch {
    return null;
  }
}

/** Everything needed to prepare a direct upload, read locally from the file. */
export async function inspectFile(file) {
  const ext = file.name.split('.').pop().toLowerCase();
  const [{ tags, picture }, checksum, needsOptimize] = await Promise.all([
    readTags(file), sha256(file), ext === 'mp3' ? mp3NeedsConversion(file) : Promise.resolve(false),
  ]);
  return { tags, checksum, needsOptimize, cover: await coverImages(picture) };
}

/** PUT a file to a signed storage URL, with progress. Returns { promise, abort }. */
export function putFile({ url, headers }, blob, onProgress) {
  const xhr = new XMLHttpRequest();
  const promise = new Promise((resolve, reject) => {
    xhr.open('PUT', url);
    for (const [k, v] of Object.entries(headers || {})) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300
      ? resolve()
      : reject(Object.assign(new Error(`Storage refused the upload (${xhr.status})`), { status: xhr.status, storage: true })));
    xhr.onerror = () => reject(Object.assign(new Error('Could not reach storage'), { status: 0, storage: true }));
    xhr.onabort = () => reject(Object.assign(new Error('Upload cancelled'), { cancelled: true }));
    xhr.send(blob);
  });
  return { promise, abort: () => xhr.abort() };
}
