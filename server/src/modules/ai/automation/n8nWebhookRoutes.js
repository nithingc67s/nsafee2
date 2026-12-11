import { Router } from 'express';
import { z } from 'zod';
import AutomationRule from '../../../models/AutomationRule.js';
import { executeAutomationRule } from '../../../services/automationService.js';
import { authenticateUser } from '../../../middleware/authMiddleware.js';
import { authorizeRoles } from '../../../middleware/rbacMiddleware.js';
import { notifyUsers } from '../../../utils/notificationHelper.js';
import { recordAudit } from '../../../utils/auditLogger.js';
import {
  getN8nWebhookConfig,
  verifyWebhookSignature
} from './n8nWebhookService.js';

const router = Router();

const inboundEventSchema = z.object({
  action: z.enum(['TRIGGER_AUTOMATION_RULE', 'SEND_ACADEMIC_NOTIFICATION']),
  ruleId: z.string().optional(),
  recipientIds: z.array(z.string()).optional(),
  title: z.string().max(180).optional(),
  message: z.string().max(800).optional(),
  link: z.string().max(240).optional()
});

router.get('/status', authenticateUser, authorizeRoles('ADMIN'), (_req, res) => {
  const cfg = getN8nWebhookConfig();
  return res.json({
    outboundConfigured: cfg.configured,
    inboundSecretConfigured: cfg.secretConfigured,
    supportedEvents: [
      'DOCUMENT_INDEXED',
      'QUESTION_PAPER_GENERATED',
      'QUESTION_PAPER_APPROVED',
      'VIVA_COMPLETED',
      'VIVA_REVIEWED'
    ]
  });
});

router.post('/events', async (req, res, next) => {
  try {
    const cfg = getN8nWebhookConfig();
    if (!cfg.secretConfigured) {
      return res.status(503).json({
        error: 'WEBHOOK_NOT_CONFIGURED',
        message: 'N8N_WEBHOOK_SECRET is not configured on the server.'
      });
    }

    const timestamp = req.headers['x-nsafee-timestamp'];
    const signature = req.headers['x-nsafee-signature'];
    const rawPayload = JSON.stringify(req.body || {});
    const verification = verifyWebhookSignature({
      rawPayload,
      timestamp,
      signature,
      secret: cfg.secret
    });

    if (!verification.valid) {
      return res.status(401).json({
        error: 'INVALID_WEBHOOK_SIGNATURE',
        message: `Webhook authentication failed (${verification.reason}).`
      });
    }

    const parsed = inboundEventSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'VALIDATION_ERROR',
        message: 'Invalid webhook event payload.',
        details: parsed.error.issues
      });
    }

    const { action, ruleId, recipientIds, title, message, link } = parsed.data;
    let outcome = null;

    if (action === 'TRIGGER_AUTOMATION_RULE') {
      if (!ruleId) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'ruleId is required.' });
      }
      const rule = await AutomationRule.findById(ruleId).lean();
      if (!rule) return res.status(404).json({ error: 'NOT_FOUND', message: 'Automation rule not found.' });
      const run = await executeAutomationRule(rule, { actor: null });
      outcome = { runId: String(run._id), status: run.status, affectedCount: run.affectedCount };
    } else if (action === 'SEND_ACADEMIC_NOTIFICATION') {
      if (!Array.isArray(recipientIds) || recipientIds.length === 0 || !title || !message) {
        return res.status(400).json({
          error: 'VALIDATION_ERROR',
          message: 'recipientIds, title, and message are required.'
        });
      }
      await notifyUsers({
        recipientIds,
        type: 'SYSTEM',
        title,
        message,
        link: link || '/notifications'
      });
      outcome = { notifiedCount: recipientIds.length };
    }

    await recordAudit({
      req,
      action: 'N8N_WEBHOOK_EVENT_PROCESSED',
      entityType: 'AutomationRule',
      entityId: ruleId || 'n8n-webhook',
      metadata: { action, outcome }
    });

    return res.json({ ok: true, action, outcome });
  } catch (err) {
    return next(err);
  }
});

export default router;
