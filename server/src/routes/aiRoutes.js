import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import Subject from '../models/Subject.js';
import Question from '../models/Question.js';
import AcademicResource from '../models/AcademicResource.js';
import Viva from '../models/Viva.js';
import { authenticateUser } from '../middleware/authMiddleware.js';
import {
  authorizeFacultyAssignment,
  authorizeRoles,
  getFacultySubjectIds,
  getStudentSubjectIds
} from '../middleware/rbacMiddleware.js';
import { validateBody } from '../middleware/validateMiddleware.js';
import { aiGenerateQuestionsSchema, createVivaSchema } from '../validators/schemas.js';
import { generateAcademicQuestions } from '../ai/aiProvider.js';
import { recordAudit } from '../utils/auditLogger.js';
import { notifyUsers } from '../utils/notificationHelper.js';
import { aiRateLimiter } from '../middleware/rateLimitMiddleware.js';
import { getAIHealthStatus } from '../modules/ai/services/aiHealthService.js';
import {
  MAX_DOCUMENT_SIZE_BYTES,
  validateAcademicFileMeta
} from '../modules/ai/ingestion/fileStorageService.js';
import {
  deleteAcademicDocument,
  ingestAcademicDocument
} from '../modules/ai/ingestion/ingestionService.js';
import { generateGroundedStudyAnswer } from '../modules/ai/rag/answerGenerationService.js';
import {
  reviewAndApproveViva,
  sanitizeVivaForRole,
  startGroundedVivaSession,
  submitGroundedVivaAnswer
} from '../modules/ai/viva/vivaService.js';
import questionPaperRoutes from '../modules/ai/questionPaper/questionPaperRoutes.js';
import vivaRoutes from '../modules/ai/viva/vivaRoutes.js';
import {
  approveMcqDraft,
  extractSubjectSyllabus,
  generateSyllabusMcqs,
  regenerateSingleMcqDraft,
  rejectMcqDraft,
  updateMcqDraft
} from '../modules/ai/questionPaper/mcqGeneratorService.js';
import { dispatchN8nEvent } from '../modules/ai/automation/n8nWebhookService.js';
import {
  getGatewayAnalyticsHandler,
  getGatewayConfigHandler,
  invalidateGatewayCacheHandler,
  resetProviderCircuitHandler,
  updateGatewayConfigHandler,
  updateGatewayConfigSchema
} from '../controllers/aiGatewayController.js';

const router = Router();
router.use(authenticateUser);

// ======================== AI HEALTH & TELEMETRY ========================
router.get('/health', authorizeRoles('ADMIN', 'FACULTY'), async (_req, res, next) => {
  try {
    const health = await getAIHealthStatus();
    return res.json(health);
  } catch (err) {
    return next(err);
  }
});

// ======================== ADMIN AI GATEWAY MONITORING & CONFIG ========================
router.get('/gateway/analytics', authorizeRoles('ADMIN'), getGatewayAnalyticsHandler);
router.get('/gateway/config', authorizeRoles('ADMIN'), getGatewayConfigHandler);
router.patch(
  '/gateway/config',
  authorizeRoles('ADMIN'),
  validateBody(updateGatewayConfigSchema),
  updateGatewayConfigHandler
);
router.post('/gateway/cache/invalidate', authorizeRoles('ADMIN'), invalidateGatewayCacheHandler);
router.post('/gateway/circuit/reset', authorizeRoles('ADMIN'), resetProviderCircuitHandler);

// ======================== DEDICATED MODULAR AI SUB-ROUTERS ========================
router.use('/question-papers', questionPaperRoutes);
router.use('/viva', vivaRoutes);

router.use(aiRateLimiter);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_DOCUMENT_SIZE_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    try {
      validateAcademicFileMeta(file.originalname, file.mimetype);
      return cb(null, true);
    } catch (err) {
      return cb(err, false);
    }
  }
});

