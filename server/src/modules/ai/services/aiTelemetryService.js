import AIInteraction from '../../../models/AIInteraction.js';

export function estimateTokenCount(text = '') {
  const normalized = String(text || '').trim();
  if (!normalized) return 0;
  return Math.max(1, Math.ceil(normalized.length / 4));
}

export async function logAIInteraction({
  user = null,
  feature,
  model,
  provider = 'gemini',
  latencyMs = 0,
  tokenEstimate = 0,
  retrievedChunkCount = 0,
  groundingScore = null,
  status = 'SUCCESS',
  errorCode = '',
  metadata = {}
}) {
  try {
    await AIInteraction.create({
      userId: user?._id || user?.id || null,
      userRole: user?.role || 'SYSTEM',
      feature,
      model: model || 'unknown',
      provider,
      latencyMs: Math.max(0, Math.round(latencyMs)),
      tokenEstimate: Math.max(0, Math.round(tokenEstimate)),
      retrievedChunkCount: Math.max(0, Math.round(retrievedChunkCount)),
      groundingScore: typeof groundingScore === 'number' ? Number(groundingScore.toFixed(4)) : null,
      status,
      errorCode: String(errorCode || '').slice(0, 120),
      metadata
    });
  } catch {
    // Non-blocking audit persistence
  }
}

export async function getAIMetricsSummary({ windowHours = 24 } = {}) {
  const since = new Date(Date.now() - windowHours * 60 * 60 * 1000);
  const [byFeature, totals] = await Promise.all([
    AIInteraction.aggregate([
      { $match: { createdAt: { $gte: since } } },
      {
        $group: {
          _id: '$feature',
          total: { $sum: 1 },
          successCount: { $sum: { $cond: [{ $eq: ['$status', 'SUCCESS'] }, 1, 0] } },
          errorCount: { $sum: { $cond: [{ $eq: ['$status', 'ERROR'] }, 1, 0] } },
          avgLatencyMs: { $avg: '$latencyMs' },
          totalTokens: { $sum: '$tokenEstimate' }
        }
      },
      { $sort: { total: -1 } }
    ]),
    AIInteraction.aggregate([
      { $match: { createdAt: { $gte: since } } },
      {
        $group: {
          _id: null,
          totalRequests: { $sum: 1 },
          successRequests: { $sum: { $cond: [{ $eq: ['$status', 'SUCCESS'] }, 1, 0] } },
          errorRequests: { $sum: { $cond: [{ $eq: ['$status', 'ERROR'] }, 1, 0] } },
          avgLatencyMs: { $avg: '$latencyMs' },
          totalTokenEstimate: { $sum: '$tokenEstimate' }
        }
      }
    ])
  ]);

  const summary = totals[0] || {
    totalRequests: 0,
    successRequests: 0,
    errorRequests: 0,
    avgLatencyMs: 0,
    totalTokenEstimate: 0
  };

  return {
    windowHours,
    totalRequests: summary.totalRequests,
    successRequests: summary.successRequests,
    errorRequests: summary.errorRequests,
    failureRate:
      summary.totalRequests > 0
        ? Number((summary.errorRequests / summary.totalRequests).toFixed(4))
        : 0,
    avgLatencyMs: Math.round(summary.avgLatencyMs || 0),
    totalTokenEstimate: Math.round(summary.totalTokenEstimate || 0),
    byFeature: byFeature.map((row) => ({
      feature: row._id,
      total: row.total,
      successCount: row.successCount,
      errorCount: row.errorCount,
      avgLatencyMs: Math.round(row.avgLatencyMs || 0),
      totalTokens: Math.round(row.totalTokens || 0)
    }))
  };
}
