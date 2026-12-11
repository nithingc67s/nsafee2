import React, { useCallback, useEffect, useState } from 'react';
import { Building2, GraduationCap, BookOpen, UserCheck, Users } from 'lucide-react';
import { AdminLayout } from '../components/layouts/RoleLayouts.jsx';
import {
  Button,
  Card,
  CardHeader,
  EmptyState,
  InputField,
  SelectField,
  StatusIndicator,
  Tabs,
  TextareaField
} from '../components/ui/index.jsx';
import { api, getErrorMessage } from '../services/api.js';
import { useToast } from '../context/ToastContext.jsx';

export function AcademicsPage() {
  const { showToast } = useToast();
  const [tab, setTab] = useState('departments');
  const [departments, setDepartments] = useState([]);
  const [courses, setCourses] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [assignments, setAssignments] = useState([]);
  const [enrollments, setEnrollments] = useState([]);
  const [users, setUsers] = useState([]);

  const [deptForm, setDeptForm] = useState({ code: '', name: '', description: '' });
  const [courseForm, setCourseForm] = useState({ code: '', name: '', departmentId: '', durationSemesters: 8 });
  const [subjectForm, setSubjectForm] = useState({ code: '', name: '', courseId: '', departmentId: '', semester: 1, credits: 4, syllabusSummary: '' });
  const [assignForm, setAssignForm] = useState({ facultyId: '', subjectId: '', academicYear: '2026-27', section: 'A' });
  const [enrollForm, setEnrollForm] = useState({ studentId: '', subjectId: '', academicYear: '2026-27' });
  const [bulkSubjectId, setBulkSubjectId] = useState('');
  const [bulkStudentIds, setBulkStudentIds] = useState([]);

  const loadAll = useCallback(async () => {
    try {
      const [d, c, s, a, e, u] = await Promise.all([
        api.get('/academics/departments'),
        api.get('/academics/courses'),
        api.get('/academics/subjects'),
        api.get('/academics/faculty-assignments'),
        api.get('/academics/enrollments'),
        api.get('/users')
      ]);
      setDepartments(d.data.departments || []);
      setCourses(c.data.courses || []);
      setSubjects(s.data.subjects || []);
      setAssignments(a.data.assignments || []);
      setEnrollments(e.data.enrollments || []);
      setUsers(u.data.users || []);
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  }, [showToast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const facultyList = users.filter((u) => u.role === 'FACULTY');
  const studentList = users.filter((u) => u.role === 'STUDENT');

  const academicTabs = [
    { id: 'departments', label: 'Departments', count: departments.length, icon: Building2 },
    { id: 'courses', label: 'Courses', count: courses.length, icon: GraduationCap },
    { id: 'subjects', label: 'Subjects', count: subjects.length, icon: BookOpen },
    { id: 'assignments', label: 'Faculty Assignments', count: assignments.length, icon: UserCheck },
    { id: 'enrollments', label: 'Student Enrollments', count: enrollments.length, icon: Users }
  ];

  return (
    <AdminLayout
      title="Academic Structure"
      subtitle="Departments, courses, subjects, faculty assignments, and student enrollments"
    >
      <div className="mb-6">
        <Tabs tabs={academicTabs} activeId={tab} onChange={setTab} />
      </div>

      {tab === 'departments' && (
        <div className="grid lg:grid-cols-12 gap-6">
          <Card className="lg:col-span-4 h-fit">
            <CardHeader title="New Department" subtitle="Register an academic department" className="mb-4" />
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await api.post('/academics/departments', deptForm);
                  setDeptForm({ code: '', name: '', description: '' });
                  showToast('Department added.', 'success');
                  loadAll();
                } catch (err) {
                  showToast(getErrorMessage(err), 'error');
                }
              }}
              className="space-y-3"
            >
              <InputField
                label="Department Code"
                required
                placeholder="e.g., ECE"
                value={deptForm.code}
                onChange={(e) => setDeptForm({ ...deptForm, code: e.target.value })}
              />
              <InputField
                label="Department Name"
                required
                placeholder="Electronics & Communication"
                value={deptForm.name}
                onChange={(e) => setDeptForm({ ...deptForm, name: e.target.value })}
              />
              <TextareaField
                label="Description"
                rows={3}
                placeholder="Overview of academic scope..."
                value={deptForm.description}
                onChange={(e) => setDeptForm({ ...deptForm, description: e.target.value })}
              />
              <Button type="submit" variant="primary" className="w-full">
                Save Department
              </Button>
            </form>
          </Card>

          <Card className="lg:col-span-8">
            <CardHeader title={`Departments (${departments.length})`} className="mb-4" />
            {departments.length === 0 ? (
              <EmptyState title="No departments yet" description="Add your first department on the left." />
            ) : (
              <div className="divide-y divide-[var(--nexus-divider)]">
                {departments.map((d) => (
                  <div key={d._id} className="py-3.5 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <p className="font-semibold text-[var(--nexus-text)]">
                        <span className="font-mono text-xs font-semibold text-[var(--nexus-primary)] mr-2">{d.code}</span>
                        {d.name}
                      </p>
                      {d.description && (
                        <p className="text-xs text-[var(--nexus-text-secondary)] mt-0.5">{d.description}</p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === 'courses' && (
        <div className="grid lg:grid-cols-12 gap-6">
          <Card className="lg:col-span-4 h-fit">
            <CardHeader title="New Course" subtitle="Create a degree program" className="mb-4" />
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await api.post('/academics/courses', courseForm);
                  setCourseForm({ code: '', name: '', departmentId: '', durationSemesters: 8 });
                  showToast('Course added.', 'success');
                  loadAll();
                } catch (err) {
                  showToast(getErrorMessage(err), 'error');
                }
              }}
              className="space-y-3"
            >
              <InputField
                label="Course Code"
                required
                placeholder="e.g., BTECH-CSE"
                value={courseForm.code}
                onChange={(e) => setCourseForm({ ...courseForm, code: e.target.value })}
              />
              <InputField
                label="Course Name"
                required
                placeholder="B.Tech Computer Science"
                value={courseForm.name}
                onChange={(e) => setCourseForm({ ...courseForm, name: e.target.value })}
              />
              <SelectField
                label="Department"
                required
                value={courseForm.departmentId}
                onChange={(e) => setCourseForm({ ...courseForm, departmentId: e.target.value })}
              >
                <option value="">Select Department</option>
                {departments.map((d) => (
                  <option key={d._id} value={d._id}>
                    {d.code} — {d.name}
                  </option>
                ))}
              </SelectField>
              <InputField
                label="Duration (Semesters)"
                type="number"
                min={1}
                max={16}
                value={courseForm.durationSemesters}
                onChange={(e) => setCourseForm({ ...courseForm, durationSemesters: Number(e.target.value) })}
              />
              <Button type="submit" variant="primary" className="w-full">
                Save Course
              </Button>
            </form>
          </Card>

          <Card className="lg:col-span-8">
            <CardHeader title={`Courses (${courses.length})`} className="mb-4" />
            {courses.length === 0 ? (
              <EmptyState title="No courses yet" description="Create a degree course under a department." />
            ) : (
              <div className="divide-y divide-[var(--nexus-divider)]">
                {courses.map((c) => (
                  <div key={c._id} className="py-3.5 flex items-center justify-between gap-4">
                    <div>
                      <p className="font-semibold text-[var(--nexus-text)]">
                        <span className="font-mono text-xs font-semibold text-[var(--nexus-primary)] mr-2">{c.code}</span>
                        {c.name}
                      </p>
                      <p className="text-xs text-[var(--nexus-text-secondary)] mt-0.5">
                        Department: {c.departmentId?.name || '—'} · {c.durationSemesters} Semesters
                      </p>
                    </div>
                    <StatusIndicator label={`${c.durationSemesters} Sem`} tone="neutral" />
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === 'subjects' && (
        <div className="grid lg:grid-cols-12 gap-6">
          <Card className="lg:col-span-4 h-fit">
            <CardHeader title="New Subject" subtitle="Define a course subject & credits" className="mb-4" />
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await api.post('/academics/subjects', subjectForm);
                  setSubjectForm({ code: '', name: '', courseId: '', departmentId: '', semester: 1, credits: 4, syllabusSummary: '' });
                  showToast('Subject created.', 'success');
                  loadAll();
                } catch (err) {
                  showToast(getErrorMessage(err), 'error');
                }
              }}
              className="space-y-3"
            >
              <InputField
                label="Subject Code"
                required
                placeholder="e.g., CS405"
                value={subjectForm.code}
                onChange={(e) => setSubjectForm({ ...subjectForm, code: e.target.value })}
              />
              <InputField
                label="Subject Name"
                required
                placeholder="Operating Systems"
                value={subjectForm.name}
                onChange={(e) => setSubjectForm({ ...subjectForm, name: e.target.value })}
              />
              <SelectField
                label="Department"
                required
                value={subjectForm.departmentId}
                onChange={(e) => setSubjectForm({ ...subjectForm, departmentId: e.target.value })}
              >
                <option value="">Select Department</option>
                {departments.map((d) => (
                  <option key={d._id} value={d._id}>
                    {d.code} — {d.name}
                  </option>
                ))}
              </SelectField>
              <SelectField
                label="Course"
                required
                value={subjectForm.courseId}
                onChange={(e) => setSubjectForm({ ...subjectForm, courseId: e.target.value })}
              >
                <option value="">Select Course</option>
                {courses.map((c) => (
                  <option key={c._id} value={c._id}>
                    {c.code} — {c.name}
                  </option>
                ))}
              </SelectField>
              <div className="grid grid-cols-2 gap-3">
                <InputField
                  label="Semester"
                  type="number"
                  min={1}
                  max={16}
                  value={subjectForm.semester}
                  onChange={(e) => setSubjectForm({ ...subjectForm, semester: Number(e.target.value) })}
                />
                <InputField
                  label="Credits"
                  type="number"
                  min={1}
                  max={12}
                  value={subjectForm.credits}
                  onChange={(e) => setSubjectForm({ ...subjectForm, credits: Number(e.target.value) })}
                />
              </div>
              <TextareaField
                label="Syllabus Summary"
                rows={2}
                placeholder="Core topics covered..."
                value={subjectForm.syllabusSummary}
                onChange={(e) => setSubjectForm({ ...subjectForm, syllabusSummary: e.target.value })}
              />
              <Button type="submit" variant="primary" className="w-full">
                Save Subject
              </Button>
            </form>
          </Card>

          <Card className="lg:col-span-8">
            <CardHeader title={`Subjects (${subjects.length})`} className="mb-4" />
            {subjects.length === 0 ? (
              <EmptyState title="No subjects yet" description="Create a curriculum subject on the left." />
            ) : (
              <div className="divide-y divide-[var(--nexus-divider)]">
                {subjects.map((s) => (
                  <div key={s._id} className="py-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-semibold text-[var(--nexus-text)]">
                        <span className="font-mono text-xs font-semibold text-[var(--nexus-primary)] mr-2">{s.code}</span>
                        {s.name}
                      </p>
                      <StatusIndicator label={`${s.credits} Credits`} tone="neutral" />
                    </div>
                    <p className="text-xs text-[var(--nexus-text-secondary)] mt-0.5">
                      {s.courseId?.code || 'Core'} · Semester {s.semester}
                    </p>
                    {s.syllabusSummary && (
                      <p className="text-xs text-[var(--nexus-text-muted)] mt-1.5 leading-relaxed">
                        {s.syllabusSummary}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === 'assignments' && (
        <div className="grid lg:grid-cols-12 gap-6">
          <Card className="lg:col-span-4 h-fit">
            <CardHeader title="Assign Faculty to Subject" className="mb-4" />
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await api.post('/academics/faculty-assignments', assignForm);
                  showToast('Faculty assigned to subject.', 'success');
                  loadAll();
                } catch (err) {
                  showToast(getErrorMessage(err), 'error');
                }
              }}
              className="space-y-3"
            >
              <SelectField
                label="Faculty Member"
                required
                value={assignForm.facultyId}
                onChange={(e) => setAssignForm({ ...assignForm, facultyId: e.target.value })}
              >
                <option value="">Select Faculty</option>
                {facultyList.map((f) => (
                  <option key={f._id} value={f._id}>
                    {f.name} ({f.email})
                  </option>
                ))}
              </SelectField>
              <SelectField
                label="Subject"
                required
                value={assignForm.subjectId}
                onChange={(e) => setAssignForm({ ...assignForm, subjectId: e.target.value })}
              >
                <option value="">Select Subject</option>
                {subjects.map((s) => (
                  <option key={s._id} value={s._id}>
                    {s.code} — {s.name}
                  </option>
                ))}
              </SelectField>
              <div className="grid grid-cols-2 gap-3">
                <InputField
                  label="Academic Year"
                  value={assignForm.academicYear}
                  onChange={(e) => setAssignForm({ ...assignForm, academicYear: e.target.value })}
                />
                <InputField
                  label="Section"
                  value={assignForm.section}
                  onChange={(e) => setAssignForm({ ...assignForm, section: e.target.value })}
                />
              </div>
              <Button type="submit" variant="primary" className="w-full">
                Assign Faculty
              </Button>
            </form>
          </Card>

          <Card className="lg:col-span-8">
            <CardHeader title={`Active Assignments (${assignments.length})`} className="mb-4" />
            {assignments.length === 0 ? (
              <EmptyState title="No faculty assignments" description="Assign faculty members to subjects on the left." />
            ) : (
              <div className="divide-y divide-[var(--nexus-divider)]">
                {assignments.map((a) => (
                  <div key={a._id} className="py-3 flex items-center justify-between gap-3 text-sm">
                    <div className="min-w-0">
                      <span className="font-semibold text-[var(--nexus-text)]">{a.facultyId?.name}</span>
                      <span className="mx-2 text-[var(--nexus-text-muted)]">→</span>
                      <span className="font-mono text-xs font-semibold text-[var(--nexus-primary)]">
                        {a.subjectId?.code}
                      </span>{' '}
                      <span className="text-[var(--nexus-text-secondary)]">{a.subjectId?.name}</span>
                    </div>
                    <Button
                      variant="ghost"
                      size="xs"
                      className="text-[var(--nexus-danger)] hover:bg-[var(--nexus-danger-soft)]"
                      onClick={async () => {
                        await api.delete(`/academics/faculty-assignments/${a._id}`);
                        loadAll();
                      }}
                    >
                      Remove
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === 'enrollments' && (
        <div className="grid lg:grid-cols-12 gap-6">
          <div className="lg:col-span-4 space-y-5 h-fit">
            <Card>
              <CardHeader title="Enroll Student" className="mb-4" />
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    await api.post('/academics/enrollments', enrollForm);
                    showToast('Student enrolled.', 'success');
                    loadAll();
                  } catch (err) {
                    showToast(getErrorMessage(err), 'error');
                  }
                }}
                className="space-y-3"
              >
                <SelectField
                  label="Student"
                  required
                  value={enrollForm.studentId}
                  onChange={(e) => setEnrollForm({ ...enrollForm, studentId: e.target.value })}
                >
                  <option value="">Select Student</option>
                  {studentList.map((s) => (
                    <option key={s._id} value={s._id}>
                      {s.name} ({s.rollNumber || s.email})
                    </option>
                  ))}
                </SelectField>
                <SelectField
                  label="Subject"
                  required
                  value={enrollForm.subjectId}
                  onChange={(e) => setEnrollForm({ ...enrollForm, subjectId: e.target.value })}
                >
                  <option value="">Select Subject</option>
                  {subjects.map((s) => (
                    <option key={s._id} value={s._id}>
                      {s.code} — {s.name}
                    </option>
                  ))}
                </SelectField>
                <InputField
                  label="Academic Year"
                  value={enrollForm.academicYear}
                  onChange={(e) => setEnrollForm({ ...enrollForm, academicYear: e.target.value })}
                />
                <Button type="submit" variant="primary" className="w-full">
                  Enroll Student
                </Button>
              </form>
            </Card>

            <Card>
              <CardHeader title="Bulk Enroll Students" className="mb-4" />
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!bulkSubjectId || bulkStudentIds.length === 0) return;
                  try {
                    const res = await api.post('/academics/enrollments/bulk', {
                      subjectId: bulkSubjectId,
                      studentIds: bulkStudentIds,
                      academicYear: enrollForm.academicYear || '2026-27'
                    });
                    showToast(
                      `Bulk enrolled ${res.data.createdCount} student(s) (${res.data.skippedCount} skipped).`,
                      'success'
                    );
                    setBulkStudentIds([]);
                    loadAll();
                  } catch (err) {
                    showToast(getErrorMessage(err), 'error');
                  }
                }}
                className="space-y-3"
              >
                <SelectField
                  label="Target Subject"
                  required
                  value={bulkSubjectId}
                  onChange={(e) => setBulkSubjectId(e.target.value)}
                >
                  <option value="">Select Target Subject</option>
                  {subjects.map((s) => (
                    <option key={s._id} value={s._id}>
                      {s.code} — {s.name}
                    </option>
                  ))}
                </SelectField>
                <div className="max-h-40 overflow-y-auto border border-[var(--nexus-border)] rounded-xl p-2.5 space-y-1.5 bg-[var(--nexus-surface-subtle)]/40">
                  {studentList.map((stu) => (
                    <label key={stu._id} className="flex items-center gap-2 text-xs text-[var(--nexus-text-strong)] cursor-pointer">
                      <input
                        type="checkbox"
                        className="accent-[var(--nexus-primary)]"
                        checked={bulkStudentIds.includes(stu._id)}
                        onChange={(e) =>
                          setBulkStudentIds((prev) =>
                            e.target.checked ? [...prev, stu._id] : prev.filter((id) => id !== stu._id)
                          )
                        }
                      />
                      <span className="truncate">{stu.name} ({stu.rollNumber || stu.email})</span>
                    </label>
                  ))}
                </div>
                <Button
                  type="submit"
                  variant="secondary"
                  size="sm"
                  className="w-full"
                  disabled={!bulkSubjectId || bulkStudentIds.length === 0}
                >
                  Enroll {bulkStudentIds.length} Selected
                </Button>
              </form>
            </Card>
          </div>

          <Card className="lg:col-span-8">
            <CardHeader title={`Student Enrollments (${enrollments.length})`} className="mb-4" />
            {enrollments.length === 0 ? (
              <EmptyState title="No enrollments yet" description="Enroll students individually or in bulk on the left." />
            ) : (
              <div className="divide-y divide-[var(--nexus-divider)]">
                {enrollments.map((en) => (
                  <div key={en._id} className="py-3 flex items-center justify-between gap-3 text-sm">
                    <div className="min-w-0">
                      <span className="font-semibold text-[var(--nexus-text)]">{en.studentId?.name}</span>
                      <span className="mx-2 text-[var(--nexus-text-muted)]">→</span>
                      <span className="font-mono text-xs font-semibold text-[var(--nexus-primary)]">
                        {en.subjectId?.code}
                      </span>{' '}
                      <span className="text-[var(--nexus-text-secondary)]">{en.subjectId?.name}</span>
                    </div>
                    <Button
                      variant="ghost"
                      size="xs"
                      className="text-[var(--nexus-danger)] hover:bg-[var(--nexus-danger-soft)]"
                      onClick={async () => {
                        await api.delete(`/academics/enrollments/${en._id}`);
                        loadAll();
                      }}
                    >
                      Unenroll
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}
    </AdminLayout>
  );
}