// ======================== QUICK AI QUESTION GENERATOR (LEGACY COMPAT) ========================
router.post(
  '/questions/generate',
  authorizeRoles('ADMIN', 'FACULTY'),
  validateBody(aiGenerateQuestionsSchema),
  authorizeFacultyAssignment((req) => req.body.subjectId),
  async (req, res, next) => {
    try {
      const subject = await Subject.findById(req.body.subjectId).lean();
      if (!subject) return res.status(404).json({ error: 'NOT_FOUND', message: 'Subject not found.' });

      const result = await generateAcademicQuestions({
        user: req.user,
        subjectName: `${subject.code} - ${subject.name}`,
        unitTitle: req.body.unitTitle,
        topics: req.body.topics,
        count: req.body.count,
        types: req.body.types,
        difficulty: req.body.difficulty,
        bloomLevel: req.body.bloomLevel,
        marksPerQuestion: req.body.marksPerQuestion
      });

      return res.json({
        requiresFacultyApproval: true,
        model: result.model,
        subjectId: req.body.subjectId,
        unitTitle: req.body.unitTitle || '',
        draftQuestions: result.data.questions
      });
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  '/questions/approve-save',
  authorizeRoles('ADMIN', 'FACULTY'),
  authorizeFacultyAssignment((req) => req.body.subjectId),
  async (req, res, next) => {
    try {
      const { subjectId, unitTitle = '', questions = [] } = req.body || {};
      if (!Array.isArray(questions) || questions.length === 0) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Provide at least one approved question to save.' });
      }
      const docs = questions.map((q) => ({
        subjectId,
        unitTitle: q.unitTitle || unitTitle,
        topic: q.topic || '',
        type: q.type,
        prompt: q.prompt,
        options: Array.isArray(q.options) ? q.options : [],
        correctAnswers: Array.isArray(q.correctAnswers) ? q.correctAnswers : [],
        modelAnswer: q.modelAnswer || '',
        rubric: q.rubric || '',
        marks: Number(q.marks) || 2,
        difficulty: q.difficulty || 'MEDIUM',
        bloomLevel: q.bloomLevel || 'UNDERSTAND',
        approvalStatus: 'APPROVED',
        source: 'AI_GENERATED',
        createdBy: req.user._id,
        approvedBy: req.user._id
      }));
      const saved = await Question.insertMany(docs);
      await recordAudit({
        req,
        action: 'AI_QUESTIONS_APPROVED_AND_SAVED',
        entityType: 'Question',
        entityId: subjectId,
        metadata: { count: saved.length }
      });
      return res.status(201).json({ savedCount: saved.length, questions: saved });
    } catch (err) {
      return next(err);
    }
  }
);

// ======================== QUESTION BANK AI MCQ GENERATOR & DRAFT WORKFLOW ========================
const generateSyllabusMcqsSchema = z.object({
  subjectId: z.string().min(1),
  selectedModules: z.array(z.string().max(180)).optional().default([]),
  selectedTopics: z.array(z.string().max(180)).optional().default([]),
  count: z.coerce.number().int().min(1).max(25).default(5),
  difficultyDistribution: z
    .object({
      EASY: z.coerce.number().min(0).optional().default(0),
      MEDIUM: z.coerce.number().min(0).optional().default(0),
      HARD: z.coerce.number().min(0).optional().default(0)
    })
    .optional()
    .default({}),
  bloomLevels: z
    .array(z.enum(['REMEMBER', 'UNDERSTAND', 'APPLY', 'ANALYZE', 'EVALUATE', 'CREATE']))
    .optional()
    .default(['UNDERSTAND', 'APPLY', 'ANALYZE']),
  marksPerQuestion: z.coerce.number().positive().max(20).optional().default(1)
});

async function assertFacultyOwnsQuestion(req, questionId) {
  const existing = await Question.findById(questionId).lean();
  if (!existing) {
    const err = new Error('Draft MCQ not found.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }
  if (req.user.role === 'FACULTY') {
    const assignedIds = await getFacultySubjectIds(req.user._id);
    if (!assignedIds.includes(String(existing.subjectId))) {
      const err = new Error('Not assigned to this question subject.');
      err.statusCode = 403;
      err.code = 'FORBIDDEN';
      throw err;
    }
  }
  return existing;
}

router.get(
  '/questions/syllabus/:subjectId',
  authorizeRoles('ADMIN', 'FACULTY'),
  authorizeFacultyAssignment((req) => req.params.subjectId),
  async (req, res, next) => {
    try {
      const syllabus = await extractSubjectSyllabus({ subjectId: req.params.subjectId });
      return res.json(syllabus);
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  '/questions/generate-mcqs',
  authorizeRoles('ADMIN', 'FACULTY'),
  validateBody(generateSyllabusMcqsSchema),
  authorizeFacultyAssignment((req) => req.body.subjectId),
  async (req, res, next) => {
    try {
      const result = await generateSyllabusMcqs({
        user: req.user,
        subjectId: req.body.subjectId,
        selectedModules: req.body.selectedModules,
        selectedTopics: req.body.selectedTopics,
        count: req.body.count,
        difficultyDistribution: req.body.difficultyDistribution,
        bloomLevels: req.body.bloomLevels,
        marksPerQuestion: req.body.marksPerQuestion,
        saveAsDrafts: true
      });

      await recordAudit({
        req,
        action: 'AI_MCQ_DRAFTS_GENERATED',
        entityType: 'Question',
        entityId: req.body.subjectId,
        metadata: {
          generatedCount: result.summary.generatedCount,
          validCount: result.summary.validCount,
          duplicateCount: result.summary.duplicateCount,
          ragGrounded: result.ragGrounded
        }
      });

      return res.status(201).json(result);
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  '/questions/drafts/bulk-approve',
  authorizeRoles('ADMIN', 'FACULTY'),
  authorizeFacultyAssignment((req) => req.body?.subjectId),
  async (req, res, next) => {
    try {
      const { subjectId, draftIds = [] } = req.body || {};
      if (!subjectId || !Array.isArray(draftIds) || draftIds.length === 0) {
        return res.status(400).json({
          error: 'VALIDATION_ERROR',
          message: 'Provide subjectId and at least one draftId to approve.'
        });
      }

      const approved = [];
      const failed = [];
      for (const id of draftIds) {
        try {
          const doc = await assertFacultyOwnsQuestion(req, id);
          if (String(doc.subjectId) !== String(subjectId)) {
            failed.push({ id, reason: 'Draft does not belong to selected subject.' });
            continue;
          }
          const saved = await approveMcqDraft({ user: req.user, draftId: id });
          approved.push(saved);
        } catch (itemErr) {
          failed.push({ id, reason: itemErr.message });
        }
      }

      await recordAudit({
        req,
        action: 'AI_MCQ_DRAFTS_BULK_APPROVED',
        entityType: 'Question',
        entityId: subjectId,
        metadata: { approvedCount: approved.length, failedCount: failed.length }
      });

      return res.json({ approvedCount: approved.length, approved, failed });
    } catch (err) {
      return next(err);
    }
  }
);

router.patch('/questions/drafts/:id', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    await assertFacultyOwnsQuestion(req, req.params.id);
    const updated = await updateMcqDraft({ draftId: req.params.id, patch: req.body || {} });
    return res.json(updated);
  } catch (err) {
    return next(err);
  }
});

router.post('/questions/drafts/:id/regenerate', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    await assertFacultyOwnsQuestion(req, req.params.id);
    const question = await regenerateSingleMcqDraft({
      user: req.user,
      draftId: req.params.id,
      instructions: String(req.body?.instructions || '').trim()
    });
    await recordAudit({
      req,
      action: 'AI_MCQ_DRAFT_REGENERATED',
      entityType: 'Question',
      entityId: req.params.id
    });
    return res.json({ question });
  } catch (err) {
    return next(err);
  }
});

router.post('/questions/drafts/:id/approve', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    await assertFacultyOwnsQuestion(req, req.params.id);
    const question = await approveMcqDraft({ user: req.user, draftId: req.params.id });
    await recordAudit({
      req,
      action: 'AI_MCQ_DRAFT_APPROVED',
      entityType: 'Question',
      entityId: req.params.id
    });
    return res.json({ question });
  } catch (err) {
    return next(err);
  }
});

router.post('/questions/drafts/:id/reject', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    await assertFacultyOwnsQuestion(req, req.params.id);
    const out = await rejectMcqDraft({ draftId: req.params.id });
    await recordAudit({
      req,
      action: 'AI_MCQ_DRAFT_REJECTED',
      entityType: 'Question',
      entityId: req.params.id
    });
    return res.json(out);
  } catch (err) {
    return next(err);
  }
});

