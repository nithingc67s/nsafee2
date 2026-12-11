import { Router } from 'express';
import Question from '../models/Question.js';
import { authenticateUser } from '../middleware/authMiddleware.js';
import { authorizeFacultyAssignment, authorizeRoles, getFacultySubjectIds } from '../middleware/rbacMiddleware.js';
import { validateBody } from '../middleware/validateMiddleware.js';
import { questionSchema } from '../validators/schemas.js';
import { recordAudit } from '../utils/auditLogger.js';

const router = Router();
router.use(authenticateUser, authorizeRoles('ADMIN', 'FACULTY'));

router.get('/', async (req, res, next) => {
  try {
    const filter = { isActive: true };
    if (req.user.role === 'FACULTY') {
      const assignedIds = await getFacultySubjectIds(req.user._id);
      if (req.query.subjectId) {
        if (!assignedIds.includes(String(req.query.subjectId))) {
          return res.status(403).json({ error: 'FORBIDDEN', message: 'Not assigned to requested subject.' });
        }
        filter.subjectId = req.query.subjectId;
      } else {
        filter.subjectId = { $in: assignedIds };
      }
    } else if (req.query.subjectId) {
      filter.subjectId = req.query.subjectId;
    }

    if (req.query.type) filter.type = req.query.type;
    if (req.query.difficulty) filter.difficulty = req.query.difficulty;
    if (req.query.bloomLevel) filter.bloomLevel = req.query.bloomLevel;
    const requestedStatus = String(req.query.approvalStatus || '').toUpperCase();
    if (requestedStatus === 'ALL') {
      // Return all active approval states
    } else if (['PENDING', 'APPROVED', 'REJECTED'].includes(requestedStatus)) {
      filter.approvalStatus = requestedStatus;
    } else {
      filter.approvalStatus = 'APPROVED';
    }
    if (req.query.search) {
      const rx = new RegExp(String(req.query.search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ prompt: rx }, { topic: rx }, { unitTitle: rx }];
    }

    const questions = await Question.find(filter)
      .populate('subjectId', 'code name')
      .populate('createdBy', 'name role')
      .sort({ createdAt: -1 })
      .lean();

    return res.json({ questions });
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/',
  validateBody(questionSchema),
  authorizeFacultyAssignment((req) => req.body.subjectId),
  async (req, res, next) => {
    try {
      const created = await Question.create({
        ...req.body,
        source: 'MANUAL',
        createdBy: req.user._id,
        approvedBy: req.body.approvalStatus === 'APPROVED' ? req.user._id : null
      });
      const populated = await Question.findById(created._id).populate('subjectId', 'code name').lean();
      await recordAudit({ req, action: 'QUESTION_CREATED', entityType: 'Question', entityId: created._id });
      return res.status(201).json({ question: populated });
    } catch (err) {
      return next(err);
    }
  }
);

router.patch('/:id', async (req, res, next) => {
  try {
    const existing = await Question.findById(req.params.id);
    if (!existing) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Question not found.' });
    }
    if (req.user.role === 'FACULTY') {
      const assignedIds = await getFacultySubjectIds(req.user._id);
      if (!assignedIds.includes(String(existing.subjectId))) {
        return res.status(403).json({ error: 'FORBIDDEN', message: 'Not assigned to this question subject.' });
      }
    }

    const allowedFields = [
      'unitTitle', 'topic', 'type', 'prompt', 'options', 'correctAnswers',
      'explanation', 'syllabusReference', 'modelAnswer', 'rubric', 'marks',
      'negativeMarks', 'difficulty', 'bloomLevel', 'approvalStatus'
    ];
    for (const field of allowedFields) {
      if (req.body[field] !== undefined) {
        existing[field] = req.body[field];
      }
    }
    if (req.body.approvalStatus === 'APPROVED') {
      existing.approvedBy = req.user._id;
    }
    await existing.save();

    const populated = await Question.findById(existing._id).populate('subjectId', 'code name').lean();
    return res.json({ question: populated });
  } catch (err) {
    return next(err);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const existing = await Question.findById(req.params.id);
    if (!existing) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Question not found.' });
    }
    if (req.user.role === 'FACULTY') {
      const assignedIds = await getFacultySubjectIds(req.user._id);
      if (!assignedIds.includes(String(existing.subjectId))) {
        return res.status(403).json({ error: 'FORBIDDEN', message: 'Not assigned to this question subject.' });
      }
    }
    existing.isActive = false;
    await existing.save();
    await recordAudit({ req, action: 'QUESTION_DELETED', entityType: 'Question', entityId: existing._id });
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

export default router;
