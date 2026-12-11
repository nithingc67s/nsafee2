import { Router } from 'express';
import mongoose from 'mongoose';
import User from '../models/User.js';
import Department from '../models/Department.js';
import Course from '../models/Course.js';
import Subject from '../models/Subject.js';
import Enrollment from '../models/Enrollment.js';
import Question from '../models/Question.js';
import Examination from '../models/Examination.js';
import ExamAttempt from '../models/ExamAttempt.js';
import Evaluation from '../models/Evaluation.js';
import Result from '../models/Result.js';
import ProctoringSession from '../models/ProctoringSession.js';
import ProctoringReview from '../models/ProctoringReview.js';
import AIInteraction from '../models/AIInteraction.js';
import AuditLog from '../models/AuditLog.js';
import Viva from '../models/Viva.js';
import CodingProblem from '../models/CodingProblem.js';
import CodingSubmission from '../models/CodingSubmission.js';
import Notification from '../models/Notification.js';
import { authenticateUser } from '../middleware/authMiddleware.js';
import { authorizeRoles, getFacultySubjectIds, getStudentSubjectIds } from '../middleware/rbacMiddleware.js';

const router = Router();
router.use(authenticateUser);

router.get('/admin', authorizeRoles('ADMIN'), async (_req, res, next) => {
  try {
    const [
      userCountsByRole,
      departmentsCount,
      coursesCount,
      subjectsCount,
      examsByStatus,
      resultStats,
      riskDistribution,
      pendingReviews,
      aiStats,
      recentActivity,
      activeExamsCount,
      upcomingExamsCount,
      codingProblemsCount
    ] = await Promise.all([
      User.aggregate([{ $group: { _id: '$role', count: { $sum: 1 } } }]),
      Department.countDocuments(),
      Course.countDocuments(),
      Subject.countDocuments(),
      Examination.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
      Result.aggregate([
        {
          $group: {
            _id: null,
            avgPercentage: { $avg: '$percentage' },
            passCount: { $sum: { $cond: ['$passed', 1, 0] } },
            totalResults: { $sum: 1 }
          }
        }
      ]),
      ProctoringSession.aggregate([{ $group: { _id: '$riskLevel', count: { $sum: 1 } } }]),
      ProctoringReview.countDocuments({ decision: 'PENDING' }),
      AIInteraction.aggregate([
        { $group: { _id: '$feature', count: { $sum: 1 }, avgLatencyMs: { $avg: '$latencyMs' } } }
      ]),
      AuditLog.find().populate('actorId', 'name role').sort({ createdAt: -1 }).limit(8).lean(),
      Examination.countDocuments({ status: 'IN_PROGRESS' }),
      Examination.countDocuments({ status: { $in: ['SCHEDULED', 'PUBLISHED'] } }),
      CodingProblem.countDocuments({ isPublished: true })
    ]);

    const roleMap = Object.fromEntries(userCountsByRole.map((r) => [r._id, r.count]));
    const summaryResult = resultStats[0] || { avgPercentage: 0, passCount: 0, totalResults: 0 };

    return res.json({
      kpis: {
        totalUsers: (roleMap.ADMIN || 0) + (roleMap.FACULTY || 0) + (roleMap.STUDENT || 0),
        admins: roleMap.ADMIN || 0,
        faculty: roleMap.FACULTY || 0,
        students: roleMap.STUDENT || 0,
        departments: departmentsCount,
        courses: coursesCount,
        subjects: subjectsCount,
        activeExams: activeExamsCount,
        upcomingExams: upcomingExamsCount,
        codingProblems: codingProblemsCount,
        pendingProctoringReviews: pendingReviews,
        averageScorePercentage: Number((summaryResult.avgPercentage || 0).toFixed(1)),
        passRatePercentage:
          summaryResult.totalResults > 0
            ? Number(((summaryResult.passCount / summaryResult.totalResults) * 100).toFixed(1))
            : 0
      },
      examsByStatus: examsByStatus.map((e) => ({ status: e._id, count: e.count })),
      riskDistribution: riskDistribution.map((r) => ({ level: r._id, count: r.count })),
      aiUsageByFeature: aiStats.map((a) => ({
        feature: a._id,
        count: a.count,
        avgLatencyMs: Math.round(a.avgLatencyMs || 0)
      })),
      recentActivity: recentActivity.map((log) => ({
        id: String(log._id),
        action: log.action,
        entityType: log.entityType,
        actorName: log.actorId?.name || 'System',
        actorRole: log.actorRole,
        createdAt: log.createdAt
      }))
    });
  } catch (err) {
    return next(err);
  }
});

