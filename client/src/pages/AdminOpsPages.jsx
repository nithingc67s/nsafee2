import React, { useEffect, useState } from 'react';
import { Cpu, Database, Activity, Webhook, Copy } from 'lucide-react';
import { AdminLayout } from '../components/layouts/RoleLayouts.jsx';
import {
  Button,
  Card,
  CardHeader,
  DataTable,
  InputField,
  KPICard,
  SelectField,
  StatusIndicator
} from '../components/ui/index.jsx';
import { api, getErrorMessage } from '../services/api.js';
import { useToast } from '../context/ToastContext.jsx';
import { InstitutionalTemplateManager } from '../components/InstitutionalTemplateManager.jsx';
import { AIGatewayDashboard } from '../components/AIGatewayDashboard.jsx';

export function AIConfigPage() {
  const { showToast } = useToast();
  const [activeTab, setActiveTab] = useState('gateway');
  const [settings, setSettings] = useState(null);
  const [keyConfigured, setKeyConfigured] = useState(false);
  const [health, setHealth] = useState(null);
  const [n8nStatus, setN8nStatus] = useState(null);
  const [atlasIndexDef, setAtlasIndexDef] = useState(null);
  const [interactions, setInteractions] = useState([]);

  useEffect(() => {
    Promise.all([
      api.get('/admin/settings'),
      api.get('/admin/ai-interactions'),
      api.get('/ai/health').catch(() => ({ data: null })),
      api.get('/rag/atlas-index-definition').catch(() => ({ data: null })),
      api.get('/webhooks/n8n/status').catch(() => ({ data: null }))
    ])
      .then(([sRes, iRes, hRes, idxRes, n8nRes]) => {
        setSettings(sRes.data.settings);
        setKeyConfigured(Boolean(sRes.data.aiKeyConfigured));
        setInteractions(iRes.data.interactions || []);
        setHealth(hRes.data);
        setAtlasIndexDef(idxRes.data?.indexDefinition || null);
        setN8nStatus(n8nRes.data || null);
      })
      .catch((err) => showToast(getErrorMessage(err), 'error'));
  }, [showToast]);

  const handleSave = async (e) => {
    e.preventDefault();
    try {
      const res = await api.patch('/admin/settings', {
        aiEnabled: settings.aiEnabled,
        textModel: settings.textModel,
        embeddingModel: settings.embeddingModel,
        transcribeModel: settings.transcribeModel,
        vectorIndexName: settings.vectorIndexName,
        ragTopK: Number(settings.ragTopK ?? 5),
        ragMinScore: Number(settings.ragMinScore ?? 0.55),
        ragChunkSize: Number(settings.ragChunkSize ?? 600),
        ragChunkOverlap: Number(settings.ragChunkOverlap ?? 100)
      });
      setSettings(res.data.settings);
      showToast('AI & RAG configuration saved.', 'success');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const interactionColumns = [
    {
      key: 'feature',
      header: 'Feature',
      render: (row) => <span className="font-mono text-xs font-semibold text-[var(--nexus-text)]">{row.feature}</span>
    },
    {
      key: 'model',
      header: 'Model',
      render: (row) => <span className="font-mono text-xs text-[var(--nexus-text-secondary)]">{row.model}</span>
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => (
        <StatusIndicator label={row.status} tone={row.status === 'SUCCESS' ? 'success' : 'danger'} />
      )
    },
    {
      key: 'latencyMs',
      header: 'Latency',
      align: 'right',
      render: (row) => <span className="font-mono text-xs tabular-nums">{row.latencyMs}ms</span>
    },
    {
      key: 'user',
      header: 'User',
      render: (row) => <span className="text-xs text-[var(--nexus-text-secondary)]">{row.userId?.email || row.userRole}</span>
    }
  ];

  return (
    <AdminLayout
      title="AI Gateway, Usage & RAG Configuration"
      subtitle="Multi-provider AI Gateway (Gemini, Groq, Ollama), caching analytics, rate limits, LangChain RAG tuning, and institutional templates"
    >
      <div className="flex flex-wrap items-center gap-2 mb-6 border-b border-[var(--nexus-border)] pb-3">
        <button
          type="button"
          onClick={() => setActiveTab('gateway')}
          className={`px-4 py-2 rounded-xl text-xs font-semibold transition ${
            activeTab === 'gateway'
              ? 'bg-[var(--nexus-primary)] text-white shadow-xs'
              : 'bg-[var(--nexus-card)] text-[var(--nexus-text-secondary)] border border-[var(--nexus-border)] hover:text-[var(--nexus-text)]'
          }`}
        >
          AI Gateway &amp; Usage Analytics
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('runtime')}
          className={`px-4 py-2 rounded-xl text-xs font-semibold transition ${
            activeTab === 'runtime'
              ? 'bg-[var(--nexus-primary)] text-white shadow-xs'
              : 'bg-[var(--nexus-card)] text-[var(--nexus-text-secondary)] border border-[var(--nexus-border)] hover:text-[var(--nexus-text)]'
          }`}
        >
          RAG Tuning, Templates &amp; Interaction Log
        </button>
      </div>

      {activeTab === 'gateway' ? (
        <AIGatewayDashboard />
      ) : (
        <>
          {health && (
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
          <KPICard
            label="AI Engine Status"
            value={health.status}
            helper={health.models?.text || 'Default Gemini runtime'}
            icon={Cpu}
            tone={health.status === 'READY' || health.status === 'OK' ? 'success' : 'warning'}
          />
          <KPICard
            label="Vector Search Mode"
            value={health.vectorSearch?.mode || 'LOCAL'}
            helper={`${health.knowledgeBase?.documents ?? 0} docs · ${health.knowledgeBase?.chunks ?? 0} chunks`}
            icon={Database}
            tone="primary"
          />
          <KPICard
            label="24h AI Requests"
            value={health.metrics24h?.totalRequests ?? 0}
            helper={`Avg ${health.metrics24h?.avgLatencyMs ?? 0}ms · Fail ${Math.round((health.metrics24h?.failureRate ?? 0) * 100)}%`}
            icon={Activity}
            tone="cyan"
          />
          <KPICard
            label="n8n Webhooks"
            value={n8nStatus?.outboundConfigured ? 'Connected' : 'Local Only'}
            helper={`HMAC Secret: ${n8nStatus?.inboundSecretConfigured ? 'Configured' : 'Not Set'}`}
            icon={Webhook}
            tone={n8nStatus?.outboundConfigured ? 'success' : 'neutral'}
          />
        </div>
      )}

      <div className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 space-y-6">
          <Card>
            <CardHeader title="Server AI & RAG Runtime" className="mb-4" />
            <div
              className={`p-3 rounded-xl border text-xs font-medium mb-4 ${
                keyConfigured
                  ? 'bg-[var(--nexus-success-soft)] border-[var(--nexus-success-border)] text-[var(--nexus-success)]'
                  : 'bg-[var(--nexus-warning-soft)] border-[var(--nexus-warning-border)] text-[var(--nexus-warning)]'
              }`}
            >
              Server GEMINI_API_KEY:{' '}
              <strong>
                {keyConfigured ? 'Configured (Environment)' : 'Not Configured (AI endpoints return 503)'}
              </strong>
            </div>

            {settings && (
              <form onSubmit={handleSave} className="space-y-3.5">
                <label className="flex items-center gap-2.5 text-sm font-medium text-[var(--nexus-text)] cursor-pointer">
                  <input
                    type="checkbox"
                    className="accent-[var(--nexus-primary)]"
                    checked={Boolean(settings.aiEnabled)}
                    onChange={(e) => setSettings({ ...settings, aiEnabled: e.target.checked })}
                  />
                  Enable AI Features Platform-Wide
                </label>
                <InputField
                  label="Primary Generation Model"
                  inputClassName="font-mono text-xs"
                  value={settings.textModel || ''}
                  onChange={(e) => setSettings({ ...settings, textModel: e.target.value })}
                />
                <div className="grid grid-cols-2 gap-3">
                  <InputField
                    label="Embedding Model"
                    inputClassName="font-mono text-xs"
                    value={settings.embeddingModel || ''}
                    onChange={(e) => setSettings({ ...settings, embeddingModel: e.target.value })}
                  />
                  <InputField
                    label="Transcription Model"
                    inputClassName="font-mono text-xs"
                    value={settings.transcribeModel || 'gemini-3.5-transcribe'}
                    onChange={(e) => setSettings({ ...settings, transcribeModel: e.target.value })}
                  />
                </div>
                <InputField
                  label="Atlas Vector Index Name"
                  inputClassName="font-mono text-xs"
                  value={settings.vectorIndexName || 'nsafee_knowledge_vector_index'}
                  onChange={(e) => setSettings({ ...settings, vectorIndexName: e.target.value })}
                />
                <div className="grid grid-cols-2 gap-3">
                  <InputField
                    label="RAG Top-K (1–20)"
                    type="number"
                    min={1}
                    max={20}
                    inputClassName="font-mono text-xs tabular-nums"
                    value={settings.ragTopK ?? 5}
                    onChange={(e) => setSettings({ ...settings, ragTopK: Number(e.target.value) })}
                  />
                  <InputField
                    label="Min Score (0–1)"
                    type="number"
                    min={0}
                    max={1}
                    step="0.05"
                    inputClassName="font-mono text-xs tabular-nums"
                    value={settings.ragMinScore ?? 0.55}
                    onChange={(e) => setSettings({ ...settings, ragMinScore: Number(e.target.value) })}
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <InputField
                    label="Chunk Size (chars)"
                    type="number"
                    min={200}
                    max={2000}
                    inputClassName="font-mono text-xs tabular-nums"
                    value={settings.ragChunkSize ?? 600}
                    onChange={(e) => setSettings({ ...settings, ragChunkSize: Number(e.target.value) })}
                  />
                  <InputField
                    label="Chunk Overlap"
                    type="number"
                    min={20}
                    max={500}
                    inputClassName="font-mono text-xs tabular-nums"
                    value={settings.ragChunkOverlap ?? 100}
                    onChange={(e) => setSettings({ ...settings, ragChunkOverlap: Number(e.target.value) })}
                  />
                </div>
                <Button type="submit" variant="primary" className="w-full sm:w-auto">
                  Save AI &amp; RAG Configuration
                </Button>
              </form>
            )}
          </Card>

          {atlasIndexDef && (
            <Card>
              <CardHeader
                title="MongoDB Atlas Vector Search Index"
                action={
                  <Button
                    variant="outline"
                    size="xs"
                    icon={Copy}
                    onClick={() => {
                      navigator.clipboard?.writeText(JSON.stringify(atlasIndexDef, null, 2));
                      showToast('Atlas index definition copied.', 'success');
                    }}
                  >
                    Copy JSON
                  </Button>
                }
                className="mb-3"
              />
              <pre className="text-[11px] font-mono bg-[#0D1322] text-slate-100 p-3.5 rounded-xl overflow-x-auto max-h-56">
                {JSON.stringify(atlasIndexDef, null, 2)}
              </pre>
            </Card>
          )}
        </div>

        <div className="lg:col-span-7 space-y-6">
          <InstitutionalTemplateManager />

          <DataTable
            columns={interactionColumns}
            rows={interactions}
            searchable
            searchPlaceholder="Filter AI interactions by feature, model, or user..."
            searchKeys={['feature', 'model', 'status', (r) => r.userId?.email]}
            emptyTitle="No AI interactions recorded"
            emptyDescription="Model calls from Question Generation, Viva, RAG, and Coding Coach appear here."
          />
        </div>
      </div>
        </>
      )}
    </AdminLayout>
  );
}

export function AuditLogsPage() {
  const { showToast } = useToast();
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api
      .get('/admin/audit-logs')
      .then((res) => setLogs(res.data.logs || []))
      .catch((err) => showToast(getErrorMessage(err), 'error'))
      .finally(() => setLoading(false));
  }, [showToast]);

  const columns = [
    {
      key: 'createdAt',
      header: 'Timestamp',
      render: (log) => (
        <span className="font-mono text-xs text-[var(--nexus-text-secondary)] whitespace-nowrap tabular-nums">
          {new Date(log.createdAt).toLocaleString()}
        </span>
      )
    },
    {
      key: 'actor',
      header: 'Actor',
      render: (log) => (
        <div className="text-xs">
          <span className="font-semibold text-[var(--nexus-text)]">{log.actorId?.name || 'System'}</span>
          <span className="ml-1.5 text-[var(--nexus-text-muted)]">({log.actorRole})</span>
        </div>
      )
    },
    {
      key: 'action',
      header: 'Action',
      render: (log) => (
        <span className="font-mono text-xs font-semibold text-[var(--nexus-primary)]">{log.action}</span>
      )
    },
    {
      key: 'entityType',
      header: 'Entity',
      render: (log) => <StatusIndicator label={log.entityType} tone="neutral" />
    },
    {
      key: 'metadata',
      header: 'Details',
      render: (log) => (
        <span className="block font-mono text-[11px] text-[var(--nexus-text-secondary)] max-w-xs truncate">
          {JSON.stringify(log.metadata || {})}
        </span>
      )
    }
  ];

  return (
    <AdminLayout
      title="Security & Governance Audit Logs"
      subtitle="Immutable chronological trail of authentication, RBAC, examination, and review actions"
    >
      <DataTable
        columns={columns}
        rows={logs}
        loading={loading}
        pageSize={15}
        searchable
        searchPlaceholder="Filter audit logs by actor, action, or entity..."
        searchKeys={['action', 'entityType', 'actorRole', (l) => l.actorId?.name]}
        emptyTitle="No audit logs recorded"
        emptyDescription="Governance events appear here automatically as platform operations occur."
      />
    </AdminLayout>
  );
}

