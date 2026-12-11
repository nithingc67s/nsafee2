import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import QuestionPaper from '../../../models/QuestionPaper.js';
import QuestionPaperTemplate from '../../../models/QuestionPaperTemplate.js';
import Subject from '../../../models/Subject.js';
import { QUESTION_TYPES } from '../../../models/Question.js';
import { authenticateUser } from '../../../middleware/authMiddleware.js';
import {
  authorizeFacultyAssignment,
  authorizeRoles,
  getFacultySubjectIds
} from '../../../middleware/rbacMiddleware.js';
import { aiRateLimiter } from '../../../middleware/rateLimitMiddleware.js';
import { validateBody } from '../../../middleware/validateMiddleware.js';
import { recordAudit } from '../../../utils/auditLogger.js';
import {
  approveQuestionPaper,
  attachApprovedPaperToExam,
  buildPaperAnswerKey,
  exportQuestionPaperDocxBuffer,
  exportQuestionPaperPdfBuffer,
  generateDynamicQuestionPaperSets,
  generateGroundedQuestionPaper,
  parseUploadedTemplateBuffer,
  regenerateQuestionPaperVariant,
  regenerateSinglePaperQuestion,
  replacePaperQuestionFromBank,
  resolveInstitutionalTemplate,
  validatePaperConfiguration,
  validateQuestionPaperDraft
} from './questionPaperService.js';
import { dispatchN8nEvent } from '../automation/n8nWebhookService.js';

const router = Router();
router.use(authenticateUser, authorizeRoles('ADMIN', 'FACULTY'));

const templateUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = String(file.originalname || '').toLowerCase().split('.').pop() || '';
    if (['json', 'docx', 'txt', 'md', 'pdf'].includes(ext)) {
      return cb(null, true);
    }
    return cb(new Error('Unsupported template file format. Upload .json, .docx, .txt, or .pdf.'));
  }
});

const safeLogoUrlSchema = z
  .string()
  .max(300000)
  .optional()
  .default('')
  .refine(
    (v) =>
      !v ||
      /^https:\/\//i.test(v) ||
      /^data:image\/(png|jpeg|jpg|webp);base64,/i.test(v),
    'Logo URL must be an https:// URL or a PNG/JPEG/WEBP data image.'
  );

const templateCreateSchema = z.object({
  code: z.string().min(2).max(40),
  name: z.string().min(3).max(160),
  description: z.string().max(500).optional().default(''),
  institutionName: z.string().min(2).max(200),
  institutionLogoUrl: safeLogoUrlSchema,
  departmentName: z.string().max(180).optional().default(''),
  headerSubtitle: z.string().max(220).optional().default(''),
  defaultAcademicYear: z.string().max(40).optional().default('2025-2026'),
  defaultExamTitle: z.string().max(180).optional().default('University Examination'),
  defaultInstructions: z.string().max(2000).optional().default(''),
  footerText: z.string().max(240).optional().default('Confidential — Institutional Examination Cell'),
  showPageNumbers: z.boolean().optional().default(true),
  showBloomTags: z.boolean().optional().default(true),
  showModuleTags: z.boolean().optional().default(true),
  numberingStyle: z.enum(['Q1', 'NUMERIC', 'ALPHA_SUB']).optional().default('Q1'),
  internalChoiceLabel: z.string().min(1).max(20).optional().default('OR'),
  supportedQuestionTypes: z.array(z.enum(QUESTION_TYPES)).min(1).optional(),
  customQuestionTypes: z.array(z.string().max(80)).optional().default([]),
  isDefault: z.boolean().optional().default(false)
});

const sectionSchema = z.object({
  name: z.string().min(2).max(120),
  questionType: z.enum(QUESTION_TYPES),
  customTypeLabel: z.string().max(80).optional().default(''),
  count: z.coerce.number().int().min(1).max(50),
  marksPerQuestion: z.coerce.number().positive().max(200),
  difficulty: z.enum(['EASY', 'MEDIUM', 'HARD', 'MIXED']).optional().default('MIXED'),
  bloomLevel: z
    .enum(['REMEMBER', 'UNDERSTAND', 'APPLY', 'ANALYZE', 'EVALUATE', 'CREATE', 'MIXED'])
    .optional()
    .default('APPLY'),
  modules: z.array(z.string().max(180)).optional().default([]),
  topics: z.array(z.string().max(120)).optional().default([]),
  internalChoices: z.coerce.number().int().min(0).max(25).optional().default(0),
  subquestionsCount: z.coerce.number().int().min(0).max(6).optional().default(0),
  sectionInstructions: z.string().max(400).optional().default(''),
  useBankCount: z.coerce.number().int().min(0).max(50).optional()
});

