import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import AcademicResource from '../../../models/AcademicResource.js';
import ResourceChunk from '../../../models/ResourceChunk.js';
import AIConversation from '../../../models/AIConversation.js';
import { authenticateUser } from '../../../middleware/authMiddleware.js';
import {
  authorizeRoles,
  getFacultySubjectIds,
  getStudentSubjectIds
} from '../../../middleware/rbacMiddleware.js';
import { aiRateLimiter } from '../../../middleware/rateLimitMiddleware.js';
import { validateBody } from '../../../middleware/validateMiddleware.js';
import { recordAudit } from '../../../utils/auditLogger.js';
import {
  MAX_DOCUMENT_SIZE_BYTES,
  validateAcademicFileMeta
} from '../ingestion/fileStorageService.js';
import {
  deleteAcademicDocument,
  ingestAcademicDocument,
  reindexAcademicDocument
} from '../ingestion/ingestionService.js';
import { generateGroundedStudyAnswer } from './answerGenerationService.js';
import {
  ASSISTANT_MODES,
  assertNoActiveExamRestriction,
  getStudentAssistantContext,
  runStudentAcademicAssistant
} from './studentAssistantService.js';
import { ATLAS_VECTOR_INDEX_DEFINITION } from './vectorStoreService.js';
import { dispatchN8nEvent } from '../automation/n8nWebhookService.js';

const router = Router();
router.use(authenticateUser);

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

const ragQuerySchema = z.object({
  subjectId: z.string().min(1),
  query: z.string().trim().min(3).max(2000),
  conversationId: z.string().optional().nullable(),
  unitTitle: z.string().max(160).optional().default(''),
  topK: z.coerce.number().int().min(1).max(15).optional()
});

const feedbackSchema = z.object({
  rating: z.enum(['HELPFUL', 'NOT_HELPFUL']),
  comment: z.string().max(400).optional().default('')
});

const studentAssistantSchema = z.object({
  subjectId: z.string().min(1),
  mode: z.enum(ASSISTANT_MODES).optional().default('ASK_SYLLABUS'),
  query: z.string().trim().min(2).max(2000),
  conversationId: z.string().optional().nullable(),
  mcqContext: z
    .object({
      prompt: z.string().optional(),
      options: z.array(z.object({ label: z.string(), text: z.string() })).optional(),
      correctAnswer: z.string().optional(),
      selectedAnswer: z.string().optional()
    })
    .optional()
    .nullable()
});

