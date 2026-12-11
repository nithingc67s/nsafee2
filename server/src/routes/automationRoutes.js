import { Router } from 'express';
import { z } from 'zod';
import AutomationRule from '../models/AutomationRule.js';
import AutomationRun from '../models/AutomationRun.js';
import { authenticateUser } from '../middleware/authMiddleware.js';
import { authorizeRoles } from '../middleware/rbacMiddleware.js';
import { validateBody } from '../middleware/validateMiddleware.js';
import { ensureDefaultAutomationRules, executeAutomationRule } from '../services/automationService.js';
import { recordAudit } from '../utils/auditLogger.js';

const router = Router();
router.use(authenticateUser, authorizeRoles('ADMIN'));

const createRuleSchema = z.object({
  name: z.string().min(3).max(140),
  description: z.string().max(500).optional().default(''),
  triggerType: z.enum([
    'EXAM_REMINDER',
    'RESULT_PUBLISHED_ALERT',
    'HIGH_RISK_PROCTORING_ALERT',
    'SUBMISSION_CONFIRMATION',
    'INSTITUTIONAL_DIGEST'
  ]),
  isActive: z.boolean().optional().default(true),
  targetRole: z.enum(['ALL', 'STUDENT', 'FACULTY', 'ADMIN']).optional().default('STUDENT'),
  config: z
    .object({
      riskThreshold: z.coerce.number().min(10).max(100).optional().default(50),
      messageTemplate: z.string().max(500).optional().default('')
    })
    .optional()
    .default({})
});

const updateRuleSchema = createRuleSchema.partial();

router.get('/', async (req, res, next) => {
  try {
    await ensureDefaultAutomationRules(req.user._id);
    const [rules, runs] = await Promise.all([
      AutomationRule.find().sort({ createdAt: -1 }).lean(),
      AutomationRun.find()
        .populate('triggeredBy', 'name email role')
        .sort({ createdAt: -1 })
        .limit(50)
        .lean()
    ]);
    return res.json({ rules, runs });
  } catch (err) {
    return next(err);
  }
});

router.post('/', validateBody(createRuleSchema), async (req, res, next) => {
  try {
    const rule = await AutomationRule.create({
      ...req.body,
      createdBy: req.user._id
    });
    await recordAudit({
      req,
      action: 'AUTOMATION_RULE_CREATED',
      entityType: 'AutomationRule',
      entityId: rule._id,
      metadata: { triggerType: rule.triggerType, name: rule.name }
    });
    return res.status(201).json({ rule });
  } catch (err) {
    return next(err);
  }
});

router.patch('/:id', validateBody(updateRuleSchema), async (req, res, next) => {
  try {
    const rule = await AutomationRule.findByIdAndUpdate(
      req.params.id,
      { $set: req.body },
      { returnDocument: 'after', runValidators: true }
    ).lean();
    if (!rule) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Automation rule not found.' });
    }
    await recordAudit({
      req,
      action: 'AUTOMATION_RULE_UPDATED',
      entityType: 'AutomationRule',
      entityId: rule._id,
      metadata: req.body
    });
    return res.json({ rule });
  } catch (err) {
    return next(err);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const deleted = await AutomationRule.findByIdAndDelete(req.params.id);
    if (!deleted) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Automation rule not found.' });
    }
    await recordAudit({
      req,
      action: 'AUTOMATION_RULE_DELETED',
      entityType: 'AutomationRule',
      entityId: req.params.id,
      metadata: { name: deleted.name }
    });
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/run', async (req, res, next) => {
  try {
    const rule = await AutomationRule.findById(req.params.id).lean();
    if (!rule) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Automation rule not found.' });
    }
    const run = await executeAutomationRule(rule, { actor: req.user });
    await recordAudit({
      req,
      action: 'AUTOMATION_RULE_EXECUTED',
      entityType: 'AutomationRun',
      entityId: run._id,
      metadata: { ruleName: rule.name, status: run.status, affectedCount: run.affectedCount }
    });
    return res.status(201).json({ run });
  } catch (err) {
    return next(err);
  }
});

router.post('/runs/:runId/retry', async (req, res, next) => {
  try {
    const prevRun = await AutomationRun.findById(req.params.runId).lean();
    if (!prevRun) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Automation run not found.' });
    }
    const rule = await AutomationRule.findById(prevRun.ruleId).lean();
    if (!rule) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Parent automation rule no longer exists.' });
    }
    const run = await executeAutomationRule(rule, { actor: req.user, retryOfRunId: prevRun._id });
    await recordAudit({
      req,
      action: 'AUTOMATION_RUN_RETRIED',
      entityType: 'AutomationRun',
      entityId: run._id,
      metadata: { retryOfRunId: String(prevRun._id), status: run.status }
    });
    return res.status(201).json({ run });
  } catch (err) {
    return next(err);
  }
});

export default router;
