import { Router } from 'express';
import Evaluation from '../models/Evaluation.js';
import ExamAttempt from '../models/ExamAttempt.js';
import Examination from '../models/Examination.js';
import Question from '../models/Question.js';
import Result from '../models/Result.js';
import { authenticateUser } from '../middleware/authMiddleware.js';
import { authorizeRoles, getFacultySubjectIds } from '../middleware/rbacMiddleware.js';
import { evaluateDescriptiveAnswerAI } from '../ai/aiProvider.js';
import { calculateGrade } from '../utils/gradingEngine.js';
import {
  computeCombinedResultMetrics,
  computeExamComponentBreakdown
} from '../services/viva/vivaResultsService.js';
import { recordAudit } from '../utils/auditLogger.js';
import { notifyUsers } from '../utils/notificationHelper.js';

const router = Router();
router.use(authenticateUser);

// Student: view ONLY own published results (Written/Objective/Coding Exams + Published Viva Results)
router.get('/results/mine', authorizeRoles('STUDENT'), async (req, res, next) => {
  try {
    const results = await Result.find({ studentId: req.user._id, isPublished: true })
      .populate({
        path: 'examId',
        select: 'title subjectId startTime totalMarks passingMarks',
        populate: { path: 'subjectId', select: 'code name' }
      })
      .populate('subjectId', 'code name')
      .populate('vivaSessionId', 'title deliveryFormat vivaMode facultyFinalScore maxTotalScore aiSummary facultyRemarks')
      .sort({ publishedAt: -1, updatedAt: -1 })
      .lean();
    return res.json({ results });
  } catch (err) {
    return next(err);
  }
});

// Faculty/Admin: view all results (Exam + Viva + Combined) for a subject
router.get('/results/subject/:subjectId', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    if (req.user.role === 'FACULTY') {
      const ids = await getFacultySubjectIds(req.user._id);
      if (!ids.includes(String(req.params.subjectId))) {
        return res.status(403).json({ error: 'FORBIDDEN', message: 'Not assigned to this subject.' });
      }
    }
    const exams = await Examination.find({ subjectId: req.params.subjectId }).select('_id').lean();
    const examIds = exams.map((e) => e._id);
    const results = await Result.find({
      $or: [{ subjectId: req.params.subjectId }, { examId: { $in: examIds } }]
    })
      .populate('studentId', 'name email rollNumber')
      .populate('examId', 'title totalMarks')
      .populate('subjectId', 'code name')
      .populate('vivaSessionId', 'title deliveryFormat facultyFinalScore maxTotalScore')
      .sort({ updatedAt: -1 })
      .lean();
    return res.json({ results });
  } catch (err) {
    return next(err);
  }
});

// Faculty/Admin: view all results for an exam
router.get('/results/exam/:examId', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    const exam = await Examination.findById(req.params.examId).lean();
    if (!exam) return res.status(404).json({ error: 'NOT_FOUND', message: 'Examination not found.' });
    if (req.user.role === 'FACULTY') {
      const ids = await getFacultySubjectIds(req.user._id);
      if (!ids.includes(String(exam.subjectId))) {
        return res.status(403).json({ error: 'FORBIDDEN', message: 'Not assigned to this subject.' });
      }
    }
    const results = await Result.find({ examId: exam._id })
      .populate('studentId', 'name email rollNumber')
      .populate('vivaSessionId', 'title facultyFinalScore maxTotalScore')
      .sort({ percentage: -1 })
      .lean();
    return res.json({ results });
  } catch (err) {
    return next(err);
  }
});

// Faculty/Admin: list evaluations queue
router.get('/', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    const filter = {};
    if (req.user.role === 'FACULTY') {
      const subjectIds = await getFacultySubjectIds(req.user._id);
      const exams = await Examination.find({ subjectId: { $in: subjectIds } }).select('_id').lean();
      const allowedExamIds = exams.map((e) => String(e._id));
      if (req.query.examId) {
        if (!allowedExamIds.includes(String(req.query.examId))) {
          return res.status(403).json({ error: 'FORBIDDEN', message: 'Not assigned to the requested examination.' });
        }
        filter.examId = req.query.examId;
      } else {
        filter.examId = { $in: exams.map((e) => e._id) };
      }
    } else if (req.query.examId) {
      filter.examId = req.query.examId;
    }
    if (req.query.status) filter.status = req.query.status;

    const evaluations = await Evaluation.find(filter)
      .populate('studentId', 'name email rollNumber')
      .populate({ path: 'examId', select: 'title status subjectId passingMarks', populate: { path: 'subjectId', select: 'code name' } })
      .sort({ updatedAt: -1 })
      .lean();
    return res.json({ evaluations });
  } catch (err) {
    return next(err);
  }
});

