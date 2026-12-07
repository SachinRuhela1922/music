// Fetch wrapper for the admin API.
// - Access token lives only in memory (never localStorage).
// - Refresh token is an httpOnly cookie the browser sends to /api/admin/auth/*.
// - On TOKEN_EXPIRED the request is retried once after a single shared refresh.

const BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
// File uploads can be up to 100 MB, beyond what the Vercel proxy accepts, so they go directly to
// the API host (authenticated with the Bearer token; no cookies needed).
const UPLOAD_BASE = (import.meta.env.VITE_UPLOAD_API_URL || BASE).replace(/\/$/, '');

let accessToken = null;
let refreshPromise = null;
let onSessionLost = () => {};

export const setAccessToken = (t) => { accessToken = t; };
export const setSessionLostHandler = (fn) => { onSessionLost = fn; };

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message || `Request failed (${status})`);
    this.status = status;
    this.code = body?.error?.code;
    this.details = body?.error?.details;
  }
}

async function parse(res) {
  if (res.status === 204) return null;
  const text = await res.text();
  try { return text ? JSON.parse(text) : null; } catch { return { error: { message: text } }; }
}

export function refreshSession() {
  if (!refreshPromise) {
    refreshPromise = fetch(`${BASE}/api/admin/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'X-Requested-With': 'admin-app' },
    })
      .then(async (res) => {
        const body = await parse(res);
        if (!res.ok) throw new ApiError(res.status, body);
        setAccessToken(body.accessToken);
        return body;
      })
      .finally(() => { refreshPromise = null; });
  }
  return refreshPromise;
}

export async function api(path, { method = 'GET', body, signal, retry = true } = {}) {
  const headers = { 'X-Requested-With': 'admin-app' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;

  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    credentials: 'include',
    signal,
  });
  const data = await parse(res);

  if (res.status === 401 && retry && !path.startsWith('/admin/auth/login')) {
    try {
      await refreshSession();
    } catch {
      setAccessToken(null);
      onSessionLost();
      throw new ApiError(401, data);
    }
    return api(path, { method, body, signal, retry: false });
  }
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

/**
 * Multipart upload with progress and cancel (fetch has no upload progress, so XHR is used).
 * Returns { promise, abort }. Retries once after refreshing an expired access token.
 */
export function apiUpload(path, { method = 'POST', file, files, fields = {}, onProgress }) {
  let xhr;
  let aborted = false;
  const send = () =>
    new Promise((resolve, reject) => {
      xhr = new XMLHttpRequest();
      xhr.open(method, `${UPLOAD_BASE}/api${path}`);
      xhr.withCredentials = true;
      xhr.setRequestHeader('X-Requested-With', 'admin-app');
      if (accessToken) xhr.setRequestHeader('Authorization', `Bearer ${accessToken}`);
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
      xhr.onload = () => {
        let body = null;
        try { body = xhr.responseText ? JSON.parse(xhr.responseText) : null; } catch { body = null; }
        if (xhr.status >= 200 && xhr.status < 300) resolve(body);
        else reject(new ApiError(xhr.status, body));
      };
      xhr.onerror = () => reject(new ApiError(0, { error: { message: 'Network error during upload' } }));
      xhr.onabort = () => reject(Object.assign(new Error('Upload cancelled'), { cancelled: true }));
      const form = new FormData();
      for (const [k, v] of Object.entries(fields)) if (v != null && v !== '') form.append(k, v);
      if (file) form.append('file', file);
      for (const [k, f] of Object.entries(files || {})) if (f) form.append(k, f);
      xhr.send(form);
    });

  const promise = send().catch(async (err) => {
    if (err.status === 401 && !aborted) {
      await refreshSession();
      onProgress?.(0);
      return send();
    }
    throw err;
  });
  return { promise, abort: () => { aborted = true; xhr?.abort(); } };
}
