import { getRedisClient } from '../services/ai/redisClient.js';

const memoryWindows = new Map();

function getMinuteKey(now = Date.now()) {
  return Math.floor(now / 60_000);
}

function getDayKey(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

function getOrCreateBucket(mapKey, ttlMs) {
  const now = Date.now();
  const existing = memoryWindows.get(mapKey);
  if (existing && existing.expiresAt > now) {
    return existing;
  }
  const fresh = { count: 0, expiresAt: now + ttlMs };
  memoryWindows.set(mapKey, fresh);
  return fresh;
}

async function incrementCounter(key, amount, ttlSeconds) {
  const client = getRedisClient();
  if (client) {
    try {
      const next = await client.incrby(key, Math.max(0, Math.round(amount)));
      if (next === Math.max(0, Math.round(amount))) {
        await client.expire(key, ttlSeconds);
      }
      return Number(next);
    } catch {
      // Fallback transparently to memory counter
    }
  }
  const bucket = getOrCreateBucket(key, ttlSeconds * 1000);
  bucket.count += Math.max(0, Math.round(amount));
  return bucket.count;
}

async function readCounter(key) {
  const client = getRedisClient();
  if (client) {
    try {
      const raw = await client.get(key);
      return Number(raw || 0);
    } catch {
      // Fallback transparently to memory counter
    }
  }
  const existing = memoryWindows.get(key);
  if (!existing || existing.expiresAt <= Date.now()) return 0;
  return existing.count;
}

export async function checkAndConsumeProviderRateLimit({
  provider,
  estimatedTokens = 0,
  limits = {}
}) {
  const p = String(provider || 'gemini').toLowerCase();
  const now = Date.now();
  const minKey = getMinuteKey(now);
  const dayKey = getDayKey(now);

  const rpmLimit = Number(limits?.rpmLimit ?? 30);
  const tpmLimit = Number(limits?.tpmLimit ?? 250000);
  const dailyRequestLimit =
    limits?.dailyRequestLimit !== undefined && limits?.dailyRequestLimit !== null
      ? Number(limits.dailyRequestLimit)
      : 0;
  const dailyTokenLimit =
    limits?.dailyTokenLimit !== undefined && limits?.dailyTokenLimit !== null
      ? Number(limits.dailyTokenLimit)
      : 0;

  const rpmKey = `nsafee:ai:rl:${p}:rpm:${minKey}`;
  const tpmKey = `nsafee:ai:rl:${p}:tpm:${minKey}`;
  const rpdKey = `nsafee:ai:rl:${p}:rpd:${dayKey}`;
  const tpdKey = `nsafee:ai:rl:${p}:tpd:${dayKey}`;

  const [curRpm, curTpm, curRpd, curTpd] = await Promise.all([
    readCounter(rpmKey),
    readCounter(tpmKey),
    readCounter(rpdKey),
    readCounter(tpdKey)
  ]);

  if (dailyRequestLimit > 0 && curRpd >= dailyRequestLimit) {
    return {
      allowed: false,
      reason: 'DAILY_REQUEST_LIMIT_REACHED',
      category: 'DAILY_QUOTA_EXHAUSTED',
      retryAfterMs: 3600_000
    };
  }
  if (dailyTokenLimit > 0 && curTpd + estimatedTokens > dailyTokenLimit) {
    return {
      allowed: false,
      reason: 'DAILY_TOKEN_LIMIT_REACHED',
      category: 'DAILY_QUOTA_EXHAUSTED',
      retryAfterMs: 3600_000
    };
  }
  if (curRpm >= rpmLimit) {
    const msUntilNextMin = 60_000 - (now % 60_000);
    return {
      allowed: false,
      reason: 'RPM_LIMIT_REACHED',
      category: 'RATE_LIMIT',
      retryAfterMs: Math.max(1000, msUntilNextMin)
    };
  }
  if (curTpm + estimatedTokens > tpmLimit) {
    const msUntilNextMin = 60_000 - (now % 60_000);
    return {
      allowed: false,
      reason: 'TPM_LIMIT_REACHED',
      category: 'RATE_LIMIT',
      retryAfterMs: Math.max(1000, msUntilNextMin)
    };
  }

  await Promise.all([
    incrementCounter(rpmKey, 1, 70),
    incrementCounter(tpmKey, Math.max(1, estimatedTokens), 70),
    incrementCounter(rpdKey, 1, 86400 + 300),
    incrementCounter(tpdKey, Math.max(1, estimatedTokens), 86400 + 300)
  ]);

  return { allowed: true };
}

export async function getProviderRateLimitSnapshot(provider) {
  const p = String(provider || 'gemini').toLowerCase();
  const now = Date.now();
  const minKey = getMinuteKey(now);
  const dayKey = getDayKey(now);

  const [rpmUsed, tpmUsed, rpdUsed, tpdUsed] = await Promise.all([
    readCounter(`nsafee:ai:rl:${p}:rpm:${minKey}`),
    readCounter(`nsafee:ai:rl:${p}:tpm:${minKey}`),
    readCounter(`nsafee:ai:rl:${p}:rpd:${dayKey}`),
    readCounter(`nsafee:ai:rl:${p}:tpd:${dayKey}`)
  ]);

  return { rpmUsed, tpmUsed, rpdUsed, tpdUsed };
}

export function resetRateLimiterMemory() {
  memoryWindows.clear();
}
