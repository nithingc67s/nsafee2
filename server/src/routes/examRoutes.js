import { Router } from 'express';
import Examination, { VALID_EXAM_TRANSITIONS } from '../models/Examination.js';
import ExamAssignment from '../models/ExamAssignment.js';
import ExamAttempt from '../models/ExamAttempt.js';
import Enrollment from '../models/Enrollment.js';
import Question from '../models/Question.js';
import QuestionPaper from '../models/QuestionPaper.js';
import CodingProblem from '../models/CodingProblem.js';
import CodingSubmission from '../models/CodingSubmission.js';
import Evaluation from '../models/Evaluation.js';
import Result from '../models/Result.js';
import ProctoringSession from '../models/ProctoringSession.js';
import ProctoringEvent from '../models/ProctoringEvent.js';
import { authenticateUser } from '../middleware/authMiddleware.js';
import {
  authorizeExamAccess,
  authorizeFacultyAssignment,
  authorizeRoles,
  getFacultySubjectIds,
  getStudentSubjectIds
} from '../middleware/rbacMiddleware.js';
import { validateBody } from '../middleware/validateMiddleware.js';
import { codeExecRateLimiter } from '../middleware/rateLimitMiddleware.js';
import { createExamSchema } from '../validators/schemas.js';
import { buildInitialEvaluationItems, calculateGrade } from '../utils/gradingEngine.js';
import { runCodeAgainstCases, EXECUTION_LIMITS } from '../utils/codeRunner.js';
import { recordAudit } from '../utils/auditLogger.js';
import { notifyUsers } from '../utils/notificationHelper.js';
import { broadcastToMonitors } from '../utils/wsHub.js';
import {
  emitExamProctoringEvent,
  forceStopStudentStream,
  getActiveExamPublishers
} from '../utils/socketHub.js';

const router = Router();
router.use(authenticateUser);

const VALID_CODING_LANGUAGES = new Set(['javascript', 'python', 'c', 'cpp', 'java']);

async function computeExamTotalMarks(questionsRefs = [], codingTasksRefs = []) {
  let total = 0;

  if (Array.isArray(questionsRefs) && questionsRefs.length > 0) {
    const ids = questionsRefs.map((q) => q.questionId);
    const docs = await Question.find({ _id: { $in: ids } }).select('marks').lean();
    const map = new Map(docs.map((d) => [String(d._id), d.marks]));
    total += questionsRefs.reduce(
      (sum, q) => sum + Number(q.marksOverride ?? map.get(String(q.questionId)) ?? 0),
      0
    );
  }

  if (Array.isArray(codingTasksRefs) && codingTasksRefs.length > 0) {
    const pids = codingTasksRefs.map((c) => c.problemId);
    const pDocs = await CodingProblem.find({ _id: { $in: pids } }).select('points').lean();
    const pMap = new Map(pDocs.map((d) => [String(d._id), d.points]));
    total += codingTasksRefs.reduce(
      (sum, c) => sum + Number(c.marksOverride ?? pMap.get(String(c.problemId)) ?? 20),
      0
    );
  }

  return Number(total.toFixed(2));
}

function sanitizeExamForStudent(examDoc) {
  if (!examDoc) return examDoc;
  const clone = { ...examDoc };

  clone.questions = (clone.questions || []).map((qRef) => {
    const q = qRef.questionId;
    if (!q || typeof q !== 'object') return qRef;
    const { correctAnswers: _c, modelAnswer: _m, rubric: _r, ...safeQ } = q;
    return { ...qRef, questionId: safeQ };
  });

  clone.codingTasks = (clone.codingTasks || []).map((cRef) => {
    const p = cRef.problemId;
    if (!p || typeof p !== 'object') return cRef;
    const allCases = Array.isArray(p.testCases) ? p.testCases : [];
    const publicCases = allCases.filter((tc) => !tc.isHidden);
    const { editorial: _ed, bookmarks: _bm, ...restProblem } = p;
    return {
      ...cRef,
      problemId: {
        ...restProblem,
        testCases: publicCases,
        publicTestCaseCount: publicCases.length,
        hiddenTestCaseCount: allCases.length - publicCases.length,
        totalTestCases: allCases.length
      }
    };
  });

  return clone;
}

function detectSafeExamBrowser(req, sebConfigKeyHash = '') {
  const ua = String(req.headers['user-agent'] || '');
  const sebHeader = String(
    req.headers['x-safeexambrowser-configkeyhash'] ||
      req.headers['x-safeexambrowser-requesthash'] ||
      ''
  ).trim();
  const sebByUa = /\bSEB\//i.test(ua) || /SafeExamBrowser/i.test(ua);
  const sebByHeader = Boolean(sebHeader);
  const detected = sebByUa || sebByHeader;
  const hashMatches = !sebConfigKeyHash || sebHeader === sebConfigKeyHash;
  return {
    detected,
    hashMatches,
    lockdownLevel: detected && hashMatches ? 'SEB_KIOSK' : 'BROWSER_MONITORED'
  };
}

