import { Router } from 'express';
import AuditLog from '../models/AuditLog.js';
import AIInteraction from '../models/AIInteraction.js';
import SystemSettings from '../models/SystemSettings.js';
import { authenticateUser } from '../middleware/authMiddleware.js';
import { authorizeRoles } from '../middleware/rbacMiddleware.js';
import { isAIConfigured } from '../config/aiConfig.js';
import { recordAudit } from '../utils/auditLogger.js';

const router = Router();
router.use(authenticateUser, authorizeRoles('ADMIN'));

router.get('/settings', async (_req, res, next) => {
  try {
    const settings = await SystemSettings.findOneAndUpdate(
      { key: 'default' },
      { $setOnInsert: { key: 'default' } },
      { upsert: true, returnDocument: 'after' }
    ).lean();
    return res.json({ settings, aiKeyConfigured: isAIConfigured() });
  } catch (err) {
    return next(err);
  }
});

router.patch('/settings', async (req, res, next) => {
  try {
    const allowed = [
      'institutionName',
      'tagline',
      'defaultRiskThreshold',
      'defaultWarningThreshold',
      'autoTerminateOnFocusLossDefault',
      'requireHumanReviewBeforeAction',
      'cameraRequiredDefault',
      'defaultMaterialPreset',
      'defaultPermittedObjects',
      'defaultProhibitedObjects',
      'defaultCooldownMs',
      'defaultMinPersistenceSec',
      'evidenceRetentionDays',
      'defaultRiskThresholds',
      'aiEnabled',
      'aiProvider',
      'textModel',
      'embeddingModel',
      'transcribeModel',
      'vectorIndexName',
      'ragTopK',
      'ragMinScore',
      'ragChunkSize',
      'ragChunkOverlap',
      'liveVideoEnabled',
      'retainRawVideo',
      'maxGridSubscriptions',
      'videoTransportMode',
      'liveVivaEnabled',
      'aiLedVivaEnabled',
      'vivaRecordingAuthorized',
      'vivaRecordingRetentionDays'
    ];
    const updates = { updatedBy: req.user._id };
    for (const key of allowed) {
      if (req.body[key] === undefined) continue;
      if (key === 'defaultPermittedObjects' || key === 'defaultProhibitedObjects') {
        const rawList = Array.isArray(req.body[key])
          ? req.body[key]
          : String(req.body[key] || '')
              .split(',')
              .map((item) => item.trim());
        updates[key] = Array.from(
          new Set(
            rawList
              .map((item) => String(item || '').trim().toLowerCase().replace(/\s+/g, '_'))
              .filter(Boolean)
          )
        ).slice(0, 30);
      } else if (key === 'defaultRiskThresholds' && typeof req.body[key] === 'object' && req.body[key] !== null) {
        const medium = Math.max(5, Math.min(90, Number(req.body[key].medium ?? 25)));
        const high = Math.max(medium + 5, Math.min(95, Number(req.body[key].high ?? 50)));
        const critical = Math.max(high + 5, Math.min(100, Number(req.body[key].critical ?? 75)));
        updates[key] = { medium, high, critical };
      } else {
        updates[key] = req.body[key];
      }
    }

    const settings = await SystemSettings.findOneAndUpdate(
      { key: 'default' },
      { $set: updates },
      { upsert: true, returnDocument: 'after', runValidators: true }
    ).lean();

    await recordAudit({
      req,
      action: 'SYSTEM_SETTINGS_UPDATED',
      entityType: 'SystemSettings',
      entityId: settings._id,
      metadata: updates
    });
    return res.json({ settings, aiKeyConfigured: isAIConfigured() });
  } catch (err) {
    return next(err);
  }
});

router.get('/audit-logs', async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.action) filter.action = req.query.action;
    if (req.query.entityType) filter.entityType = req.query.entityType;
    const logs = await AuditLog.find(filter)
      .populate('actorId', 'name email role')
      .sort({ createdAt: -1 })
      .limit(150)
      .lean();
    return res.json({ logs });
  } catch (err) {
    return next(err);
  }
});

router.get('/ai-interactions', async (_req, res, next) => {
  try {
    const interactions = await AIInteraction.find()
      .populate('userId', 'name email role')
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    return res.json({ interactions, aiKeyConfigured: isAIConfigured() });
  } catch (err) {
    return next(err);
  }
});

export default router;