// ======================== RAG ACADEMIC STUDY ASSISTANT (SHARED ENGINE) ========================
router.get('/resources', async (req, res, next) => {
  try {
    const filter = {};
    if (req.user.role === 'FACULTY') {
      const ids = await getFacultySubjectIds(req.user._id);
      filter.subjectId = { $in: ids };
    } else if (req.user.role === 'STUDENT') {
      const ids = await getStudentSubjectIds(req.user._id);
      filter.subjectId = { $in: ids };
      filter.accessScope = { $ne: 'FACULTY_ONLY' };
    }
    if (req.query.subjectId) {
      if (filter.subjectId?.$in && !filter.subjectId.$in.includes(String(req.query.subjectId))) {
        return res.status(403).json({ error: 'FORBIDDEN' });
      }
      filter.subjectId = req.query.subjectId;
    }

    const resources = await AcademicResource.find(filter)
      .populate('subjectId', 'code name semester')
      .populate('uploadedBy', 'name role')
      .sort({ createdAt: -1 })
      .lean();
    return res.json({ resources });
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/resources/upload',
  authorizeRoles('ADMIN', 'FACULTY'),
  upload.single('file'),
  async (req, res, next) => {
    try {
      const {
        subjectId,
        title = '',
        unitTitle = '',
        topic = '',
        documentType = 'LECTURE_NOTES',
        accessScope = 'SUBJECT',
        tags = '',
        replaceExisting = false
      } = req.body || {};

      if (!subjectId || !req.file) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'subjectId and file (PDF/DOCX/PPTX/TXT/MD) are required.' });
      }
      if (req.user.role === 'FACULTY') {
        const ids = await getFacultySubjectIds(req.user._id);
        if (!ids.includes(String(subjectId))) {
          return res.status(403).json({ error: 'FORBIDDEN', message: 'Not assigned to this subject.' });
        }
      }

      const resource = await ingestAcademicDocument({
        user: req.user,
        subjectId,
        file: req.file,
        title,
        unitTitle,
        topic,
        documentType,
        accessScope,
        tags,
        replaceExisting: replaceExisting === true || replaceExisting === 'true'
      });

      await recordAudit({
        req,
        action: 'RAG_RESOURCE_UPLOADED',
        entityType: 'AcademicResource',
        entityId: resource._id,
        metadata: { chunkCount: resource.chunkCount, filename: resource.originalFilename }
      });

      dispatchN8nEvent({
        eventType: 'DOCUMENT_INDEXED',
        payload: {
          resourceId: String(resource._id),
          subjectId: String(subjectId),
          title: resource.title,
          chunkCount: resource.chunkCount
        }
      }).catch(() => {});

      return res.status(201).json({ resource });
    } catch (err) {
      return next(err);
    }
  }
);

