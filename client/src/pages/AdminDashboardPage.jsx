import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  BarChart,
  Bar,
  Cell,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid
} from 'recharts';
import {
  Users,
  GraduationCap,
  Building2,
  BookOpen,
  ClipboardList,
  CalendarClock,
  ShieldAlert,
  TrendingUp,
  Plus,
  Video,
  FileSearch,
  Settings,
  Cpu,
  ArrowUpRight
} from 'lucide-react';
import { AdminLayout } from '../components/layouts/RoleLayouts.jsx';
import {
  Card,
  CardHeader,
  ChartCard,
  EnterpriseChartTooltip,
  KPICard,
  StatusIndicator,
  SkeletonCard,
  EmptyState,
  ErrorState
} from '../components/ui/index.jsx';
import { api, getErrorMessage } from '../services/api.js';

const RISK_BAR_COLORS = {
  LOW: '#0D9488',
  MEDIUM: '#F59E0B',
  HIGH: '#FB923C',
  CRITICAL: '#F97373'
};

export function AdminDashboardPage() {
  const [data, setData] = useState(null);
  const [health, setHealth] = useState(null);
  const [runtimes, setRuntimes] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadAnalytics = () => {
    setLoading(true);
    setError('');
    Promise.all([
      api.get('/analytics/admin'),
      api.get('/health').catch(() => ({ data: null })),
      api.get('/coding/runtimes').catch(() => ({ data: null }))
    ])
      .then(([analyticsRes, healthRes, runtimesRes]) => {
        setData(analyticsRes.data);
        setHealth(healthRes.data);
        setRuntimes(runtimesRes.data);
      })
      .catch((err) => setError(getErrorMessage(err)))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadAnalytics();
  }, []);

  const kpis = data?.kpis || {};
  const recentActivity = data?.recentActivity || [];
  const aiUsage = data?.aiUsageByFeature || [];

  return (
    <AdminLayout
      title="Administration Overview"
      subtitle="Institutional command center — live user directory, academic catalog, examinations, and integrity posture"
      actions={
        <>
          <Link
            to="/admin/users"
            className="inline-flex items-center gap-1.5 h-9 px-4 text-xs font-semibold rounded-xl bg-[var(--nexus-primary)] hover:bg-[var(--nexus-primary-hover)] text-white shadow-[var(--nexus-shadow-xs)] transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            Manage Users
          </Link>
          <Link
            to="/faculty/monitoring"
            className="inline-flex items-center gap-1.5 h-9 px-4 text-xs font-semibold rounded-xl bg-[var(--nexus-card)] border border-[var(--nexus-border)] hover:bg-[var(--nexus-surface-subtle)] text-[var(--nexus-text)] shadow-[var(--nexus-shadow-xs)] transition-colors"
          >
            <Video className="w-3.5 h-3.5 text-[var(--nexus-coral-strong)]" />
            Live Proctoring
          </Link>
        </>
      }
    >
      {error && <ErrorState message={error} onRetry={loadAnalytics} />}

      {loading ? (
        <div className="space-y-6">
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <SkeletonCard key={i} />
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Primary Institutional KPIs */}
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <KPICard
              label="Total Students"
              value={kpis.students ?? 0}
              helper={`${kpis.totalUsers ?? 0} total platform accounts`}
              icon={GraduationCap}
              tone="primary"
              highlighted
            />
            <KPICard
              label="Total Faculty"
              value={kpis.faculty ?? 0}
              helper={`${kpis.admins ?? 0} institutional administrators`}
              icon={Users}
              tone="blue"
            />
            <KPICard
              label="Departments"
              value={kpis.departments ?? 0}
              helper={`${kpis.courses ?? 0} degree programs`}
              icon={Building2}
              tone="teal"
            />
            <KPICard
              label="Subjects"
              value={kpis.subjects ?? 0}
              helper={`${kpis.codingProblems ?? 0} published coding challenges`}
              icon={BookOpen}
              tone="primary"
            />
            <KPICard
              label="Active Examinations"
              value={kpis.activeExams ?? 0}
              helper="Currently open for student attempts"
              icon={ClipboardList}
              tone="teal"
              highlighted={Boolean(kpis.activeExams > 0)}
            />
            <KPICard
              label="Upcoming Examinations"
              value={kpis.upcomingExams ?? 0}
              helper="Scheduled or published windows"
              icon={CalendarClock}
              tone="blue"
            />
            <KPICard
              label="Avg Exam Score"
              value={`${kpis.averageScorePercentage ?? 0}%`}
              helper={`Pass rate: ${kpis.passRatePercentage ?? 0}%`}
              icon={TrendingUp}
              tone="teal"
            />
            <KPICard
              label="Pending Integrity Reviews"
              value={kpis.pendingProctoringReviews ?? 0}
              helper="Flagged attempts awaiting human review"
              icon={ShieldAlert}
              tone={kpis.pendingProctoringReviews > 0 ? 'coral' : 'neutral'}
              highlighted={Boolean(kpis.pendingProctoringReviews > 0)}
            />
          </div>

          {/* Quick Governance & Live Platform Health */}
          <div className="grid lg:grid-cols-12 gap-4">
            <Card padding="sm" className="lg:col-span-7 flex flex-col justify-center">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--nexus-text-secondary)] px-1">
                  Management Shortcuts
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  {[
                    { to: '/admin/academics', label: 'Academics', icon: Building2, color: 'text-[var(--nexus-primary)]' },
                    { to: '/faculty/exams', label: 'Examinations', icon: ClipboardList, color: 'text-[var(--nexus-blue)]' },
                    { to: '/admin/ai-config', label: 'AI Runtime', icon: Cpu, color: 'text-[var(--nexus-ai-violet)]' },
                    { to: '/admin/audit-logs', label: 'Audit Trail', icon: FileSearch, color: 'text-[var(--nexus-teal)]' },
                    { to: '/admin/settings', label: 'Settings', icon: Settings, color: 'text-[var(--nexus-text-secondary)]' }
                  ].map((item) => {
                    const Icon = item.icon;
                    return (
                      <Link
                        key={item.to}
                        to={item.to}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-bg)] hover:bg-white hover:border-[var(--nexus-primary-border)] text-[var(--nexus-text)] transition-colors"
                      >
                        <Icon className={`w-3.5 h-3.5 ${item.color}`} />
                        {item.label}
                      </Link>
                    );
                  })}
                </div>
              </div>
            </Card>

            {health && (
              <Card padding="sm" className="lg:col-span-5">
                <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--nexus-text-secondary)] font-medium">Database</span>
                    <StatusIndicator
                      label={health.database?.connected ? health.database?.mode || 'CONNECTED' : 'OFFLINE'}
                      tone={health.database?.connected ? 'teal' : 'coral'}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--nexus-text-secondary)] font-medium">Gemini AI</span>
                    <StatusIndicator
                      label={health.aiConfigured ? 'ACTIVE' : 'KEY UNSET'}
                      tone={health.aiConfigured ? 'violet' : 'amber'}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--nexus-text-secondary)] font-medium">Runtimes</span>
                    <span className="font-mono font-semibold text-[var(--nexus-text)] truncate">
                      {(runtimes?.availableLanguages || []).join(', ').toUpperCase() || 'CHECKING'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--nexus-text-secondary)] font-medium">API Uptime</span>
                    <span className="font-mono font-semibold text-[var(--nexus-text)] tabular-nums">
                      {health.uptimeSeconds ?? 0}s
                    </span>
                  </div>
                </div>
              </Card>
            )}
          </div>

          {/* Charts Row */}
          <div className="grid lg:grid-cols-2 gap-6">
            <ChartCard
              title="Examinations by Lifecycle State"
              subtitle="Distribution across Draft, Scheduled, Published, Active, and Closed windows"
              legend={[{ label: 'Examinations', color: '#4F46E5' }]}
            >
              {data?.examsByStatus?.length ? (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.examsByStatus} barSize={32}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--nexus-chart-grid)" />
                    <XAxis
                      dataKey="status"
                      axisLine={false}
                      tickLine={false}
                      tick={{ fontSize: 11, fill: '#64748B' }}
                    />
                    <YAxis
                      allowDecimals={false}
                      axisLine={false}
                      tickLine={false}
                      tick={{ fontSize: 11, fill: '#64748B' }}
                    />
                    <Tooltip
                      cursor={{ fill: 'rgba(79, 70, 229, 0.06)' }}
                      content={<EnterpriseChartTooltip />}
                    />
                    <Bar dataKey="count" name="Examinations" fill="#4F46E5" radius={[8, 8, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <EmptyState
                  title="No examinations recorded"
                  description="Create and publish an examination to view lifecycle analytics."
                />
              )}
            </ChartCard>

            <ChartCard
              title="Proctoring Advisory Risk Distribution"
              subtitle="Advisory risk tiers calculated from live session telemetry"
              legend={[
                { label: 'Low', color: '#0D9488' },
                { label: 'Medium', color: '#F59E0B' },
                { label: 'High', color: '#FB923C' },
                { label: 'Critical', color: '#F97373' }
              ]}
            >
              {data?.riskDistribution?.length ? (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.riskDistribution} barSize={36}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--nexus-chart-grid)" />
                    <XAxis
                      dataKey="level"
                      axisLine={false}
                      tickLine={false}
                      tick={{ fontSize: 11, fill: '#64748B' }}
                    />
                    <YAxis
                      allowDecimals={false}
                      axisLine={false}
                      tickLine={false}
                      tick={{ fontSize: 11, fill: '#64748B' }}
                    />
                    <Tooltip
                      cursor={{ fill: 'rgba(23, 32, 51, 0.04)' }}
                      content={<EnterpriseChartTooltip />}
                    />
                    <Bar dataKey="count" name="Sessions" radius={[8, 8, 0, 0]}>
                      {data.riskDistribution.map((entry, idx) => (
                        <Cell
                          key={entry.level || idx}
                          fill={RISK_BAR_COLORS[entry.level] || '#3B82F6'}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <EmptyState
                  title="No proctoring sessions yet"
                  description="Risk tiers populate automatically as candidates complete proctored attempts."
                />
              )}
            </ChartCard>
          </div>

          {/* Institutional Activity Timeline & AI Usage */}
          <div className="grid lg:grid-cols-12 gap-6">
            <Card className="lg:col-span-7">
              <CardHeader
                title="Recent Institutional Activity"
                subtitle="Live immutable audit stream across authentication, exams, and reviews"
                action={
                  <Link
                    to="/admin/audit-logs"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--nexus-primary)] hover:underline"
                  >
                    Audit log
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </Link>
                }
                className="mb-4"
              />
              {recentActivity.length === 0 ? (
                <EmptyState
                  title="No audit activity yet"
                  description="System actions will appear here in chronological order."
                />
              ) : (
                <div className="divide-y divide-[var(--nexus-divider)]">
                  {recentActivity.map((item) => (
                    <div key={item.id} className="py-3 flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[var(--nexus-text)] truncate">
                          {item.action.replaceAll('_', ' ')}
                        </p>
                        <p className="text-xs text-[var(--nexus-text-secondary)] mt-0.5 truncate">
                          {item.actorName} ({item.actorRole}) · {item.entityType}
                        </p>
                      </div>
                      <span className="text-xs font-mono text-[var(--nexus-text-muted)] shrink-0 tabular-nums">
                        {new Date(item.createdAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit'
                        })}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card tone="violet" className="lg:col-span-5">
              <CardHeader
                title="AI Monitoring & Utilization"
                subtitle="Tracked invocations and average latency by AI module"
                action={
                  <Link
                    to="/admin/ai-config"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--nexus-ai-violet-text)] hover:underline"
                  >
                    Configure
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </Link>
                }
                className="mb-4"
              />
              {aiUsage.length === 0 ? (
                <EmptyState
                  title="No AI invocations recorded"
                  description="Usage metrics appear once Question Generation, Viva, RAG, or Coding Coach runs."
                />
              ) : (
                <div className="divide-y divide-[var(--nexus-divider)]">
                  {aiUsage.map((row) => (
                    <div key={row.feature} className="py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[var(--nexus-text)] truncate">
                          {row.feature.replaceAll('_', ' ')}
                        </p>
                        <p className="text-xs text-[var(--nexus-text-secondary)] tabular-nums">
                          Avg latency: <span className="font-mono">{row.avgLatencyMs} ms</span>
                        </p>
                      </div>
                      <StatusIndicator label={`${row.count} calls`} tone="violet" />
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}
