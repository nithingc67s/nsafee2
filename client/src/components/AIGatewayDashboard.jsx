import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  DollarSign,
  Layers,
  RefreshCw,
  RotateCcw,
  Save,
  Server,
  ShieldCheck,
  Sparkles,
  Trash2,
  Zap
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts';
import {
  Button,
  Card,
  CardHeader,
  DataTable,
  InputField,
  KPICard,
  SelectField,
  StatusIndicator
} from './ui/index.jsx';
import { api, getErrorMessage } from '../services/api.js';
import { useToast } from '../context/ToastContext.jsx';

const PROVIDER_META = {
  gemini: { label: 'Google Gemini', accent: '#4F46E5', badge: 'Primary Cloud' },
  groq: { label: 'Groq LPU Inference', accent: '#0D9488', badge: 'Fast Fallback' },
  ollama: { label: 'Ollama Self-Hosted', accent: '#8B5CF6', badge: 'Local Private' }
};

const FEATURE_LABELS = {
  QUESTION_GENERATION: 'Question Bank MCQ Generator',
  QUESTION_PAPER_GENERATION: 'AI Question Paper Generator',
  RAG_CHAT: 'Academic Chatbot & RAG Assistant',
  VIVA_QUESTION: 'AI Viva Questioning',
  VIVA_EVALUATION: 'AI Viva Evaluation',
  VIVA_TRANSCRIPTION: 'Viva Speech Transcription',
  DESCRIPTIVE_EVALUATION: 'Descriptive Answer Advisory Grading',
  CODING_COACH: 'Coding Arena AI Coach',
  EMBEDDING: 'Document & Query Embeddings'
};

function formatCompact(num) {
  const n = Number(num || 0);
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n));
}

function formatUsd(val) {
  const n = Number(val || 0);
  if (n === 0) return '$0.0000';
  if (n < 0.01) return `$${n.toFixed(5)}`;
  return `$${n.toFixed(4)}`;
}