async function finalizeAttemptSubmission({ attempt, exam, status = 'SUBMITTED' }) {
  attempt.status = status;
  attempt.submittedAt = new Date();
  attempt.lastSavedAt = new Date();
  await attempt.save();

  const session = await ProctoringSession.findOneAndUpdate(
    { attemptId: attempt._id },
    {
      $set: {
        status: 'ENDED',
        endedAt: new Date(),
        cameraActive: false,
        'streamState.published': false,
        'streamState.qualityProfile': 'OFFLINE',
        'streamState.connectionQuality': 'OFFLINE',
        'streamState.updatedAt': new Date()
      }
    },
    { returnDocument: 'after' }
  );

  forceStopStudentStream(exam._id, attempt.studentId, `Examination attempt ${status.toLowerCase()}.`);

  if (session) {
    broadcastToMonitors({
      subjectId: exam.subjectId,
      payload: {
        type: 'PROCTORING_SESSION_ENDED',
        sessionId: String(session._id),
        examId: String(exam._id),
        studentId: String(attempt.studentId),
        riskScore: session.riskScore,
        riskLevel: session.riskLevel
      }
    });

    emitExamProctoringEvent(exam._id, 'proctoring:session-ended', {
      sessionId: String(session._id),
      attemptId: String(attempt._id),
      studentId: String(attempt.studentId),
      attemptStatus: status,
      sessionStatus: 'ENDED',
      riskScore: session.riskScore,
      riskLevel: session.riskLevel,
      endedAt: session.endedAt
    });
  }

  const questionIds = (exam.questions || []).map((q) => q.questionId);
  const questionDocs = await Question.find({ _id: { $in: questionIds } }).lean();
  const questionMap = new Map(questionDocs.map((q) => [String(q._id), q]));
  const built = buildInitialEvaluationItems(exam, questionMap, attempt.answers);

  // Add server-calculated marks from unified coding tasks attached to this exam
  let codingMaxMarks = 0;
  let codingMarksAwarded = 0;
  const codingTaskRefs = exam.codingTasks || [];
  if (codingTaskRefs.length > 0) {
    const probIds = codingTaskRefs.map((c) => c.problemId);
    const probs = await CodingProblem.find({ _id: { $in: probIds } }).select('points').lean();
    const probMap = new Map(probs.map((p) => [String(p._id), p]));
    const scoreMap = new Map(
      (attempt.codingTaskScores || []).map((s) => [String(s.problemId), s])
    );

    for (const cRef of codingTaskRefs) {
      const pid = String(cRef.problemId);
      const taskMax = Number(cRef.marksOverride ?? probMap.get(pid)?.points ?? 20);
      const taskScore = scoreMap.get(pid);
      codingMaxMarks += taskMax;
      codingMarksAwarded += Math.min(taskMax, Number(taskScore?.marksAwarded || 0));
    }
  }

  const combinedMaxMarks = Number((built.maxTotalMarks + codingMaxMarks).toFixed(2));
  const combinedAwarded = Number((built.totalMarksAwarded + codingMarksAwarded).toFixed(2));

  const evaluation = await Evaluation.findOneAndUpdate(
    { attemptId: attempt._id },
    {
      $set: {
        examId: exam._id,
        studentId: attempt.studentId,
        items: built.items,
        maxTotalMarks: combinedMaxMarks,
        totalMarksAwarded: combinedAwarded,
        status: built.status,
        finalizedAt: built.finalizedAt
      }
    },
    { upsert: true, returnDocument: 'after' }
  );

  const pct =
    combinedMaxMarks > 0 ? Number(((combinedAwarded / combinedMaxMarks) * 100).toFixed(2)) : 0;
  const integrityStatus = session?.requiresHumanReview ? 'UNDER_REVIEW' : 'CLEAR';

  await Result.findOneAndUpdate(
    { examId: exam._id, studentId: attempt.studentId },
    {
      $set: {
        attemptId: attempt._id,
        evaluationId: evaluation._id,
        marksObtained: combinedAwarded,
        totalMarks: combinedMaxMarks,
        percentage: pct,
        grade: calculateGrade(pct),
        passed: combinedAwarded >= (exam.passingMarks || 0),
        integrityStatus
      }
    },
    { upsert: true, returnDocument: 'after' }
  );

  return { attempt, evaluation };
}

router.get('/', async (req, res, next) => {
  try {
    let filter = {};
    if (req.user.role === 'FACULTY') {
      const subjectIds = await getFacultySubjectIds(req.user._id);
      filter.subjectId = { $in: subjectIds };
    } else if (req.user.role === 'STUDENT') {
      const [subjectIds, directAssignments] = await Promise.all([
        getStudentSubjectIds(req.user._id),
        ExamAssignment.find({ studentId: req.user._id, status: 'ASSIGNED' }).select('examId').lean()
      ]);
      const assignedExamIds = directAssignments.map((a) => a.examId);
      filter = {
        status: {
          $in: ['PUBLISHED', 'IN_PROGRESS', 'COMPLETED', 'EVALUATION_PENDING', 'EVALUATED', 'RESULTS_PUBLISHED']
        },
        $or: [{ _id: { $in: assignedExamIds } }, { subjectId: { $in: subjectIds } }]
      };
    }

    const exams = await Examination.find(filter)
      .populate('subjectId', 'code name')
      .populate('createdBy', 'name')
      .sort({ createdAt: -1 })
      .lean();

    if (req.user.role === 'STUDENT') {
      const attempts = await ExamAttempt.find({ studentId: req.user._id })
        .select('examId status submittedAt expiresAt')
        .lean();
      const attemptMap = new Map(attempts.map((a) => [String(a.examId), a]));
      const enriched = exams.map((e) => ({ ...e, myAttempt: attemptMap.get(String(e._id)) || null }));
      return res.json({ exams: enriched });
    }

    return res.json({ exams });
  } catch (err) {
    return next(err);
  }
});

