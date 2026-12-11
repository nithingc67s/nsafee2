import { Router } from 'express';
import mongoose from 'mongoose';
import Examination from '../models/Examination.js';
import ExamAttempt from '../models/ExamAttempt.js';
import Result from '../models/Result.js';
import ProctoringSession from '../models/ProctoringSession.js';
import Enrollment from '../models/Enrollment.js';
import CodingSubmission from '../models/CodingSubmission.js';
import Subject from '../models/Subject.js';
import { authenticateUser } from '../middleware/authMiddleware.js';
import { authorizeRoles, getFacultySubjectIds } from '../middleware/rbacMiddleware.js';
import { recordAudit } from '../utils/auditLogger.js';

const router = Router();
router.use(authenticateUser, authorizeRoles('ADMIN', 'FACULTY'));

function escapeCsvCell(value) {
  let str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

async function getScopedSubjectIds(user) {
  if (user.role === 'FACULTY') {
    const ids = await getFacultySubjectIds(user._id);
    return ids.map((id) => new mongoose.Types.ObjectId(id));
  }
  const all = await Subject.find().select('_id').lean();
  return all.map((s) => s._id);
}

async function buildReportsData(user) {
  const subjectObjectIds = await getScopedSubjectIds(user);
  const exams = await Examination.find({ subjectId: { $in: subjectObjectIds } })
    .populate('subjectId', 'code name')
    .sort({ createdAt: -1 })
    .lean();
  const examIds = exams.map((e) => e._id);

  const [attempts, results, sessions, enrollments] = await Promise.all([
    ExamAttempt.find({ examId: { $in: examIds } }).select('examId studentId status').lean(),
    Result.find({ examId: { $in: examIds } })
      .populate('studentId', 'name email rollNumber')
      .lean(),
    ProctoringSession.find({ examId: { $in: examIds } })
      .populate('studentId', 'name email rollNumber')
      .lean(),
    Enrollment.find({ subjectId: { $in: subjectObjectIds }, status: 'ACTIVE' })
      .populate('studentId', 'name email rollNumber batch section status')
      .populate('subjectId', 'code name')
      .lean()
  ]);

  // 1. Exam Performance Reports
  const examReports = exams.map((ex) => {
    const exId = String(ex._id);
    const exAttempts = attempts.filter((a) => String(a.examId) === exId);
    const exResults = results.filter((r) => String(r.examId) === exId);
    const exSessions = sessions.filter((s) => String(s.examId) === exId);
    const avgPct =
      exResults.length > 0
        ? Number((exResults.reduce((sum, r) => sum + (r.percentage || 0), 0) / exResults.length).toFixed(1))
        : 0;
    const passRate =
      exResults.length > 0
        ? Number(((exResults.filter((r) => r.passed).length / exResults.length) * 100).toFixed(1))
        : 0;
    const flaggedCount = exSessions.filter((s) => s.requiresHumanReview || s.riskLevel === 'HIGH').length;
    return {
      examId: exId,
      title: ex.title,
      subjectCode: ex.subjectId?.code || 'N/A',
      subjectName: ex.subjectId?.name || '',
      status: ex.status,
      totalMarks: ex.totalMarks,
      attemptsCount: exAttempts.length,
      evaluatedCount: exResults.length,
      publishedCount: exResults.filter((r) => r.isPublished).length,
      averagePercentage: avgPct,
      passRatePercentage: passRate,
      flaggedSessions: flaggedCount
    };
  });

  // 2. Proctoring Integrity Reports
  const proctoringReports = exams.map((ex) => {
    const exId = String(ex._id);
    const exSessions = sessions.filter((s) => String(s.examId) === exId);
    const avgRisk =
      exSessions.length > 0
        ? Number((exSessions.reduce((sum, s) => sum + (s.riskScore || 0), 0) / exSessions.length).toFixed(1))
        : 0;
    const totalSecurityViolations = exSessions.reduce((sum, s) => sum + (s.securityViolationsCount || 0), 0);
    const totalBehavioralWarnings = exSessions.reduce((sum, s) => sum + (s.behavioralWarningsCount || 0), 0);
    const highRiskCount = exSessions.filter((s) => ['HIGH', 'CRITICAL'].includes(s.riskLevel)).length;
    return {
      examId: exId,
      title: ex.title,
      subjectCode: ex.subjectId?.code || 'N/A',
      totalSessions: exSessions.length,
      averageRiskScore: avgRisk,
      highRiskSessions: highRiskCount,
      securityViolations: totalSecurityViolations,
      behavioralWarnings: totalBehavioralWarnings
    };
  });

  // 3. Student Performance Reports (scoped to enrolled students in allowed subjects)
  const studentMap = new Map();
  for (const en of enrollments) {
    const stu = en.studentId;
    if (!stu?._id) continue;
    const sid = String(stu._id);
    if (!studentMap.has(sid)) {
      studentMap.set(sid, {
        studentId: sid,
        name: stu.name,
        email: stu.email,
        rollNumber: stu.rollNumber || '',
        batch: stu.batch || '',
        section: stu.section || '',
        subjects: []
      });
    }
    if (en.subjectId?.code) {
      studentMap.get(sid).subjects.push(en.subjectId.code);
    }
  }

  const studentIds = [...studentMap.keys()].map((id) => new mongoose.Types.ObjectId(id));
  const acceptedCoding = studentIds.length
    ? await CodingSubmission.aggregate([
        { $match: { studentId: { $in: studentIds }, verdict: 'ACCEPTED' } },
        { $group: { _id: '$studentId', solvedProblems: { $addToSet: '$problemId' } } }
      ])
    : [];
  const codingSolvedMap = new Map(acceptedCoding.map((row) => [String(row._id), row.solvedProblems.length]));

  const studentReports = [...studentMap.values()].map((stu) => {
    const stuAttempts = attempts.filter((a) => String(a.studentId) === stu.studentId);
    const stuResults = results.filter((r) => String(r.studentId?._id || r.studentId) === stu.studentId);
    const stuSessions = sessions.filter((s) => String(s.studentId?._id || s.studentId) === stu.studentId);
    const avgPct =
      stuResults.length > 0
        ? Number((stuResults.reduce((sum, r) => sum + (r.percentage || 0), 0) / stuResults.length).toFixed(1))
        : 0;
    const maxRisk =
      stuSessions.length > 0 ? Math.max(...stuSessions.map((s) => Number(s.riskScore || 0))) : 0;

    return {
      ...stu,
      subjectsCount: stu.subjects.length,
      attemptsCount: stuAttempts.length,
      evaluatedCount: stuResults.length,
      averagePercentage: avgPct,
      codingSolved: codingSolvedMap.get(stu.studentId) || 0,
      maxProctoringRisk: maxRisk
    };
  });

  return { examReports, proctoringReports, studentReports };
}

router.get('/overview', async (req, res, next) => {
  try {
    const report = await buildReportsData(req.user);
    return res.json(report);
  } catch (err) {
    return next(err);
  }
});

router.get('/export', async (req, res, next) => {
  try {
    const type = String(req.query.type || 'exams').toLowerCase();
    const { examReports, proctoringReports, studentReports } = await buildReportsData(req.user);

    let header = [];
    let rows = [];
    let filename = 'nsafee-report.csv';

    if (type === 'proctoring') {
      filename = 'nsafee-proctoring-report.csv';
      header = ['Exam Title', 'Subject', 'Sessions', 'Avg Risk', 'High Risk Sessions', 'Security Violations', 'Behavioral Warnings'];
      rows = proctoringReports.map((r) => [
        r.title,
        r.subjectCode,
        r.totalSessions,
        r.averageRiskScore,
        r.highRiskSessions,
        r.securityViolations,
        r.behavioralWarnings
      ]);
    } else if (type === 'students') {
      filename = 'nsafee-student-performance.csv';
      header = ['Student Name', 'Email', 'Roll Number', 'Subjects', 'Attempts', 'Evaluated', 'Avg Score (%)', 'Coding Solved', 'Peak Risk'];
      rows = studentReports.map((r) => [
        r.name,
        r.email,
        r.rollNumber,
        r.subjects.join('; '),
        r.attemptsCount,
        r.evaluatedCount,
        r.averagePercentage,
        r.codingSolved,
        r.maxProctoringRisk
      ]);
    } else {
      filename = 'nsafee-exam-performance.csv';
      header = ['Exam Title', 'Subject', 'Status', 'Total Marks', 'Attempts', 'Evaluated', 'Published', 'Avg Score (%)', 'Pass Rate (%)', 'Flagged Sessions'];
      rows = examReports.map((r) => [
        r.title,
        r.subjectCode,
        r.status,
        r.totalMarks,
        r.attemptsCount,
        r.evaluatedCount,
        r.publishedCount,
        r.averagePercentage,
        r.passRatePercentage,
        r.flaggedSessions
      ]);
    }

    const csv = [
      header.map(escapeCsvCell).join(','),
      ...rows.map((row) => row.map(escapeCsvCell).join(','))
    ].join('\n');

    await recordAudit({
      req,
      action: 'REPORT_EXPORTED',
      entityType: 'Report',
      entityId: req.user._id,
      metadata: { type, rowCount: rows.length }
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(csv);
  } catch (err) {
    return next(err);
  }
});

export default router;
