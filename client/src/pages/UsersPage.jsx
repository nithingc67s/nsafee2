import React, { useCallback, useEffect, useState } from 'react';
import { UserPlus, Trash2, KeyRound, Download, Upload } from 'lucide-react';
import { AdminLayout } from '../components/layouts/RoleLayouts.jsx';
import {
  Button,
  Card,
  CardHeader,
  EmptyState,
  InputField,
  Modal,
  SearchField,
  SelectField,
  SkeletonTable,
  StatusIndicator,
  TextareaField
} from '../components/ui/index.jsx';
import { ConfirmModal } from '../components/ConfirmModal.jsx';
import { api, getErrorMessage } from '../services/api.js';
import { useToast } from '../context/ToastContext.jsx';

const ROLE_TONES = {
  ADMIN: 'primary',
  FACULTY: 'cyan',
  STUDENT: 'neutral'
};

export function UsersPage() {
  const { showToast } = useToast();
  const [users, setUsers] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [resetTarget, setResetTarget] = useState(null);
  const [resetPasswordVal, setResetPasswordVal] = useState('');
  const [csvOpen, setCsvOpen] = useState(false);
  const [csvText, setCsvText] = useState('name,email,role,rollNumber,academicYear,batch,section\n');
  const [importing, setImporting] = useState(false);

  const [form, setForm] = useState({
    name: '',
    email: '',
    password: '',
    role: 'FACULTY',
    departmentId: '',
    rollNumber: '',
    employeeId: ''
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [usersRes, deptRes] = await Promise.all([
        api.get('/users', { params: { search: search || undefined, role: roleFilter || undefined } }),
        api.get('/academics/departments')
      ]);
      setUsers(usersRes.data.users || []);
      setDepartments(deptRes.data.departments || []);
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setLoading(false);
    }
  }, [search, roleFilter, showToast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleCreate = async (e) => {
    e.preventDefault();
    try {
      await api.post('/users', {
        ...form,
        departmentId: form.departmentId || null
      });
      showToast('User created successfully.', 'success');
      setForm({ name: '', email: '', password: '', role: 'FACULTY', departmentId: '', rollNumber: '', employeeId: '' });
      loadData();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const handleToggleStatus = async (u) => {
    const nextStatus = u.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
    try {
      await api.patch(`/users/${u._id}`, { status: nextStatus });
      showToast(`User status updated to ${nextStatus}.`, 'success');
      loadData();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await api.delete(`/users/${deleteTarget._id}`);
      showToast('User removed.', 'success');
      setDeleteTarget(null);
      loadData();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const handleAdminResetPassword = async (e) => {
    e.preventDefault();
    if (!resetTarget) return;
    try {
      const res = await api.post(`/users/${resetTarget._id}/reset-password`, {
        newPassword: resetPasswordVal
      });
      showToast(res.data.message || 'Password reset complete.', 'success');
      setResetTarget(null);
      setResetPasswordVal('');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const handleExportCsv = async () => {
    try {
      const res = await api.get('/users/export-csv', {
        params: { role: roleFilter || undefined },
        responseType: 'blob'
      });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'nsafee-users.csv';
      a.click();
      URL.revokeObjectURL(url);
      showToast('User directory exported as CSV.', 'success');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const handleImportCsv = async () => {
    setImporting(true);
    try {
      const res = await api.post('/users/import-csv', { csv: csvText });
      showToast(
        `Imported ${res.data.createdCount} users (${res.data.skippedCount} skipped, ${(res.data.errors || []).length} errors).`,
        'success'
      );
      setCsvOpen(false);
      loadData();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setImporting(false);
    }
  };

  return (
    <AdminLayout
      title="Users & Roles"
      subtitle="Provision Admin, Faculty, and Student accounts with strict role governance"
      actions={
        <>
          <Button variant="outline" size="sm" icon={Upload} onClick={() => setCsvOpen((v) => !v)}>
            {csvOpen ? 'Close CSV Import' : 'Bulk CSV Import'}
          </Button>
          <Button variant="primary" size="sm" icon={Download} onClick={handleExportCsv}>
            Export CSV
          </Button>
        </>
      }
    >
      {csvOpen && (
        <Card className="mb-6 space-y-3">
          <CardHeader
            title="Bulk CSV User Import"
            subtitle="Paste CSV lines with columns: name,email,role,rollNumber,academicYear,batch,section"
          />
          <TextareaField
            rows={4}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            className="font-mono"
          />
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setCsvOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" size="sm" loading={importing} onClick={handleImportCsv}>
              {importing ? 'Importing...' : 'Run Import'}
            </Button>
          </div>
        </Card>
      )}

      <div className="grid lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-4 h-fit">
          <CardHeader
            title="Provision Account"
            subtitle="Create a governed institutional user"
            action={<UserPlus className="w-4 h-4 text-[var(--nexus-primary)]" />}
            className="mb-4"
          />
          <form onSubmit={handleCreate} className="space-y-3">
            <InputField
              label="Full Name"
              type="text"
              required
              placeholder="Dr. Eleanor Vance"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
            <InputField
              label="Institutional Email"
              type="email"
              required
              placeholder="name@nsafee.edu"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
            <InputField
              label="Initial Password"
              type="password"
              required
              minLength={8}
              placeholder="Minimum 8 characters"
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
            />
            <div className="grid grid-cols-2 gap-3">
              <SelectField
                label="Role"
                value={form.role}
                onChange={(e) => setForm({ ...form, role: e.target.value })}
              >
                <option value="ADMIN">ADMIN</option>
                <option value="FACULTY">FACULTY</option>
                <option value="STUDENT">STUDENT</option>
              </SelectField>
              <SelectField
                label="Department"
                value={form.departmentId}
                onChange={(e) => setForm({ ...form, departmentId: e.target.value })}
              >
                <option value="">Unassigned</option>
                {departments.map((d) => (
                  <option key={d._id} value={d._id}>
                    {d.code} — {d.name}
                  </option>
                ))}
              </SelectField>
            </div>
            <InputField
              label={form.role === 'STUDENT' ? 'Roll Number' : 'Employee ID'}
              type="text"
              placeholder={form.role === 'STUDENT' ? 'CSE-2026-108' : 'FAC-204'}
              value={form.role === 'STUDENT' ? form.rollNumber : form.employeeId}
              onChange={(e) =>
                form.role === 'STUDENT'
                  ? setForm({ ...form, rollNumber: e.target.value })
                  : setForm({ ...form, employeeId: e.target.value })
              }
            />
            <Button type="submit" variant="primary" className="w-full mt-2">
              Create Account
            </Button>
          </form>
        </Card>

        <div className="lg:col-span-8">
          <Card padding="none" className="overflow-hidden">
            <div className="px-5 py-4 border-b border-[var(--nexus-divider)] bg-[var(--nexus-surface-subtle)]/40 flex flex-wrap items-center justify-between gap-3">
              <SearchField
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, email, or ID..."
                ariaLabel="Search users"
                className="flex-1 min-w-[220px]"
              />
              <div className="flex items-center gap-2">
                <SelectField
                  value={roleFilter}
                  onChange={(e) => setRoleFilter(e.target.value)}
                  aria-label="Filter by role"
                >
                  <option value="">All Roles</option>
                  <option value="ADMIN">ADMIN</option>
                  <option value="FACULTY">FACULTY</option>
                  <option value="STUDENT">STUDENT</option>
                </SelectField>
                <span className="text-xs font-mono text-[var(--nexus-text-muted)] tabular-nums px-1">
                  {users.length} users
                </span>
              </div>
            </div>

            {loading ? (
              <div className="p-4">
                <SkeletonTable rows={6} cols={5} />
              </div>
            ) : users.length === 0 ? (
              <EmptyState
                title="No matching users"
                description="Try clearing your search or role filter, or provision a new account on the left."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[13.5px] text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[var(--nexus-border)] bg-[var(--nexus-surface-subtle)]/60 text-[11px] font-semibold uppercase tracking-wider text-[var(--nexus-text-secondary)]">
                      <th className="px-5 py-3">User</th>
                      <th className="px-4 py-3">Role</th>
                      <th className="px-4 py-3">Department</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-5 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--nexus-divider)]">
                    {users.map((u) => (
                      <tr key={u._id} className="hover:bg-[var(--nexus-surface-subtle)]/50 transition-colors">
                        <td className="px-5 py-3">
                          <p className="font-semibold text-[var(--nexus-text)]">{u.name}</p>
                          <p className="text-xs text-[var(--nexus-text-secondary)]">{u.email}</p>
                        </td>
                        <td className="px-4 py-3">
                          <StatusIndicator label={u.role} tone={ROLE_TONES[u.role] || 'neutral'} />
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-[var(--nexus-text-secondary)]">
                          {u.departmentId?.code || '—'}
                        </td>
                        <td className="px-4 py-3">
                          <StatusIndicator
                            label={u.status}
                            tone={u.status === 'ACTIVE' ? 'success' : 'danger'}
                          />
                        </td>
                        <td className="px-5 py-3 text-right space-x-1.5 whitespace-nowrap">
                          <Button
                            variant="outline"
                            size="xs"
                            icon={KeyRound}
                            onClick={() => {
                              setResetTarget(u);
                              setResetPasswordVal('');
                            }}
                            title={`Reset password for ${u.name}`}
                          >
                            Reset
                          </Button>
                          <Button
                            variant="outline"
                            size="xs"
                            onClick={() => handleToggleStatus(u)}
                          >
                            {u.status === 'ACTIVE' ? 'Suspend' : 'Activate'}
                          </Button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(u)}
                            className="p-1.5 text-[var(--nexus-danger)] hover:bg-[var(--nexus-danger-soft)] rounded-lg cursor-pointer align-middle"
                            aria-label={`Delete ${u.name}`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      </div>

      <Modal
        open={Boolean(resetTarget)}
        title="Reset User Password"
        subtitle={resetTarget ? `${resetTarget.name} (${resetTarget.email})` : ''}
        onClose={() => setResetTarget(null)}
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleAdminResetPassword} className="space-y-4">
          <p className="text-xs text-[var(--nexus-text-secondary)] leading-relaxed">
            Set a new temporary password. All active sessions for this user will be immediately revoked.
          </p>
          <InputField
            label="New Temporary Password"
            type="password"
            required
            minLength={8}
            placeholder="Minimum 8 characters"
            value={resetPasswordVal}
            onChange={(e) => setResetPasswordVal(e.target.value)}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" size="sm" onClick={() => setResetTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm">
              Reset Password
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete User Account"
        message={`Permanently delete ${deleteTarget?.name} (${deleteTarget?.email})? This action cannot be undone.`}
        confirmLabel="Delete User"
        variant="danger"
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </AdminLayout>
  );
}