const generatePaperSchema = z.object({
  subjectId: z.string().min(1),
  templateId: z.string().optional().nullable(),
  requireTemplate: z.boolean().optional().default(false),
  subjectCode: z.string().max(40).optional(),
  semester: z.coerce.number().int().min(1).max(16).optional(),
  academicYear: z.string().max(40).optional(),
  examDate: z.string().max(40).optional().default(''),
  title: z.string().min(3).max(200).optional(),
  patternName: z.string().max(140).optional(),
  examType: z
    .enum([
      'INTERNAL_ASSESSMENT',
      'SEE',
      'MODEL_EXAM',
      'MIDTERM',
      'FINAL',
      'QUIZ',
      'ASSIGNMENT',
      'PRACTICE'
    ])
    .optional()
    .default('MIDTERM'),
  durationMinutes: z.coerce.number().int().min(10).max(360).optional().default(90),
  totalMarks: z.coerce.number().positive().max(1000).optional(),
  paperSetCount: z.coerce.number().int().min(1).max(4).optional(),
  unitTitle: z.string().max(160).optional().default(''),
  selectedModules: z.array(z.string().max(180)).optional().default([]),
  topics: z.array(z.string().max(120)).optional().default([]),
  allowOutsideSyllabus: z.boolean().optional().default(false),
  useQuestionBank: z.boolean().optional().default(false),
  instructions: z.string().max(2000).optional(),
  difficulty: z.enum(['EASY', 'MEDIUM', 'HARD', 'MIXED']).optional().default('MEDIUM'),
  bloomLevel: z
    .enum(['REMEMBER', 'UNDERSTAND', 'APPLY', 'ANALYZE', 'EVALUATE', 'CREATE'])
    .optional()
    .default('APPLY'),
  difficultyDistribution: z.record(z.string(), z.coerce.number()).optional(),
  bloomDistribution: z.record(z.string(), z.coerce.number()).optional(),
  count: z.coerce.number().int().min(1).max(50).optional(),
  marksPerQuestion: z.coerce.number().positive().optional(),
  types: z.array(z.enum(QUESTION_TYPES)).optional(),
  sections: z.array(sectionSchema).optional()
});

const approveSchema = z.object({
  reviewNotes: z.string().max(800).optional().default(''),
  saveToQuestionBank: z.boolean().optional().default(true),
  createExamDraft: z.boolean().optional().default(false)
});

const replaceFromBankSchema = z.object({
  bankQuestionId: z.string().min(1)
});

// =========================================================================
// Institutional Fixed Question Paper Templates (Admin CRUD + Faculty Read)
// =========================================================================

