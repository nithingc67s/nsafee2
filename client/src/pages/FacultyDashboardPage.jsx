import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Cell } from 'recharts';
import {
  BookOpen,
  Users,
  CalendarClock,
  CheckSquare,
  ShieldAlert,
  ClipboardList,
  Database,
  Sparkles,
  Code2,
  Video,
  MessageSquare,
  ArrowUpRight,
  Pencil
} from 'lucide-react';
import { FacultyLayout } from '../components/layouts/RoleLayouts.jsx';
import {
  Button,
  Card,
  CardHeader,
  ChartCard,
  EnterpriseChartTooltip,
  KPICard,
  RiskBadge,
  StatusIndicator,
  TextareaField,
  SkeletonCard,
  EmptyState,
  ErrorState
} from '../components/ui/index.jsx';
import { api, getErrorMessage } from '../services/api.js';

const DIFFICULTY_COLORS = {
  EASY: '#0D9488',
  MEDIUM: '#4F46E5',
  HARD: '#F59E0B'
};

export function FacultyDashboardPage() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadData = () => {
    setLoading(true);
    setError('');
    api
      .get('/analytics/faculty')
      .then((res) => setData(res.data))
      .catch((err) => setError(getErrorMessage(err)))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadData();
  }, []);

  const kpis = data?.kpis || {};
  const upcomingSchedule = data?.upcomingSchedule || [];
  const proctoringAlerts = data?.proctoringAlerts || [];

  const quickActions = [
    {
      label: 'Create Exam',
      desc: 'Unified quiz & coding builder',
      to: '/faculty/exams',
      icon: ClipboardList,
      accent: 'indigo'
    },
    {
      label: 'Question Bank & AI MCQs',
      desc: 'Author & generate syllabus MCQs',
      to: '/faculty/questions',
      icon: Database,
      accent: 'violet'
    },
    {
      label: 'AI Question Paper Generator',
      desc: 'Institutional template blueprints',
      to: '/faculty/ai-generator',
      icon: Sparkles,
      accent: 'paper'
    },
    {
      label: 'Live & AI Viva',
      desc: 'Two-way video & oral exams',
      to: '/faculty/viva',
      icon: MessageSquare,
      accent: 'sky'
    },
    {
      label: 'Evaluate & Reports',
      desc: 'Grade & publish submissions',
      to: '/faculty/evaluations',
      icon: CheckSquare,
      accent: 'teal'
    },
    {
      label: 'Coding Arena',
      desc: 'Sandboxed programming tasks',
      to: '/coding',
      icon: Code2,
      accent: 'blue'
    }
  ];

  const getQuickActionStyle = (accent) => {
    if (accent === 'violet') {
      return {
        card: 'nexus-ai-violet hover:border-[var(--nexus-ai-violet)]/60',
        icon: 'bg-[var(--nexus-ai-violet-soft)] border-[var(--nexus-ai-violet-border)] text-[var(--nexus-ai-violet-text)]'
      };
    }
    if (accent === 'paper') {
      return {
        card: 'nexus-ai-blue-violet hover:border-[var(--nexus-primary)]/50',
        icon: 'bg-[var(--nexus-primary-soft)] border-[var(--nexus-primary-border)] text-[var(--nexus-primary)]'
      };
    }
    if (accent === 'sky') {
      return {
        card: 'nexus-ai-sky hover:border-[var(--nexus-sky)]/50',
        icon: 'bg-[var(--nexus-sky-soft)] border-[var(--nexus-sky-border)] text-[var(--nexus-sky)]'
      };
    }
    if (accent === 'teal') {
      return {
        card: 'bg-[var(--nexus-bg)] border-[var(--nexus-border)] hover:bg-white hover:border-[var(--nexus-teal-border)]',
        icon: 'bg-[var(--nexus-teal-soft)] border-[var(--nexus-teal-border)] text-[var(--nexus-teal)]'
      };
    }
    if (accent === 'blue') {
      return {
        card: 'bg-[var(--nexus-bg)] border-[var(--nexus-border)] hover:bg-white hover:border-[var(--nexus-blue-border)]',
        icon: 'bg-[var(--nexus-blue-soft)] border-[var(--nexus-blue-border)] text-[var(--nexus-blue)]'
      };
    }
    return {
      card: 'bg-[var(--nexus-bg)] border-[var(--nexus-border)] hover:bg-white hover:border-[var(--nexus-primary-border)]',
      icon: 'bg-[var(--nexus-primary-soft)] border-[var(--nexus-primary-border)] text-[var(--nexus-primary)]'
    };
  };

  return (
    <FacultyLayout
      title="Faculty Dashboard"
      subtitle="Teaching studio — assigned subjects, AI authoring tools, live viva, evaluations, and proctoring oversight"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Link to="/faculty/viva">
            <Button variant="aiViva" size="sm" icon={MessageSquare}>
              Live Viva
            </Button>
          </Link>
          <Link to="/faculty/monitoring">
            <Button variant="primary" size="sm" icon={Video}>
              Live Proctoring ({kpis.activeProctoringSessions ?? 0})
            </Button>
          </Link>
        </div>
      }
    >
      {error && <ErrorState message={error} onRetry={loadData} />}

      {loading ? (
        <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-4">
          {Array.from({ length: 5 }).map((_, i) => (
            <SkeletonCard key={i} />
          ))}
        </div>
      ) : (
        <div className="space-y-6">
          {/* 5 Core Teaching KPIs */}
          <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <KPICard
              label="Assigned Subjects"
              value={kpis.assignedSubjects ?? 0}
              helper={`${kpis.questionBankSize ?? 0} bank questions`}
              icon={BookOpen}
              tone="primary"
              highlighted
            />
            <KPICard
              label="Total Students"
              value={kpis.totalStudents ?? 0}
              helper="Active course enrollments"
              icon={Users}
              tone="blue"
            />
            <KPICard
              label="Upcoming Exams"
              value={kpis.upcomingExams ?? 0}
              helper={`${kpis.totalExams ?? 0} total authored`}
              icon={CalendarClock}
              tone="teal"
            />
            <KPICard
              label="Pending Evaluations"
              value={kpis.pendingEvaluations ?? 0}
              helper="Awaiting faculty grading"
              icon={CheckSquare}
              tone={kpis.pendingEvaluations > 0 ? 'amber' : 'teal'}
              highlighted={Boolean(kpis.pendingEvaluations > 0)}
            />
            <KPICard
              label="Proctoring Alerts"
              value={kpis.pendingProctoringReviews ?? 0}
              helper={`${kpis.activeProctoringSessions ?? 0} live sessions now`}
              icon={ShieldAlert}
              tone={kpis.pendingProctoringReviews > 0 ? 'coral' : 'neutral'}
              highlighted={Boolean(kpis.pendingProctoringReviews > 0)}
            />
          </div>

          {/* 6 Quick Actions with Distinct AI Visual Identity */}
          <Card>
            <CardHeader
              title="Faculty Workspace Shortcuts"
              subtitle="Direct access to Question Bank, AI generators, Live Viva, examinations, and evaluations"
              className="mb-4"
            />
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {quickActions.map((qa) => {
                const Icon = qa.icon;
                const styles = getQuickActionStyle(qa.accent);
                return (
                  <Link
                    key={qa.label}
                    to={qa.to}
                    className={`group flex items-center justify-between gap-3 px-4 py-3.5 rounded-xl border transition-all ${styles.card}`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${styles.icon}`}
                      >
                        <Icon className="w-4 h-4" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[var(--nexus-text)] truncate">
                          {qa.label}
                        </p>
                        <p className="text-[11.5px] text-[var(--nexus-text-secondary)] truncate">
                          {qa.desc}
                        </p>
                      </div>
                    </div>
                    <ArrowUpRight className="w-4 h-4 text-slate-400 group-hover:text-[var(--nexus-primary)] transition-colors shrink-0" />
                  </Link>
                );
              })}
            </div>
          </Card>

          {/* Schedule & Proctoring Alerts Row */}
          <div className="grid lg:grid-cols-2 gap-6">
            <Card>
              <CardHeader
                title="Upcoming Examination Schedule"
                subtitle="Published and active assessments for your subjects"
                action={
                  <Link
                    to="/faculty/exams"
                    className="text-xs font-semibold text-[var(--nexus-primary)] hover:underline"
                  >
                    Manage exams
                  </Link>
                }
                className="mb-4"
              />
              {upcomingSchedule.length === 0 ? (
                <EmptyState
                  title="No upcoming examinations"
                  description="Schedule or publish an exam from the Examination Builder."
                />
              ) : (
                <div className="divide-y divide-[var(--nexus-divider)]">
                  {upcomingSchedule.map((ex) => (
                    <div
                      key={ex._id}
                      className="py-3.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[var(--nexus-text)] truncate">
                          {ex.title}
                        </p>
                        <p className="text-xs text-[var(--nexus-text-secondary)] mt-0.5 tabular-nums font-mono">
                          {ex.subjectId?.code} · {ex.durationMinutes} min ·{' '}
                          {ex.startTime ? new Date(ex.startTime).toLocaleDateString() : 'Flexible'}
                        </p>
                      </div>
                      <StatusIndicator
                        label={ex.status}
                        tone={ex.status === 'IN_PROGRESS' ? 'teal' : 'blue'}
                      />
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card>
              <CardHeader
                title="Flagged Proctoring Alerts"
                subtitle="Sessions requiring human review — AI risk scores are advisory only"
                action={
                  <Link
                    to="/faculty/reviews"
                    className="text-xs font-semibold text-[var(--nexus-coral-strong)] hover:underline"
                  >
                    Review queue
                  </Link>
                }
                className="mb-4"
              />
              {proctoringAlerts.length === 0 ? (
                <EmptyState
                  title="No flagged proctoring alerts"
                  description="Sessions exceeding advisory risk thresholds will be listed here."
                />
              ) : (
                <div className="divide-y divide-[var(--nexus-divider)]">
                  {proctoringAlerts.map((alert) => (
                    <div
                      key={alert.id}
                      className="py-3.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[var(--nexus-text)] truncate">
                          {alert.studentName}
                        </p>
                        <p className="text-xs text-[var(--nexus-text-secondary)] truncate mt-0.5">
                          {alert.examTitle}
                        </p>
                      </div>
                      <RiskBadge score={alert.riskScore} level={alert.riskLevel} />
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>

          {/* Analytics Row */}
          <div className="grid lg:grid-cols-2 gap-6">
            <ChartCard
              title="Question Bank by Difficulty"
              subtitle="Active questions scoped to your assigned subjects"
              legend={[
                { label: 'Easy', color: '#0D9488' },
                { label: 'Medium', color: '#4F46E5' },
                { label: 'Hard', color: '#F59E0B' }
              ]}
            >
              <div className="h-64">
                {data?.questionsByDifficulty?.length ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.questionsByDifficulty} barCategoryGap="30%">
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--nexus-chart-grid)" />
                      <XAxis
                        dataKey="difficulty"
                        axisLine={false}
                        tickLine={false}
                        tick={{ fontSize: 11, fill: '#64748B', fontWeight: 500 }}
                      />
                      <YAxis
                        allowDecimals={false}
                        axisLine={false}
                        tickLine={false}
                        tick={{ fontSize: 11, fill: '#64748B' }}
                      />
                      <Tooltip
                        content={<EnterpriseChartTooltip />}
                        cursor={{ fill: 'rgba(79,70,229,0.06)' }}
                      />
                      <Bar dataKey="count" name="Questions" radius={[8, 8, 0, 0]} maxBarSize={52}>
                        {data.questionsByDifficulty.map((entry, idx) => (
                          <Cell
                            key={entry.difficulty || idx}
                            fill={DIFFICULTY_COLORS[entry.difficulty] || '#4F46E5'}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <EmptyState
                    title="No questions authored yet"
                    description="Add questions manually or via the AI Question Paper Generator."
                  />
                )}
              </div>
            </ChartCard>

            <ChartCard
              title="Average Exam Performance (%)"
              subtitle="Aggregated finalized percentage across evaluated attempts"
              legend={[{ label: 'Avg Score (%)', color: '#3B82F6' }]}
            >
              <div className="h-64">
                {data?.examPerformance?.length ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.examPerformance} barCategoryGap="28%">
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--nexus-chart-grid)" />
                      <XAxis
                        dataKey="examTitle"
                        axisLine={false}
                        tickLine={false}
                        tick={{ fontSize: 11, fill: '#64748B', fontWeight: 500 }}
                      />
                      <YAxis
                        domain={[0, 100]}
                        axisLine={false}
                        tickLine={false}
                        tick={{ fontSize: 11, fill: '#64748B' }}
                        tickFormatter={(v) => `${v}%`}
                      />
                      <Tooltip
                        content={<EnterpriseChartTooltip valueFormatter={(v) => `${v}%`} />}
                        cursor={{ fill: 'rgba(59,130,246,0.06)' }}
                      />
                      <Bar
                        dataKey="avgPercentage"
                        name="Avg Score"
                        fill="#3B82F6"
                        radius={[8, 8, 0, 0]}
                        maxBarSize={48}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <EmptyState
                    title="No graded results yet"
                    description="Average scores appear after examinations are evaluated and finalized."
                  />
                )}
              </div>
            </ChartCard>
          </div>
        </div>
      )}
    </FacultyLayout>
  );
}

export function FacultySubjectsPage() {
  const [subjects, setSubjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editingId, setEditingId] = useState('');
  const [draftSyllabus, setDraftSyllabus] = useState('');
  const [savingId, setSavingId] = useState('');

  const loadSubjects = () => {
    setLoading(true);
    api
      .get('/academics/subjects')
      .then((res) => setSubjects(res.data.subjects || []))
      .catch((err) => setError(getErrorMessage(err)))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadSubjects();
  }, []);

  const saveSyllabus = async (subId) => {
    setSavingId(subId);
    try {
      const res = await api.patch(`/academics/subjects/${subId}`, { syllabusSummary: draftSyllabus });
      setSubjects((prev) =>
        prev.map((s) => (s._id === subId ? res.data.subject || { ...s, syllabusSummary: draftSyllabus } : s))
      );
      setEditingId('');
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setSavingId('');
    }
  };

  return (
    <FacultyLayout
      title="My Assigned Subjects"
      subtitle="Curriculum subjects, credit weights, and editable syllabus summaries scoped to your faculty assignment"
    >
      {error && <ErrorState message={error} onRetry={loadSubjects} />}
      {loading ? (
        <div className="grid md:grid-cols-2 gap-5">
          <SkeletonCard />
          <SkeletonCard />
        </div>
      ) : subjects.length === 0 ? (
        <Card>
          <EmptyState
            title="No subjects assigned"
            description="An institutional administrator can assign subjects to your faculty profile."
          />
        </Card>
      ) : (
        <div className="grid md:grid-cols-2 gap-5">
          {subjects.map((sub) => (
            <Card key={sub._id}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <span className="font-mono text-xs font-semibold text-[var(--nexus-primary)]">
                    {sub.code}
                  </span>
                  <h2 className="nexus-card-heading mt-0.5">{sub.name}</h2>
                  <p className="text-xs text-[var(--nexus-text-secondary)] mt-1">
                    {sub.courseId?.name} · Semester {sub.semester}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <StatusIndicator label={`${sub.credits} Credits`} tone="blue" />
                  {editingId !== sub._id && (
                    <Button
                      variant="outline"
                      size="xs"
                      icon={Pencil}
                      onClick={() => {
                        setEditingId(sub._id);
                        setDraftSyllabus(sub.syllabusSummary || '');
                      }}
                    >
                      Edit Syllabus
                    </Button>
                  )}
                </div>
              </div>

              {editingId === sub._id ? (
                <div className="mt-4 space-y-2.5">
                  <TextareaField
                    id={`syllabus-${sub._id}`}
                    label="Syllabus Summary"
                    rows={3}
                    value={draftSyllabus}
                    onChange={(e) => setDraftSyllabus(e.target.value)}
                  />
                  <div className="flex justify-end gap-2">
                    <Button variant="outline" size="xs" onClick={() => setEditingId('')}>
                      Cancel
                    </Button>
                    <Button
                      size="xs"
                      loading={savingId === sub._id}
                      onClick={() => saveSyllabus(sub._id)}
                    >
                      Save Syllabus
                    </Button>
                  </div>
                </div>
              ) : (
                <p className="text-sm text-[var(--nexus-text-strong)] mt-3.5 leading-relaxed">
                  {sub.syllabusSummary}
                </p>
              )}

              {sub.units?.length > 0 && (
                <div className="mt-4 pt-3.5 border-t border-[var(--nexus-divider)] space-y-2">
                  {sub.units.map((u) => (
                    <div key={u.unitNumber} className="text-xs leading-relaxed">
                      <span className="font-semibold text-[var(--nexus-text)]">
                        Unit {u.unitNumber}: {u.title}
                      </span>
                      <span className="text-[var(--nexus-text-secondary)]">
                        {' '}
                        — {(u.topics || []).join(', ')}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
    </FacultyLayout>
  );
}
