import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, ClipboardList, Users, ShieldAlert } from 'lucide-react';
import { AdminLayout, FacultyLayout } from '../components/layouts/RoleLayouts.jsx';
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  FilterBar,
  KPICard,
  SearchField,
  SkeletonTable,
  StatusIndicator,
  Tabs
} from '../components/ui/index.jsx';
import { api, getErrorMessage } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';

export function ReportsPage() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [tab, setTab] = useState('exams');
  const [data, setData] = useState({ examReports: [], studentReports: [], proctoringReports: [] });
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);

  const loadReports = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get('/reports/overview');
      setData(res.data || { examReports: [], studentReports: [], proctoringReports: [] });
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadReports();
  }, [loadReports]);

  const handleExport = async () => {
    setExporting(true);
    try {
      const res = await api.get('/reports/export', {
        params: { type: tab },
        responseType: 'blob'
      });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `nsafee-${tab}-report.csv`;
      a.click();
      URL.revokeObjectURL(url);
      showToast(`Exported ${tab} report as CSV.`, 'success');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setExporting(false);
    }
  };

  const q = search.trim().toLowerCase();

  const filteredExams = useMemo(() => {
    if (!q) return data.examReports || [];
    return (data.examReports || []).filter(
      (r) =>
        r.title.toLowerCase().includes(q) ||
        r.subjectCode.toLowerCase().includes(q) ||
        r.status.toLowerCase().includes(q)
    );
  }, [data.examReports, q]);

  const filteredStudents = useMemo(() => {
    if (!q) return data.studentReports || [];
    return (data.studentReports || []).filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.email.toLowerCase().includes(q) ||
        (r.rollNumber || '').toLowerCase().includes(q)
    );
  }, [data.studentReports, q]);

  const filteredProctoring = useMemo(() => {
    if (!q) return data.proctoringReports || [];
    return (data.proctoringReports || []).filter(
      (r) => r.title.toLowerCase().includes(q) || r.subjectCode.toLowerCase().includes(q)
    );
  }, [data.proctoringReports, q]);

  const totalFlagged = useMemo(
    () => (data.examReports || []).reduce((acc, r) => acc + (Number(r.flaggedSessions) || 0), 0),
    [data.examReports]
  );

  const Shell = user?.role === 'ADMIN' ? AdminLayout : FacultyLayout;

  const reportTabs = [
    { id: 'exams', label: 'Exam Performance', count: (data.examReports || []).length, icon: ClipboardList },
    { id: 'students', label: 'Student Outcomes', count: (data.studentReports || []).length, icon: Users },
    { id: 'proctoring', label: 'Proctoring Integrity', count: (data.proctoringReports || []).length, icon: ShieldAlert }
  ];

  return (
    <Shell
      title="Reports & Analytics Export"
      subtitle={
        user?.role === 'ADMIN'
          ? 'Institution-wide examination performance, student outcomes, and proctoring integrity exports'
          : 'Subject-scoped examination outcomes, enrolled student progress, and integrity reports'
      }
      actions={
        <Button variant="primary" size="sm" icon={Download} loading={exporting} onClick={handleExport}>
          {exporting ? 'Exporting...' : 'Export Current View (CSV)'}
        </Button>
      }
    >
      {error && <ErrorState message={error} onRetry={loadReports} />}

      <div className="grid sm:grid-cols-3 gap-4 mb-6">
        <KPICard
          label="Tracked Examinations"
          value={(data.examReports || []).length}
          helper="Assessments included in report scope"
          icon={ClipboardList}
          tone="primary"
        />
        <KPICard
          label="Tracked Students"
          value={(data.studentReports || []).length}
          helper="Active enrolled candidates"
          icon={Users}
          tone="cyan"
        />
        <KPICard
          label="Flagged Proctoring Sessions"
          value={totalFlagged}
          helper="Across reported examination windows"
          icon={ShieldAlert}
          tone={totalFlagged > 0 ? 'warning' : 'success'}
        />
      </div>

      <FilterBar className="mb-5">
        <Tabs tabs={reportTabs} activeId={tab} onChange={setTab} />
        <SearchField
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filter report rows..."
          ariaLabel="Filter report rows"
          className="w-full sm:w-64"
        />
      </FilterBar>

      {loading ? (
        <SkeletonTable rows={6} cols={6} />
      ) : (
        <Card padding="none" className="overflow-hidden">
          {tab === 'exams' ? (
            filteredExams.length === 0 ? (
              <EmptyState
                title="No examination records found"
                description="Examination metrics populate automatically once exams are created and attempted."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[13px] text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[var(--nexus-border)] bg-[var(--nexus-surface-subtle)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--nexus-text-secondary)]">
                      <th className="px-5 py-3">Examination</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">Attempts</th>
                      <th className="px-4 py-3 text-right">Evaluated</th>
                      <th className="px-4 py-3 text-right">Published</th>
                      <th className="px-4 py-3 text-right">Avg Score</th>
                      <th className="px-4 py-3 text-right">Pass Rate</th>
                      <th className="px-5 py-3 text-right">Flagged</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--nexus-divider)]">
                    {filteredExams.map((row) => (
                      <tr key={row.examId} className="hover:bg-[var(--nexus-surface-subtle)]/45">
                        <td className="px-5 py-3">
                          <p className="font-semibold text-[var(--nexus-text)]">{row.title}</p>
                          <p className="font-mono text-[11px] text-[var(--nexus-text-muted)]">
                            {row.subjectCode} · {row.totalMarks} marks
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          <StatusIndicator
                            label={row.status}
                            tone={row.status === 'IN_PROGRESS' ? 'success' : 'primary'}
                          />
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">{row.attemptsCount}</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">{row.evaluatedCount}</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">{row.publishedCount}</td>
                        <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums">{row.averagePercentage}%</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">{row.passRatePercentage}%</td>
                        <td className="px-5 py-3 text-right font-mono tabular-nums">
                          <span className={row.flaggedSessions > 0 ? 'text-[var(--nexus-danger)] font-semibold' : 'text-[var(--nexus-text-secondary)]'}>
                            {row.flaggedSessions}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : tab === 'students' ? (
            filteredStudents.length === 0 ? (
              <EmptyState
                title="No enrolled student records found"
                description="Student performance rows appear for active enrollments within your academic scope."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[13px] text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[var(--nexus-border)] bg-[var(--nexus-surface-subtle)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--nexus-text-secondary)]">
                      <th className="px-5 py-3">Student</th>
                      <th className="px-4 py-3">Roll No</th>
                      <th className="px-4 py-3">Subjects</th>
                      <th className="px-4 py-3 text-right">Attempts</th>
                      <th className="px-4 py-3 text-right">Avg Score</th>
                      <th className="px-4 py-3 text-right">Coding Solved</th>
                      <th className="px-5 py-3 text-right">Peak Risk</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--nexus-divider)]">
                    {filteredStudents.map((stu) => (
                      <tr key={stu.studentId} className="hover:bg-[var(--nexus-surface-subtle)]/45">
                        <td className="px-5 py-3">
                          <p className="font-semibold text-[var(--nexus-text)]">{stu.name}</p>
                          <p className="text-[11px] text-[var(--nexus-text-muted)]">{stu.email}</p>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-[var(--nexus-text-strong)]">{stu.rollNumber || '—'}</td>
                        <td className="px-4 py-3 font-mono text-xs text-[var(--nexus-text-secondary)]">{stu.subjects.join(', ') || '—'}</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">{stu.attemptsCount}</td>
                        <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums">{stu.averagePercentage}%</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">{stu.codingSolved}</td>
                        <td className="px-5 py-3 text-right font-mono tabular-nums">
                          <span className={stu.maxProctoringRisk >= 50 ? 'text-[var(--nexus-danger)] font-semibold' : 'text-[var(--nexus-text-strong)]'}>
                            {stu.maxProctoringRisk}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : filteredProctoring.length === 0 ? (
            <EmptyState
              title="No proctoring sessions recorded"
              description="Proctoring analytics populate once candidates complete monitored assessments."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px] text-left border-collapse">
                <thead>
                  <tr className="border-b border-[var(--nexus-border)] bg-[var(--nexus-surface-subtle)]/70 text-[11px] font-semibold uppercase tracking-wider text-[var(--nexus-text-secondary)]">
                    <th className="px-5 py-3">Examination</th>
                    <th className="px-4 py-3 text-right">Sessions</th>
                    <th className="px-4 py-3 text-right">Avg Risk</th>
                    <th className="px-4 py-3 text-right">High Risk</th>
                    <th className="px-4 py-3 text-right">Security Violations</th>
                    <th className="px-5 py-3 text-right">Behavioral Warnings</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--nexus-divider)]">
                  {filteredProctoring.map((row) => (
                    <tr key={row.examId} className="hover:bg-[var(--nexus-surface-subtle)]/45">
                      <td className="px-5 py-3">
                        <p className="font-semibold text-[var(--nexus-text)]">{row.title}</p>
                        <p className="font-mono text-[11px] text-[var(--nexus-text-muted)]">{row.subjectCode}</p>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">{row.totalSessions}</td>
                      <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums">{row.averageRiskScore}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        <span className={row.highRiskSessions > 0 ? 'text-[var(--nexus-danger)] font-semibold' : 'text-[var(--nexus-text-secondary)]'}>
                          {row.highRiskSessions}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">{row.securityViolations}</td>
                      <td className="px-5 py-3 text-right font-mono tabular-nums">{row.behavioralWarnings}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
    </Shell>
  );
}
