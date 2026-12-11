import AIUsage from '../../models/AIUsage.js';
import AIInteraction from '../../models/AIInteraction.js';
import { isDatabaseConnected } from '../../config/db.js';
import { getAIQueueStats } from '../../queues/aiQueue.js';
import { redactSecrets } from './promptOptimizer.js';

const LEGACY_INTERACTION_FEATURES = new Set([
  'QUESTION_GENERATION',
  'QUESTION_PAPER_GENERATION',
  'DESCRIPTIVE_EVALUATION',
  'VIVA_QUESTION',
  'VIVA_EVALUATION',
  'VIVA_TRANSCRIPTION',
  'RAG_CHAT',
  'RAG_RETRIEVAL',
  'DOCUMENT_INGESTION',
  'EMBEDDING',
  'CODING_COACH'
]);

function sanitizeMetadata(meta = {}) {
  if (!meta || typeof meta !== 'object') return {};
  const clean = {};
  for (const [k, v] of Object.entries(meta)) {
    if (/key|secret|token|password|auth/i.test(k)) continue;
    if (typeof v === 'string') {
      clean[k] = redactSecrets(v).slice(0, 300);
    } else if (typeof v === 'number' || typeof v === 'boolean' || v === null) {
      clean[k] = v;
    } else if (Array.isArray(v)) {
      clean[k] = v.slice(0, 12).map((item) => (typeof item === 'string' ? redactSecrets(item).slice(0, 120) : item));
    }
  }
  return clean;
}

export async function recordAIUsage({
  user = null,
  institutionId = 'default-institution',
  feature = 'RAG_CHAT',
  provider = 'gemini',
  model = 'unknown',
  inputTokens = 0,
  outputTokens = 0,
  tokenCountSource = 'estimated',
  savedInputTokens = 0,
  savedOutputTokens = 0,
  durationMs = 0,
  estimatedCostUsd = 0,
  cacheStatus = 'MISS',
  status = 'SUCCESS',
  httpStatus = 200,
  errorCode = '',
  fallbackUsed = false,
  attemptedProviders = [],
  metadata = {}
}) {
  if (!isDatabaseConnected()) return null;

  const safeInput = Math.max(0, Math.round(Number(inputTokens || 0)));
  const safeOutput = Math.max(0, Math.round(Number(outputTokens || 0)));
  const safeSavedIn = Math.max(0, Math.round(Number(savedInputTokens || 0)));
  const safeSavedOut = Math.max(0, Math.round(Number(savedOutputTokens || 0)));
  const safeFeature = String(feature || 'RAG_CHAT').toUpperCase();
  const safeErrorCode = redactSecrets(String(errorCode || '')).slice(0, 120);
  const safeMeta = sanitizeMetadata(metadata);

  try {
    const usageDoc = await AIUsage.create({
      userId: user?._id || null,
      userRole: user?.role || 'SYSTEM',
      institutionId: String(institutionId || user?.institutionId || 'default-institution'),
      feature: safeFeature,
      provider: String(provider || 'gemini').toLowerCase(),
      model: String(model || 'unknown'),
      inputTokens: safeInput,
      outputTokens: safeOutput,
      totalTokens: safeInput + safeOutput,
      tokenCountSource,
      savedInputTokens: safeSavedIn,
      savedOutputTokens: safeSavedOut,
      durationMs: Math.max(0, Math.round(Number(durationMs || 0))),
      estimatedCostUsd: Math.max(0, Number(estimatedCostUsd || 0)),
      cacheStatus,
      status,
      httpStatus: Number(httpStatus || 200),
      errorCode: safeErrorCode,
      fallbackUsed: Boolean(fallbackUsed),
      attemptedProviders: Array.isArray(attemptedProviders) ? attemptedProviders : [],
      metadata: safeMeta
    });

    // Mirror into legacy AIInteraction collection so existing telemetry views remain seamless
    if (LEGACY_INTERACTION_FEATURES.has(safeFeature)) {
      await AIInteraction.create({
        userId: user?._id || null,
        userRole: user?.role || 'SYSTEM',
        feature: safeFeature,
        model: String(model || 'unknown'),
        provider: String(provider || 'gemini').toLowerCase(),
        latencyMs: Math.max(0, Math.round(Number(durationMs || 0))),
        tokenEstimate: safeInput + safeOutput,
        status: status === 'ERROR' || status === 'RATE_LIMITED' ? 'ERROR' : 'SUCCESS',
        errorCode: safeErrorCode,
        metadata: {
          ...safeMeta,
          cacheStatus,
          fallbackUsed: Boolean(fallbackUsed),
          estimatedCostUsd: Math.max(0, Number(estimatedCostUsd || 0))
        }
      }).catch(() => {});
    }

    return usageDoc;
  } catch {
    return null;
  }
}

