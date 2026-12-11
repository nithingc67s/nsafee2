import { Router } from 'express';
import { getDatabaseStatus } from '../config/db.js';
import { isAIConfigured } from '../config/aiConfig.js';
import { requireDatabase } from '../middleware/dbMiddleware.js';
import authRoutes from './authRoutes.js';
import userRoutes from './userRoutes.js';
import academicsRoutes from './academicsRoutes.js';
import questionRoutes from './questionRoutes.js';
import examRoutes from './examRoutes.js';
import evaluationRoutes from './evaluationRoutes.js';
import proctoringRoutes from './proctoringRoutes.js';
import aiRoutes from './aiRoutes.js';
import analyticsRoutes from './analyticsRoutes.js';
import notificationRoutes from './notificationRoutes.js';
import adminOpsRoutes from './adminOpsRoutes.js';
import codingRoutes from './codingRoutes.js';
import automationRoutes from './automationRoutes.js';
import reportRoutes from './reportRoutes.js';
import ragRoutes from '../modules/ai/rag/ragRoutes.js';
import vivaRoutes from '../modules/ai/viva/vivaRoutes.js';
import n8nWebhookRoutes from '../modules/ai/automation/n8nWebhookRoutes.js';

const router = Router();

router.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'nsafee-api',
    database: getDatabaseStatus(),
    aiConfigured: isAIConfigured(),
    uptimeSeconds: Math.round(process.uptime())
  });
});

router.use(requireDatabase);

router.use('/auth', authRoutes);
router.use('/users', userRoutes);
router.use('/academics', academicsRoutes);
router.use('/questions', questionRoutes);
router.use('/exams', examRoutes);
router.use('/evaluations', evaluationRoutes);
router.use('/proctoring', proctoringRoutes);
router.use('/ai', aiRoutes);
router.use('/v1/viva', vivaRoutes);
router.use('/rag', ragRoutes);
router.use('/webhooks/n8n', n8nWebhookRoutes);
router.use('/analytics', analyticsRoutes);
router.use('/notifications', notificationRoutes);
router.use('/admin', adminOpsRoutes);
router.use('/coding', codingRoutes);
router.use('/automations', automationRoutes);
router.use('/reports', reportRoutes);

export default router;