export function SystemSettingsPage() {
  const { showToast } = useToast();
  const [settings, setSettings] = useState(null);
  const [permittedInput, setPermittedInput] = useState('');
  const [prohibitedInput, setProhibitedInput] = useState('mobile_phone, tablet, laptop, smartwatch');

  useEffect(() => {
    api
      .get('/admin/settings')
      .then((res) => {
        const s = res.data.settings;
        setSettings(s);
        setPermittedInput((s?.defaultPermittedObjects || []).join(', '));
        setProhibitedInput(
          (s?.defaultProhibitedObjects?.length
            ? s.defaultProhibitedObjects
            : ['mobile_phone', 'tablet', 'laptop', 'smartwatch']
          ).join(', ')
        );
      })
      .catch((err) => showToast(getErrorMessage(err), 'error'));
  }, [showToast]);

  const handleSave = async (e) => {
    e.preventDefault();
    try {
      const res = await api.patch('/admin/settings', {
        institutionName: settings.institutionName,
        tagline: settings.tagline,
        defaultRiskThreshold: Number(settings.defaultRiskThreshold),
        defaultWarningThreshold: Number(settings.defaultWarningThreshold ?? 3),
        autoTerminateOnFocusLossDefault: Boolean(settings.autoTerminateOnFocusLossDefault),
        requireHumanReviewBeforeAction: settings.requireHumanReviewBeforeAction !== false,
        cameraRequiredDefault: Boolean(settings.cameraRequiredDefault),
        defaultMaterialPreset: settings.defaultMaterialPreset || 'STRICT_CLOSED_BOOK',
        defaultPermittedObjects: permittedInput,
        defaultProhibitedObjects: prohibitedInput,
        defaultCooldownMs: Number(settings.defaultCooldownMs ?? 12000),
        defaultMinPersistenceSec: Number(settings.defaultMinPersistenceSec ?? 5),
        evidenceRetentionDays: Number(settings.evidenceRetentionDays ?? 30),
        liveVivaEnabled: settings.liveVivaEnabled !== false,
        aiLedVivaEnabled: Boolean(settings.aiLedVivaEnabled),
        vivaRecordingAuthorized: Boolean(settings.vivaRecordingAuthorized),
        vivaRecordingRetentionDays: Number(settings.vivaRecordingRetentionDays ?? 30),
        defaultRiskThresholds: {
          medium: Number(settings.defaultRiskThresholds?.medium ?? 25),
          high: Number(settings.defaultRiskThresholds?.high ?? 50),
          critical: Number(settings.defaultRiskThresholds?.critical ?? 75)
        }
      });
      const updated = res.data.settings;
      setSettings(updated);
      setPermittedInput((updated?.defaultPermittedObjects || []).join(', '));
      setProhibitedInput((updated?.defaultProhibitedObjects || []).join(', '));
      showToast('System settings and proctoring policies updated.', 'success');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  return (
    <AdminLayout
      title="System Settings & Proctoring Policies"
      subtitle="Institutional branding, examination security defaults, object rules, risk thresholds, and evidence retention"
    >
      <Card padding="lg" className="max-w-4xl">
        {settings ? (
          <form onSubmit={handleSave} className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <InputField
                label="Institution Name"
                value={settings.institutionName || ''}
                onChange={(e) => setSettings({ ...settings, institutionName: e.target.value })}
              />
              <InputField
                label="Platform Tagline"
                value={settings.tagline || ''}
                onChange={(e) => setSettings({ ...settings, tagline: e.target.value })}
              />
            </div>

            <div className="pt-5 border-t border-[var(--nexus-divider)] space-y-4">
              <CardHeader
                title="Examination Material & Object Policies"
                subtitle="Configure institution-wide default presets and permitted/prohibited desk objects for AI vision monitoring."
              />
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <SelectField
                  label="Default Material Preset"
                  value={settings.defaultMaterialPreset || 'STRICT_CLOSED_BOOK'}
                  onChange={(e) => setSettings({ ...settings, defaultMaterialPreset: e.target.value })}
                >
                  <option value="STRICT_CLOSED_BOOK">Strict Closed Book</option>
                  <option value="CALCULATOR_ALLOWED">Calculator Allowed</option>
                  <option value="OPEN_BOOK">Open Book</option>
                  <option value="PROGRAMMING_LAB">Programming Lab</option>
                  <option value="CUSTOM">Custom</option>
                </SelectField>
                <InputField
                  label="Default Permitted Objects"
                  inputClassName="font-mono text-xs"
                  value={permittedInput}
                  placeholder="calculator, notebook, water_bottle"
                  onChange={(e) => setPermittedInput(e.target.value)}
                />
                <InputField
                  label="Default Prohibited Objects"
                  inputClassName="font-mono text-xs"
                  value={prohibitedInput}
                  placeholder="mobile_phone, tablet, laptop, smartwatch"
                  onChange={(e) => setProhibitedInput(e.target.value)}
                />
              </div>
            </div>

            <div className="pt-5 border-t border-[var(--nexus-divider)] space-y-4">
              <CardHeader
                title="Risk Thresholds, Temporal Sensitivity & Retention"
                subtitle="Advisory thresholds govern faculty review escalation — AI scores never automatically accuse or punish candidates."
              />
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <InputField
                  label="Medium Risk Band"
                  type="number"
                  min={5}
                  max={90}
                  inputClassName="font-mono tabular-nums"
                  value={settings.defaultRiskThresholds?.medium ?? 25}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      defaultRiskThresholds: {
                        ...(settings.defaultRiskThresholds || { medium: 25, high: 50, critical: 75 }),
                        medium: Number(e.target.value)
                      }
                    })
                  }
                />
                <InputField
                  label="High Risk Band"
                  type="number"
                  min={10}
                  max={95}
                  inputClassName="font-mono tabular-nums"
                  value={settings.defaultRiskThresholds?.high ?? 50}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      defaultRiskThresholds: {
                        ...(settings.defaultRiskThresholds || { medium: 25, high: 50, critical: 75 }),
                        high: Number(e.target.value)
                      }
                    })
                  }
                />
                <InputField
                  label="Critical Risk Band"
                  type="number"
                  min={20}
                  max={100}
                  inputClassName="font-mono tabular-nums"
                  value={settings.defaultRiskThresholds?.critical ?? 75}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      defaultRiskThresholds: {
                        ...(settings.defaultRiskThresholds || { medium: 25, high: 50, critical: 75 }),
                        critical: Number(e.target.value)
                      }
                    })
                  }
                />
                <InputField
                  label="Flag Review Threshold"
                  type="number"
                  min={10}
                  max={100}
                  inputClassName="font-mono tabular-nums"
                  value={settings.defaultRiskThreshold ?? 50}
                  onChange={(e) => setSettings({ ...settings, defaultRiskThreshold: Number(e.target.value) })}
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <InputField
                  label="Warning Threshold (1–50)"
                  type="number"
                  min={1}
                  max={50}
                  inputClassName="font-mono tabular-nums"
                  value={settings.defaultWarningThreshold ?? 3}
                  onChange={(e) => setSettings({ ...settings, defaultWarningThreshold: Number(e.target.value) })}
                />
                <InputField
                  label="Event Cooldown (ms)"
                  type="number"
                  min={2000}
                  max={120000}
                  step={1000}
                  inputClassName="font-mono tabular-nums"
                  value={settings.defaultCooldownMs ?? 12000}
                  onChange={(e) => setSettings({ ...settings, defaultCooldownMs: Number(e.target.value) })}
                />
                <InputField
                  label="Min Persistence (sec)"
                  type="number"
                  min={1}
                  max={60}
                  inputClassName="font-mono tabular-nums"
                  value={settings.defaultMinPersistenceSec ?? 5}
                  onChange={(e) => setSettings({ ...settings, defaultMinPersistenceSec: Number(e.target.value) })}
                />
                <InputField
                  label="Evidence Retention (days)"
                  type="number"
                  min={1}
                  max={365}
                  inputClassName="font-mono tabular-nums"
                  value={settings.evidenceRetentionDays ?? 30}
                  onChange={(e) => setSettings({ ...settings, evidenceRetentionDays: Number(e.target.value) })}
                />
              </div>
            </div>

            <div className="pt-5 border-t border-[var(--nexus-divider)] space-y-2.5">
              <label className="flex items-center gap-2.5 text-sm text-[var(--nexus-text-strong)] cursor-pointer">
                <input
                  type="checkbox"
                  className="accent-[var(--nexus-primary)]"
                  checked={Boolean(settings.cameraRequiredDefault)}
                  onChange={(e) => setSettings({ ...settings, cameraRequiredDefault: e.target.checked })}
                />
                Require camera consent by default for new examinations
              </label>
              <label className="flex items-center gap-2.5 text-sm text-[var(--nexus-text-strong)] cursor-pointer">
                <input
                  type="checkbox"
                  className="accent-[var(--nexus-primary)]"
                  checked={settings.requireHumanReviewBeforeAction !== false}
                  onChange={(e) =>
                    setSettings({ ...settings, requireHumanReviewBeforeAction: e.target.checked })
                  }
                />
                Require authorized human faculty review before any integrity action
              </label>
              <label className="flex items-center gap-2.5 text-sm text-[var(--nexus-text-strong)] cursor-pointer">
                <input
                  type="checkbox"
                  className="accent-[var(--nexus-primary)]"
                  checked={Boolean(settings.autoTerminateOnFocusLossDefault)}
                  onChange={(e) =>
                    setSettings({ ...settings, autoTerminateOnFocusLossDefault: e.target.checked })
                  }
                />
                Auto-terminate on repeated focus losses (disabled by default; warn &amp; review recommended)
              </label>
            </div>

            <div className="pt-5 border-t border-[var(--nexus-divider)] space-y-3">
              <CardHeader
                title="Two-Way Live Video Viva Governance"
                subtitle="Control institutional authorization for real-time video viva rooms, AI-led mode, and consented recordings."
              />
              <div className="space-y-2.5">
                <label className="flex items-center gap-2.5 text-sm text-[var(--nexus-text-strong)] cursor-pointer">
                  <input
                    type="checkbox"
                    className="accent-[var(--nexus-primary)]"
                    checked={settings.liveVivaEnabled !== false}
                    onChange={(e) => setSettings({ ...settings, liveVivaEnabled: e.target.checked })}
                  />
                  Enable Two-Way Live Video Viva Examination Rooms
                </label>
                <label className="flex items-center gap-2.5 text-sm text-[var(--nexus-text-strong)] cursor-pointer">
                  <input
                    type="checkbox"
                    className="accent-[var(--nexus-primary)]"
                    checked={Boolean(settings.aiLedVivaEnabled)}
                    onChange={(e) => setSettings({ ...settings, aiLedVivaEnabled: e.target.checked })}
                  />
                  Allow AI-Led Viva Mode (disabled by default; Faculty-led &amp; AI-assisted always recommended)
                </label>
                <label className="flex items-center gap-2.5 text-sm text-[var(--nexus-text-strong)] cursor-pointer">
                  <input
                    type="checkbox"
                    className="accent-[var(--nexus-primary)]"
                    checked={Boolean(settings.vivaRecordingAuthorized)}
                    onChange={(e) => setSettings({ ...settings, vivaRecordingAuthorized: e.target.checked })}
                  />
                  Authorize consented Live Viva session recording (still requires explicit Faculty &amp; Student consent)
                </label>
              </div>
              <div className="max-w-xs">
                <InputField
                  label="Viva Recording Retention (days)"
                  type="number"
                  min={1}
                  max={365}
                  inputClassName="font-mono tabular-nums"
                  value={settings.vivaRecordingRetentionDays ?? 30}
                  onChange={(e) =>
                    setSettings({ ...settings, vivaRecordingRetentionDays: Number(e.target.value) })
                  }
                />
              </div>
            </div>

            <Button type="submit" variant="primary" size="lg">
              Save System Settings &amp; Policies
            </Button>
          </form>
        ) : (
          <p className="text-sm text-[var(--nexus-text-secondary)]">Loading settings...</p>
        )}
      </Card>
    </AdminLayout>
  );
}