export function AIGatewayDashboard() {
  const { showToast } = useToast();
  const [windowDays, setWindowDays] = useState(30);
  const [trendMode, setTrendMode] = useState('daily');
  const [analytics, setAnalytics] = useState(null);
  const [status, setStatus] = useState(null);
  const [config, setConfig] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [flushing, setFlushing] = useState(false);

  const loadGatewayData = useCallback(async () => {
    setLoading(true);
    try {
      const [aRes, cRes] = await Promise.all([
        api.get(`/ai/gateway/analytics?windowDays=${windowDays}`),
        api.get('/ai/gateway/config')
      ]);
      setAnalytics(aRes.data.analytics || null);
      setStatus(aRes.data.status || cRes.data.status || null);
      setConfig(cRes.data.config || null);
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast, windowDays]);

  useEffect(() => {
    loadGatewayData();
  }, [loadGatewayData]);

  const handleSaveConfig = async (e) => {
    e.preventDefault();
    if (!config) return;
    setSaving(true);
    try {
      const payload = {
        defaultProvider: config.defaultProvider,
        fallbackEnabled: Boolean(config.fallbackEnabled),
        providers: {
          gemini: {
            enabled: Boolean(config.providers?.gemini?.enabled),
            priority: Number(config.providers?.gemini?.priority || 1),
            model: config.providers?.gemini?.model || 'gemini-4-hydrogen',
            embeddingModel: config.providers?.gemini?.embeddingModel || 'gemini-embedding-2',
            rpmLimit: Number(config.providers?.gemini?.rpmLimit || 30),
            tpmLimit: Number(config.providers?.gemini?.tpmLimit || 250000),
            dailyRequestLimit: Number(config.providers?.gemini?.dailyRequestLimit ?? 0),
            dailyTokenLimit: Number(config.providers?.gemini?.dailyTokenLimit ?? 0)
          },
          groq: {
            enabled: Boolean(config.providers?.groq?.enabled),
            priority: Number(config.providers?.groq?.priority || 2),
            model: config.providers?.groq?.model || 'llama-3.3-70b-versatile',
            rpmLimit: Number(config.providers?.groq?.rpmLimit || 30),
            tpmLimit: Number(config.providers?.groq?.tpmLimit || 120000),
            dailyRequestLimit: Number(config.providers?.groq?.dailyRequestLimit ?? 1000),
            dailyTokenLimit: Number(config.providers?.groq?.dailyTokenLimit ?? 2000000)
          },
          ollama: {
            enabled: Boolean(config.providers?.ollama?.enabled),
            priority: Number(config.providers?.ollama?.priority || 3),
            model: config.providers?.ollama?.model || 'llama3.1:8b',
            embeddingModel: config.providers?.ollama?.embeddingModel || 'nomic-embed-text',
            rpmLimit: Number(config.providers?.ollama?.rpmLimit || 60),
            tpmLimit: Number(config.providers?.ollama?.tpmLimit || 500000),
            dailyRequestLimit: Number(config.providers?.ollama?.dailyRequestLimit ?? 100000),
            dailyTokenLimit: Number(config.providers?.ollama?.dailyTokenLimit ?? 50000000)
          }
        },
        cache: {
          exactCacheEnabled: Boolean(config.cache?.exactCacheEnabled),
          semanticCacheEnabled: Boolean(config.cache?.semanticCacheEnabled),
          ttlSeconds: Number(config.cache?.ttlSeconds || 3600),
          semanticThreshold: Number(config.cache?.semanticThreshold || 0.9)
        },
        queue: {
          maxConcurrentRequests: Number(config.queue?.maxConcurrentRequests || 8),
          requestTimeoutMs: Number(config.queue?.requestTimeoutMs || 45000),
          maxRetries: Number(config.queue?.maxRetries ?? 2)
        },
        budgets: {
          perUserDailyTokenLimit: Number(config.budgets?.perUserDailyTokenLimit || 250000),
          institutionDailyTokenLimit: Number(config.budgets?.institutionDailyTokenLimit || 5000000),
          maxInputTokensPerRequest: Number(config.budgets?.maxInputTokensPerRequest || 24000),
          maxOutputTokensPerRequest: Number(config.budgets?.maxOutputTokensPerRequest || 4096)
        },
        featureFlags: config.featureFlags || {}
      };

      const res = await api.patch('/ai/gateway/config', payload);
      setConfig(res.data.config);
      setStatus(res.data.status);
      showToast('AI Gateway routing, cache, rate-limit, and budget policies saved.', 'success');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleFlushCache = async () => {
    setFlushing(true);
    try {
      const res = await api.post('/ai/gateway/cache/invalidate', {});
      showToast(
        `AI cache cleared (Memory: ${res.data.memoryRemoved}, Redis: ${res.data.redisRemoved}, DB: ${res.data.dbRemoved}).`,
        'success'
      );
      loadGatewayData();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setFlushing(false);
    }
  };

  const handleResetCircuit = async (provider) => {
    try {
      const res = await api.post('/ai/gateway/circuit/reset', { provider });
      setStatus(res.data.status);
      showToast(`Circuit breaker & cooldown reset for ${provider.toUpperCase()}.`, 'success');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const updateProviderField = (providerKey, field, value) => {
    setConfig((prev) => ({
      ...prev,
      providers: {
        ...prev.providers,
        [providerKey]: {
          ...prev.providers?.[providerKey],
          [field]: value
        }
      }
    }));
  };

  const totals = analytics?.totals || {};
  const queueStats = analytics?.queue || status?.queue || {};
  const providers = status?.providers || [];
  const trendData = trendMode === 'monthly' ? analytics?.monthlyTrend || [] : analytics?.dailyTrend || [];
  const trendXKey = trendMode === 'monthly' ? 'month' : 'date';

  const featureColumns = [
    {
      key: 'feature',
      header: 'NSAFEE AI Feature',
      render: (row) => (
        <div>
          <p className="text-xs font-semibold text-[var(--nexus-text)]">
            {FEATURE_LABELS[row.feature] || row.feature}
          </p>
          <p className="font-mono text-[11px] text-[var(--nexus-text-muted)]">{row.feature}</p>
        </div>
      )
    },
    {
      key: 'requests',
      header: 'Requests',
      align: 'right',
      render: (row) => <span className="font-mono text-xs font-semibold tabular-nums">{row.requests}</span>
    },
    {
      key: 'cacheHits',
      header: 'Cache Hits',
      align: 'right',
      render: (row) => (
        <span className="font-mono text-xs text-[var(--nexus-teal)] font-semibold tabular-nums">
          {row.cacheHits}
        </span>
      )
    },
    {
      key: 'totalTokens',
      header: 'Tokens',
      align: 'right',
      render: (row) => <span className="font-mono text-xs tabular-nums">{formatCompact(row.totalTokens)}</span>
    },
    {
      key: 'estimatedCostUsd',
      header: 'Est. Cost',
      align: 'right',
      render: (row) => <span className="font-mono text-xs tabular-nums">{formatUsd(row.estimatedCostUsd)}</span>
    },
    {
      key: 'avgDurationMs',
      header: 'Avg Latency',
      align: 'right',
      render: (row) => <span className="font-mono text-xs tabular-nums">{row.avgDurationMs}ms</span>
    }
  ];

  const userColumns = [
    {
      key: 'name',
      header: 'User',
      render: (row) => (
        <div>
          <p className="text-xs font-semibold text-[var(--nexus-text)]">{row.name}</p>
          <p className="text-[11px] text-[var(--nexus-text-muted)]">{row.email || row.userRole}</p>
        </div>
      )
    },
    {
      key: 'userRole',
      header: 'Role',
      render: (row) => <StatusIndicator label={row.userRole} tone={row.userRole === 'FACULTY' ? 'primary' : 'neutral'} />
    },
    {
      key: 'requests',
      header: 'Requests',
      align: 'right',
      render: (row) => <span className="font-mono text-xs tabular-nums">{row.requests}</span>
    },
    {
      key: 'cacheHits',
      header: 'Cache Hits',
      align: 'right',
      render: (row) => <span className="font-mono text-xs text-[var(--nexus-teal)] tabular-nums">{row.cacheHits}</span>
    },
    {
      key: 'totalTokens',
      header: 'Tokens',
      align: 'right',
      render: (row) => <span className="font-mono text-xs font-semibold tabular-nums">{formatCompact(row.totalTokens)}</span>
    },
    {
      key: 'estimatedCostUsd',
      header: 'Est. Cost',
      align: 'right',
      render: (row) => <span className="font-mono text-xs tabular-nums">{formatUsd(row.estimatedCostUsd)}</span>
    }
  ];

  const institutionColumns = [
    {
      key: 'institutionId',
      header: 'Institution Scope',
      render: (row) => <span className="font-mono text-xs font-semibold text-[var(--nexus-text)]">{row.institutionId}</span>
    },
    {
      key: 'requests',
      header: 'Requests',
      align: 'right',
      render: (row) => <span className="font-mono text-xs tabular-nums">{row.requests}</span>
    },
    {
      key: 'totalTokens',
      header: 'Tokens Used',
      align: 'right',
      render: (row) => <span className="font-mono text-xs tabular-nums">{formatCompact(row.totalTokens)}</span>
    },
    {
      key: 'savedTokens',
      header: 'Tokens Saved',
      align: 'right',
      render: (row) => (
        <span className="font-mono text-xs font-semibold text-[var(--nexus-teal)] tabular-nums">
          {formatCompact(row.savedTokens)}
        </span>
      )
    },
    {
      key: 'estimatedCostUsd',
      header: 'Est. Spend',
      align: 'right',
      render: (row) => <span className="font-mono text-xs tabular-nums">{formatUsd(row.estimatedCostUsd)}</span>
    }
  ];

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-[var(--nexus-card)] border border-[var(--nexus-border)] rounded-2xl px-4 py-3 shadow-xs">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center border border-indigo-100">
            <Sparkles className="w-4.5 h-4.5" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-[var(--nexus-text)]">
              NSAFEE Intelligent AI Gateway Control Center
            </h2>
            <p className="text-xs text-[var(--nexus-text-secondary)]">
              Multi-provider routing (Gemini → Groq → Ollama), exact &amp; semantic caching, queue backpressure, and token cost governance
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Analytics Timeframe"
            value={windowDays}
            onChange={(e) => setWindowDays(Number(e.target.value))}
            className="text-xs font-medium bg-[var(--nexus-bg)] border border-[var(--nexus-border)] rounded-lg px-2.5 py-1.5 text-[var(--nexus-text)]"
          >
            <option value={1}>Last 24 Hours</option>
            <option value={7}>Last 7 Days</option>
            <option value={30}>Last 30 Days</option>
            <option value={90}>Last 90 Days</option>
          </select>
          <Button variant="outline" size="xs" icon={RefreshCw} onClick={loadGatewayData} disabled={loading}>
            Refresh
          </Button>
          <Button variant="outline" size="xs" icon={Trash2} onClick={handleFlushCache} disabled={flushing}>
            Flush AI Cache
          </Button>
        </div>
      </div>

      {/* Top KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
        <KPICard
          label="Total AI Requests"
          value={formatCompact(totals.totalRequests)}
          helper={`${totals.fallbackCount || 0} fallback switches`}
          icon={Activity}
          tone="primary"
        />
        <KPICard
          label="Tokens Consumed"
          value={formatCompact(totals.totalTokens)}
          helper={`In ${formatCompact(totals.totalInputTokens)} · Out ${formatCompact(totals.totalOutputTokens)}`}
          icon={Cpu}
          tone="cyan"
        />
        <KPICard
          label="Est. Expenditure"
          value={formatUsd(totals.estimatedCostUsd)}
          helper={`Saved ${formatUsd(totals.savedCostUsd)} (${formatCompact(totals.savedTokens)} tok)`}
          icon={DollarSign}
          tone="success"
        />
        <KPICard
          label="Cache Hit Rate"
          value={`${totals.cacheHitRate ?? 0}%`}
          helper={`Exact ${totals.exactHitCount || 0} · Sem ${totals.semanticHitCount || 0} · Coal ${totals.coalescedCount || 0}`}
          icon={Zap}
          tone="success"
        />
        <KPICard
          label="429 & Failure Rate"
          value={`${totals.rateLimit429Count || 0} (429s)`}
          helper={`Failure rate: ${totals.failureRate ?? 0}% (${totals.failureCount || 0})`}
          icon={AlertTriangle}
          tone={(totals.rateLimit429Count || 0) > 0 || (totals.failureRate || 0) > 5 ? 'warning' : 'neutral'}
        />
        <KPICard
          label="Avg Latency & Queue"
          value={`${totals.avgDurationMs || 0}ms`}
          helper={`Queue: ${queueStats.queueLength || 0} active · ${queueStats.mode === 'BULLMQ_REDIS' ? 'BullMQ+Redis' : 'In-Process'}`}
          icon={Layers}
          tone="primary"
        />
      </div>

      {/* Provider Health & Circuit Breakers */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {providers.map((prov) => {
          const meta = PROVIDER_META[prov.name] || { label: prov.displayName, accent: '#4F46E5', badge: 'Custom' };
          const provUsage = (analytics?.byProvider || []).find((p) => p.provider === prov.name);
          const statusTone =
            prov.status === 'HEALTHY'
              ? 'success'
              : prov.status === 'UNCONFIGURED' || prov.status === 'DISABLED'
                ? 'neutral'
                : 'danger';

          return (
            <Card key={prov.name} className="relative overflow-hidden">
              <div
                className="absolute top-0 left-0 right-0 h-1"
                style={{ backgroundColor: meta.accent }}
              />
              <div className="flex items-start justify-between gap-2 mb-3 pt-1">
                <div>
                  <div className="flex items-center gap-2">
                    <Server className="w-4 h-4 text-[var(--nexus-text-secondary)]" />
                    <h3 className="text-sm font-semibold text-[var(--nexus-text)]">{meta.label}</h3>
                  </div>
                  <p className="text-[11px] font-mono text-[var(--nexus-text-muted)] mt-0.5">
                    Priority #{prov.priority} · {prov.model || 'Not set'}
                  </p>
                </div>
                <StatusIndicator label={prov.status} tone={statusTone} />
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-xs bg-[var(--nexus-bg)] rounded-xl p-3 border border-[var(--nexus-border)] mb-3">
                <div>
                  <span className="text-[11px] text-[var(--nexus-text-muted)] block">Requests</span>
                  <span className="font-mono font-semibold text-[var(--nexus-text)] tabular-nums">
                    {provUsage?.requests || 0}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-[var(--nexus-text-muted)] block">Est. Spend</span>
                  <span className="font-mono font-semibold text-[var(--nexus-text)] tabular-nums">
                    {formatUsd(provUsage?.estimatedCostUsd || 0)}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-[var(--nexus-text-muted)] block">Daily Quota</span>
                  <span className="font-mono text-[11px] font-semibold text-[var(--nexus-text)] tabular-nums">
                    {Number(prov.limits?.dailyRequestLimit ?? 0) === 0
                      ? 'Unlimited'
                      : `${formatCompact(prov.limits?.dailyRequestLimit)} req/day`}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-[var(--nexus-text-muted)] block">Limits (RPM / TPM)</span>
                  <span className="font-mono text-[11px] text-[var(--nexus-text-secondary)] tabular-nums">
                    {prov.limits?.rpmLimit} / {formatCompact(prov.limits?.tpmLimit)} · {prov.circuit?.status || 'CLOSED'}
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-between text-[11px] text-[var(--nexus-text-secondary)]">
                <span className="flex items-center gap-1">
                  {prov.configured ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-[var(--nexus-teal)]" />
                  ) : (
                    <ShieldCheck className="w-3.5 h-3.5 text-[var(--nexus-text-muted)]" />
                  )}
                  {prov.configured ? 'Server env configured' : 'Env credentials not set'}
                </span>
                <Button
                  variant="ghost"
                  size="xs"
                  icon={RotateCcw}
                  onClick={() => handleResetCircuit(prov.name)}
                >
                  Reset Circuit
                </Button>
              </div>
            </Card>
          );
        })}
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-7">
          <CardHeader
            title="AI Request Volume & Cache Efficiency Trend"
            subtitle="Requests vs cache hits across the selected reporting window"
            action={
              <div className="flex items-center gap-1 bg-[var(--nexus-bg)] p-1 rounded-lg border border-[var(--nexus-border)]">
                <button
                  type="button"
                  onClick={() => setTrendMode('daily')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition ${
                    trendMode === 'daily'
                      ? 'bg-white text-[var(--nexus-primary)] shadow-xs'
                      : 'text-[var(--nexus-text-secondary)]'
                  }`}
                >
                  Daily
                </button>
                <button
                  type="button"
                  onClick={() => setTrendMode('monthly')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition ${
                    trendMode === 'monthly'
                      ? 'bg-white text-[var(--nexus-primary)] shadow-xs'
                      : 'text-[var(--nexus-text-secondary)]'
                  }`}
                >
                  Monthly
                </button>
              </div>
            }
            className="mb-4"
          />
          {trendData.length > 0 ? (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={trendData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="reqGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#4F46E5" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#4F46E5" stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="hitGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#0D9488" stopOpacity={0.3} />
                      <stop offset="95%" stopColor="#0D9488" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey={trendXKey} tick={{ fontSize: 11, fill: '#64748B' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748B' }} />
                  <Tooltip />
                  <Area
                    type="monotone"
                    dataKey="requests"
                    name="Total Requests"
                    stroke="#4F46E5"
                    strokeWidth={2}
                    fill="url(#reqGrad)"
                  />
                  {trendMode === 'daily' && (
                    <Area
                      type="monotone"
                      dataKey="cacheHits"
                      name="Cache Hits"
                      stroke="#0D9488"
                      strokeWidth={2}
                      fill="url(#hitGrad)"
                    />
                  )}
                </AreaChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-56 flex items-center justify-center text-xs text-[var(--nexus-text-muted)] bg-[var(--nexus-bg)] rounded-xl border border-dashed border-[var(--nexus-border)]">
              No AI gateway traffic recorded yet in this time window.
            </div>
          )}
        </Card>

        <Card className="lg:col-span-5">
          <CardHeader
            title="Provider Distribution"
            subtitle="Requests routed to Gemini, Groq, Ollama, and cache"
            className="mb-4"
          />
          {(analytics?.byProvider || []).length > 0 ? (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={analytics.byProvider} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="provider" tick={{ fontSize: 11, fill: '#64748B' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748B' }} />
                  <Tooltip />
                  <Bar dataKey="requests" name="Requests" fill="#4F46E5" radius={[6, 6, 0, 0]} />
                  <Bar dataKey="failures" name="Failures" fill="#F97373" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-56 flex items-center justify-center text-xs text-[var(--nexus-text-muted)] bg-[var(--nexus-bg)] rounded-xl border border-dashed border-[var(--nexus-border)]">
              Provider usage chart populates automatically after AI requests execute.
            </div>
          )}
        </Card>
      </div>

      {/* Admin Gateway Routing, Cache & Budget Configuration */}
      {config && (
        <Card>
          <CardHeader
            title="AI Gateway Routing, Caching, Rate Limits & Budgets"
            subtitle="Configure provider priorities, fallback behavior, cache TTL, semantic threshold, and daily token limits. API keys are strictly managed via server environment variables."
            className="mb-5"
          />
          <form onSubmit={handleSaveConfig} className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <SelectField
                label="Default Primary Provider"
                value={config.defaultProvider || 'gemini'}
                onChange={(e) => setConfig({ ...config, defaultProvider: e.target.value })}
              >
                <option value="gemini">Google Gemini (Primary)</option>
                <option value="groq">Groq (Fast Open-Weight)</option>
                <option value="ollama">Ollama (Self-Hosted Local)</option>
              </SelectField>
              <div className="flex items-end pb-2">
                <label className="flex items-center gap-2.5 text-sm font-medium text-[var(--nexus-text)] cursor-pointer">
                  <input
                    type="checkbox"
                    className="accent-[var(--nexus-primary)]"
                    checked={Boolean(config.fallbackEnabled)}
                    onChange={(e) => setConfig({ ...config, fallbackEnabled: e.target.checked })}
                  />
                  Enable Automatic Multi-Provider Fallback
                </label>
              </div>
              <div className="flex items-end pb-2">
                <div className="text-xs text-[var(--nexus-text-secondary)] bg-[var(--nexus-bg)] border border-[var(--nexus-border)] rounded-xl px-3 py-2 w-full">
                  Redis Cache/Queue:{' '}
                  <strong className="text-[var(--nexus-text)]">
                    {status?.redis?.status || 'NOT_CONFIGURED'}
                  </strong>
                </div>
              </div>
            </div>

            {/* Per-Provider Settings */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {['gemini', 'groq', 'ollama'].map((pKey) => {
                const p = config.providers?.[pKey] || {};
                const meta = PROVIDER_META[pKey];
                return (
                  <div
                    key={pKey}
                    className="p-4 rounded-xl bg-[var(--nexus-bg)] border border-[var(--nexus-border)] space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold uppercase tracking-wider text-[var(--nexus-text)]">
                        {meta.label}
                      </span>
                      <label className="flex items-center gap-1.5 text-xs font-medium cursor-pointer">
                        <input
                          type="checkbox"
                          className="accent-[var(--nexus-primary)]"
                          checked={Boolean(p.enabled)}
                          onChange={(e) => updateProviderField(pKey, 'enabled', e.target.checked)}
                        />
                        Enabled
                      </label>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <InputField
                        label="Priority (1=Top)"
                        type="number"
                        min={1}
                        max={100}
                        inputClassName="font-mono text-xs tabular-nums"
                        value={p.priority ?? 1}
                        onChange={(e) => updateProviderField(pKey, 'priority', Number(e.target.value))}
                      />
                      <InputField
                        label="RPM Limit"
                        type="number"
                        min={1}
                        max={10000}
                        inputClassName="font-mono text-xs tabular-nums"
                        value={p.rpmLimit ?? 30}
                        onChange={(e) => updateProviderField(pKey, 'rpmLimit', Number(e.target.value))}
                      />
                    </div>
                    <InputField
                      label="Model Name"
                      inputClassName="font-mono text-xs"
                      value={p.model || ''}
                      onChange={(e) => updateProviderField(pKey, 'model', e.target.value)}
                    />
                    <div className="grid grid-cols-2 gap-2.5">
                      <InputField
                        label="TPM Limit"
                        type="number"
                        min={1000}
                        inputClassName="font-mono text-xs tabular-nums"
                        value={p.tpmLimit ?? 120000}
                        onChange={(e) => updateProviderField(pKey, 'tpmLimit', Number(e.target.value))}
                      />
                      <InputField
                        label="Daily Req Cap (0 = Unlimited)"
                        type="number"
                        min={0}
                        inputClassName="font-mono text-xs tabular-nums"
                        value={p.dailyRequestLimit ?? 0}
                        onChange={(e) =>
                          updateProviderField(pKey, 'dailyRequestLimit', Number(e.target.value))
                        }
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Cache, Queue & Token Budgets */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-4 border-t border-[var(--nexus-divider)]">
              <div className="space-y-3">
                <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--nexus-text-secondary)]">
                  Caching Policy
                </h4>
                <label className="flex items-center gap-2 text-xs font-medium text-[var(--nexus-text)] cursor-pointer">
                  <input
                    type="checkbox"
                    className="accent-[var(--nexus-primary)]"
                    checked={Boolean(config.cache?.exactCacheEnabled)}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        cache: { ...config.cache, exactCacheEnabled: e.target.checked }
                      })
                    }
                  />
                  Enable Exact Response Cache (Redis + MongoDB)
                </label>
                <label className="flex items-center gap-2 text-xs font-medium text-[var(--nexus-text)] cursor-pointer">
                  <input
                    type="checkbox"
                    className="accent-[var(--nexus-primary)]"
                    checked={Boolean(config.cache?.semanticCacheEnabled)}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        cache: { ...config.cache, semanticCacheEnabled: e.target.checked }
                      })
                    }
                  />
                  Enable Semantic Similarity Cache (Scoped)
                </label>
                <div className="grid grid-cols-2 gap-2.5">
                  <InputField
                    label="Cache TTL (sec)"
                    type="number"
                    min={60}
                    max={604800}
                    inputClassName="font-mono text-xs tabular-nums"
                    value={config.cache?.ttlSeconds ?? 3600}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        cache: { ...config.cache, ttlSeconds: Number(e.target.value) }
                      })
                    }
                  />
                  <InputField
                    label="Semantic Threshold"
                    type="number"
                    min={0.7}
                    max={0.99}
                    step="0.01"
                    inputClassName="font-mono text-xs tabular-nums"
                    value={config.cache?.semanticThreshold ?? 0.9}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        cache: { ...config.cache, semanticThreshold: Number(e.target.value) }
                      })
                    }
                  />
                </div>
              </div>

              <div className="space-y-3">
                <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--nexus-text-secondary)]">
                  Concurrency &amp; Retries
                </h4>
                <InputField
                  label="Max Concurrent AI Requests"
                  type="number"
                  min={1}
                  max={64}
                  inputClassName="font-mono text-xs tabular-nums"
                  value={config.queue?.maxConcurrentRequests ?? 8}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      queue: { ...config.queue, maxConcurrentRequests: Number(e.target.value) }
                    })
                  }
                />
                <div className="grid grid-cols-2 gap-2.5">
                  <InputField
                    label="Timeout (ms)"
                    type="number"
                    min={5000}
                    max={180000}
                    step={1000}
                    inputClassName="font-mono text-xs tabular-nums"
                    value={config.queue?.requestTimeoutMs ?? 45000}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        queue: { ...config.queue, requestTimeoutMs: Number(e.target.value) }
                      })
                    }
                  />
                  <InputField
                    label="Max Retries (0–5)"
                    type="number"
                    min={0}
                    max={5}
                    inputClassName="font-mono text-xs tabular-nums"
                    value={config.queue?.maxRetries ?? 2}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        queue: { ...config.queue, maxRetries: Number(e.target.value) }
                      })
                    }
                  />
                </div>
              </div>

              <div className="space-y-3">
                <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--nexus-text-secondary)]">
                  Daily Token Budgets
                </h4>
                <div className="grid grid-cols-2 gap-2.5">
                  <InputField
                    label="Per-User Daily"
                    type="number"
                    min={1000}
                    inputClassName="font-mono text-xs tabular-nums"
                    value={config.budgets?.perUserDailyTokenLimit ?? 250000}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        budgets: { ...config.budgets, perUserDailyTokenLimit: Number(e.target.value) }
                      })
                    }
                  />
                  <InputField
                    label="Institution Daily"
                    type="number"
                    min={5000}
                    inputClassName="font-mono text-xs tabular-nums"
                    value={config.budgets?.institutionDailyTokenLimit ?? 5000000}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        budgets: {
                          ...config.budgets,
                          institutionDailyTokenLimit: Number(e.target.value)
                        }
                      })
                    }
                  />
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <InputField
                    label="Max Input / Req"
                    type="number"
                    min={1000}
                    inputClassName="font-mono text-xs tabular-nums"
                    value={config.budgets?.maxInputTokensPerRequest ?? 24000}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        budgets: {
                          ...config.budgets,
                          maxInputTokensPerRequest: Number(e.target.value)
                        }
                      })
                    }
                  />
                  <InputField
                    label="Max Output / Req"
                    type="number"
                    min={128}
                    inputClassName="font-mono text-xs tabular-nums"
                    value={config.budgets?.maxOutputTokensPerRequest ?? 4096}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        budgets: {
                          ...config.budgets,
                          maxOutputTokensPerRequest: Number(e.target.value)
                        }
                      })
                    }
                  />
                </div>
              </div>
            </div>

            {/* Feature Toggles */}
            <div className="pt-4 border-t border-[var(--nexus-divider)]">
              <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--nexus-text-secondary)] mb-3">
                Feature-Level AI Access Toggles
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {Object.entries(FEATURE_LABELS).map(([key, label]) => (
                  <label
                    key={key}
                    className="flex items-center gap-2.5 p-2.5 rounded-xl bg-[var(--nexus-bg)] border border-[var(--nexus-border)] text-xs font-medium text-[var(--nexus-text)] cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      className="accent-[var(--nexus-primary)]"
                      checked={config.featureFlags?.[key] !== false}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          featureFlags: { ...config.featureFlags, [key]: e.target.checked }
                        })
                      }
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" variant="primary" icon={Save} disabled={saving}>
                {saving ? 'Saving Gateway Policies...' : 'Save AI Gateway Configuration'}
              </Button>
              <Button
                type="button"
                variant="outline"
                icon={RotateCcw}
                onClick={() => handleResetCircuit('all')}
              >
                Reset All Provider Circuits
              </Button>
            </div>
          </form>
        </Card>
      )}

      {/* Breakdown Tables */}
      <div className="space-y-6">
        <Card>
          <CardHeader
            title="AI Usage by Feature"
            subtitle="Per-module request volume, cache hits, token consumption, and latency"
            className="mb-3"
          />
          <DataTable
            columns={featureColumns}
            rows={analytics?.byFeature || []}
            emptyTitle="No feature usage yet"
            emptyDescription="Feature breakdown appears once students or faculty invoke AI modules."
          />
        </Card>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <Card className="lg:col-span-5">
            <CardHeader
              title="Usage by Institution"
              subtitle="Tenant-isolated token usage and cache savings"
              className="mb-3"
            />
            <DataTable
              columns={institutionColumns}
              rows={analytics?.byInstitution || []}
              emptyTitle="No institutional data yet"
              emptyDescription="Per-institution token metrics appear here."
            />
          </Card>

          <Card className="lg:col-span-7">
            <CardHeader
              title="Top AI Consumers by User"
              subtitle="Per-user request counts, cache hits, and token consumption"
              className="mb-3"
            />
            <DataTable
              columns={userColumns}
              rows={analytics?.byUser || []}
              emptyTitle="No user-level usage yet"
              emptyDescription="Authenticated student and faculty AI usage appears here."
            />
          </Card>
        </div>
      </div>
    </div>
  );
}