router.get('/templates', async (_req, res, next) => {
  try {
    const templates = await QuestionPaperTemplate.find({ isActive: true })
      .sort({ isDefault: -1, createdAt: -1 })
      .lean();
    return res.json({ templates });
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/templates',
  authorizeRoles('ADMIN'),
  validateBody(templateCreateSchema),
  async (req, res, next) => {
    try {
      const code = String(req.body.code).trim().toUpperCase();
      if (req.body.isDefault) {
        await QuestionPaperTemplate.updateMany({}, { $set: { isDefault: false } });
      }
      const created = await QuestionPaperTemplate.create({
        ...req.body,
        code,
        supportedQuestionTypes:
          req.body.supportedQuestionTypes && req.body.supportedQuestionTypes.length > 0
            ? req.body.supportedQuestionTypes
            : [...QUESTION_TYPES],
        createdBy: req.user._id,
        updatedBy: req.user._id
      });

      await recordAudit({
        req,
        action: 'QUESTION_PAPER_TEMPLATE_CREATED',
        entityType: 'QuestionPaperTemplate',
        entityId: created._id,
        metadata: { code: created.code, name: created.name }
      });

      return res.status(201).json({ template: created });
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  '/templates/upload',
  authorizeRoles('ADMIN'),
  templateUpload.single('file'),
  async (req, res, next) => {
    try {
      if (!req.file?.buffer) {
        return res.status(400).json({ error: 'FILE_REQUIRED', message: 'Attach a template file (.json, .docx, .txt, or .pdf).' });
      }

      const parsed = await parseUploadedTemplateBuffer({
        buffer: req.file.buffer,
        originalname: req.file.originalname,
        mimetype: req.file.mimetype
      });

      const institutionName = String(req.body?.institutionName || parsed.institutionName || '').trim();
      if (!institutionName) {
        return res.status(400).json({
          error: 'VALIDATION_ERROR',
          message: 'Institution name could not be detected from the file. Provide Institution Name when uploading.'
        });
      }

      const isDefault = req.body?.isDefault === 'true' || req.body?.isDefault === true;
      if (isDefault) {
        await QuestionPaperTemplate.updateMany({}, { $set: { isDefault: false } });
      }

      const code = String(req.body?.code || parsed.code)
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9_-]/g, '-');

      const created = await QuestionPaperTemplate.create({
        ...parsed,
        code,
        name: String(req.body?.name || parsed.name).trim(),
        institutionName,
        departmentName: String(req.body?.departmentName || parsed.departmentName || '').trim(),
        defaultAcademicYear: String(req.body?.defaultAcademicYear || parsed.defaultAcademicYear || '2025-2026').trim(),
        isDefault,
        sourceFile: {
          originalFilename: req.file.originalname,
          mimeType: req.file.mimetype,
          extractedPreview: parsed.extractedPreview || ''
        },
        createdBy: req.user._id,
        updatedBy: req.user._id
      });

      await recordAudit({
        req,
        action: 'QUESTION_PAPER_TEMPLATE_UPLOADED',
        entityType: 'QuestionPaperTemplate',
        entityId: created._id,
        metadata: { code: created.code, filename: req.file.originalname }
      });

      return res.status(201).json({ template: created });
    } catch (err) {
      return next(err);
    }
  }
);

router.patch('/templates/:templateId', authorizeRoles('ADMIN'), async (req, res, next) => {
  try {
    const tpl = await QuestionPaperTemplate.findById(req.params.templateId);
    if (!tpl) return res.status(404).json({ error: 'NOT_FOUND', message: 'Template not found.' });

    const allowed = [
      'name',
      'description',
      'institutionName',
      'institutionLogoUrl',
      'departmentName',
      'headerSubtitle',
      'defaultAcademicYear',
      'defaultExamTitle',
      'defaultInstructions',
      'footerText',
      'showPageNumbers',
      'showBloomTags',
      'showModuleTags',
      'numberingStyle',
      'internalChoiceLabel',
      'supportedQuestionTypes',
      'customQuestionTypes',
      'isDefault',
      'isActive'
    ];

    if (req.body.isDefault === true) {
      await QuestionPaperTemplate.updateMany({ _id: { $ne: tpl._id } }, { $set: { isDefault: false } });
    }

    for (const key of allowed) {
      if (req.body[key] !== undefined) {
        if (key === 'institutionLogoUrl') {
          const v = String(req.body[key] || '').trim();
          if (v && !/^https:\/\//i.test(v) && !/^data:image\/(png|jpeg|jpg|webp);base64,/i.test(v)) {
            return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Invalid logo URL format.' });
          }
          tpl[key] = v;
        } else {
          tpl[key] = req.body[key];
        }
      }
    }
    tpl.updatedBy = req.user._id;
    await tpl.save();
    return res.json({ template: tpl });
  } catch (err) {
    return next(err);
  }
});

router.delete('/templates/:templateId', authorizeRoles('ADMIN'), async (req, res, next) => {
  try {
    const tpl = await QuestionPaperTemplate.findByIdAndUpdate(
      req.params.templateId,
      { $set: { isActive: false, isDefault: false, updatedBy: req.user._id } },
      { new: true }
    );
    if (!tpl) return res.status(404).json({ error: 'NOT_FOUND', message: 'Template not found.' });
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

// =========================================================================
// Pre-Generation Configuration Validation
// =========================================================================

router.post(
  '/validate-config',
  validateBody(generatePaperSchema),
  authorizeFacultyAssignment((req) => req.body.subjectId),
  async (req, res, next) => {
    try {
      const subject = await Subject.findById(req.body.subjectId).lean();
      if (!subject) return res.status(404).json({ error: 'NOT_FOUND', message: 'Subject not found.' });

      let template = null;
      try {
        template = await resolveInstitutionalTemplate({
          templateId: req.body.templateId || null,
          requireTemplate: false
        });
      } catch (tplErr) {
        return res.status(tplErr.statusCode || 400).json({
          valid: false,
          errors: [tplErr.message],
          warnings: []
        });
      }

      const validation = validatePaperConfiguration({
        blueprint: req.body,
        template,
        subject,
        requireTemplate: Boolean(req.body.requireTemplate)
      });

      return res.status(validation.valid ? 200 : 400).json(validation);
    } catch (err) {
      return next(err);
    }
  }
);

// =========================================================================
// Question Paper Listing, Generation & Sets
// =========================================================================

router.get('/', async (req, res, next) => {
  try {
    const filter = {};
    if (req.user.role === 'FACULTY') {
      const ids = await getFacultySubjectIds(req.user._id);
      filter.subjectId = { $in: ids };
    }
    if (req.query.subjectId) {
      if (filter.subjectId?.$in && !filter.subjectId.$in.includes(String(req.query.subjectId))) {
        return res.status(403).json({ error: 'FORBIDDEN' });
      }
      filter.subjectId = req.query.subjectId;
    }
    if (req.query.status) {
      filter.status = String(req.query.status).toUpperCase();
    }

    const papers = await QuestionPaper.find(filter)
      .populate('subjectId', 'code name semester')
      .populate('generatedBy', 'name role')
      .populate('approvedBy', 'name role')
      .sort({ createdAt: -1 })
      .limit(60)
      .lean();

    return res.json({ papers });
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/generate',
  aiRateLimiter,
  validateBody(generatePaperSchema),
  authorizeFacultyAssignment((req) => req.body.subjectId),
  async (req, res, next) => {
    try {
      const paper = await generateGroundedQuestionPaper({
        user: req.user,
        blueprint: req.body
      });

      await recordAudit({
        req,
        action: 'AI_QUESTION_PAPER_GENERATED',
        entityType: 'QuestionPaper',
        entityId: paper._id,
        metadata: {
          subjectId: req.body.subjectId,
          templateCode: paper.templateSnapshot?.code || '',
          questionCount: paper.questions?.length || 0,
          ragGrounded: paper.validationReport?.ragGrounded
        }
      });

      dispatchN8nEvent({
        eventType: 'QUESTION_PAPER_GENERATED',
        payload: {
          paperId: String(paper._id),
          subjectId: String(req.body.subjectId),
          title: paper.title,
          questionCount: paper.questions?.length || 0
        }
      }).catch(() => {});

      return res.status(201).json({
        requiresFacultyApproval: true,
        paper
      });
    } catch (err) {
      if (err.code === 'CONFIG_VALIDATION_FAILED') {
        return res.status(400).json({
          error: err.code,
          message: err.message,
          details: err.details || null
        });
      }
      return next(err);
    }
  }
);

router.post(
  '/generate-set',
  aiRateLimiter,
  validateBody(generatePaperSchema),
  authorizeFacultyAssignment((req) => req.body.subjectId),
  async (req, res, next) => {
    try {
      const result = await generateDynamicQuestionPaperSets({
        user: req.user,
        blueprint: {
          paperSetCount: req.body.paperSetCount || 4,
          ...req.body
        }
      });

      await recordAudit({
        req,
        action: 'AI_QUESTION_PAPER_SET_GENERATED',
        entityType: 'QuestionPaper',
        entityId: req.body.subjectId,
        metadata: {
          paperSetId: result.paperSetId,
          variantCount: result.papers.length,
          templateVersion: result.templateVersion
        }
      });

      return res.status(201).json(result);
    } catch (err) {
      if (err.code === 'CONFIG_VALIDATION_FAILED') {
        return res.status(400).json({
          error: err.code,
          message: err.message,
          details: err.details || null
        });
      }
      return next(err);
    }
  }
);

router.get('/sets/:paperSetId', async (req, res, next) => {
  try {
    const papers = await QuestionPaper.find({ paperSetId: req.params.paperSetId })
      .populate('subjectId', 'code name semester')
      .populate('generatedBy', 'name role')
      .populate('approvedBy', 'name role')
      .sort({ variantCode: 1 })
      .lean();

    if (papers.length === 0) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Question paper set not found.' });
    }

    if (req.user.role === 'FACULTY') {
      const ids = await getFacultySubjectIds(req.user._id);
      const subjectId = String(papers[0].subjectId?._id || papers[0].subjectId);
      if (!ids.includes(subjectId)) {
        return res.status(403).json({ error: 'FORBIDDEN' });
      }
    }

    return res.json({ paperSetId: req.params.paperSetId, papers });
  } catch (err) {
    return next(err);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const paper = await QuestionPaper.findById(req.params.id)
      .populate('subjectId', 'code name semester')
      .populate('generatedBy', 'name role')
      .populate('approvedBy', 'name role')
      .lean();
    if (!paper) return res.status(404).json({ error: 'NOT_FOUND', message: 'Question paper not found.' });

    if (req.user.role === 'FACULTY') {
      const ids = await getFacultySubjectIds(req.user._id);
      if (!ids.includes(String(paper.subjectId?._id || paper.subjectId))) {
        return res.status(403).json({ error: 'FORBIDDEN' });
      }
    }

    return res.json({ paper });
  } catch (err) {
    return next(err);
  }
});

router.get('/:id/answer-key', async (req, res, next) => {
  try {
    const paper = await QuestionPaper.findById(req.params.id)
      .populate('subjectId', 'code name semester')
      .lean();
    if (!paper) return res.status(404).json({ error: 'NOT_FOUND', message: 'Question paper not found.' });

    if (req.user.role === 'FACULTY') {
      const ids = await getFacultySubjectIds(req.user._id);
      if (!ids.includes(String(paper.subjectId?._id || paper.subjectId))) {
        return res.status(403).json({ error: 'FORBIDDEN' });
      }
    }

    const answerKey = buildPaperAnswerKey(paper);
    return res.json({ answerKey });
  } catch (err) {
    return next(err);
  }
});

router.patch('/:id', async (req, res, next) => {
  try {
    const paper = await QuestionPaper.findById(req.params.id);
    if (!paper) return res.status(404).json({ error: 'NOT_FOUND' });

    if (req.user.role === 'FACULTY') {
      const ids = await getFacultySubjectIds(req.user._id);
      if (!ids.includes(String(paper.subjectId))) return res.status(403).json({ error: 'FORBIDDEN' });
    }

    if (req.body.title !== undefined) paper.title = String(req.body.title).trim();
    if (req.body.instructions !== undefined) paper.instructions = String(req.body.instructions).trim();
    if (req.body.durationMinutes !== undefined) paper.durationMinutes = Number(req.body.durationMinutes);
    if (req.body.examDate !== undefined) paper.examDate = String(req.body.examDate).trim();
    if (req.body.academicYear !== undefined) paper.academicYear = String(req.body.academicYear).trim();
    if (req.body.reviewNotes !== undefined) paper.reviewNotes = String(req.body.reviewNotes).trim();
    if (req.body.status && ['DRAFT', 'UNDER_REVIEW', 'ARCHIVED'].includes(req.body.status)) {
      paper.status = req.body.status;
    }

    if (Array.isArray(req.body.questions)) {
      const { validatedQuestions, validationReport } = validateQuestionPaperDraft(
        req.body.questions,
        paper.blueprint?.targetTotalMarks || paper.totalMarks,
        [],
        {
          sections: paper.blueprint?.sections || [],
          expectedModules: paper.selectedModules || [],
          template: paper.templateSnapshot
        }
      );
      paper.questions = validatedQuestions;
      paper.totalMarks = validationReport.computedTotalMarks || paper.totalMarks;
      paper.validationReport = {
        ...paper.validationReport,
        ...validationReport
      };
    }

    await paper.save();
    const updated = await QuestionPaper.findById(paper._id)
      .populate('subjectId', 'code name semester')
      .populate('generatedBy', 'name role')
      .populate('approvedBy', 'name role')
      .lean();

    return res.json({ paper: updated });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/questions/:questionId/regenerate', aiRateLimiter, async (req, res, next) => {
  try {
    const existing = await QuestionPaper.findById(req.params.id).lean();
    if (!existing) return res.status(404).json({ error: 'NOT_FOUND' });

    if (req.user.role === 'FACULTY') {
      const ids = await getFacultySubjectIds(req.user._id);
      if (!ids.includes(String(existing.subjectId))) return res.status(403).json({ error: 'FORBIDDEN' });
    }

    const paper = await regenerateSinglePaperQuestion({
      user: req.user,
      paperId: req.params.id,
      questionId: req.params.questionId,
      instructions: String(req.body?.instructions || '').trim()
    });

    await recordAudit({
      req,
      action: 'AI_PAPER_SINGLE_QUESTION_REGENERATED',
      entityType: 'QuestionPaper',
      entityId: paper._id,
      metadata: { questionId: req.params.questionId }
    });

    return res.json({ paper });
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/:id/questions/:questionId/replace-from-bank',
  validateBody(replaceFromBankSchema),
  async (req, res, next) => {
    try {
      const existing = await QuestionPaper.findById(req.params.id).lean();
      if (!existing) return res.status(404).json({ error: 'NOT_FOUND' });

      if (req.user.role === 'FACULTY') {
        const ids = await getFacultySubjectIds(req.user._id);
        if (!ids.includes(String(existing.subjectId))) return res.status(403).json({ error: 'FORBIDDEN' });
      }

      const paper = await replacePaperQuestionFromBank({
        paperId: req.params.id,
        questionId: req.params.questionId,
        bankQuestionId: req.body.bankQuestionId
      });

      await recordAudit({
        req,
        action: 'PAPER_QUESTION_REPLACED_FROM_BANK',
        entityType: 'QuestionPaper',
        entityId: paper._id,
        metadata: { questionId: req.params.questionId, bankQuestionId: req.body.bankQuestionId }
      });

      return res.json({ paper });
    } catch (err) {
      return next(err);
    }
  }
);

router.post('/:id/approve', validateBody(approveSchema), async (req, res, next) => {
  try {
    const existing = await QuestionPaper.findById(req.params.id).lean();
    if (!existing) return res.status(404).json({ error: 'NOT_FOUND' });

    if (req.user.role === 'FACULTY') {
      const ids = await getFacultySubjectIds(req.user._id);
      if (!ids.includes(String(existing.subjectId))) return res.status(403).json({ error: 'FORBIDDEN' });
    }

    const paper = await approveQuestionPaper({
      user: req.user,
      paperId: req.params.id,
      reviewNotes: req.body.reviewNotes,
      saveToQuestionBank: req.body.saveToQuestionBank,
      createExamDraft: req.body.createExamDraft
    });

    await recordAudit({
      req,
      action: 'AI_QUESTION_PAPER_APPROVED',
      entityType: 'QuestionPaper',
      entityId: paper._id,
      metadata: {
        linkedQuestions: paper.linkedQuestionIds?.length || 0,
        linkedExamId: paper.linkedExamId ? String(paper.linkedExamId) : null
      }
    });

    dispatchN8nEvent({
      eventType: 'QUESTION_PAPER_APPROVED',
      payload: {
        paperId: String(paper._id),
        title: paper.title,
        linkedQuestions: paper.linkedQuestionIds?.length || 0,
        linkedExamId: paper.linkedExamId ? String(paper.linkedExamId) : null
      }
    }).catch(() => {});

    return res.json({ paper });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/regenerate', aiRateLimiter, async (req, res, next) => {
  try {
    const existing = await QuestionPaper.findById(req.params.id).lean();
    if (!existing) return res.status(404).json({ error: 'NOT_FOUND' });

    if (req.user.role === 'FACULTY') {
      const ids = await getFacultySubjectIds(req.user._id);
      if (!ids.includes(String(existing.subjectId))) return res.status(403).json({ error: 'FORBIDDEN' });
    }

    const paper = await regenerateQuestionPaperVariant({
      user: req.user,
      paperId: req.params.id,
      instructions: String(req.body?.instructions || '').trim()
    });

    await recordAudit({
      req,
      action: 'AI_QUESTION_PAPER_REGENERATED',
      entityType: 'QuestionPaper',
      entityId: paper._id,
      metadata: { variantCode: paper.variantCode, paperSetId: paper.paperSetId }
    });

    return res.json({ paper });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/attach-exam', async (req, res, next) => {
  try {
    const existing = await QuestionPaper.findById(req.params.id).lean();
    if (!existing) return res.status(404).json({ error: 'NOT_FOUND' });

    if (req.user.role === 'FACULTY') {
      const ids = await getFacultySubjectIds(req.user._id);
      if (!ids.includes(String(existing.subjectId))) return res.status(403).json({ error: 'FORBIDDEN' });
    }

    const result = await attachApprovedPaperToExam({ user: req.user, paperId: req.params.id });
    await recordAudit({
      req,
      action: 'APPROVED_PAPER_ATTACHED_TO_EXAM',
      entityType: 'Examination',
      entityId: result.exam?._id || req.params.id,
      metadata: { paperId: String(req.params.id) }
    });

    return res.status(201).json(result);
  } catch (err) {
    return next(err);
  }
});

router.get('/:id/export/pdf', async (req, res, next) => {
  try {
    const paper = await QuestionPaper.findById(req.params.id)
      .populate('subjectId', 'code name semester')
      .lean();
    if (!paper) return res.status(404).json({ error: 'NOT_FOUND' });

    if (req.user.role === 'FACULTY') {
      const ids = await getFacultySubjectIds(req.user._id);
      if (!ids.includes(String(paper.subjectId?._id || paper.subjectId))) {
        return res.status(403).json({ error: 'FORBIDDEN' });
      }
    }

    const includeAnswerKey = req.query.includeAnswerKey === 'true';
    const answerKeyOnly = req.query.answerKeyOnly === 'true';
    const pdfBuffer = await exportQuestionPaperPdfBuffer(paper, { includeAnswerKey, answerKeyOnly });
    const safeFilename = String(paper.title || 'question-paper')
      .replace(/[^a-zA-Z0-9_-]+/g, '-')
      .slice(0, 60);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${safeFilename}${answerKeyOnly ? '-answer-key-only' : includeAnswerKey ? '-with-answer-key' : ''}.pdf"`
    );
    return res.send(pdfBuffer);
  } catch (err) {
    return next(err);
  }
});

router.get('/:id/export/docx', async (req, res, next) => {
  try {
    const paper = await QuestionPaper.findById(req.params.id)
      .populate('subjectId', 'code name semester')
      .lean();
    if (!paper) return res.status(404).json({ error: 'NOT_FOUND' });

    if (req.user.role === 'FACULTY') {
      const ids = await getFacultySubjectIds(req.user._id);
      if (!ids.includes(String(paper.subjectId?._id || paper.subjectId))) {
        return res.status(403).json({ error: 'FORBIDDEN' });
      }
    }

    const includeAnswerKey = req.query.includeAnswerKey === 'true';
    const answerKeyOnly = req.query.answerKeyOnly === 'true';
    const docxBuffer = await exportQuestionPaperDocxBuffer(paper, { includeAnswerKey, answerKeyOnly });
    const safeFilename = String(paper.title || 'question-paper')
      .replace(/[^a-zA-Z0-9_-]+/g, '-')
      .slice(0, 60);

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${safeFilename}${answerKeyOnly ? '-answer-key-only' : includeAnswerKey ? '-with-answer-key' : ''}.docx"`
    );
    return res.send(docxBuffer);
  } catch (err) {
    return next(err);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const existing = await QuestionPaper.findById(req.params.id).lean();
    if (!existing) return res.status(404).json({ error: 'NOT_FOUND' });
    if (req.user.role === 'FACULTY') {
      const ids = await getFacultySubjectIds(req.user._id);
      if (!ids.includes(String(existing.subjectId))) return res.status(403).json({ error: 'FORBIDDEN' });
    }
    await QuestionPaper.findByIdAndDelete(req.params.id);
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

export default router;
