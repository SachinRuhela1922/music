import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import AdminLayout from './layouts/AdminLayout.jsx';
import { RequireAuth, RequirePermission } from './components/RequireAuth.jsx';
import LoginPage from './pages/LoginPage.jsx';

// Route-level code splitting keeps the first load small.
const DashboardPage = lazy(() => import('./pages/DashboardPage.jsx'));
const MusicPage = lazy(() => import('./pages/MusicPage.jsx'));
const BulkUploadPage = lazy(() => import('./pages/BulkUploadPage.jsx'));
const StoragePage = lazy(() => import('./pages/StoragePage.jsx'));
const AdminsPage = lazy(() => import('./pages/AdminsPage.jsx'));
const AuditLogPage = lazy(() => import('./pages/AuditLogPage.jsx'));
const ProfilePage = lazy(() => import('./pages/ProfilePage.jsx'));

const fallback = <div className="grid h-40 place-items-center"><Loader2 className="size-5 animate-spin text-muted" /></div>;
const page = (el, perm) => <Suspense fallback={fallback}>{perm ? <RequirePermission perm={perm}>{el}</RequirePermission> : el}</Suspense>;

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<RequireAuth><AdminLayout /></RequireAuth>}>
        <Route index element={page(<DashboardPage />, 'dashboard:view')} />
        <Route path="music" element={page(<MusicPage />, 'music:view')} />
        <Route path="bulk-upload" element={page(<BulkUploadPage />, 'music:write')} />
        <Route path="storage" element={page(<StoragePage />, 'storage:view')} />
        <Route path="admins" element={page(<AdminsPage />, 'admins:manage')} />
        <Route path="audit-logs" element={page(<AuditLogPage />, 'audit:view')} />
        <Route path="profile" element={page(<ProfilePage />)} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
