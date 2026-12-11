import AICache from '../../models/AICache.js';
import { isDatabaseConnected } from '../../config/db.js';
import { cosineSimilarity } from '../../utils/fileExtractor.js';
import { normalizePrompt } from './promptOptimizer.js';

const STOP_WORDS = new Set([
  'the', 'is', 'are', 'was', 'were', 'a', 'an', 'of', 'to', 'in', 'for', 'on', 'with', 'at', 'by',
  'from', 'and', 'or', 'as', 'what', 'explain', 'define', 'describe', 'please', 'tell', 'me', 'about',
  'how', 'does', 'do', 'can', 'you', 'give', 'brief', 'short', 'in', 'detail'
]);

/**
 * Deterministic lightweight lexical semantic vector (128-dim hashed token+bigram projection)
 * used ONLY when provider embeddings are unavailable so semantic caching gracefully degrades.
 */
export function buildFallbackSemanticVector(text = '', dims = 128) {
  const tokens = normalizePrompt(text)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP_WORDS.has(w));

  if (tokens.length === 0) return [];
  const vec = new Array(dims).fill(0);

  const features = [...tokens];
  for (let i = 0; i < tokens.length - 1; i += 1) {
    features.push(`${tokens[i]}_${tokens[i + 1]}`);
  }

  for (const feat of features) {
    let hash = 2166136261;
    for (let i = 0; i < feat.length; i += 1) {
      hash ^= feat.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const idx = Math.abs(hash) % dims;
    vec[idx] += 1;
  }

  const norm = Math.sqrt(vec.reduce((sum, v) => sum + v * v, 0));
  if (norm === 0) return [];
  return vec.map((v) => Number((v / norm).toFixed(6)));
}

export async function computeSemanticVector(text, embedFn = null) {
  const clean = normalizePrompt(text);
  if (!clean) return [];
  if (typeof embedFn === 'function') {
    try {
      const vec = await embedFn(clean);
      if (Array.isArray(vec) && vec.length > 0) {
        return vec;
      }
    } catch {
      // Fallback cleanly to deterministic semantic vector
    }
  }
  return buildFallbackSemanticVector(clean);
}

/**
 * Searches semantically similar cached responses strictly within matching:
 * - institutionId
 * - subjectId
 * - feature & taskType
 * - accessScope & roleScope
 * - contextHash (ensures answers are never reused if underlying RAG documents changed)
 * - language & promptVersion
 */
export async function findSemanticCachedResponse({
  queryEmbedding = [],
  feature = 'RAG_CHAT',
  taskType = '',
  institutionId = 'default-institution',
  accessScope = 'SUBJECT',
  roleScope = 'SHARED',
  subjectId = '',
  contextHash = '',
  language = 'en',
  promptVersion = 'v1',
  responseMode = 'json',
  threshold = 0.9
} = {}) {
  if (!isDatabaseConnected() || !Array.isArray(queryEmbedding) || queryEmbedding.length === 0) {
    return null;
  }

  const safeThreshold = Math.max(0.7, Math.min(0.99, Number(threshold || 0.9)));

  const filter = {
    institutionId: String(institutionId || 'default-institution'),
    subjectId: String(subjectId || ''),
    feature: String(feature || 'RAG_CHAT').toUpperCase(),
    taskType: String(taskType || feature || 'RAG_CHAT').toUpperCase(),
    accessScope: String(accessScope || 'SUBJECT').toUpperCase(),
    roleScope: String(roleScope || 'SHARED').toUpperCase(),
    language: String(language || 'en').toLowerCase(),
    promptVersion: String(promptVersion || 'v1'),
    responseMode: String(responseMode || 'json'),
    expiresAt: { $gt: new Date() },
    'embedding.0': { $exists: true }
  };

  // Enforce strict context compatibility whenever RAG context is involved
  if (contextHash) {
    filter.contextHash = String(contextHash);
  }

  try {
    const candidates = await AICache.find(filter)
      .sort({ lastHitAt: -1, createdAt: -1 })
      .limit(120)
      .lean();

    let best = null;
    let bestScore = 0;

    for (const cand of candidates) {
      if (!Array.isArray(cand.embedding) || cand.embedding.length !== queryEmbedding.length) {
        continue;
      }
      const sim = cosineSimilarity(queryEmbedding, cand.embedding);
      if (sim >= safeThreshold && sim > bestScore) {
        bestScore = sim;
        best = cand;
      }
    }

    if (!best) return null;

    await AICache.updateOne(
      { _id: best._id },
      { $inc: { hitCount: 1 }, $set: { lastHitAt: new Date() } }
    ).catch(() => {});

    return {
      hit: true,
      similarity: Number(bestScore.toFixed(4)),
      cacheKey: best.cacheKey,
      data: best.responsePayload,
      provider: best.provider,
      model: best.model,
      inputTokens: Number(best.inputTokens || 0),
      outputTokens: Number(best.outputTokens || 0)
    };
  } catch {
    return null;
  }
}