router.get('/faculty', authorizeRoles('FACULTY', 'ADMIN'), async (req, res, next) => {
  try {
    const subjectIds =
      req.user.role === 'FACULTY'
        ? await getFacultySubjectIds(req.user._id)
        : (await Subject.find().select('_id').lean()).map((s) => String(s._id));

    const subjectObjectIds = subjectIds.map((id) => new mongoose.Types.ObjectId(id));
    const exams = await Examination.find({ subjectId: { $in: subjectObjectIds } })
      .populate('subjectId', 'code name')
      .select('_id title status startTime endTime durationMinutes subjectId')
      .sort({ startTime: 1 })
      .lean();
    const examIds = exams.map((e) => e._id);

    const [
      questionCount,
      enrolledStudentsDistinct,
      activeSessionsCount,
      pendingEvaluations,
      pendingReviews,
      questionsByDifficulty,
      examPerformance,
      proctoringAlerts
    ] = await Promise.all([
      Question.countDocuments({ subjectId: { $in: subjectObjectIds }, isActive: true }),
      Enrollment.distinct('studentId', { subjectId: { $in: subjectObjectIds }, status: 'ACTIVE' }),
      ProctoringSession.countDocuments({ examId: { $in: examIds }, status: 'ACTIVE' }),
      Evaluation.countDocuments({ examId: { $in: examIds }, status: { $ne: 'FINALIZED' } }),
      ProctoringReview.countDocuments({ examId: { $in: examIds }, decision: 'PENDING' }),
      Question.aggregate([
        { $match: { subjectId: { $in: subjectObjectIds }, isActive: true } },
        { $group: { _id: '$difficulty', count: { $sum: 1 } } }
      ]),
      Result.aggregate([
        { $match: { examId: { $in: examIds } } },
        {
          $group: {
            _id: '$examId',
            avgPercentage: { $avg: '$percentage' },
            attempts: { $sum: 1 }
          }
        }
      ]),
      ProctoringSession.find({ examId: { $in: examIds }, requiresHumanReview: true })
        .populate('studentId', 'name rollNumber')
        .populate('examId', 'title')
        .sort({ riskScore: -1 })
        .limit(5)
        .lean()
    ]);

    const examTitleMap = new Map(exams.map((e) => [String(e._id), e.title]));
    const upcomingSchedule = exams
      .filter((e) => ['SCHEDULED', 'PUBLISHED', 'IN_PROGRESS'].includes(e.status))
      .slice(0, 5);

    return res.json({
      kpis: {
        assignedSubjects: subjectIds.length,
        totalStudents: enrolledStudentsDistinct.length,
        questionBankSize: questionCount,
        totalExams: exams.length,
        upcomingExams: upcomingSchedule.length,
        activeProctoringSessions: activeSessionsCount,
        pendingEvaluations,
        pendingProctoringReviews: pendingReviews
      },
      questionsByDifficulty: questionsByDifficulty.map((d) => ({ difficulty: d._id, count: d.count })),
      examPerformance: examPerformance.map((p) => ({
        examTitle: examTitleMap.get(String(p._id)) || 'Exam',
        avgPercentage: Number((p.avgPercentage || 0).toFixed(1)),
        attempts: p.attempts
      })),
      upcomingSchedule,
      proctoringAlerts: proctoringAlerts.map((s) => ({
        id: String(s._id),
        studentName: s.studentId?.name || 'Candidate',
        examTitle: s.examId?.title || 'Examination',
        riskScore: s.riskScore,
        riskLevel: s.riskLevel,
        status: s.status
      }))
    });
  } catch (err) {
    return next(err);
  }
});

router.get('/student', authorizeRoles('STUDENT'), async (req, res, next) => {
  try {
    const subjectIds = await getStudentSubjectIds(req.user._id);
    const [
      subjects,
      attemptsCount,
      publishedResults,
      upcomingExamsList,
      vivasCount,
      totalCodingProblems,
      codingSubmissions,
      recentNotifications
    ] = await Promise.all([
      Subject.find({ _id: { $in: subjectIds } }).populate('courseId', 'code name').lean(),
      ExamAttempt.countDocuments({ studentId: req.user._id }),
      Result.find({ studentId: req.user._id, isPublished: true })
        .populate('examId', 'title')
        .sort({ publishedAt: 1 })
        .lean(),
      Examination.find({
        subjectId: { $in: subjectIds },
        status: { $in: ['PUBLISHED', 'IN_PROGRESS'] }
      })
        .populate('subjectId', 'code name')
        .sort({ startTime: 1 })
        .limit(4)
        .lean(),
      Viva.countDocuments({ studentId: req.user._id }),
      CodingProblem.countDocuments({ isPublished: true }),
      CodingSubmission.find({ studentId: req.user._id }).select('problemId verdict createdAt').lean(),
      Notification.find({ recipientId: req.user._id }).sort({ createdAt: -1 }).limit(4).lean()
    ]);

    const solvedProblems = new Set(codingSubmissions.filter((s) => s.verdict === 'ACCEPTED').map((s) => String(s.problemId))).size;

    const avgPct =
      publishedResults.length > 0
        ? Number((publishedResults.reduce((s, r) => s + r.percentage, 0) / publishedResults.length).toFixed(1))
        : 0;

    return res.json({
      kpis: {
        enrolledSubjects: subjectIds.length,
        activeExams: upcomingExamsList.length,
        completedAttempts: attemptsCount,
        publishedResults: publishedResults.length,
        averageScore: avgPct,
        assignedVivas: vivasCount,
        codingSolved: solvedProblems,
        codingTotal: totalCodingProblems,
        codingSubmissionsCount: codingSubmissions.length
      },
      subjects,
      upcomingExams: upcomingExamsList,
      scoreTrend: publishedResults.map((r) => ({
        exam: r.examId?.title || 'Exam',
        percentage: r.percentage,
        grade: r.grade
      })),
      recentNotifications
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