router.get('/:id', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    const evaluation = await Evaluation.findById(req.params.id)
      .populate('studentId', 'name email rollNumber')
      .populate({ path: 'examId', select: 'title status subjectId passingMarks totalMarks', populate: { path: 'subjectId', select: 'code name' } })
      .populate('items.questionId')
      .lean();

    if (!evaluation) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Evaluation not found.' });
    }
    if (req.user.role === 'FACULTY') {
      const ids = await getFacultySubjectIds(req.user._id);
      if (!ids.includes(String(evaluation.examId.subjectId._id || evaluation.examId.subjectId))) {
        return res.status(403).json({ error: 'FORBIDDEN', message: 'Not assigned to this subject.' });
      }
    }

    const attempt = await ExamAttempt.findById(evaluation.attemptId).lean();
    return res.json({ evaluation, attempt });
  } catch (err) {
    return next(err);
  }
});

// Strictly advisory AI grading assistance for descriptive/coding/short-answer items
router.post('/:id/ai-assist', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    const { questionId } = req.body || {};
    const evaluation = await Evaluation.findById(req.params.id);
    if (!evaluation) return res.status(404).json({ error: 'NOT_FOUND', message: 'Evaluation not found.' });

    const exam = await Examination.findById(evaluation.examId).lean();
    if (req.user.role === 'FACULTY') {
      const ids = await getFacultySubjectIds(req.user._id);
      if (!ids.includes(String(exam.subjectId))) {
        return res.status(403).json({ error: 'FORBIDDEN' });
      }
    }

    const item = evaluation.items.find((i) => String(i.questionId) === String(questionId));
    if (!item) return res.status(404).json({ error: 'NOT_FOUND', message: 'Question item not found in evaluation.' });

    const [question, attempt] = await Promise.all([
      Question.findById(questionId).lean(),
      ExamAttempt.findById(evaluation.attemptId).lean()
    ]);

    const answer = (attempt?.answers || []).find((a) => String(a.questionId) === String(questionId));
    const studentResponse = answer?.textAnswer || answer?.codeAnswer || '';

    const aiRes = await evaluateDescriptiveAnswerAI({
      user: req.user,
      questionPrompt: question.prompt,
      modelAnswer: question.modelAnswer,
      rubric: question.rubric,
      studentAnswer: studentResponse,
      maxMarks: item.maxMarks
    });

    item.aiSuggestedMarks = aiRes.data.suggestedMarks;
    item.aiRationale = aiRes.data.rationale;
    await evaluation.save();

    return res.json({
      advisory: true,
      suggestedMarks: item.aiSuggestedMarks,
      rationale: item.aiRationale,
      strengths: aiRes.data.strengths,
      gaps: aiRes.data.gaps
    });
  } catch (err) {
    return next(err);
  }
});

