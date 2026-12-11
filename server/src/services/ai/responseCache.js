import crypto from 'node:crypto';
import AICache from '../../models/AICache.js';
import { isDatabaseConnected } from '../../config/db.js';
import { normalizePrompt } from './promptOptimizer.js';
import { safeRedisDeleteByPrefix, safeRedisGet, safeRedisSet } from './redisClient.js';

const REDIS_PREFIX = 'nsafee:ai:exact:';
const memoryCache = new Map();
const inFlightRequests = new Map();
const MAX_MEMORY_ENTRIES = 500;

function pruneMemoryCache() {
  const now = Date.now();
  for (const [k, entry] of memoryCache.entries()) {
    if (entry.expiresAtMs <= now) {
      memoryCache.delete(k);
    }
  }
  while (memoryCache.size > MAX_MEMORY_ENTRIES) {
    const firstKey = memoryCache.keys().next().value;
    if (firstKey) memoryCache.delete(firstKey);
    else break;
  }
}

export function buildExactCacheKey({
  prompt = '',
  systemInstruction = '',
  feature = 'RAG_CHAT',
  taskType = '',
  model = '',
  promptVersion = 'v1',
  language = 'en',
  institutionId = 'default-institution',
  accessScope = 'SUBJECT',
  roleScope = 'SHARED',
  subjectId = '',
  contextHash = '',
  responseMode = 'json'
} = {}) {
  const payload = JSON.stringify({
    p: normalizePrompt(prompt),
    s: normalizePrompt(systemInstruction),
    f: String(feature || '').toUpperCase(),
    t: String(taskType || feature || '').toUpperCase(),
    m: String(model || 'auto').toLowerCase(),
    pv: String(promptVersion || 'v1'),
    lang: String(language || 'en').toLowerCase(),
    inst: String(institutionId || 'default-institution'),
    scope: String(accessScope || 'SUBJECT').toUpperCase(),
    role: String(roleScope || 'SHARED').toUpperCase(),
    subj: String(subjectId || ''),
    ctx: String(contextHash || ''),
    mode: String(responseMode || 'json')
  });
  return crypto.createHash('sha256').update(payload).digest('hex');
}

export async function getExactCachedResponse({
  cacheKey,
  institutionId = 'default-institution',
  accessScope = 'SUBJECT',
  roleScope = 'SHARED',
  subjectId = ''
}) {
  if (!cacheKey) return null;
  const now = Date.now();

  // 1. Redis L1
  const redisRaw = await safeRedisGet(`${REDIS_PREFIX}${cacheKey}`);
  if (redisRaw) {
    try {
      const parsed = JSON.parse(redisRaw);
      if (
        parsed.institutionId === String(institutionId) &&
        parsed.accessScope === String(accessScope).toUpperCase() &&
        parsed.roleScope === String(roleScope).toUpperCase() &&
        parsed.subjectId === String(subjectId || '')
      ) {
        return {
          hit: true,
          layer: 'REDIS',
          data: parsed.responsePayload,
          provider: parsed.provider,
          model: parsed.model,
          inputTokens: Number(parsed.inputTokens || 0),
          outputTokens: Number(parsed.outputTokens || 0)
        };
      }
    } catch {
      // Ignore corrupt Redis entry
    }
  }

  // 2. Local memory L0
  const mem = memoryCache.get(cacheKey);
  if (mem) {
    if (mem.expiresAtMs > now) {
      if (
        mem.institutionId === String(institutionId) &&
        mem.accessScope === String(accessScope).toUpperCase() &&
        mem.roleScope === String(roleScope).toUpperCase() &&
        mem.subjectId === String(subjectId || '')
      ) {
        return {
          hit: true,
          layer: 'MEMORY',
          data: mem.responsePayload,
          provider: mem.provider,
          model: mem.model,
          inputTokens: Number(mem.inputTokens || 0),
          outputTokens: Number(mem.outputTokens || 0)
        };
      }
    } else {
      memoryCache.delete(cacheKey);
    }
  }

  // 3. MongoDB L2 persistent cache
  if (isDatabaseConnected()) {
    try {
      const doc = await AICache.findOneAndUpdate(
        {
          cacheKey,
          institutionId: String(institutionId),
          accessScope: String(accessScope).toUpperCase(),
          roleScope: String(roleScope).toUpperCase(),
          subjectId: String(subjectId || ''),
          expiresAt: { $gt: new Date() }
        },
        {
          $inc: { hitCount: 1 },
          $set: { lastHitAt: new Date() }
        },
        { returnDocument: 'after' }
      ).lean();

      if (doc) {
        const remainingTtl = Math.max(
          10,
          Math.floor((new Date(doc.expiresAt).getTime() - now) / 1000)
        );
        const record = {
          institutionId: doc.institutionId,
          accessScope: doc.accessScope,
          roleScope: doc.roleScope,
          subjectId: doc.subjectId,
          provider: doc.provider,
          model: doc.model,
          responsePayload: doc.responsePayload,
          inputTokens: doc.inputTokens || 0,
          outputTokens: doc.outputTokens || 0,
          expiresAtMs: new Date(doc.expiresAt).getTime()
        };
        memoryCache.set(cacheKey, record);
        await safeRedisSet(`${REDIS_PREFIX}${cacheKey}`, JSON.stringify(record), remainingTtl);
        return {
          hit: true,
          layer: 'MONGODB',
          data: doc.responsePayload,
          provider: doc.provider,
          model: doc.model,
          inputTokens: Number(doc.inputTokens || 0),
          outputTokens: Number(doc.outputTokens || 0)
        };
      }
    } catch {
      // Non-blocking cache read error
    }
  }

  return null;
}