// ======================== DOCUMENT MANAGEMENT ========================
router.get('/documents', async (req, res, next) => {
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
        return res.status(403).json({ error: 'FORBIDDEN', message: 'Not authorized for this subject.' });
      }
      filter.subjectId = req.query.subjectId;
    }

    if (req.query.documentType) {
      filter.documentType = String(req.query.documentType).toUpperCase();
    }
    if (req.query.accessScope && req.user.role !== 'STUDENT') {
      filter.accessScope = String(req.query.accessScope).toUpperCase();
    }

    const resources = await AcademicResource.find(filter)
      .populate('subjectId', 'code name semester')
      .populate('departmentId', 'code name')
      .populate('courseId', 'code name')
      .populate('uploadedBy', 'name role')
      .sort({ createdAt: -1 })
      .lean();

    return res.json({ documents: resources, resources });
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/documents/upload',
  authorizeRoles('ADMIN', 'FACULTY'),
  aiRateLimiter,
  upload.single('file'),
  async (req, res, next) => {
    try {
      const {
        subjectId,
        title = '',
        unitTitle = '',
        topic = '',
        academicYear = '',
        documentType = 'LECTURE_NOTES',
        accessScope = 'SUBJECT',
        tags = '',
        replaceExisting = false
      } = req.body || {};

      if (!subjectId || !req.file) {
        return res.status(400).json({
          error: 'VALIDATION_ERROR',
          message: 'subjectId and file (PDF/DOCX/PPTX/TXT/MD) are required.'
        });
      }

      if (req.user.role === 'FACULTY') {
        const ids = await getFacultySubjectIds(req.user._id);
        if (!ids.includes(String(subjectId))) {
          return res.status(403).json({ error: 'FORBIDDEN', message: 'Not assigned to this subject.' });
        }
      }

      const document = await ingestAcademicDocument({
        user: req.user,
        subjectId,
        file: req.file,
        title,
        unitTitle,
        topic,
        academicYear,
        documentType,
        accessScope,
        tags,
        replaceExisting: replaceExisting === true || replaceExisting === 'true'
      });

      await recordAudit({
        req,
        action: 'RAG_DOCUMENT_INGESTED',
        entityType: 'AcademicResource',
        entityId: document._id,
        metadata: {
          filename: document.originalFilename,
          documentType: document.documentType,
          accessScope: document.accessScope,
          chunkCount: document.chunkCount,
          version: document.version
        }
      });

      dispatchN8nEvent({
        eventType: 'DOCUMENT_INDEXED',
        payload: {
          documentId: String(document._id),
          subjectId: String(subjectId),
          title: document.title,
          chunkCount: document.chunkCount,
          version: document.version
        }
      }).catch(() => {});

      return res.status(201).json({ document, resource: document });
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  '/documents/:id/reindex',
  authorizeRoles('ADMIN', 'FACULTY'),
  aiRateLimiter,
  async (req, res, next) => {
    try {
      const existing = await AcademicResource.findById(req.params.id).lean();
      if (!existing) return res.status(404).json({ error: 'NOT_FOUND', message: 'Document not found.' });

      if (req.user.role === 'FACULTY') {
        const ids = await getFacultySubjectIds(req.user._id);
        if (!ids.includes(String(existing.subjectId))) {
          return res.status(403).json({ error: 'FORBIDDEN' });
        }
      }

      const document = await reindexAcademicDocument({ user: req.user, resourceId: req.params.id });

      await recordAudit({
        req,
        action: 'RAG_DOCUMENT_REINDEXED',
        entityType: 'AcademicResource',
        entityId: document._id,
        metadata: { version: document.version, chunkCount: document.chunkCount }
      });

      return res.json({ document, resource: document });
    } catch (err) {
      return next(err);
    }
  }
);

router.get('/documents/:id/chunks', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    const resource = await AcademicResource.findById(req.params.id).lean();
    if (!resource) return res.status(404).json({ error: 'NOT_FOUND' });
    if (req.user.role === 'FACULTY') {
      const ids = await getFacultySubjectIds(req.user._id);
      if (!ids.includes(String(resource.subjectId))) return res.status(403).json({ error: 'FORBIDDEN' });
    }

    const chunks = await ResourceChunk.find({ resourceId: resource._id })
      .select('chunkIndex pageNumber sectionTitle tokenCount text version createdAt')
      .sort({ chunkIndex: 1 })
      .limit(100)
      .lean();

    return res.json({ document: resource, chunks });
  } catch (err) {
    return next(err);
  }
});

