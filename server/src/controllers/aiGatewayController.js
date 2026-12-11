import { z } from 'zod';
import { recordAudit } from '../utils/auditLogger.js';
import { resetProviderCircuit } from '../services/ai/circuitBreaker.js';
import { getGatewayStatus, invalidateAICache } from '../services/ai/aiGateway.js';
import { getGatewayConfig, updateGatewayConfig } from '../services/ai/providerManager.js';
import { getAIGatewayAnalytics } from '../services/ai/usageTracker.js';
import { setQueueConcurrencyLimit } from '../queues/aiQueue.js';

const providerPatchSchema = z
  .object({
    enabled: z.boolean().optional(),
    priority: z.coerce.number().int().min(1).max(100).optional(),
    model: z.string().trim().min(1).max(120).optional(),
    embeddingModel: z.string().trim().max(120).optional(),
    rpmLimit: z.coerce.number().int().min(1).max(10000).optional(),
    tpmLimit: z.coerce.number().int().min(1000).max(50000000).optional(),
    dailyRequestLimit: z.coerce.number().int().min(0).max(10000000).optional(),
    dailyTokenLimit: z.coerce.number().int().min(0).max(1000000000).optional(),
    costPer1kInputUsd: z.coerce.number().min(0).max(10).optional(),
    costPer1kOutputUsd: z.coerce.number().min(0).max(10).optional(),
    maxContextTokens: z.coerce.number().int().min(2048).max(2000000).optional()
  })
  .strict();

export const updateGatewayConfigSchema = z
  .object({
    defaultProvider: z.enum(['gemini', 'groq', 'ollama']).optional(),
    fallbackEnabled: z.boolean().optional(),
    providers: z
      .object({
        gemini: providerPatchSchema.optional(),
        groq: providerPatchSchema.optional(),
        ollama: providerPatchSchema.optional()
      })
      .strict()
      .optional(),
    cache: z
      .object({
        exactCacheEnabled: z.boolean().optional(),
        semanticCacheEnabled: z.boolean().optional(),
        ttlSeconds: z.coerce.number().int().min(60).max(604800).optional(),
        semanticThreshold: z.coerce.number().min(0.7).max(0.99).optional()
      })
      .strict()
      .optional(),
    queue: z
      .object({
        maxConcurrentRequests: z.coerce.number().int().min(1).max(64).optional(),
        requestTimeoutMs: z.coerce.number().int().min(5000).max(180000).optional(),
        maxRetries: z.coerce.number().int().min(0).max(5).optional()
      })
      .strict()
      .optional(),
    budgets: z
      .object({
        perUserDailyTokenLimit: z.coerce.number().int().min(1000).max(50000000).optional(),
        institutionDailyTokenLimit: z.coerce.number().int().min(5000).max(500000000).optional(),
        maxInputTokensPerRequest: z.coerce.number().int().min(1000).max(200000).optional(),
        maxOutputTokensPerRequest: z.coerce.number().int().min(128).max(32768).optional()
      })
      .strict()
      .optional(),
    featureFlags: z
      .object({
        QUESTION_GENERATION: z.boolean().optional(),
        QUESTION_PAPER_GENERATION: z.boolean().optional(),
        RAG_CHAT: z.boolean().optional(),
        VIVA_QUESTION: z.boolean().optional(),
        VIVA_EVALUATION: z.boolean().optional(),
        VIVA_TRANSCRIPTION: z.boolean().optional(),
        DESCRIPTIVE_EVALUATION: z.boolean().optional(),
        CODING_COACH: z.boolean().optional(),
        EMBEDDING: z.boolean().optional()
      })
      .strict()
      .optional()
  })
  .strict();

export async function getGatewayAnalyticsHandler(req, res, next) {
  try {
    const windowDays = Math.max(1, Math.min(365, Number(req.query.windowDays || 30)));
    const institutionId = req.query.institutionId ? String(req.query.institutionId) : null;

    const [analytics, status] = await Promise.all([
      getAIGatewayAnalytics({ windowDays, institutionId }),
      getGatewayStatus()
    ]);

    return res.json({
      analytics,
      status
    });
  } catch (err) {
    return next(err);
  }
}

export async function getGatewayConfigHandler(_req, res, next) {
  try {
    const [config, status] = await Promise.all([
      getGatewayConfig({ bypassCache: true }),
      getGatewayStatus()
    ]);
    return res.json({ config, status });
  } catch (err) {
    return next(err);
  }
}

export async function updateGatewayConfigHandler(req, res, next) {
  try {
    const updated = await updateGatewayConfig(req.body, req.user?._id || null);
    if (updated?.queue?.maxConcurrentRequests) {
      setQueueConcurrencyLimit(updated.queue.maxConcurrentRequests);
    }

    await recordAudit({
      req,
      action: 'AI_GATEWAY_CONFIG_UPDATED',
      entityType: 'AIProviderConfig',
      entityId: 'default',
      metadata: {
        defaultProvider: updated.defaultProvider,
        fallbackEnabled: updated.fallbackEnabled,
        exactCacheEnabled: updated.cache?.exactCacheEnabled,
        semanticCacheEnabled: updated.cache?.semanticCacheEnabled
      }
    });

    const status = await getGatewayStatus();
    return res.json({ config: updated, status });
  } catch (err) {
    return next(err);
  }
}

export async function invalidateGatewayCacheHandler(req, res, next) {
  try {
    const { institutionId = null, subjectId = null, feature = null } = req.body || {};
    const result = await invalidateAICache({ institutionId, subjectId, feature });

    await recordAudit({
      req,
      action: 'AI_GATEWAY_CACHE_INVALIDATED',
      entityType: 'AICache',
      entityId: subjectId || institutionId || 'all',
      metadata: result
    });

    return res.json({ ok: true, ...result });
  } catch (err) {
    return next(err);
  }
}

export async function resetProviderCircuitHandler(req, res, next) {
  try {
    const provider = String(req.body?.provider || 'all').toLowerCase();
    if (!['all', 'gemini', 'groq', 'ollama'].includes(provider)) {
      return res.status(400).json({
        error: 'VALIDATION_ERROR',
        message: 'Provider must be one of: all, gemini, groq, ollama.'
      });
    }
    const result = resetProviderCircuit(provider);

    await recordAudit({
      req,
      action: 'AI_PROVIDER_CIRCUIT_RESET',
      entityType: 'AIProvider',
      entityId: provider
    });

    const status = await getGatewayStatus();
    return res.json({ ok: true, provider, result, status });
  } catch (err) {
    return next(err);
  }
}
