import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Shield } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Badge, Button, Card, ConfirmDialog, EmptyState, ErrorState, Input, Modal, Select, Skeleton } from '../components/ui/index.jsx';
import { ROLE_LABELS, formatDateTime } from '../utils/format.js';

const emptyForm = { name: '', email: '', password: '', role: 'viewer' };

function fieldErrors(err) {
  return Object.fromEntries((err?.details || []).map((d) => [d.field, d.message]));
}

function CreateAdminModal({ open, onClose }) {
  const qc = useQueryClient();
  const [form, setForm] = useState(emptyForm);
  const create = useMutation({
    mutationFn: (body) => api('/admin/admins', { method: 'POST', body }),
    onSuccess: () => {
      toast.success('Admin created');
      qc.invalidateQueries({ queryKey: ['admins'] });
      qc.invalidateQueries({ queryKey: ['overview'] });
      setForm(emptyForm);
      onClose();
    },
  });
  const errs = fieldErrors(create.error);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  return (
    <Modal
      open={open} onClose={onClose} title="Add admin"
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button form="create-admin" type="submit" loading={create.isPending}>Create admin</Button>
      </>}
    >
      <form id="create-admin" className="space-y-4" onSubmit={(e) => { e.preventDefault(); create.mutate(form); }} noValidate>
        <Input label="Name" value={form.name} onChange={set('name')} error={errs.name} />
        <Input label="Email" type="email" value={form.email} onChange={set('email')} error={errs.email} />
        <Input label="Temporary password" type="password" autoComplete="new-password" value={form.password} onChange={set('password')}
          error={errs.password} hint="At least 8 characters, letters and numbers. Share it securely; they can change it in Admin Profile." />
        <Select label="Role" value={form.role} onChange={set('role')}>
          {Object.entries(ROLE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </Select>
        {create.error && !create.error.details && <p className="text-sm text-danger">{create.error.message}</p>}
      </form>
    </Modal>
  );
}

export default function AdminsPage() {
  const { admin: me } = useAuth();
  const qc = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [pending, setPending] = useState(null); // { admin, changes, message }

  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['admins'], queryFn: () => api('/admin/admins') });

  const update = useMutation({
    mutationFn: ({ id, changes }) => api(`/admin/admins/${id}`, { method: 'PATCH', body: changes }),
    onSuccess: () => {
      toast.success('Admin updated');
      qc.invalidateQueries({ queryKey: ['admins'] });
      qc.invalidateQueries({ queryKey: ['overview'] });
      setPending(null);
    },
    onError: (err) => { toast.error(err.message); setPending(null); },
  });

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold">Admins & roles</h2>
          <p className="mt-1 text-sm text-muted">Changing a role or disabling an account signs that admin out everywhere.</p>
        </div>
        <Button onClick={() => setCreateOpen(true)}><Plus className="size-4" /> Add admin</Button>
      </div>

      <Card className="overflow-hidden">
        {error ? <ErrorState error={error} onRetry={refetch} /> : isLoading ? (
          <div className="space-y-2 p-4">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-12" />)}</div>
        ) : data.items.length === 0 ? (
          <EmptyState icon={Shield} title="No admins" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">Admin</th>
                  <th className="px-4 py-3 font-medium">Role</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Last sign-in</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.items.map((a) => {
                  const isSelf = a.id === me.id;
                  return (
                    <tr key={a.id} className="hover:bg-surface-2/40">
                      <td className="px-4 py-3">
                        <p className="font-medium">{a.name} {isSelf && <span className="text-xs text-muted">(you)</span>}</p>
                        <p className="text-xs text-muted">{a.email}</p>
                      </td>
                      <td className="px-4 py-3">
                        <select
                          aria-label={`Role for ${a.name}`}
                          className="h-8 rounded-md border border-border bg-surface-2 px-2 text-sm disabled:opacity-60"
                          value={a.role} disabled={isSelf || update.isPending}
                          onChange={(e) => setPending({
                            admin: a, changes: { role: e.target.value },
                            message: `Change ${a.name}'s role from ${ROLE_LABELS[a.role]} to ${ROLE_LABELS[e.target.value]}? They will be signed out.`,
                          })}
                        >
                          {Object.entries(ROLE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                        </select>
                      </td>
                      <td className="px-4 py-3"><Badge tone={a.status === 'active' ? 'success' : 'danger'}>{a.status}</Badge></td>
                      <td className="px-4 py-3 text-muted">{formatDateTime(a.lastLoginAt)}</td>
                      <td className="px-4 py-3 text-right">
                        {!isSelf && (
                          <Button
                            variant={a.status === 'active' ? 'ghost' : 'secondary'} className="h-8"
                            onClick={() => setPending({
                              admin: a,
                              changes: { status: a.status === 'active' ? 'disabled' : 'active' },
                              message: a.status === 'active' ? `Disable ${a.name}? They will be signed out immediately.` : `Re-enable ${a.name}?`,
                              danger: a.status === 'active',
                            })}
                          >
                            {a.status === 'active' ? 'Disable' : 'Enable'}
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <CreateAdminModal open={createOpen} onClose={() => setCreateOpen(false)} />
      <ConfirmDialog
        open={Boolean(pending)} title="Confirm change" message={pending?.message} danger={pending?.danger}
        loading={update.isPending}
        onCancel={() => setPending(null)}
        onConfirm={() => update.mutate({ id: pending.admin.id, changes: pending.changes })}
      />
    </div>
  );
}
