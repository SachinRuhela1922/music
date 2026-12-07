import { Navigate, useLocation } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { ErrorState } from './ui/index.jsx';

export function RequireAuth({ children }) {
  const { status } = useAuth();
  const location = useLocation();
  if (status === 'loading') {
    return <div className="grid h-full place-items-center"><Loader2 className="size-6 animate-spin text-muted" /></div>;
  }
  if (status === 'anonymous') return <Navigate to="/login" replace state={{ from: location }} />;
  return children;
}

export function RequirePermission({ perm, children }) {
  const { can } = useAuth();
  if (!can(perm)) return <ErrorState error={{ message: 'Your role does not have access to this page.' }} />;
  return children;
}