// Faculty saves manual marks / overrides and optionally finalizes
router.patch('/:id', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    const evaluation = await Evaluation.findById(req.params.id);
    if (!evaluation) return res.status(404).json({ error: 'NOT_FOUND', message: 'Evaluation not found.' });

    const exam = await Examination.findById(evaluation.examId);
    if (req.user.role === 'FACULTY') {
      const ids = await getFacultySubjectIds(req.user._id);
      if (!ids.includes(String(exam.subjectId))) {
        return res.status(403).json({ error: 'FORBIDDEN' });
      }
    }

    const incomingItems = Array.isArray(req.body.items) ? req.body.items : [];
    for (const patchItem of incomingItems) {
      const target = evaluation.items.find((i) => String(i.questionId) === String(patchItem.questionId));
      if (!target) continue;
      if (patchItem.facultyMarks !== undefined && patchItem.facultyMarks !== null) {
        const clamped = Math.max(0, Math.min(target.maxMarks, Number(patchItem.facultyMarks)));
        target.facultyMarks = clamped;
        target.reviewedByFaculty = true;
      }
      if (typeof patchItem.facultyFeedback === 'string') {
        target.facultyFeedback = patchItem.facultyFeedback;
      }
    }

    if (typeof req.body.overallFeedback === 'string') {
      evaluation.overallFeedback = req.body.overallFeedback;
    }

    evaluation.evaluatorId = req.user._id;
    evaluation.totalMarksAwarded = Number(
      evaluation.items.reduce((sum, item) => sum + (item.facultyMarks ?? item.autoMarks ?? 0), 0).toFixed(2)
    );

    if (req.body.finalize) {
      const unreviewed = evaluation.items.filter((i) => i.requiresManualReview && !i.reviewedByFaculty);
      if (unreviewed.length > 0) {
        return res.status(400).json({
          error: 'FACULTY_REVIEW_REQUIRED',
          message: 'All descriptive/subjective responses require explicit Faculty review before finalizing.'
        });
      }
      evaluation.status = 'FINALIZED';
      evaluation.finalizedAt = new Date();
    } else {
      evaluation.status = 'IN_REVIEW';
    }

    await evaluation.save();

    const examBreakdown = computeExamComponentBreakdown(evaluation.items);
    const existingRes = await Result.findOne({ examId: exam._id, studentId: evaluation.studentId }).lean();
    const existingVivaMarks = Number(existingRes?.componentBreakdown?.vivaMarks || 0);
    const existingVivaMax = Number(existingRes?.componentBreakdown?.vivaMaxMarks || 0);

    const combined = computeCombinedResultMetrics({
      ...examBreakdown,
      vivaMarks: existingVivaMarks,
      vivaMaxMarks: existingVivaMax,
      passingMarks: exam.passingMarks ? Number(exam.passingMarks) + existingVivaMax * 0.4 : null
    });

    await Result.findOneAndUpdate(
      { examId: exam._id, studentId: evaluation.studentId },
      {
        $set: {
          resultType: existingVivaMax > 0 ? 'COMBINED' : 'EXAM',
          subjectId: exam.subjectId,
          attemptId: evaluation.attemptId,
          evaluationId: evaluation._id,
          componentBreakdown: combined.componentBreakdown,
          marksObtained: combined.marksObtained,
          totalMarks: combined.totalMarks,
          percentage: combined.percentage,
          grade: combined.grade,
          passed: combined.passed,
          facultyRemarks: evaluation.overallFeedback || existingRes?.facultyRemarks || ''
        }
      },
      { upsert: true, returnDocument: 'after' }
    );

    await recordAudit({
      req,
      action: req.body.finalize ? 'EVALUATION_FINALIZED' : 'EVALUATION_SAVED',
      entityType: 'Evaluation',
      entityId: evaluation._id,
      metadata: { totalMarksAwarded: evaluation.totalMarksAwarded }
    });

    return res.json({ evaluation });
  } catch (err) {
    return next(err);
  }
});

// Publish finalized results for an examination
router.post('/exams/:examId/publish-results', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    const exam = await Examination.findById(req.params.examId);
    if (!exam) return res.status(404).json({ error: 'NOT_FOUND', message: 'Examination not found.' });

    if (req.user.role === 'FACULTY') {
      const ids = await getFacultySubjectIds(req.user._id);
      if (!ids.includes(String(exam.subjectId))) {
        return res.status(403).json({ error: 'FORBIDDEN' });
      }
    }

    const pendingCount = await Evaluation.countDocuments({ examId: exam._id, status: { $ne: 'FINALIZED' } });
    if (pendingCount > 0) {
      return res.status(400).json({
        error: 'PENDING_EVALUATIONS',
        message: `${pendingCount} evaluation(s) still require Faculty finalization before results can be published.`
      });
    }

    const publishedAt = new Date();
    await Result.updateMany(
      { examId: exam._id },
      { $set: { isPublished: true, publishedAt, publishedBy: req.user._id } }
    );

    exam.status = 'RESULTS_PUBLISHED';
    await exam.save();

    const results = await Result.find({ examId: exam._id }).select('studentId').lean();
    if (results.length > 0) {
      await notifyUsers({
        recipientIds: results.map((r) => r.studentId),
        senderId: req.user._id,
        type: 'EVALUATION',
        title: `Results Published: ${exam.title}`,
        message: `Your finalized marks and grade for ${exam.title} are now available.`,
        link: '/student/results'
      });
    }

    await recordAudit({
      req,
      action: 'RESULTS_PUBLISHED',
      entityType: 'Examination',
      entityId: exam._id,
      metadata: { resultCount: results.length }
    });

    return res.json({ publishedCount: results.length, examStatus: exam.status });
  } catch (err) {
    return next(err);
  }
});

export default router;
