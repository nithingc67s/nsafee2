import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Users, CheckCircle2, Award, Code2 } from 'lucide-react';
import { FacultyLayout } from '../components/layouts/RoleLayouts.jsx';
import {
  Card,
  CardHeader,
  FilterBar,
  KPICard,
  SearchField,
  StatusIndicator,
  SkeletonTable,
  EmptyState,
  ErrorState
} from '../components/ui/index.jsx';
import { api, getErrorMessage } from '../services/api.js';

export function FacultyStudentsPage() {
  const [students, setStudents] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [subjectFilter, setSubjectFilter] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [stuRes, subRes] = await Promise.all([
        api.get('/academics/my-students', {
          params: {
            subjectId: subjectFilter || undefined,
            search: search || undefined
          }
        }),
        api.get('/academics/subjects')
      ]);
      setStudents(stuRes.data.students || []);
      setSubjects(subRes.data.subjects || []);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [subjectFilter, search]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const metrics = useMemo(() => {
    const total = students.length;
    const active = students.filter((s) => s.status === 'ACTIVE').length;
    const avgScore = total
      ? Math.round(students.reduce((sum, s) => sum + Number(s.averageScore || 0), 0) / total)
      : 0;
    const codingTotal = students.reduce((sum, s) => sum + Number(s.codingSolved || 0), 0);
    return { total, active, avgScore, codingTotal };
  }, [students]);

  return (
    <FacultyLayout
      title="My Enrolled Students"
      subtitle="Students scoped strictly to your assigned subjects with examination and coding progress"
    >
      {error && <ErrorState message={error} onRetry={loadData} />}

      <div className="space-y-6">
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <KPICard
            label="Enrolled Students"
            value={metrics.total}
            helper={`Across ${subjects.length} assigned subject(s)`}
            icon={Users}
            tone="primary"
          />
          <KPICard
            label="Active Roster"
            value={metrics.active}
            helper="Eligible for live exams"
            icon={CheckCircle2}
            tone="success"
          />
          <KPICard
            label="Cohort Avg Score"
            value={`${metrics.avgScore}%`}
            helper="Finalized exam average"
            icon={Award}
            tone="cyan"
          />
          <KPICard
            label="Coding Submissions Solved"
            value={metrics.codingTotal}
            helper="Cumulative sandbox passes"
            icon={Code2}
            tone="neutral"
          />
        </div>

        <Card>
          <CardHeader
            title={`Student Directory (${students.length})`}
            subtitle="Filter by assigned subject or search candidate identity"
            className="mb-4"
          />

          <FilterBar className="mb-5">
            <SearchField
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onClear={() => setSearch('')}
              placeholder="Search student name, email, or roll number..."
              className="flex-1 min-w-[240px]"
            />
            <select
              aria-label="Filter by assigned subject"
              value={subjectFilter}
              onChange={(e) => setSubjectFilter(e.target.value)}
              className="px-3.5 py-2 text-sm border border-[#E5E7EF] rounded-xl bg-white text-[#0F172A] focus:outline-none focus:border-[#4F46E5]"
            >
              <option value="">All Assigned Subjects</option>
              {subjects.map((sub) => (
                <option key={sub._id} value={sub._id}>
                  {sub.code} — {sub.name}
                </option>
              ))}
            </select>
          </FilterBar>

          {loading ? (
            <SkeletonTable rows={6} cols={7} />
          ) : students.length === 0 ? (
            <EmptyState
              icon={Users}
              title="No enrolled students found"
              description="Students enrolled in your assigned subjects will appear here automatically."
            />
          ) : (
            <div className="overflow-x-auto -mx-5 sm:-mx-6 px-5 sm:px-6">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-y border-[#EEF0F6] bg-[#F6F7FB]/80 text-[11px] font-semibold text-[#64748B] uppercase tracking-wider">
                    <th className="py-3 px-3">Student</th>
                    <th className="py-3 px-3">Roll No</th>
                    <th className="py-3 px-3">Batch / Section</th>
                    <th className="py-3 px-3">Assigned Subjects</th>
                    <th className="py-3 px-3 text-right">Attempts</th>
                    <th className="py-3 px-3 text-right">Avg Score</th>
                    <th className="py-3 px-3 text-right">Coding Solved</th>
                    <th className="py-3 px-3 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF0F6]">
                  {students.map((stu) => (
                    <tr key={stu._id} className="hover:bg-[#F6F7FB]/70 transition-colors">
                      <td className="py-3 px-3">
                        <p className="font-semibold text-[#0F172A]">{stu.name}</p>
                        <p className="text-[11px] text-[#64748B]">{stu.email}</p>
                      </td>
                      <td className="py-3 px-3 font-mono text-[#334155]">{stu.rollNumber || '—'}</td>
                      <td className="py-3 px-3 text-[#475569]">
                        {[stu.batch, stu.section ? `Sec ${stu.section}` : ''].filter(Boolean).join(' · ') || '—'}
                      </td>
                      <td className="py-3 px-3 font-mono text-[#4F46E5] font-medium">
                        {stu.subjects.map((s) => s.code).join(', ')}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-[#334155]">
                        {stu.attemptsCount}
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-semibold tabular-nums text-[#0F172A]">
                        {stu.averageScore}%
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-[#334155]">
                        {stu.codingSolved}
                      </td>
                      <td className="py-3 px-3 text-right">
                        <StatusIndicator
                          label={stu.status}
                          tone={stu.status === 'ACTIVE' ? 'success' : 'danger'}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </FacultyLayout>
  );
}