router.delete('/resources/:id', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    const resource = await AcademicResource.findById(req.params.id).lean();
    if (!resource) return res.status(404).json({ error: 'NOT_FOUND' });
    if (req.user.role === 'FACULTY') {
      const ids = await getFacultySubjectIds(req.user._id);
      if (!ids.includes(String(resource.subjectId))) {
        return res.status(403).json({ error: 'FORBIDDEN' });
      }
    }
    await deleteAcademicDocument(resource._id);
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

router.post('/rag/ask', async (req, res, next) => {
  try {
    const { subjectId, query, unitTitle = '' } = req.body || {};
    if (!subjectId || !query || String(query).trim().length < 3) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'subjectId and question query are required.' });
    }

    const result = await generateGroundedStudyAnswer({
      user: req.user,
      subjectId,
      query: String(query).trim(),
      unitTitle
    });

    if (result.noResourcesAvailable) {
      return res.status(404).json({
        error: 'NO_STUDY_RESOURCES',
        message: 'No academic study resources have been uploaded for this subject yet.'
      });
    }

    return res.json({
      answer: result.answer,
      insufficientContext: result.insufficientContext,
      citations: result.citations,
      model: result.model,
      searchMode: result.searchMode,
      groundingScore: result.groundingScore
    });
  } catch (err) {
    return next(err);
  }
});