router.delete('/documents/:id', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    const existing = await AcademicResource.findById(req.params.id).lean();
    if (!existing) return res.status(404).json({ error: 'NOT_FOUND' });

    if (req.user.role === 'FACULTY') {
      const ids = await getFacultySubjectIds(req.user._id);
      if (!ids.includes(String(existing.subjectId))) {
        return res.status(403).json({ error: 'FORBIDDEN' });
      }
    }

    await deleteAcademicDocument(req.params.id);
    await recordAudit({
      req,
      action: 'RAG_DOCUMENT_DELETED',
      entityType: 'AcademicResource',
      entityId: req.params.id,
      metadata: { title: existing.title, originalFilename: existing.originalFilename }
    });

    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

// ======================== RAG STUDY ASSISTANT Q&A ========================
router.get('/student-assistant/context', async (req, res, next) => {
  try {
    const context = await getStudentAssistantContext({ user: req.user });
    return res.json(context);
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/student-assistant',
  aiRateLimiter,
  validateBody(studentAssistantSchema),
  async (req, res, next) => {
    try {
      const result = await runStudentAcademicAssistant({
        user: req.user,
        subjectId: req.body.subjectId,
        mode: req.body.mode,
        query: req.body.query,
        conversationId: req.body.conversationId || null,
        mcqContext: req.body.mcqContext || null
      });

      await recordAudit({
        req,
        action: 'STUDENT_AI_ASSISTANT_QUERY',
        entityType: 'AIConversation',
        entityId: result.conversationId,
        metadata: {
          subjectId: req.body.subjectId,
          mode: result.mode,
          citationCount: result.citations?.length || 0,
          practiceMcqCount: result.practiceMcqs?.length || 0
        }
      });

      return res.json(result);
    } catch (err) {
      return next(err);
    }
  }
);

router.post('/query', aiRateLimiter, validateBody(ragQuerySchema), async (req, res, next) => {
  try {
    await assertNoActiveExamRestriction(req.user);
    const { subjectId, query, conversationId, unitTitle, topK } = req.body;

    let conversation = null;
    if (conversationId) {
      conversation = await AIConversation.findOne({ _id: conversationId, userId: req.user._id });
    }

    const history = conversation ? conversation.messages : [];
    const result = await generateGroundedStudyAnswer({
      user: req.user,
      query,
      subjectId,
      unitTitle,
      history,
      topK
    });

    if (result.noResourcesAvailable) {
      return res.status(404).json({
        error: 'NO_STUDY_RESOURCES',
        message: 'No academic study resources have been uploaded for this subject yet.'
      });
    }

    if (!conversation) {
      conversation = await AIConversation.create({
        userId: req.user._id,
        userRole: req.user.role,
        subjectId,
        title: query.slice(0, 80),
        messages: []
      });
    }

    conversation.messages.push({
      role: 'user',
      content: query
    });
    conversation.messages.push({
      role: 'assistant',
      content: result.answer,
      citations: result.citations,
      insufficientContext: result.insufficientContext,
      followUpSuggestions: result.followUpSuggestions,
      model: result.model,
      searchMode: result.searchMode,
      groundingScore: result.groundingScore,
      retrievalLatencyMs: result.retrievalLatencyMs
    });
    conversation.lastActivityAt = new Date();
    await conversation.save();

    const assistantMsg = conversation.messages[conversation.messages.length - 1];

    return res.json({
      conversationId: String(conversation._id),
      messageId: String(assistantMsg._id),
      answer: result.answer,
      insufficientContext: result.insufficientContext,
      citations: result.citations,
      followUpSuggestions: result.followUpSuggestions,
      model: result.model,
      searchMode: result.searchMode,
      groundingScore: result.groundingScore,
      retrievalLatencyMs: result.retrievalLatencyMs
    });
  } catch (err) {
    return next(err);
  }
});

router.get('/conversations', async (req, res, next) => {
  try {
    const filter = { userId: req.user._id };
    if (req.query.subjectId) filter.subjectId = req.query.subjectId;
    const conversations = await AIConversation.find(filter)
      .populate('subjectId', 'code name')
      .select('title subjectId lastActivityAt createdAt messages')
      .sort({ lastActivityAt: -1 })
      .limit(40)
      .lean();

    return res.json({
      conversations: conversations.map((c) => ({
        _id: c._id,
        title: c.title,
        subjectId: c.subjectId,
        messageCount: (c.messages || []).length,
        lastActivityAt: c.lastActivityAt,
        createdAt: c.createdAt
      }))
    });
  } catch (err) {
    return next(err);
  }
});

router.get('/conversations/:id', async (req, res, next) => {
  try {
    const conversation = await AIConversation.findOne({
      _id: req.params.id,
      userId: req.user._id
    })
      .populate('subjectId', 'code name')
      .lean();
    if (!conversation) return res.status(404).json({ error: 'NOT_FOUND', message: 'Conversation not found.' });
    return res.json({ conversation });
  } catch (err) {
    return next(err);
  }
});

router.delete('/conversations/:id', async (req, res, next) => {
  try {
    const deleted = await AIConversation.findOneAndDelete({
      _id: req.params.id,
      userId: req.user._id
    });
    if (!deleted) return res.status(404).json({ error: 'NOT_FOUND' });
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/conversations/:id/messages/:messageId/feedback',
  validateBody(feedbackSchema),
  async (req, res, next) => {
    try {
      const conversation = await AIConversation.findOne({
        _id: req.params.id,
        userId: req.user._id
      });
      if (!conversation) return res.status(404).json({ error: 'NOT_FOUND' });

      const message = conversation.messages.id(req.params.messageId);
      if (!message) return res.status(404).json({ error: 'NOT_FOUND', message: 'Message not found.' });

      message.feedback = {
        rating: req.body.rating,
        comment: req.body.comment || '',
        submittedAt: new Date()
      };
      await conversation.save();

      return res.json({ ok: true, feedback: message.feedback });
    } catch (err) {
      return next(err);
    }
  }
);

router.get('/atlas-index-definition', authorizeRoles('ADMIN'), (_req, res) => {
  return res.json({ indexDefinition: ATLAS_VECTOR_INDEX_DEFINITION });
});

export default router;