export async function setExactCachedResponse({
  cacheKey,
  promptHash,
  normalizedPrompt,
  feature,
  taskType,
  provider,
  model,
  promptVersion = 'v1',
  language = 'en',
  institutionId = 'default-institution',
  accessScope = 'SUBJECT',
  roleScope = 'SHARED',
  subjectId = '',
  contextHash = '',
  embedding = [],
  responseMode = 'json',
  responsePayload,
  inputTokens = 0,
  outputTokens = 0,
  ttlSeconds = 3600
}) {
  if (!cacheKey) return false;
  const safeTtl = Math.max(60, Math.min(86400 * 7, Number(ttlSeconds || 3600)));
  const expiresAt = new Date(Date.now() + safeTtl * 1000);
  const scopeUpper = String(accessScope || 'SUBJECT').toUpperCase();
  const roleUpper = String(roleScope || 'SHARED').toUpperCase();
  const subjStr = String(subjectId || '');
  const instStr = String(institutionId || 'default-institution');

  const record = {
    institutionId: instStr,
    accessScope: scopeUpper,
    roleScope: roleUpper,
    subjectId: subjStr,
    provider,
    model,
    responsePayload,
    inputTokens: Number(inputTokens || 0),
    outputTokens: Number(outputTokens || 0),
    expiresAtMs: expiresAt.getTime()
  };

  pruneMemoryCache();
  memoryCache.set(cacheKey, record);
  await safeRedisSet(`${REDIS_PREFIX}${cacheKey}`, JSON.stringify(record), safeTtl);

  if (isDatabaseConnected()) {
    try {
      await AICache.findOneAndUpdate(
        { cacheKey },
        {
          $set: {
            cacheKey,
            promptHash: String(promptHash || cacheKey),
            normalizedPrompt: String(normalizedPrompt || '').slice(0, 4000),
            feature: String(feature || 'RAG_CHAT').toUpperCase(),
            taskType: String(taskType || feature || 'RAG_CHAT').toUpperCase(),
            provider: String(provider || 'gemini'),
            model: String(model || 'unknown'),
            promptVersion: String(promptVersion || 'v1'),
            language: String(language || 'en'),
            institutionId: instStr,
            accessScope: scopeUpper,
            roleScope: roleUpper,
            subjectId: subjStr,
            contextHash: String(contextHash || ''),
            embedding: Array.isArray(embedding) ? embedding : [],
            responseMode,
            responsePayload,
            inputTokens: Number(inputTokens || 0),
            outputTokens: Number(outputTokens || 0),
            expiresAt
          }
        },
        { upsert: true }
      );
    } catch {
      // Non-blocking persistent cache write
    }
  }
  return true;
}

/**
 * Request coalescing: ensures concurrent identical cacheable requests share
 * a single upstream provider call instead of triggering duplicate API requests.
 */
export async function coalesceInFlight(cacheKey, producerFn) {
  if (!cacheKey) {
    const value = await producerFn();
    return { value, coalesced: false };
  }

  if (inFlightRequests.has(cacheKey)) {
    const value = await inFlightRequests.get(cacheKey);
    return { value, coalesced: true };
  }

  const promise = Promise.resolve().then(() => producerFn());
  inFlightRequests.set(cacheKey, promise);
  try {
    const value = await promise;
    return { value, coalesced: false };
  } finally {
    inFlightRequests.delete(cacheKey);
  }
}

export async function invalidateResponseCache({
  institutionId = null,
  subjectId = null,
  feature = null
} = {}) {
  let memoryRemoved = 0;
  for (const [key, entry] of memoryCache.entries()) {
    const instMatch = !institutionId || entry.institutionId === String(institutionId);
    const subjMatch = !subjectId || entry.subjectId === String(subjectId);
    if (instMatch && subjMatch) {
      memoryCache.delete(key);
      memoryRemoved += 1;
    }
  }

  const redisRemoved = await safeRedisDeleteByPrefix(REDIS_PREFIX);

  let dbRemoved = 0;
  if (isDatabaseConnected()) {
    const filter = {};
    if (institutionId) filter.institutionId = String(institutionId);
    if (subjectId) filter.subjectId = String(subjectId);
    if (feature) filter.feature = String(feature).toUpperCase();
    try {
      const res = await AICache.deleteMany(filter);
      dbRemoved = res.deletedCount || 0;
    } catch {
      dbRemoved = 0;
    }
  }

  return { memoryRemoved, redisRemoved, dbRemoved };
}

export function getInFlightCount() {
  return inFlightRequests.size;
}