router.get('/:id', authorizeExamAccess('id'), async (req, res, next) => {
  try {
    const exam = await Examination.findById(req.params.id)
      .populate('subjectId', 'code name')
      .populate('questions.questionId')
      .populate('codingTasks.problemId')
      .lean();

    const payload = req.user.role === 'STUDENT' ? sanitizeExamForStudent(exam) : exam;
    return res.json({ exam: payload });
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/',
  authorizeRoles('ADMIN', 'FACULTY'),
  validateBody(createExamSchema),
  authorizeFacultyAssignment((req) => req.body.subjectId),
  async (req, res, next) => {
    try {
      const start = new Date(req.body.startTime);
      const end = new Date(req.body.endTime);
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
        return res.status(400).json({
          error: 'INVALID_SCHEDULE',
          message: 'End time must be after start time.'
        });
      }

      if (req.body.sourceQuestionPaperId) {
        const linkedPaper = await QuestionPaper.findById(req.body.sourceQuestionPaperId).lean();
        if (!linkedPaper || linkedPaper.status !== 'APPROVED') {
          return res.status(400).json({
            error: 'UNAPPROVED_QUESTION_PAPER',
            message: 'Only faculty-approved question papers can be connected to the examination workflow.'
          });
        }
      }

      const totalMarks = await computeExamTotalMarks(req.body.questions, req.body.codingTasks);
      const exam = await Examination.create({
        ...req.body,
        startTime: start,
        endTime: end,
        totalMarks,
        createdBy: req.user._id,
        status: 'DRAFT'
      });

      const populated = await Examination.findById(exam._id)
        .populate('subjectId', 'code name')
        .populate('questions.questionId')
        .populate('codingTasks.problemId')
        .lean();

      await recordAudit({
        req,
        action: 'EXAM_CREATED',
        entityType: 'Examination',
        entityId: exam._id,
        metadata: {
          assessmentType: exam.assessmentType,
          questionCount: (exam.questions || []).length,
          codingTaskCount: (exam.codingTasks || []).length
        }
      });
      return res.status(201).json({ exam: populated });
    } catch (err) {
      return next(err);
    }
  }
);

router.patch('/:id', authorizeRoles('ADMIN', 'FACULTY'), authorizeExamAccess('id'), async (req, res, next) => {
  try {
    const exam = req.exam;
    if (!['DRAFT', 'SCHEDULED'].includes(exam.status)) {
      return res.status(400).json({
        error: 'EXAM_LOCKED',
        message: 'Cannot edit exam structure once published or active.'
      });
    }
    const fields = [
      'title',
      'description',
      'assessmentType',
      'academicYear',
      'semester',
      'batch',
      'section',
      'startTime',
      'endTime',
      'durationMinutes',
      'passingMarks',
      'instructions',
      'sections',
      'questions',
      'codingTasks',
      'proctoringConfig',
      'settings'
    ];
    for (const f of fields) {
      if (req.body[f] !== undefined) {
        exam[f] = f === 'startTime' || f === 'endTime' ? new Date(req.body[f]) : req.body[f];
      }
    }
    if (exam.endTime <= exam.startTime) {
      return res.status(400).json({ error: 'INVALID_SCHEDULE', message: 'End time must be after start time.' });
    }
    exam.totalMarks = await computeExamTotalMarks(exam.questions, exam.codingTasks);
    await exam.save();

    await recordAudit({
      req,
      action: 'EXAM_UPDATED',
      entityType: 'Examination',
      entityId: exam._id
    });

    const populated = await Examination.findById(exam._id)
      .populate('subjectId', 'code name')
      .populate('questions.questionId')
      .populate('codingTasks.problemId')
      .lean();
    return res.json({ exam: populated });
  } catch (err) {
    return next(err);
  }
});

// Delete a draft examination safely
router.delete('/:id', authorizeRoles('ADMIN', 'FACULTY'), authorizeExamAccess('id'), async (req, res, next) => {
  try {
    const exam = req.exam;
    if (exam.status !== 'DRAFT') {
      return res.status(400).json({
        error: 'EXAM_NOT_DRAFT',
        message: 'Only DRAFT assessments can be deleted. Cancel published assessments instead.'
      });
    }
    await Examination.deleteOne({ _id: exam._id });
    await recordAudit({ req, action: 'EXAM_DRAFT_DELETED', entityType: 'Examination', entityId: exam._id });
    return res.json({ deleted: true });
  } catch (err) {
    return next(err);
  }
});

// Reorder unified task stack (quiz questions + coding tasks + sections)
router.post('/:id/tasks/reorder', authorizeRoles('ADMIN', 'FACULTY'), authorizeExamAccess('id'), async (req, res, next) => {
  try {
    const exam = req.exam;
    if (!['DRAFT', 'SCHEDULED'].includes(exam.status)) {
      return res.status(400).json({ error: 'EXAM_LOCKED', message: 'Cannot reorder tasks after deployment.' });
    }

    const { sections, questions, codingTasks } = req.body || {};
    if (Array.isArray(sections)) exam.sections = sections;
    if (Array.isArray(questions)) exam.questions = questions;
    if (Array.isArray(codingTasks)) exam.codingTasks = codingTasks;

    exam.totalMarks = await computeExamTotalMarks(exam.questions, exam.codingTasks);
    await exam.save();
    return res.json({ exam });
  } catch (err) {
    return next(err);
  }
});

// Student-safe preview of a unified assessment (strips answers & hidden test cases)
router.post('/:id/preview', authorizeRoles('ADMIN', 'FACULTY'), authorizeExamAccess('id'), async (req, res, next) => {
  try {
    const exam = await Examination.findById(req.params.id)
      .populate('subjectId', 'code name')
      .populate('questions.questionId')
      .populate('codingTasks.problemId')
      .lean();

    const sanitized = sanitizeExamForStudent(exam);
    return res.json({
      preview: sanitized,
      summary: {
        totalMarks: sanitized.totalMarks,
        questionCount: (sanitized.questions || []).length,
        codingTaskCount: (sanitized.codingTasks || []).length,
        sectionCount: (sanitized.sections || []).length,
        hiddenTestCasesProtected: true
      }
    });
  } catch (err) {
    return next(err);
  }
});

// Validate & deploy assessment (DRAFT / SCHEDULED -> PUBLISHED + optional auto-assign)
router.post('/:id/deploy', authorizeRoles('ADMIN', 'FACULTY'), authorizeExamAccess('id'), async (req, res, next) => {
  try {
    const exam = req.exam;
    if (!['DRAFT', 'SCHEDULED'].includes(exam.status)) {
      return res.status(400).json({
        error: 'ALREADY_DEPLOYED',
        message: `Assessment is already in ${exam.status} state.`
      });
    }

    const validationErrors = [];
    if (!exam.title || exam.title.trim().length < 3) validationErrors.push('Assessment title is required.');
    if (!exam.subjectId) validationErrors.push('Assigned subject is required.');
    if (!exam.startTime || !exam.endTime || new Date(exam.endTime) <= new Date(exam.startTime)) {
      validationErrors.push('Valid schedule window (end time after start time) is required.');
    }
    if (!exam.durationMinutes || exam.durationMinutes < 5) {
      validationErrors.push('Duration must be at least 5 minutes.');
    }
    const qCount = (exam.questions || []).length;
    const cCount = (exam.codingTasks || []).length;
    if (qCount + cCount === 0) {
      validationErrors.push('Attach at least one Quiz question or Coding task before deploying.');
    }

    if (cCount > 0) {
      const probIds = exam.codingTasks.map((c) => c.problemId);
      const probs = await CodingProblem.find({ _id: { $in: probIds } }).select('title testCases').lean();
      const probMap = new Map(probs.map((p) => [String(p._id), p]));
      for (const cRef of exam.codingTasks) {
        const p = probMap.get(String(cRef.problemId));
        if (!p || !Array.isArray(p.testCases) || p.testCases.length === 0) {
          validationErrors.push(`Coding problem "${p?.title || cRef.problemId}" must have at least one test case.`);
        }
      }
    }

    const totalMarks = await computeExamTotalMarks(exam.questions, exam.codingTasks);
    if (totalMarks <= 0) {
      validationErrors.push('Total assessment marks must be greater than 0.');
    }

    if (validationErrors.length > 0) {
      return res.status(400).json({
        error: 'DEPLOY_VALIDATION_FAILED',
        message: validationErrors.join(' '),
        details: validationErrors
      });
    }

    const previousStatus = exam.status;
    exam.totalMarks = totalMarks;
    exam.status = 'PUBLISHED';
    await exam.save();

    let assignedCount = 0;
    if (req.body?.assignAllEnrolled !== false) {
      const enrollments = await Enrollment.find({ subjectId: exam.subjectId, status: 'ACTIVE' })
        .select('studentId')
        .lean();
      for (const e of enrollments) {
        await ExamAssignment.findOneAndUpdate(
          { examId: exam._id, studentId: e.studentId },
          { $set: { assignedBy: req.user._id, status: 'ASSIGNED' } },
          { upsert: true }
        );
      }
      assignedCount = enrollments.length;

      if (enrollments.length > 0) {
        await notifyUsers({
          recipientIds: enrollments.map((e) => e.studentId),
          senderId: req.user._id,
          type: 'EXAM',
          title: `Assessment Deployed: ${exam.title}`,
          message: `${exam.title} (${totalMarks} marks · ${exam.durationMinutes} min) is now open for scheduled candidates.`,
          link: '/student/exams'
        });
      }
    }

    await recordAudit({
      req,
      action: 'EXAM_DEPLOYED',
      entityType: 'Examination',
      entityId: exam._id,
      metadata: { from: previousStatus, to: 'PUBLISHED', totalMarks, assignedCount }
    });

    const populated = await Examination.findById(exam._id)
      .populate('subjectId', 'code name')
      .populate('questions.questionId')
      .populate('codingTasks.problemId')
      .lean();
    return res.json({ exam: populated, assignedCount });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/transition', authorizeRoles('ADMIN', 'FACULTY'), authorizeExamAccess('id'), async (req, res, next) => {
  try {
    const { nextStatus } = req.body || {};
    const exam = req.exam;
    const allowed = VALID_EXAM_TRANSITIONS[exam.status] || [];
    if (!allowed.includes(nextStatus)) {
      return res.status(400).json({
        error: 'INVALID_STATE_TRANSITION',
        message: `Cannot transition examination from ${exam.status} to ${nextStatus}. Allowed: ${allowed.join(', ') || 'None'}.`
      });
    }

    const totalTaskCount = (exam.questions?.length || 0) + (exam.codingTasks?.length || 0);
    if (['PUBLISHED', 'IN_PROGRESS'].includes(nextStatus) && totalTaskCount === 0) {
      return res.status(400).json({
        error: 'EMPTY_EXAM',
        message: 'Attach at least one question or coding task before publishing or starting the exam.'
      });
    }

    const previousStatus = exam.status;
    exam.status = nextStatus;
    await exam.save();

    await recordAudit({
      req,
      action: 'EXAM_STATE_TRANSITION',
      entityType: 'Examination',
      entityId: exam._id,
      metadata: { from: previousStatus, to: nextStatus }
    });

    if (['PUBLISHED', 'IN_PROGRESS'].includes(nextStatus)) {
      const enrollments = await Enrollment.find({ subjectId: exam.subjectId, status: 'ACTIVE' })
        .select('studentId')
        .lean();
      if (enrollments.length > 0) {
        await notifyUsers({
          recipientIds: enrollments.map((e) => e.studentId),
          senderId: req.user._id,
          type: 'EXAM',
          title: `Examination ${nextStatus === 'IN_PROGRESS' ? 'Live' : 'Published'}: ${exam.title}`,
          message: `${exam.title} is now ${nextStatus.toLowerCase().replace('_', ' ')}.`,
          link: '/student/exams'
        });
      }
    }

    if (['COMPLETED', 'ARCHIVED'].includes(nextStatus)) {
      const activePubs = getActiveExamPublishers(exam._id);
      for (const pub of activePubs) {
        forceStopStudentStream(exam._id, pub.studentId, `Examination transitioned to ${nextStatus}.`);
      }
      emitExamProctoringEvent(exam._id, 'proctoring:exam-ended', {
        status: nextStatus,
        endedAt: new Date().toISOString()
      });
    }

    emitExamProctoringEvent(exam._id, 'proctoring:exam-status-changed', {
      previousStatus,
      status: nextStatus,
      updatedAt: new Date().toISOString()
    });

    const populated = await Examination.findById(exam._id).populate('subjectId', 'code name').lean();
    return res.json({ exam: populated });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/assign', authorizeRoles('ADMIN', 'FACULTY'), authorizeExamAccess('id'), async (req, res, next) => {
  try {
    const exam = req.exam;
    let studentIds = Array.isArray(req.body.studentIds) ? req.body.studentIds : [];
    if (req.body.assignAllEnrolled) {
      const enrollments = await Enrollment.find({ subjectId: exam.subjectId, status: 'ACTIVE' })
        .select('studentId')
        .lean();
      studentIds = enrollments.map((e) => String(e.studentId));
    }

    for (const studentId of studentIds) {
      await ExamAssignment.findOneAndUpdate(
        { examId: exam._id, studentId },
        { $set: { assignedBy: req.user._id, status: 'ASSIGNED' } },
        { upsert: true, returnDocument: 'after' }
      );
    }

    await recordAudit({
      req,
      action: 'EXAM_STUDENTS_ASSIGNED',
      entityType: 'Examination',
      entityId: exam._id,
      metadata: { count: studentIds.length }
    });

    return res.json({ assignedCount: studentIds.length });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/start', authorizeRoles('STUDENT'), authorizeExamAccess('id'), async (req, res, next) => {
  try {
    const exam = req.exam;
    if (!['PUBLISHED', 'IN_PROGRESS'].includes(exam.status)) {
      return res.status(400).json({
        error: 'EXAM_NOT_ACTIVE',
        message: 'This examination is not currently open for attempts.'
      });
    }

    const { cameraGranted = false, fullscreenVerified = false, consentAccepted = false } = req.body || {};
    if (!consentAccepted) {
      return res.status(400).json({
        error: 'CONSENT_REQUIRED',
        message: 'You must accept proctoring and academic integrity consent before starting.'
      });
    }

    const sebCheck = detectSafeExamBrowser(req, exam.proctoringConfig?.sebConfigKeyHash || '');
    if (exam.proctoringConfig?.requireSafeExamBrowser && (!sebCheck.detected || !sebCheck.hashMatches)) {
      return res.status(403).json({
        error: 'SAFE_EXAM_BROWSER_REQUIRED',
        message:
          'This examination requires Safe Exam Browser (SEB) or an institutional kiosk browser with the approved configuration key.'
      });
    }

    let attempt = await ExamAttempt.findOne({ examId: exam._id, studentId: req.user._id });
    if (attempt) {
      if (attempt.status !== 'IN_PROGRESS') {
        return res.status(409).json({
          error: 'ATTEMPT_ALREADY_SUBMITTED',
          message: 'You have already submitted this examination.'
        });
      }
      if (new Date() >= new Date(attempt.expiresAt)) {
        const finalized = await finalizeAttemptSubmission({ attempt, exam, status: 'AUTO_SUBMITTED' });
        return res.status(409).json({
          error: 'ATTEMPT_EXPIRED',
          message: 'Exam timer expired and attempt was auto-submitted.',
          attempt: finalized.attempt
        });
      }
    } else {
      const startedAt = new Date();
      const durationMs = (exam.durationMinutes || 30) * 60 * 1000;
      const computedEnd = new Date(startedAt.getTime() + durationMs);
      const examHardEnd = new Date(exam.endTime);
      const expiresAt = computedEnd < examHardEnd ? computedEnd : examHardEnd;

      attempt = await ExamAttempt.create({
        examId: exam._id,
        studentId: req.user._id,
        status: 'IN_PROGRESS',
        startedAt,
        expiresAt,
        environmentChecks: {
          cameraGranted: Boolean(exam.proctoringConfig?.enabled && cameraGranted),
          fullscreenVerified: Boolean(fullscreenVerified),
          safeExamBrowserDetected: sebCheck.detected,
          lockdownLevel: sebCheck.lockdownLevel,
          consentAccepted: true,
          userAgent: req.headers['user-agent'] || ''
        }
      });
    }

    let session = null;
    if (exam.proctoringConfig?.enabled !== false) {
      session = await ProctoringSession.findOneAndUpdate(
        { attemptId: attempt._id },
        {
          $setOnInsert: {
            attemptId: attempt._id,
            examId: exam._id,
            studentId: req.user._id,
            status: 'ACTIVE',
            startedAt: new Date(),
            policyVersion: exam.proctoringConfig?.policyVersion || 'v2.0'
          },
          $set: {
            lastHeartbeatAt: new Date(),
            cameraActive: Boolean(exam.proctoringConfig?.requireCamera && cameraGranted),
            safeExamBrowserDetected: sebCheck.detected,
            lockdownLevel: sebCheck.lockdownLevel
          }
        },
        { upsert: true, returnDocument: 'after' }
      );

      broadcastToMonitors({
        subjectId: exam.subjectId,
        payload: {
          type: 'PROCTORING_SESSION_STARTED',
          sessionId: String(session._id),
          attemptId: String(attempt._id),
          examId: String(exam._id),
          examTitle: exam.title,
          studentId: String(req.user._id),
          studentName: req.user.name,
          lockdownLevel: sebCheck.lockdownLevel,
          riskScore: session.riskScore,
          riskLevel: session.riskLevel
        }
      });

      emitExamProctoringEvent(exam._id, 'proctoring:session-started', {
        sessionId: String(session._id),
        attemptId: String(attempt._id),
        studentId: String(req.user._id),
        studentName: req.user.name,
        rollNumber: req.user.rollNumber || '',
        cameraActive: session.cameraActive,
        lockdownLevel: sebCheck.lockdownLevel,
        riskScore: session.riskScore,
        riskLevel: session.riskLevel,
        startedAt: session.startedAt
      });
    }

    const populatedExam = await Examination.findById(exam._id)
      .populate('subjectId', 'code name')
      .populate('questions.questionId')
      .populate('codingTasks.problemId')
      .lean();

    const safeExam = sanitizeExamForStudent(populatedExam);
    const [codingSubmissions, proctoringEvents] = await Promise.all([
      CodingSubmission.find({
        examId: exam._id,
        attemptId: attempt._id,
        studentId: req.user._id
      })
        .sort({ createdAt: -1 })
        .limit(50)
        .lean(),
      session
        ? ProctoringEvent.find({ sessionId: session._id }).sort({ occurredAt: -1 }).limit(50).lean()
        : Promise.resolve([])
    ]);

    const proctoringCounters = {
      technicalWarnings: session?.technicalWarningsCount || 0,
      behavioralWarnings: session?.behavioralWarningsCount || 0,
      securityViolations: session?.securityViolationsCount || 0
    };

    const remainingSeconds = Math.max(
      0,
      Math.floor((new Date(attempt.expiresAt).getTime() - Date.now()) / 1000)
    );
    return res.json({
      attempt,
      session,
      exam: safeExam,
      codingSubmissions,
      proctoringCounters,
      proctoringEvents,
      remainingSeconds
    });
  } catch (err) {
    return next(err);
  }
});

router.get('/:id/attempt', authorizeRoles('STUDENT'), authorizeExamAccess('id'), async (req, res, next) => {
  try {
    const attempt = await ExamAttempt.findOne({ examId: req.exam._id, studentId: req.user._id });
    if (!attempt) {
      return res.json({
        attempt: null,
        remainingSeconds: 0,
        codingSubmissions: [],
        proctoringCounters: { technicalWarnings: 0, behavioralWarnings: 0, securityViolations: 0 },
        proctoringEvents: []
      });
    }
    if (attempt.status === 'IN_PROGRESS' && new Date() >= new Date(attempt.expiresAt)) {
      const finalized = await finalizeAttemptSubmission({ attempt, exam: req.exam, status: 'AUTO_SUBMITTED' });
      return res.json({
        attempt: finalized.attempt,
        remainingSeconds: 0,
        autoSubmitted: true,
        codingSubmissions: [],
        proctoringCounters: { technicalWarnings: 0, behavioralWarnings: 0, securityViolations: 0 },
        proctoringEvents: []
      });
    }
    const [session, codingSubmissions] = await Promise.all([
      ProctoringSession.findOne({ attemptId: attempt._id }).lean(),
      CodingSubmission.find({ examId: req.exam._id, attemptId: attempt._id, studentId: req.user._id })
        .sort({ createdAt: -1 })
        .limit(50)
        .lean()
    ]);
    const proctoringEvents = session
      ? await ProctoringEvent.find({ sessionId: session._id }).sort({ occurredAt: -1 }).limit(50).lean()
      : [];
    const proctoringCounters = {
      technicalWarnings: session?.technicalWarningsCount || 0,
      behavioralWarnings: session?.behavioralWarningsCount || 0,
      securityViolations: session?.securityViolationsCount || 0
    };
    const remainingSeconds = Math.max(
      0,
      Math.floor((new Date(attempt.expiresAt).getTime() - Date.now()) / 1000)
    );
    return res.json({
      attempt,
      session,
      codingSubmissions,
      proctoringCounters,
      proctoringEvents,
      remainingSeconds
    });
  } catch (err) {
    return next(err);
  }
});

router.put('/:id/attempt/save', authorizeRoles('STUDENT'), authorizeExamAccess('id'), async (req, res, next) => {
  try {
    const attempt = await ExamAttempt.findOne({ examId: req.exam._id, studentId: req.user._id });
    if (!attempt) {
      return res.status(404).json({ error: 'ATTEMPT_NOT_FOUND', message: 'No active exam attempt found.' });
    }
    if (attempt.status !== 'IN_PROGRESS') {
      return res.status(409).json({ error: 'ATTEMPT_CLOSED', message: 'This examination attempt is already closed.' });
    }
    if (new Date() >= new Date(attempt.expiresAt)) {
      const finalized = await finalizeAttemptSubmission({ attempt, exam: req.exam, status: 'AUTO_SUBMITTED' });
      return res.status(409).json({
        error: 'ATTEMPT_EXPIRED',
        message: 'Time expired. Your attempt has been automatically submitted.',
        attempt: finalized.attempt
      });
    }

    const incomingAnswers = Array.isArray(req.body.answers) ? req.body.answers : [];
    const map = new Map((attempt.answers || []).map((a) => [String(a.questionId), a]));
    for (const ans of incomingAnswers) {
      if (!ans.questionId) continue;
      map.set(String(ans.questionId), {
        questionId: ans.questionId,
        selectedOptions: Array.isArray(ans.selectedOptions) ? ans.selectedOptions.map(String) : [],
        textAnswer: typeof ans.textAnswer === 'string' ? ans.textAnswer : '',
        codeAnswer: typeof ans.codeAnswer === 'string' ? ans.codeAnswer : '',
        updatedAt: new Date()
      });
    }
    attempt.answers = [...map.values()];

    if (Array.isArray(req.body.markedForReview)) {
      attempt.markedForReview = req.body.markedForReview.map(String).slice(0, 200);
    }

    // Optional code draft autosave for unified coding tasks
    if (Array.isArray(req.body.codingDrafts)) {
      const scoreMap = new Map((attempt.codingTaskScores || []).map((s) => [String(s.problemId), s]));
      for (const draft of req.body.codingDrafts) {
        if (!draft?.problemId) continue;
        const pid = String(draft.problemId);
        const existing = scoreMap.get(pid) || {
          problemId: draft.problemId,
          verdict: 'NOT_SUBMITTED',
          bestScore: 0,
          maxScore: 0,
          marksAwarded: 0,
          maxMarks: 0,
          attemptsUsed: 0
        };
        existing.language = VALID_CODING_LANGUAGES.has(draft.language) ? draft.language : existing.language || 'javascript';
        existing.latestCode = typeof draft.code === 'string' ? draft.code.slice(0, EXECUTION_LIMITS.MAX_SOURCE_BYTES) : existing.latestCode;
        existing.updatedAt = new Date();
        scoreMap.set(pid, existing);
      }
      attempt.codingTaskScores = [...scoreMap.values()];
    }

    attempt.lastSavedAt = new Date();
    await attempt.save();

    const remainingSeconds = Math.max(
      0,
      Math.floor((new Date(attempt.expiresAt).getTime() - Date.now()) / 1000)
    );
    return res.json({ savedAt: attempt.lastSavedAt, remainingSeconds, answerCount: attempt.answers.length });
  } catch (err) {
    return next(err);
  }
});

// Unified Exam Coding Task — RUN (sample tests or custom input; no official marks; does not consume submission limit)
router.post(
  '/:id/coding/:problemId/run',
  authorizeRoles('STUDENT'),
  codeExecRateLimiter,
  authorizeExamAccess('id'),
  async (req, res, next) => {
    try {
      const exam = req.exam;
      const attempt = await ExamAttempt.findOne({ examId: exam._id, studentId: req.user._id });
      if (!attempt || attempt.status !== 'IN_PROGRESS') {
        return res.status(409).json({ error: 'ATTEMPT_NOT_ACTIVE', message: 'An active examination session is required.' });
      }
      if (new Date() >= new Date(attempt.expiresAt)) {
        await finalizeAttemptSubmission({ attempt, exam, status: 'AUTO_SUBMITTED' });
        return res.status(409).json({ error: 'ATTEMPT_EXPIRED', message: 'Examination timer expired.' });
      }

      const taskRef = (exam.codingTasks || []).find(
        (c) => String(c.problemId) === String(req.params.problemId)
      );
      if (!taskRef) {
        return res.status(404).json({ error: 'TASK_NOT_IN_EXAM', message: 'Coding task does not belong to this examination.' });
      }

      const language = String(req.body?.language || 'javascript').toLowerCase();
      const code = String(req.body?.code || '');
      const customInput = req.body?.customInput;

      if (!VALID_CODING_LANGUAGES.has(language)) {
        return res.status(400).json({ error: 'INVALID_LANGUAGE', message: 'Unsupported programming language.' });
      }
      if (Array.isArray(taskRef.allowedLanguages) && taskRef.allowedLanguages.length > 0 && !taskRef.allowedLanguages.includes(language)) {
        return res.status(400).json({
          error: 'LANGUAGE_NOT_ALLOWED',
          message: `Language "${language}" is not permitted for this exam coding task. Allowed: ${taskRef.allowedLanguages.join(', ')}.`
        });
      }
      if (!code.trim()) {
        return res.status(400).json({ error: 'EMPTY_CODE', message: 'Source code cannot be empty.' });
      }
      if (Buffer.byteLength(code, 'utf8') > EXECUTION_LIMITS.MAX_SOURCE_BYTES) {
        return res.status(400).json({ error: 'CODE_TOO_LARGE', message: 'Source code exceeds 64 KB limit.' });
      }

      const problem = await CodingProblem.findById(taskRef.problemId).lean();
      if (!problem) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Coding problem not found.' });
      }

      let casesToRun;
      if (customInput !== undefined && String(customInput).trim() !== '') {
        casesToRun = [{ input: String(customInput).slice(0, EXECUTION_LIMITS.MAX_INPUT_BYTES), expectedOutput: '', isHidden: false, weight: 1 }];
      } else {
        casesToRun = (problem.testCases || []).filter((tc) => !tc.isHidden);
        if (casesToRun.length === 0) {
          return res.status(400).json({ error: 'NO_SAMPLE_CASES', message: 'No public sample cases configured; provide custom input.' });
        }
      }

      const result = await runCodeAgainstCases({
        language,
        code,
        testCases: casesToRun,
        timeLimitMs: problem.timeLimitMs || 1500,
        memoryLimitMb: problem.memoryLimitMb || 128,
        hideHiddenDetails: true
      });

      return res.json({
        mode: customInput ? 'CUSTOM_INPUT' : 'SAMPLE_TESTS',
        officialMarksCalculated: false,
        ...result
      });
    } catch (err) {
      return next(err);
    }
  }
);

// Unified Exam Coding Task — SUBMIT (evaluates ALL public + hidden tests server-side, enforces submissionLimit, calculates marks)
router.post(
  '/:id/coding/:problemId/submit',
  authorizeRoles('STUDENT'),
  codeExecRateLimiter,
  authorizeExamAccess('id'),
  async (req, res, next) => {
    try {
      const exam = req.exam;
      const attempt = await ExamAttempt.findOne({ examId: exam._id, studentId: req.user._id });
      if (!attempt || attempt.status !== 'IN_PROGRESS') {
        return res.status(409).json({ error: 'ATTEMPT_NOT_ACTIVE', message: 'An active examination session is required.' });
      }
      if (new Date() >= new Date(attempt.expiresAt)) {
        await finalizeAttemptSubmission({ attempt, exam, status: 'AUTO_SUBMITTED' });
        return res.status(409).json({ error: 'ATTEMPT_EXPIRED', message: 'Examination timer expired.' });
      }

      const taskRef = (exam.codingTasks || []).find(
        (c) => String(c.problemId) === String(req.params.problemId)
      );
      if (!taskRef) {
        return res.status(404).json({ error: 'TASK_NOT_IN_EXAM', message: 'Coding task does not belong to this examination.' });
      }

      const submissionLimit = Number(taskRef.submissionLimit || 5);
      const priorCount = await CodingSubmission.countDocuments({
        examId: exam._id,
        attemptId: attempt._id,
        problemId: taskRef.problemId,
        studentId: req.user._id
      });
      if (priorCount >= submissionLimit) {
        return res.status(429).json({
          error: 'SUBMISSION_LIMIT_REACHED',
          message: `Maximum submission limit (${submissionLimit}) reached for this coding task.`
        });
      }

      const language = String(req.body?.language || 'javascript').toLowerCase();
      const code = String(req.body?.code || '');
      if (!VALID_CODING_LANGUAGES.has(language)) {
        return res.status(400).json({ error: 'INVALID_LANGUAGE', message: 'Unsupported programming language.' });
      }
      if (Array.isArray(taskRef.allowedLanguages) && taskRef.allowedLanguages.length > 0 && !taskRef.allowedLanguages.includes(language)) {
        return res.status(400).json({
          error: 'LANGUAGE_NOT_ALLOWED',
          message: `Language "${language}" is not permitted for this exam coding task.`
        });
      }
      if (!code.trim()) {
        return res.status(400).json({ error: 'EMPTY_CODE', message: 'Source code cannot be empty.' });
      }
      if (Buffer.byteLength(code, 'utf8') > EXECUTION_LIMITS.MAX_SOURCE_BYTES) {
        return res.status(400).json({ error: 'CODE_TOO_LARGE', message: 'Source code exceeds 64 KB limit.' });
      }

      const problem = await CodingProblem.findById(taskRef.problemId).lean();
      if (!problem) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Coding problem not found.' });
      }

      const evalResult = await runCodeAgainstCases({
        language,
        code,
        testCases: problem.testCases || [],
        timeLimitMs: problem.timeLimitMs || 1500,
        memoryLimitMb: problem.memoryLimitMb || 128,
        hideHiddenDetails: true
      });

      const taskMaxMarks = Number(taskRef.marksOverride ?? problem.points ?? 20);
      const ratio =
        evalResult.maxScore > 0
          ? Math.min(1, Number(evalResult.score || 0) / Number(evalResult.maxScore))
          : evalResult.verdict === 'ACCEPTED'
            ? 1
            : 0;
      const marksAwarded = Number((taskMaxMarks * ratio).toFixed(2));

      const submission = await CodingSubmission.create({
        problemId: problem._id,
        subjectId: exam.subjectId,
        studentId: req.user._id,
        examId: exam._id,
        attemptId: attempt._id,
        provider: evalResult.provider || 'JUDGE0',
        language,
        code,
        lifecycleStatus: evalResult.lifecycleStatus || 'COMPLETED',
        jobId: evalResult.jobId || '',
        verdict: evalResult.verdict,
        passedCount: evalResult.passedCount,
        totalCount: evalResult.totalCount,
        score: evalResult.score || 0,
        maxScore: evalResult.maxScore || 0,
        executionTimeMs: evalResult.executionTimeMs,
        memoryKb: evalResult.memoryKb,
        errorOutput: evalResult.errorOutput,
        testResults: evalResult.testResults
      });

      // Persist best server-calculated marks on ExamAttempt
      const existingIdx = (attempt.codingTaskScores || []).findIndex(
        (s) => String(s.problemId) === String(problem._id)
      );
      const prev = existingIdx >= 0 ? attempt.codingTaskScores[existingIdx] : null;
      const bestMarks = prev ? Math.max(Number(prev.marksAwarded || 0), marksAwarded) : marksAwarded;
      const isNewBest = !prev || marksAwarded >= Number(prev.marksAwarded || 0);

      const updatedTaskScore = {
        problemId: problem._id,
        bestSubmissionId: isNewBest ? submission._id : prev.bestSubmissionId,
        language,
        latestCode: code,
        verdict: isNewBest ? evalResult.verdict : prev.verdict,
        bestScore: isNewBest ? evalResult.score : prev.bestScore,
        maxScore: evalResult.maxScore,
        marksAwarded: bestMarks,
        maxMarks: taskMaxMarks,
        attemptsUsed: priorCount + 1,
        updatedAt: new Date()
      };

      if (existingIdx >= 0) {
        attempt.codingTaskScores[existingIdx] = updatedTaskScore;
      } else {
        attempt.codingTaskScores.push(updatedTaskScore);
      }
      attempt.lastSavedAt = new Date();
      await attempt.save();

      await recordAudit({
        req,
        action: 'EXAM_CODING_SUBMITTED',
        entityType: 'CodingSubmission',
        entityId: submission._id,
        metadata: {
          examId: String(exam._id),
          problemId: String(problem._id),
          provider: evalResult.provider || 'JUDGE0',
          language,
          verdict: evalResult.verdict,
          marksAwarded,
          taskMaxMarks,
          attemptsUsed: priorCount + 1
        }
      });

      return res.status(201).json({
        submission,
        taskScore: updatedTaskScore,
        remainingSubmissions: Math.max(0, submissionLimit - (priorCount + 1))
      });
    } catch (err) {
      return next(err);
    }
  }
);

router.post('/:id/submit', authorizeRoles('STUDENT'), authorizeExamAccess('id'), async (req, res, next) => {
  try {
    const attempt = await ExamAttempt.findOne({ examId: req.exam._id, studentId: req.user._id });
    if (!attempt) {
      return res.status(404).json({ error: 'ATTEMPT_NOT_FOUND', message: 'No active exam attempt found.' });
    }
    if (attempt.status !== 'IN_PROGRESS') {
      return res.status(409).json({ error: 'DUPLICATE_SUBMISSION', message: 'Attempt has already been submitted.' });
    }

    if (Array.isArray(req.body?.answers) && req.body.answers.length > 0) {
      const map = new Map((attempt.answers || []).map((a) => [String(a.questionId), a]));
      for (const ans of req.body.answers) {
        if (!ans.questionId) continue;
        map.set(String(ans.questionId), {
          questionId: ans.questionId,
          selectedOptions: Array.isArray(ans.selectedOptions) ? ans.selectedOptions.map(String) : [],
          textAnswer: typeof ans.textAnswer === 'string' ? ans.textAnswer : '',
          codeAnswer: typeof ans.codeAnswer === 'string' ? ans.codeAnswer : '',
          updatedAt: new Date()
        });
      }
      attempt.answers = [...map.values()];
    }

    const status = req.body?.autoSubmitted ? 'AUTO_SUBMITTED' : 'SUBMITTED';
    const finalized = await finalizeAttemptSubmission({ attempt, exam: req.exam, status });
    await recordAudit({
      req,
      action: 'EXAM_ATTEMPT_SUBMITTED',
      entityType: 'ExamAttempt',
      entityId: attempt._id,
      metadata: { examId: String(req.exam._id), status }
    });

    return res.json({
      attempt: finalized.attempt,
      evaluationStatus: finalized.evaluation.status,
      submittedAt: finalized.attempt.submittedAt
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
