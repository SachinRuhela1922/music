import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, clearSession, refreshSession, saveSession, setSessionLostHandler } from '../services/api';
import { tokenStore } from '../services/tokenStore';
import { kv, KEYS } from '../services/kv';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const qc = useQueryClient();
  const [user, setUser] = useState(null);
  // loading | authenticated | anonymous | unreachable
  const [status, setStatus] = useState('loading');
  // true when signed in from the cached profile because the server could not be reached
  const [offline, setOffline] = useState(false);

  const remember = useCallback((u) => {
    setUser(u);
    kv.set(KEYS.user, u);
  }, []);

  const signOutLocal = useCallback(() => {
    setUser(null);
    kv.remove(KEYS.user);
    setStatus('anonymous');
    qc.clear();
  }, [qc]);

  const restore = useCallback(async () => {
    setStatus('loading');
    try {
      const data = await refreshSession();
      remember(data.user);
      setOffline(false);
      setStatus('authenticated');
    } catch (err) {
      if (err.status !== 0) return setStatus('anonymous');
      // Network failure: if this device was signed in before, open in offline mode
      // (downloads keep working); otherwise ask the user to retry.
      const [token, cached] = await Promise.all([tokenStore.get(), kv.get(KEYS.user)]);
      if (token && cached) {
        setUser(cached);
        setOffline(true);
        setStatus('authenticated');
      } else {
        setStatus('unreachable');
      }
    }
  }, [remember]);

  useEffect(() => {
    setSessionLostHandler(signOutLocal);
    restore();
  }, [restore, signOutLocal]);

  const login = useCallback(async (email, password) => {
    const data = await api('/auth/login', { method: 'POST', body: { email, password }, auth: false });
    await saveSession(data);
    remember(data.user);
    setStatus('authenticated');
  }, [remember]);

  const register = useCallback(async (name, email, password) => {
    const data = await api('/auth/register', { method: 'POST', body: { name, email, password }, auth: false });
    await saveSession(data);
    remember(data.user);
    setStatus('authenticated');
  }, [remember]);

  const logout = useCallback(async () => {
    await clearSession();
    signOutLocal();
  }, [signOutLocal]);

  const value = useMemo(
    () => ({ user, setUser: remember, status, offline, login, register, logout, retry: restore }),
    [user, status, offline, login, register, logout, restore, remember],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