export async function getAIGatewayAnalytics({ windowDays = 30, institutionId = null } = {}) {
  const safeWindowDays = Math.max(1, Math.min(365, Number(windowDays || 30)));
  const since = new Date(Date.now() - safeWindowDays * 86400_000);
  const sixMonthsAgo = new Date();
  sixMonthsAgo.setUTCMonth(sixMonthsAgo.getUTCMonth() - 5);
  sixMonthsAgo.setUTCDate(1);
  sixMonthsAgo.setUTCHours(0, 0, 0, 0);

  const queue = getAIQueueStats();

  const emptySummary = {
    windowDays: safeWindowDays,
    totals: {
      totalRequests: 0,
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalTokens: 0,
      estimatedCostUsd: 0,
      savedInputTokens: 0,
      savedOutputTokens: 0,
      savedTokens: 0,
      savedCostUsd: 0,
      cacheHitCount: 0,
      exactHitCount: 0,
      semanticHitCount: 0,
      coalescedCount: 0,
      cacheMissCount: 0,
      cacheBypassCount: 0,
      cacheHitRate: 0,
      cacheMissRate: 0,
      failureCount: 0,
      failureRate: 0,
      rateLimit429Count: 0,
      fallbackCount: 0,
      avgDurationMs: 0
    },
    queue,
    byProvider: [],
    byFeature: [],
    byInstitution: [],
    byUser: [],
    dailyTrend: [],
    monthlyTrend: []
  };

  if (!isDatabaseConnected()) {
    return emptySummary;
  }

  const baseMatch = { createdAt: { $gte: since } };
  if (institutionId) {
    baseMatch.institutionId = String(institutionId);
  }

  const monthlyMatch = { createdAt: { $gte: sixMonthsAgo } };
  if (institutionId) {
    monthlyMatch.institutionId = String(institutionId);
  }

  const [
    totalsRows,
    byProvider,
    byFeature,
    byInstitution,
    byUser,
    dailyTrend,
    monthlyTrend
  ] = await Promise.all([
    AIUsage.aggregate([
      { $match: baseMatch },
      {
        $group: {
          _id: null,
          totalRequests: { $sum: 1 },
          totalInputTokens: { $sum: '$inputTokens' },
          totalOutputTokens: { $sum: '$outputTokens' },
          totalTokens: { $sum: '$totalTokens' },
          estimatedCostUsd: { $sum: '$estimatedCostUsd' },
          savedInputTokens: { $sum: '$savedInputTokens' },
          savedOutputTokens: { $sum: '$savedOutputTokens' },
          exactHitCount: { $sum: { $cond: [{ $eq: ['$cacheStatus', 'HIT_EXACT'] }, 1, 0] } },
          semanticHitCount: { $sum: { $cond: [{ $eq: ['$cacheStatus', 'HIT_SEMANTIC'] }, 1, 0] } },
          coalescedCount: { $sum: { $cond: [{ $eq: ['$cacheStatus', 'COALESCED'] }, 1, 0] } },
          cacheMissCount: { $sum: { $cond: [{ $eq: ['$cacheStatus', 'MISS'] }, 1, 0] } },
          cacheBypassCount: { $sum: { $cond: [{ $eq: ['$cacheStatus', 'BYPASS'] }, 1, 0] } },
          failureCount: {
            $sum: { $cond: [{ $in: ['$status', ['ERROR', 'RATE_LIMITED']] }, 1, 0] }
          },
          rateLimit429Count: {
            $sum: {
              $cond: [
                { $or: [{ $eq: ['$httpStatus', 429] }, { $eq: ['$status', 'RATE_LIMITED'] }] },
                1,
                0
              ]
            }
          },
          fallbackCount: { $sum: { $cond: ['$fallbackUsed', 1, 0] } },
          avgDurationMs: { $avg: '$durationMs' }
        }
      }
    ]),
    AIUsage.aggregate([
      { $match: baseMatch },
      {
        $group: {
          _id: '$provider',
          requests: { $sum: 1 },
          inputTokens: { $sum: '$inputTokens' },
          outputTokens: { $sum: '$outputTokens' },
          totalTokens: { $sum: '$totalTokens' },
          estimatedCostUsd: { $sum: '$estimatedCostUsd' },
          failures: {
            $sum: { $cond: [{ $in: ['$status', ['ERROR', 'RATE_LIMITED']] }, 1, 0] }
          },
          rateLimit429Count: {
            $sum: {
              $cond: [
                { $or: [{ $eq: ['$httpStatus', 429] }, { $eq: ['$status', 'RATE_LIMITED'] }] },
                1,
                0
              ]
            }
          },
          avgDurationMs: { $avg: '$durationMs' }
        }
      },
      { $sort: { requests: -1 } }
    ]),
    AIUsage.aggregate([
      { $match: baseMatch },
      {
        $group: {
          _id: '$feature',
          requests: { $sum: 1 },
          inputTokens: { $sum: '$inputTokens' },
          outputTokens: { $sum: '$outputTokens' },
          totalTokens: { $sum: '$totalTokens' },
          estimatedCostUsd: { $sum: '$estimatedCostUsd' },
          cacheHits: {
            $sum: {
              $cond: [{ $in: ['$cacheStatus', ['HIT_EXACT', 'HIT_SEMANTIC', 'COALESCED']] }, 1, 0]
            }
          },
          avgDurationMs: { $avg: '$durationMs' }
        }
      },
      { $sort: { requests: -1 } }
    ]),
    AIUsage.aggregate([
      { $match: baseMatch },
      {
        $group: {
          _id: '$institutionId',
          requests: { $sum: 1 },
          totalTokens: { $sum: '$totalTokens' },
          savedTokens: { $sum: { $add: ['$savedInputTokens', '$savedOutputTokens'] } },
          estimatedCostUsd: { $sum: '$estimatedCostUsd' }
        }
      },
      { $sort: { requests: -1 } },
      { $limit: 20 }
    ]),
    AIUsage.aggregate([
      { $match: { ...baseMatch, userId: { $ne: null } } },
      {
        $group: {
          _id: '$userId',
          userRole: { $first: '$userRole' },
          institutionId: { $first: '$institutionId' },
          requests: { $sum: 1 },
          totalTokens: { $sum: '$totalTokens' },
          estimatedCostUsd: { $sum: '$estimatedCostUsd' },
          cacheHits: {
            $sum: {
              $cond: [{ $in: ['$cacheStatus', ['HIT_EXACT', 'HIT_SEMANTIC', 'COALESCED']] }, 1, 0]
            }
          }
        }
      },
      { $sort: { totalTokens: -1, requests: -1 } },
      { $limit: 20 },
      {
        $lookup: {
          from: 'users',
          localField: '_id',
          foreignField: '_id',
          as: 'userDoc'
        }
      },
      {
        $project: {
          userId: '$_id',
          name: { $ifNull: [{ $arrayElemAt: ['$userDoc.name', 0] }, 'Unknown User'] },
          email: { $ifNull: [{ $arrayElemAt: ['$userDoc.email', 0] }, ''] },
          userRole: 1,
          institutionId: 1,
          requests: 1,
          totalTokens: 1,
          estimatedCostUsd: 1,
          cacheHits: 1
        }
      }
    ]),
    AIUsage.aggregate([
      { $match: baseMatch },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
          requests: { $sum: 1 },
          cacheHits: {
            $sum: {
              $cond: [{ $in: ['$cacheStatus', ['HIT_EXACT', 'HIT_SEMANTIC', 'COALESCED']] }, 1, 0]
            }
          },
          tokens: { $sum: '$totalTokens' },
          savedTokens: { $sum: { $add: ['$savedInputTokens', '$savedOutputTokens'] } },
          costUsd: { $sum: '$estimatedCostUsd' },
          errors429: {
            $sum: {
              $cond: [
                { $or: [{ $eq: ['$httpStatus', 429] }, { $eq: ['$status', 'RATE_LIMITED'] }] },
                1,
                0
              ]
            }
          }
        }
      },
      { $sort: { _id: 1 } }
    ]),
    AIUsage.aggregate([
      { $match: monthlyMatch },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m', date: '$createdAt' } },
          requests: { $sum: 1 },
          tokens: { $sum: '$totalTokens' },
          savedTokens: { $sum: { $add: ['$savedInputTokens', '$savedOutputTokens'] } },
          costUsd: { $sum: '$estimatedCostUsd' }
        }
      },
      { $sort: { _id: 1 } }
    ])
  ]);

  const t = totalsRows[0] || {};
  const totalRequests = Number(t.totalRequests || 0);
  const exactHitCount = Number(t.exactHitCount || 0);
  const semanticHitCount = Number(t.semanticHitCount || 0);
  const coalescedCount = Number(t.coalescedCount || 0);
  const cacheHitCount = exactHitCount + semanticHitCount + coalescedCount;
  const cacheMissCount = Number(t.cacheMissCount || 0);
  const cacheBypassCount = Number(t.cacheBypassCount || 0);
  const cacheableDenom = cacheHitCount + cacheMissCount;
  const failureCount = Number(t.failureCount || 0);
  const savedInputTokens = Number(t.savedInputTokens || 0);
  const savedOutputTokens = Number(t.savedOutputTokens || 0);
  const savedCostUsd = Number(
    ((savedInputTokens / 1000) * 0.00015 + (savedOutputTokens / 1000) * 0.0006).toFixed(6)
  );

  return {
    windowDays: safeWindowDays,
    totals: {
      totalRequests,
      totalInputTokens: Number(t.totalInputTokens || 0),
      totalOutputTokens: Number(t.totalOutputTokens || 0),
      totalTokens: Number(t.totalTokens || 0),
      estimatedCostUsd: Number(Number(t.estimatedCostUsd || 0).toFixed(6)),
      savedInputTokens,
      savedOutputTokens,
      savedTokens: savedInputTokens + savedOutputTokens,
      savedCostUsd,
      cacheHitCount,
      exactHitCount,
      semanticHitCount,
      coalescedCount,
      cacheMissCount,
      cacheBypassCount,
      cacheHitRate: cacheableDenom > 0 ? Number(((cacheHitCount / cacheableDenom) * 100).toFixed(1)) : 0,
      cacheMissRate: cacheableDenom > 0 ? Number(((cacheMissCount / cacheableDenom) * 100).toFixed(1)) : 0,
      failureCount,
      failureRate: totalRequests > 0 ? Number(((failureCount / totalRequests) * 100).toFixed(1)) : 0,
      rateLimit429Count: Number(t.rateLimit429Count || 0),
      fallbackCount: Number(t.fallbackCount || 0),
      avgDurationMs: Math.round(Number(t.avgDurationMs || 0))
    },
    queue,
    byProvider: byProvider.map((p) => ({
      provider: p._id,
      requests: p.requests,
      inputTokens: p.inputTokens,
      outputTokens: p.outputTokens,
      totalTokens: p.totalTokens,
      estimatedCostUsd: Number(Number(p.estimatedCostUsd || 0).toFixed(6)),
      failures: p.failures,
      rateLimit429Count: p.rateLimit429Count,
      avgDurationMs: Math.round(Number(p.avgDurationMs || 0))
    })),
    byFeature: byFeature.map((f) => ({
      feature: f._id,
      requests: f.requests,
      inputTokens: f.inputTokens,
      outputTokens: f.outputTokens,
      totalTokens: f.totalTokens,
      estimatedCostUsd: Number(Number(f.estimatedCostUsd || 0).toFixed(6)),
      cacheHits: f.cacheHits,
      avgDurationMs: Math.round(Number(f.avgDurationMs || 0))
    })),
    byInstitution: byInstitution.map((i) => ({
      institutionId: i._id || 'default-institution',
      requests: i.requests,
      totalTokens: i.totalTokens,
      savedTokens: i.savedTokens,
      estimatedCostUsd: Number(Number(i.estimatedCostUsd || 0).toFixed(6))
    })),
    byUser: byUser.map((u) => ({
      userId: String(u.userId),
      name: u.name,
      email: u.email,
      userRole: u.userRole,
      institutionId: u.institutionId,
      requests: u.requests,
      totalTokens: u.totalTokens,
      estimatedCostUsd: Number(Number(u.estimatedCostUsd || 0).toFixed(6)),
      cacheHits: u.cacheHits
    })),
    dailyTrend: dailyTrend.map((d) => ({
      date: d._id,
      requests: d.requests,
      cacheHits: d.cacheHits,
      tokens: d.tokens,
      savedTokens: d.savedTokens,
      costUsd: Number(Number(d.costUsd || 0).toFixed(6)),
      errors429: d.errors429
    })),
    monthlyTrend: monthlyTrend.map((m) => ({
      month: m._id,
      requests: m.requests,
      tokens: m.tokens,
      savedTokens: m.savedTokens,
      costUsd: Number(Number(m.costUsd || 0).toFixed(6))
    }))
  };
}
