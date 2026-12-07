import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, refreshSession, setAccessToken, setSessionLostHandler } from '../services/api.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [admin, setAdmin] = useState(null);
  const [status, setStatus] = useState('loading'); // loading | authenticated | anonymous
  const qc = useQueryClient();

  const clear = useCallback(() => {
    setAccessToken(null);
    setAdmin(null);
    setStatus('anonymous');
    qc.clear();
  }, [qc]);

  // Restore the session from the refresh cookie on first load.
  useEffect(() => {
    setSessionLostHandler(clear);
    refreshSession()
      .then((body) => { setAdmin(body.admin); setStatus('authenticated'); })
      .catch(() => setStatus('anonymous'));
  }, [clear]);

  const login = useCallback(async (email, password) => {
    const body = await api('/admin/auth/login', { method: 'POST', body: { email, password }, retry: false });
    setAccessToken(body.accessToken);
    setAdmin(body.admin);
    setStatus('authenticated');
    return body.admin;
  }, []);

  const logout = useCallback(async () => {
    try { await api('/admin/auth/logout', { method: 'POST', retry: false }); } finally { clear(); }
  }, [clear]);

  const can = useCallback((perm) => Boolean(admin?.permissions?.includes(perm)), [admin]);

  const value = useMemo(() => ({ admin, status, login, logout, can, setAdmin }), [admin, status, login, logout, can]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
