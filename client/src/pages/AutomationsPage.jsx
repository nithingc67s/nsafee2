import React, { useCallback, useEffect, useState } from 'react';
import { Play, RotateCcw, Plus, Trash2, Power, Workflow } from 'lucide-react';
import { AdminLayout } from '../components/layouts/RoleLayouts.jsx';
import {
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorState,
  InputField,
  SelectField,
  StatusIndicator,
  TextareaField
} from '../components/ui/index.jsx';
import { ConfirmModal } from '../components/ConfirmModal.jsx';
import { api, getErrorMessage } from '../services/api.js';
import { useToast } from '../context/ToastContext.jsx';

const TRIGGER_LABELS = {
  EXAM_REMINDER: 'Upcoming Exam Reminder',
  RESULT_PUBLISHED_ALERT: 'Published Result Alert',
  HIGH_RISK_PROCTORING_ALERT: 'High-Risk Proctoring Escalation',
  SUBMISSION_CONFIRMATION: 'Submission Confirmation Sync',
  INSTITUTIONAL_DIGEST: 'Institutional Digest Dispatch'
};

export function AutomationsPage() {
  const { showToast } = useToast();
  const [rules, setRules] = useState([]);
  const [runs, setRuns] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');
  const [deleteTarget, setDeleteTarget] = useState(null);

  const [form, setForm] = useState({
    name: '',
    description: '',
    triggerType: 'EXAM_REMINDER',
    targetRole: 'STUDENT',
    riskThreshold: 50,
    messageTemplate: ''
  });

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get('/automations');
      setRules(res.data.rules || []);
      setRuns(res.data.runs || []);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleCreate = async (e) => {
    e.preventDefault();
    try {
      await api.post('/automations', {
        name: form.name,
        description: form.description,
        triggerType: form.triggerType,
        targetRole: form.targetRole,
        config: {
          riskThreshold: Number(form.riskThreshold) || 50,
          messageTemplate: form.messageTemplate
        }
      });
      setForm({
        name: '',
        description: '',
        triggerType: 'EXAM_REMINDER',
        targetRole: 'STUDENT',
        riskThreshold: 50,
        messageTemplate: ''
      });
      showToast('Automation workflow created.', 'success');
      loadAll();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const handleToggle = async (rule) => {
    setBusyId(rule._id);
    try {
      await api.patch(`/automations/${rule._id}`, { isActive: !rule.isActive });
      showToast(`Workflow ${rule.isActive ? 'paused' : 'activated'}.`, 'success');
      loadAll();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setBusyId('');
    }
  };

  const handleRun = async (rule) => {
    setBusyId(rule._id);
    try {
      const res = await api.post(`/automations/${rule._id}/run`);
      showToast(res.data.run?.summary || 'Workflow executed.', 'success');
      loadAll();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setBusyId('');
    }
  };

  const handleRetry = async (run) => {
    setBusyId(run._id);
    try {
      const res = await api.post(`/automations/runs/${run._id}/retry`);
      showToast(res.data.run?.summary || 'Workflow run retried.', 'success');
      loadAll();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setBusyId('');
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await api.delete(`/automations/${deleteTarget._id}`);
      setDeleteTarget(null);
      showToast('Automation rule deleted.', 'success');
      loadAll();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  return (
    <AdminLayout
      title="Workflow Automations"
      subtitle="Configure institutional notification rules, proctoring escalations, execution logs, and retry actions"
    >
      {error && <ErrorState message={error} onRetry={loadAll} />}

      <div className="grid lg:grid-cols-12 gap-6 mb-6">
        <Card className="lg:col-span-4 h-fit">
          <CardHeader
            title="New Automation Rule"
            subtitle="Create a persistent workflow rule executed against live MongoDB records"
            className="mb-4"
          />
          <form onSubmit={handleCreate} className="space-y-3">
            <InputField
              label="Rule Name"
              required
              minLength={3}
              placeholder="e.g., Midterm Reminder Dispatch"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
            <SelectField
              label="Trigger Type"
              value={form.triggerType}
              onChange={(e) => setForm({ ...form, triggerType: e.target.value })}
            >
              {Object.entries(TRIGGER_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </SelectField>
            <div className="grid grid-cols-2 gap-3">
              <SelectField
                label="Target Role"
                value={form.targetRole}
                onChange={(e) => setForm({ ...form, targetRole: e.target.value })}
              >
                <option value="STUDENT">STUDENT</option>
                <option value="FACULTY">FACULTY</option>
                <option value="ADMIN">ADMIN</option>
                <option value="ALL">ALL USERS</option>
              </SelectField>
              <InputField
                label="Risk Threshold"
                type="number"
                min={10}
                max={100}
                inputClassName="font-mono tabular-nums"
                value={form.riskThreshold}
                onChange={(e) => setForm({ ...form, riskThreshold: Number(e.target.value) })}
              />
            </div>
            <InputField
              label="Description"
              placeholder="Operational purpose..."
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
            />
            <TextareaField
              label="Notification Message Template"
              rows={2}
              placeholder="Custom alert message delivered to recipients..."
              value={form.messageTemplate}
              onChange={(e) => setForm({ ...form, messageTemplate: e.target.value })}
            />
            <Button type="submit" variant="primary" icon={Plus} className="w-full">
              Create Workflow Rule
            </Button>
          </form>
        </Card>

        <Card className="lg:col-span-8">
          <CardHeader
            title={`Configured Rules (${rules.length})`}
            subtitle="Execute workflows on demand or toggle operational state"
            className="mb-4"
          />
          {loading ? (
            <p className="text-sm text-[var(--nexus-text-secondary)]">Loading automation rules...</p>
          ) : rules.length === 0 ? (
            <EmptyState
              icon={Workflow}
              title="No automation rules configured"
              description="Create a workflow rule on the left to automate reminders and integrity escalations."
            />
          ) : (
            <div className="divide-y divide-[var(--nexus-divider)]">
              {rules.map((rule) => (
                <div key={rule._id} className="py-4 flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold text-[var(--nexus-text)]">{rule.name}</p>
                      <StatusIndicator
                        label={rule.isActive ? 'ACTIVE' : 'PAUSED'}
                        tone={rule.isActive ? 'success' : 'neutral'}
                      />
                    </div>
                    <p className="text-xs text-[var(--nexus-text-secondary)] mt-1">
                      {TRIGGER_LABELS[rule.triggerType] || rule.triggerType} · Target: {rule.targetRole} ·{' '}
                      <span className="font-mono tabular-nums">{rule.runCount || 0} run(s)</span>
                    </p>
                    {rule.description && (
                      <p className="text-xs text-[var(--nexus-text-muted)] mt-1">{rule.description}</p>
                    )}
                    {rule.lastRunAt && (
                      <p className="text-[11px] font-mono text-[var(--nexus-text-muted)] mt-1 tabular-nums">
                        Last run: {new Date(rule.lastRunAt).toLocaleString()} ({rule.lastRunStatus})
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Button
                      variant="primary"
                      size="xs"
                      icon={Play}
                      disabled={busyId === rule._id}
                      onClick={() => handleRun(rule)}
                    >
                      Run Now
                    </Button>
                    <Button
                      variant="outline"
                      size="xs"
                      icon={Power}
                      disabled={busyId === rule._id}
                      onClick={() => handleToggle(rule)}
                    >
                      {rule.isActive ? 'Pause' : 'Enable'}
                    </Button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(rule)}
                      aria-label={`Delete ${rule.name}`}
                      className="p-1.5 text-[var(--nexus-danger)] hover:bg-[var(--nexus-danger-soft)] rounded-lg cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <Card>
        <CardHeader
          title={`Execution History (${runs.length})`}
          subtitle="Auditable log of workflow executions with recipient counts and one-click retry"
          className="mb-4"
        />
        {runs.length === 0 ? (
          <EmptyState
            title="No executions recorded yet"
            description="Run any configured workflow rule above to dispatch notifications and record execution telemetry."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-[var(--nexus-border)] bg-[var(--nexus-surface-subtle)]/60 text-[var(--nexus-text-secondary)] uppercase">
                  <th className="px-3 py-2.5">Executed At</th>
                  <th className="px-3 py-2.5">Workflow</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5 text-right">Recipients</th>
                  <th className="px-3 py-2.5 text-right">Duration</th>
                  <th className="px-3 py-2.5">Summary</th>
                  <th className="px-3 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--nexus-divider)]">
                {runs.map((run) => (
                  <tr key={run._id} className="hover:bg-[var(--nexus-surface-subtle)]/40">
                    <td className="px-3 py-2.5 font-mono text-[var(--nexus-text-secondary)] whitespace-nowrap tabular-nums">
                      {new Date(run.createdAt).toLocaleString()}
                    </td>
                    <td className="px-3 py-2.5 font-semibold text-[var(--nexus-text)]">{run.ruleName}</td>
                    <td className="px-3 py-2.5">
                      <StatusIndicator
                        label={run.status}
                        tone={run.status === 'FAILED' ? 'danger' : run.status === 'RETRIED' ? 'warning' : 'success'}
                      />
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">{run.affectedCount}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">{run.durationMs}ms</td>
                    <td className="px-3 py-2.5 text-[var(--nexus-text-secondary)] max-w-md">{run.summary}</td>
                    <td className="px-3 py-2.5 text-right">
                      <Button
                        variant="outline"
                        size="xs"
                        icon={RotateCcw}
                        disabled={busyId === run._id}
                        onClick={() => handleRetry(run)}
                      >
                        Retry
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete Automation Rule"
        message={`Remove workflow rule "${deleteTarget?.name}"? Existing execution logs remain preserved for auditing.`}
        confirmLabel="Delete Rule"
        variant="danger"
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </AdminLayout>
  );
}
