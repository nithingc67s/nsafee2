import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import {
  BookOpen,
  ClipboardList,
  CheckSquare,
  MessageSquare,
  Code2,
  ArrowRight,
  Bell,
  FileText,
  Clock
} from 'lucide-react';
import { StudentLayout } from '../components/layouts/RoleLayouts.jsx';
import {
  Button,
  Card,
  CardHeader,
  ChartCard,
  EnterpriseChartTooltip,
  KPICard,
  NotificationItem,
  ProgressBar,
  StatusIndicator,
  DataTable,
  SkeletonCard,
  EmptyState,
  ErrorState
} from '../components/ui/index.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { StudentAIAssistant } from '../components/StudentAIAssistant.jsx';
import { api, getErrorMessage } from '../services/api.js';

export function StudentDashboardPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadDashboard = () => {
    setLoading(true);
    setError('');
    api
      .get('/analytics/student')
      .then((res) => setData(res.data))
      .catch((err) => setError(getErrorMessage(err)))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadDashboard();
  }, []);

  const kpis = data?.kpis || {};
  const subjects = data?.subjects || [];
  const upcomingExams = data?.upcomingExams || [];
  const recentNotifications = data?.recentNotifications || [];
  const nextExam = upcomingExams[0];
  const codingPct =
    kpis.codingTotal > 0 ? Math.round(((kpis.codingSolved || 0) / kpis.codingTotal) * 100) : 0;

  return (
    <StudentLayout
      title={`Welcome back, ${user?.name?.split(' ')[0] || 'Student'}`}
      subtitle="Your personalized academic workspace — examinations, coding progress, enrolled subjects, and results"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Link to="/student/viva">
            <Button variant="aiViva" size="sm" icon={MessageSquare}>
              Live &amp; AI Viva
            </Button>
          </Link>
          <Link to="/coding">
            <Button variant="primary" size="sm" icon={Code2}>
              Open Coding Arena
            </Button>
          </Link>
        </div>
      }
    >
      {error && <ErrorState message={error} onRetry={loadDashboard} />}

      {loading ? (
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <SkeletonCard key={i} />
          ))}
        </div>
      ) : (
        <div className="space-y-6">
          {/* Focal Upcoming Exam Banner (Clean Colourful Light Indigo-Blue Gradient) */}
          {nextExam && (
            <div className="nexus-brand-gradient rounded-2xl p-5 sm:p-6 text-white shadow-[var(--nexus-shadow-md)]">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-xs font-mono text-indigo-100">
                    <span className="px-2 py-0.5 rounded-md bg-white/15 font-semibold tracking-wide">
                      UPCOMING EXAMINATION
                    </span>
                    <span className="text-white/60">·</span>
                    <span className="font-semibold text-white">{nextExam.subjectId?.code}</span>
                  </div>
                  <h2 className="font-display text-lg sm:text-xl font-bold text-white mt-2 truncate tracking-tight">
                    {nextExam.title}
                  </h2>
                  <p className="text-xs text-indigo-100 mt-1.5 flex flex-wrap items-center gap-4 tabular-nums">
                    <span className="inline-flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-white" />
                      {nextExam.durationMinutes} minutes
                    </span>
                    <span className="font-mono">Total Marks: {nextExam.totalMarks}</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => navigate(`/student/exams/${nextExam._id}/take`)}
                  className="inline-flex items-center gap-2 h-10 px-5 text-sm font-semibold rounded-xl bg-white text-[var(--nexus-primary)] hover:bg-indigo-50 transition-colors shadow-[var(--nexus-shadow-sm)] cursor-pointer shrink-0"
                >
                  <span>Go to Readiness Check</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* Core KPIs */}
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <KPICard
              label="Enrolled Subjects"
              value={kpis.enrolledSubjects ?? 0}
              helper="Active semester catalog"
              icon={BookOpen}
              tone="primary"
              highlighted
            />
            <KPICard
              label="Active Examinations"
              value={kpis.activeExams ?? 0}
              helper={`${kpis.completedAttempts ?? 0} attempt(s) recorded`}
              icon={ClipboardList}
              tone="blue"
            />
            <KPICard
              label="Average Score"
              value={`${kpis.averageScore ?? 0}%`}
              helper={`${kpis.publishedResults ?? 0} published result(s)`}
              icon={CheckSquare}
              tone="teal"
              highlighted
            />
            <KPICard
              label="AI Viva Sessions"
              value={kpis.assignedVivas ?? 0}
              helper="Live & oral assessments"
              icon={MessageSquare}
              tone="sky"
            />
          </div>

          {/* Performance Trend + Coding Progress */}
          <div className="grid lg:grid-cols-12 gap-6">
            <ChartCard
              className="lg:col-span-8"
              title="Published Score Trajectory"
              subtitle="Official finalized percentages across examinations"
              legend={[{ label: 'Score (%)', color: '#4F46E5' }]}
              action={
                <Link
                  to="/student/results"
                  className="text-xs font-semibold text-[var(--nexus-primary)] hover:underline"
                >
                  View all results
                </Link>
              }
            >
              <div className="h-64">
                {data?.scoreTrend?.length ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={data.scoreTrend}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--nexus-chart-grid)" />
                      <XAxis
                        dataKey="exam"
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
                      />
                      <Line
                        type="monotone"
                        dataKey="percentage"
                        name="Percentage"
                        stroke="#4F46E5"
                        strokeWidth={2.5}
                        dot={{ r: 4, fill: '#4F46E5', strokeWidth: 2, stroke: '#FFFFFF' }}
                        activeDot={{ r: 6, fill: '#3B82F6' }}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                ) : (
                  <EmptyState
                    title="No published results yet"
                    description="Your score trajectory will plot automatically once Faculty publishes results."
                  />
                )}
              </div>
            </ChartCard>

            <Card className="lg:col-span-4 flex flex-col justify-between">
              <div>
                <CardHeader
                  title="Coding Arena Progress"
                  subtitle="Practice and evaluated programming challenges"
                  className="mb-4"
                />
                <div className="flex items-baseline justify-between mb-3">
                  <span className="nexus-kpi-value">
                    {kpis.codingSolved ?? 0}
                    <span className="text-base font-medium text-[var(--nexus-text-secondary)]">
                      {' '}
                      / {kpis.codingTotal ?? 0}
                    </span>
                  </span>
                  <span className="text-xs font-mono font-semibold text-[var(--nexus-teal)] tabular-nums">
                    {codingPct}% solved
                  </span>
                </div>
                <ProgressBar
                  value={kpis.codingSolved ?? 0}
                  max={Math.max(1, kpis.codingTotal ?? 1)}
                  showPercent={false}
                  tone="teal"
                  className="mb-4"
                />
                <p className="nexus-secondary tabular-nums">
                  {kpis.codingSubmissionsCount ?? 0} total submission(s) executed in the sandboxed runner.
                </p>
              </div>

              <div className="mt-6 pt-4 border-t border-[var(--nexus-divider)] space-y-2">
                <Link to="/coding" className="block">
                  <Button variant="primary" size="sm" icon={Code2} className="w-full">
                    Practice Coding Problems
                  </Button>
                </Link>
                <Link to="/study/rag" className="block">
                  <Button variant="ai" size="sm" icon={FileText} className="w-full">
                    Open RAG Study Assistant
                  </Button>
                </Link>
              </div>
            </Card>
          </div>

          {/* Embedded AI Academic Assistant Chatbot (RBAC-Scoped RAG + Practice MCQs + Revision Planner) */}
          <StudentAIAssistant />

          {/* Enrolled Subjects + Recent Notifications */}
          <div className="grid lg:grid-cols-12 gap-6">
            <Card className="lg:col-span-7">
              <CardHeader
                title="Enrolled Subjects"
                subtitle="Your active curriculum courses"
                action={
                  <Link
                    to="/student/subjects"
                    className="text-xs font-semibold text-[var(--nexus-primary)] hover:underline"
                  >
                    All subjects
                  </Link>
                }
                className="mb-4"
              />
              {subjects.length === 0 ? (
                <EmptyState
                  title="No enrolled subjects"
                  description="Contact your academic coordinator to be enrolled in semester subjects."
                />
              ) : (
                <div className="grid sm:grid-cols-2 gap-3">
                  {subjects.map((sub) => (
                    <div
                      key={sub._id}
                      className="p-4 rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-bg)] hover:bg-white hover:border-[var(--nexus-primary-border)] transition-colors"
                    >
                      <span className="font-mono text-xs font-semibold text-[var(--nexus-primary)]">
                        {sub.code}
                      </span>
                      <p className="text-sm font-semibold text-[var(--nexus-text)] mt-0.5 truncate">
                        {sub.name}
                      </p>
                      <p className="text-xs text-[var(--nexus-text-secondary)] mt-1 font-mono tabular-nums">
                        Semester {sub.semester} · {sub.credits} Credits
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card className="lg:col-span-5">
              <CardHeader
                title="Recent Notifications"
                subtitle="Published grades, exam reminders, and alerts"
                action={
                  <Link
                    to="/notifications"
                    className="text-xs font-semibold text-[var(--nexus-primary)] hover:underline"
                  >
                    View all
                  </Link>
                }
                className="mb-4"
              />
              {recentNotifications.length === 0 ? (
                <EmptyState
                  icon={Bell}
                  title="All caught up"
                  description="New academic announcements and result alerts will appear here."
                />
              ) : (
                <div className="space-y-2.5">
                  {recentNotifications.map((n) => (
                    <NotificationItem
                      key={n._id}
                      title={n.title}
                      message={n.message}
                      type={n.type}
                      unread={!n.isRead}
                      timestamp={n.createdAt ? new Date(n.createdAt).toLocaleDateString() : ''}
                    />
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}
    </StudentLayout>
  );
}

export function StudentSubjectsPage() {
  const [subjects, setSubjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .get('/academics/subjects')
      .then((res) => setSubjects(res.data.subjects || []))
      .catch((err) => setError(getErrorMessage(err)))
      .finally(() => setLoading(false));
  }, []);

  return (
    <StudentLayout
      title="Enrolled Subjects"
      subtitle="Your active academic courses, credits, and syllabus overview"
    >
      {error && <ErrorState message={error} />}
      {loading ? (
        <div className="grid md:grid-cols-2 gap-5">
          <SkeletonCard />
          <SkeletonCard />
        </div>
      ) : subjects.length === 0 ? (
        <Card>
          <EmptyState
            title="No enrolled subjects"
            description="Your course enrollments will appear here once assigned."
          />
        </Card>
      ) : (
        <div className="grid md:grid-cols-2 gap-5">
          {subjects.map((sub) => (
            <Card key={sub._id}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="font-mono text-xs font-semibold text-[#4F46E5]">{sub.code}</span>
                  <h2 className="nexus-card-heading mt-0.5">{sub.name}</h2>
                </div>
                <StatusIndicator label={`${sub.credits} Credits`} tone="neutral" />
              </div>
              <p className="text-xs text-[#64748B] mt-1">
                Semester {sub.semester} · {sub.courseId?.name || 'Core Curriculum'}
              </p>
              <p className="text-sm text-[#475569] mt-3 leading-relaxed">{sub.syllabusSummary}</p>
            </Card>
          ))}
        </div>
      )}
    </StudentLayout>
  );
}

export function StudentExamsPage() {
  const navigate = useNavigate();
  const [exams, setExams] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .get('/exams')
      .then((res) => setExams(res.data.exams || []))
      .catch((err) => setError(getErrorMessage(err)))
      .finally(() => setLoading(false));
  }, []);

  return (
    <StudentLayout
      title="Assigned Examinations"
      subtitle="Complete pre-exam readiness and consent verification before entering a proctored session"
    >
      {error && <ErrorState message={error} />}
      {loading ? (
        <div className="space-y-4">
          <SkeletonCard />
          <SkeletonCard />
        </div>
      ) : exams.length === 0 ? (
        <Card>
          <EmptyState
            title="No assigned examinations"
            description="Scheduled examinations for your enrolled subjects will appear here."
          />
        </Card>
      ) : (
        <div className="space-y-4">
          {exams.map((exam) => {
            const attempt = exam.myAttempt;
            const canLaunch =
              ['PUBLISHED', 'IN_PROGRESS'].includes(exam.status) &&
              (!attempt || attempt.status === 'IN_PROGRESS');
            return (
              <Card
                key={exam._id}
                className="flex flex-wrap items-center justify-between gap-4"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-[#4F46E5]">
                      {exam.subjectId?.code}
                    </span>
                    <StatusIndicator
                      label={exam.status}
                      tone={exam.status === 'IN_PROGRESS' ? 'success' : 'primary'}
                    />
                    {attempt && (
                      <StatusIndicator
                        label={`Attempt: ${attempt.status}`}
                        tone={attempt.status === 'IN_PROGRESS' ? 'warning' : 'neutral'}
                      />
                    )}
                  </div>
                  <h2 className="nexus-card-heading mt-1.5">{exam.title}</h2>
                  <p className="nexus-secondary mt-1 tabular-nums font-mono">
                    Duration: {exam.durationMinutes} minutes · Total Marks: {exam.totalMarks}
                  </p>
                </div>

                {canLaunch ? (
                  <Button
                    variant="primary"
                    size="md"
                    onClick={() => navigate(`/student/exams/${exam._id}/take`)}
                  >
                    {attempt?.status === 'IN_PROGRESS'
                      ? 'Resume Examination'
                      : 'Start Readiness Check'}
                    <ArrowRight className="w-4 h-4" />
                  </Button>
                ) : (
                  <StatusIndicator
                    label={attempt ? `Completed (${attempt.status})` : 'Not Open'}
                    tone="neutral"
                  />
                )}
              </Card>
            );
          })}
        </div>
      )}
    </StudentLayout>
  );
}

export function StudentResultsPage() {
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .get('/evaluations/results/mine')
      .then((res) => setResults(res.data.results || []))
      .catch((err) => setError(getErrorMessage(err)))
      .finally(() => setLoading(false));
  }, []);

  const columns = [
    {
      header: 'Examination',
      key: 'examTitle',
      render: (r) => (
        <div>
          <p className="font-semibold text-[#0F172A]">{r.examId?.title}</p>
          <p className="text-xs text-[#64748B] font-mono">{r.examId?.subjectId?.code}</p>
        </div>
      )
    },
    {
      header: 'Marks',
      key: 'marksObtained',
      render: (r) => (
        <span className="font-mono tabular-nums">
          {r.marksObtained} / {r.totalMarks}
        </span>
      )
    },
    {
      header: 'Percentage',
      key: 'percentage',
      render: (r) => <span className="font-mono font-semibold tabular-nums">{r.percentage}%</span>
    },
    {
      header: 'Grade',
      key: 'grade',
      render: (r) => <span className="font-mono font-bold text-[#4F46E5]">{r.grade}</span>
    },
    {
      header: 'Integrity Status',
      key: 'integrityStatus',
      render: (r) => (
        <StatusIndicator
          label={r.integrityStatus}
          tone={r.integrityStatus === 'CLEARED' ? 'success' : 'warning'}
        />
      )
    }
  ];

  return (
    <StudentLayout
      title="Published Results"
      subtitle="Official finalized examination scores, grades, and verified integrity statuses"
    >
      {error && <ErrorState message={error} />}
      <DataTable
        columns={columns}
        rows={results}
        loading={loading}
        searchable
        searchPlaceholder="Filter by examination..."
        searchKeys={[(r) => r.examId?.title, (r) => r.examId?.subjectId?.code, 'grade']}
        emptyTitle="No published results yet"
        emptyDescription="Finalized scores will appear here once released by Faculty."
      />
    </StudentLayout>
  );
}
