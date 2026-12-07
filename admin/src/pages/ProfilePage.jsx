import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Badge, Button, Card, Input } from '../components/ui/index.jsx';
import { ROLE_LABELS, formatDateTime } from '../utils/format.js';

export default function ProfilePage() {
  const { admin } = useAuth();
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const mismatch = form.confirm && form.newPassword !== form.confirm;

  const change = useMutation({
    mutationFn: () => api('/admin/auth/change-password', {
      method: 'POST', body: { currentPassword: form.currentPassword, newPassword: form.newPassword },
    }),
    onSuccess: () => {
      toast.success('Password changed. Other sessions were signed out.');
      setForm({ currentPassword: '', newPassword: '', confirm: '' });
    },
  });
  const errs = Object.fromEntries((change.error?.details || []).map((d) => [d.field, d.message]));

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <h2 className="text-2xl font-semibold">Admin profile</h2>
      <Card className="p-6">
        <dl className="grid gap-4 sm:grid-cols-2 text-sm">
          <div><dt className="text-muted">Name</dt><dd className="mt-1 font-medium">{admin.name}</dd></div>
          <div><dt className="text-muted">Email</dt><dd className="mt-1 font-medium">{admin.email}</dd></div>
          <div><dt className="text-muted">Role</dt><dd className="mt-1"><Badge tone="accent">{ROLE_LABELS[admin.role]}</Badge></dd></div>
          <div><dt className="text-muted">Last sign-in</dt><dd className="mt-1">{formatDateTime(admin.lastLoginAt)}</dd></div>
        </dl>
        <div className="mt-6">
          <p className="text-sm text-muted">Permissions</p>
          <div className="mt-2 flex flex-wrap gap-1.5">{admin.permissions.map((p) => <Badge key={p}>{p}</Badge>)}</div>
        </div>
      </Card>

      <Card className="p-6">
        <h3 className="text-base font-semibold">Change password</h3>
        <form className="mt-4 max-w-sm space-y-4" noValidate
          onSubmit={(e) => { e.preventDefault(); if (!mismatch) change.mutate(); }}>
          <Input label="Current password" type="password" autoComplete="current-password" value={form.currentPassword}
            onChange={(e) => setForm({ ...form, currentPassword: e.target.value })} />
          <Input label="New password" type="password" autoComplete="new-password" value={form.newPassword} error={errs.newPassword}
            hint="At least 8 characters, letters and numbers."
            onChange={(e) => setForm({ ...form, newPassword: e.target.value })} />
          <Input label="Confirm new password" type="password" autoComplete="new-password" value={form.confirm}
            error={mismatch ? 'Passwords do not match' : undefined}
            onChange={(e) => setForm({ ...form, confirm: e.target.value })} />
          {change.error && !change.error.details && <p className="text-sm text-danger">{change.error.message}</p>}
          <Button type="submit" loading={change.isPending}
            disabled={!form.currentPassword || !form.newPassword || mismatch}>Update password</Button>
        </form>
      </Card>
    </div>
  );
}