// ======================== PERSISTED AI VIVA EXAMINER (SHARED RAG ENGINE) ========================
router.get('/vivas', async (req, res, next) => {
  try {
    const filter = {};
    if (req.user.role === 'STUDENT') {
      filter.studentId = req.user._id;
    } else if (req.user.role === 'FACULTY') {
      const ids = await getFacultySubjectIds(req.user._id);
      filter.subjectId = { $in: ids };
    }
    const vivas = await Viva.find(filter)
      .populate('subjectId', 'code name')
      .populate('studentId', 'name email rollNumber')
      .populate('facultyId', 'name')
      .sort({ createdAt: -1 })
      .lean();
    return res.json({ vivas: vivas.map((v) => sanitizeVivaForRole(v, req.user.role)) });
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/vivas',
  authorizeRoles('ADMIN', 'FACULTY'),
  validateBody(createVivaSchema),
  authorizeFacultyAssignment((req) => req.body.subjectId),
  async (req, res, next) => {
    try {
      const targetStudentId = req.body.studentId || req.body.studentIds?.[0];
      const viva = await Viva.create({
        subjectId: req.body.subjectId,
        facultyId: req.user._id,
        studentId: targetStudentId,
        title: req.body.title,
        topics: req.body.topics,
        difficulty: req.body.difficulty,
        currentDifficulty: req.body.difficulty,
        maxQuestions: req.body.maxQuestions,
        maxTotalScore: req.body.maxTotalScore || req.body.maxQuestions * 10
      });

      await notifyUsers({
        recipientIds: [targetStudentId],
        senderId: req.user._id,
        type: 'VIVA',
        title: `AI Viva Assigned: ${viva.title}`,
        message: 'A structured oral viva session has been scheduled for you.',
        link: '/student/viva'
      });

      const populated = await Viva.findById(viva._id)
        .populate('subjectId', 'code name')
        .populate('studentId', 'name email rollNumber')
        .lean();
      return res.status(201).json({ viva: populated });
    } catch (err) {
      return next(err);
    }
  }
);

router.get('/vivas/:id', async (req, res, next) => {
  try {
    const viva = await Viva.findById(req.params.id)
      .populate('subjectId', 'code name')
      .populate('studentId', 'name email rollNumber')
      .populate('facultyId', 'name')
      .lean();
    if (!viva) return res.status(404).json({ error: 'NOT_FOUND' });
    if (req.user.role === 'STUDENT' && String(viva.studentId._id) !== String(req.user._id)) {
      return res.status(403).json({ error: 'FORBIDDEN' });
    }
    if (req.user.role === 'FACULTY') {
      const ids = await getFacultySubjectIds(req.user._id);
      if (!ids.includes(String(viva.subjectId._id))) return res.status(403).json({ error: 'FORBIDDEN' });
    }
    return res.json({ viva: sanitizeVivaForRole(viva, req.user.role) });
  } catch (err) {
    return next(err);
  }
});

router.post('/vivas/:id/start', authorizeRoles('STUDENT'), async (req, res, next) => {
  try {
    const viva = await startGroundedVivaSession({ user: req.user, vivaId: req.params.id });
    return res.json({ viva: sanitizeVivaForRole(viva, 'STUDENT') });
  } catch (err) {
    return next(err);
  }
});

router.post('/vivas/:id/answer', authorizeRoles('STUDENT'), async (req, res, next) => {
  try {
    const viva = await submitGroundedVivaAnswer({
      user: req.user,
      vivaId: req.params.id,
      answerText: req.body?.answer,
      responseMode: req.body?.responseMode === 'VOICE' ? 'VOICE' : 'TEXT',
      transcript: req.body?.transcript || ''
    });

    if (viva.status === 'COMPLETED') {
      dispatchN8nEvent({
        eventType: 'VIVA_COMPLETED',
        payload: {
          vivaId: String(viva._id),
          studentId: String(viva.studentId),
          aiSuggestedTotalScore: viva.aiSuggestedTotalScore,
          maxTotalScore: viva.maxTotalScore
        }
      }).catch(() => {});
    }

    return res.json({ viva: sanitizeVivaForRole(viva, 'STUDENT') });
  } catch (err) {
    return next(err);
  }
});

router.post('/vivas/:id/review', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    const existing = await Viva.findById(req.params.id).lean();
    if (!existing) return res.status(404).json({ error: 'NOT_FOUND' });

    if (req.user.role === 'FACULTY') {
      const ids = await getFacultySubjectIds(req.user._id);
      if (!ids.includes(String(existing.subjectId))) return res.status(403).json({ error: 'FORBIDDEN' });
    }

    const viva = await reviewAndApproveViva({
      user: req.user,
      vivaId: req.params.id,
      facultyFinalScore: req.body?.facultyFinalScore,
      facultyRemarks: req.body?.facultyRemarks || '',
      turnOverrides: req.body?.turnOverrides || [],
      publish: req.body?.publish !== false
    });

    await recordAudit({
      req,
      action: 'VIVA_FACULTY_REVIEWED',
      entityType: 'Viva',
      entityId: viva._id,
      metadata: { facultyFinalScore: viva.facultyFinalScore, published: viva.published }
    });

    dispatchN8nEvent({
      eventType: 'VIVA_REVIEWED',
      payload: {
        vivaId: String(viva._id),
        facultyFinalScore: viva.facultyFinalScore,
        published: viva.published
      }
    }).catch(() => {});

    return res.json({ viva });
  } catch (err) {
    return next(err);
  }
});

export default router;
