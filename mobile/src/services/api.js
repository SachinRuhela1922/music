import Constants from 'expo-constants';
import { tokenStore } from './tokenStore';

function resolveBaseUrl() {
  const fromEnv = process.env.EXPO_PUBLIC_API_URL;
  if (fromEnv) return fromEnv.replace(/\/$/, '');
  // Development (Expo Go / dev server): reuse the host the dev server is reachable on, port 4000.
  const host = Constants.expoConfig?.hostUri?.split(':')[0];
  if (host) return `http://${host}:4000`;
  // Installed APK / OTA update: the server address from app.json (extra.apiUrl).
  const fromConfig = Constants.expoConfig?.extra?.apiUrl;
  if (fromConfig) return String(fromConfig).replace(/\/$/, '');
  return 'http://localhost:4000';
}

export const API_URL = resolveBaseUrl();

let accessToken = null;
let refreshPromise = null;
let onSessionLost = () => {};

export const setAccessToken = (t) => { accessToken = t; };
export const setSessionLostHandler = (fn) => { onSessionLost = fn; };

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message || (status === 0 ? 'Cannot reach the server. Check your connection.' : `Request failed (${status})`));
    this.status = status;
    this.code = body?.error?.code;
    this.details = body?.error?.details;
  }
}

const REQUEST_TIMEOUT_MS = 60_000;

async function rawFetch(path, { method = 'GET', body, token, signal, timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const ac = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ac.abort(); }, timeoutMs);
  const onAbort = () => ac.abort();
  if (signal) {
    if (signal.aborted) ac.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  let res;
  try {
    res = await fetch(`${API_URL}/api${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, signal: ac.signal });
  } catch (err) {
    if (err?.name === 'AbortError' && !timedOut) throw err;
    throw new ApiError(0, timedOut ? { error: { message: 'Connection timed out. Check your internet and try again.' } } : undefined);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
  const text = res.status === 204 ? '' : await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { error: { message: text } }; }
  return { res, data };
}

/** Exchange the stored refresh token for a new pair. Concurrent callers share one request. */
export function refreshSession() {
  if (!refreshPromise) {
    refreshPromise = (async () => {
      const refreshToken = await tokenStore.get();
      if (!refreshToken) throw new ApiError(401, { error: { message: 'Not signed in' } });
      const { res, data } = await rawFetch('/auth/refresh', { method: 'POST', body: { refreshToken } });
      if (!res.ok) {
        // Only a definite rejection signs the user out; network errors keep the token for later.
        if (res.status === 401) await tokenStore.clear();
        throw new ApiError(res.status, data);
      }
      await tokenStore.set(data.refreshToken);
      setAccessToken(data.accessToken);
      return data;
    })().finally(() => { refreshPromise = null; });
  }
  return refreshPromise;
}

export async function saveSession(data) {
  await tokenStore.set(data.refreshToken);
  setAccessToken(data.accessToken);
}

export async function clearSession() {
  const refreshToken = await tokenStore.get();
  setAccessToken(null);
  await tokenStore.clear();
  if (refreshToken) rawFetch('/auth/logout', { method: 'POST', body: { refreshToken } }).catch(() => {});
}

export const isNetworkError = (err) => err?.status === 0;

export async function api(path, { method, body, signal, auth = true } = {}) {
  let { res, data } = await rawFetch(path, { method, body, signal, token: auth ? accessToken : null });
  if (res.status === 401 && auth) {
    try {
      await refreshSession();
    } catch (err) {
      if (err.status === 401) onSessionLost();
      throw err;
    }
    ({ res, data } = await rawFetch(path, { method, body, signal, token: accessToken }));
  }
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}
