import AIProviderConfig from '../../models/AIProviderConfig.js';
import { isDatabaseConnected } from '../../config/db.js';
import { env } from '../../config/env.js';
import geminiProvider from './geminiProvider.js';
import groqProvider from './groqProvider.js';
import ollamaProvider from './ollamaProvider.js';
import { getAllCircuitSnapshots, getProviderCircuitSnapshot } from './circuitBreaker.js';

const providerRegistry = new Map([
  ['gemini', geminiProvider],
  ['groq', groqProvider],
  ['ollama', ollamaProvider]
]);

let cachedConfig = null;
let cachedAt = 0;
const CONFIG_CACHE_TTL_MS = 5000;

export function registerProvider(name, adapter) {
  if (!name || !adapter) {
    throw new Error('Provider name and adapter object are required.');
  }
  providerRegistry.set(String(name).toLowerCase(), adapter);
}

export function unregisterProvider(name) {
  const key = String(name || '').toLowerCase();
  if (['gemini', 'groq', 'ollama'].includes(key)) return false;
  return providerRegistry.delete(key);
}

export function getProviderAdapter(name) {
  return providerRegistry.get(String(name || '').toLowerCase()) || null;
}

export function listRegisteredProviders() {
  return Array.from(providerRegistry.keys());
}

export function getDefaultGatewayConfig() {
  return {
    key: 'default',
    defaultProvider: env.AI_DEFAULT_PROVIDER || 'gemini',
    fallbackEnabled: env.AI_FALLBACK_ENABLED !== false,
    providers: {
      gemini: {
        enabled: true,
        priority: 1,
        model: (process.env.GEMINI_MODEL || env.GEMINI_MODEL || 'gemini-4-hydrogen').trim(),
        embeddingModel: (process.env.GEMINI_EMBEDDING_MODEL || env.GEMINI_EMBEDDING_MODEL || 'gemini-embedding-2').trim(),
        rpmLimit: 30,
        tpmLimit: 250000,
        dailyRequestLimit: 0,
        dailyTokenLimit: 0,
        costPer1kInputUsd: 0.00015,
        costPer1kOutputUsd: 0.0006,
        maxContextTokens: 128000
      },
      groq: {
        enabled: true,
        priority: 2,
        model: (process.env.GROQ_MODEL || env.GROQ_MODEL || 'llama-3.3-70b-versatile').trim(),
        embeddingModel: '',
        rpmLimit: 30,
        tpmLimit: 120000,
        dailyRequestLimit: 1000,
        dailyTokenLimit: 2000000,
        costPer1kInputUsd: 0.00059,
        costPer1kOutputUsd: 0.00079,
        maxContextTokens: 128000
      },
      ollama: {
        enabled: true,
        priority: 3,
        model: (process.env.OLLAMA_MODEL || env.OLLAMA_MODEL || 'llama3.1:8b').trim(),
        embeddingModel: (process.env.OLLAMA_EMBEDDING_MODEL || env.OLLAMA_EMBEDDING_MODEL || 'nomic-embed-text').trim(),
        rpmLimit: 60,
        tpmLimit: 500000,
        dailyRequestLimit: 100000,
        dailyTokenLimit: 50000000,
        costPer1kInputUsd: 0,
        costPer1kOutputUsd: 0,
        maxContextTokens: 32768
      }
    },
    cache: {
      exactCacheEnabled: true,
      semanticCacheEnabled: true,
      ttlSeconds: env.AI_CACHE_TTL || 3600,
      semanticThreshold: env.AI_SEMANTIC_CACHE_THRESHOLD || 0.9
    },
    queue: {
      maxConcurrentRequests: env.AI_MAX_CONCURRENT_REQUESTS || 8,
      requestTimeoutMs: env.AI_REQUEST_TIMEOUT_MS || 45000,
      maxRetries: env.AI_MAX_RETRIES ?? 2
    },
    budgets: {
      perUserDailyTokenLimit: 250000,
      institutionDailyTokenLimit: 5000000,
      maxInputTokensPerRequest: 24000,
      maxOutputTokensPerRequest: 4096
    },
    featureFlags: {
      QUESTION_GENERATION: true,
      QUESTION_PAPER_GENERATION: true,
      RAG_CHAT: true,
      VIVA_QUESTION: true,
      VIVA_EVALUATION: true,
      VIVA_TRANSCRIPTION: true,
      DESCRIPTIVE_EVALUATION: true,
      CODING_COACH: true,
      EMBEDDING: true
    }
  };
}

export function invalidateGatewayConfigCache() {
  cachedConfig = null;
  cachedAt = 0;
}

export async function getGatewayConfig({ bypassCache = false } = {}) {
  const now = Date.now();
  if (!bypassCache && cachedConfig && now - cachedAt < CONFIG_CACHE_TTL_MS) {
    return cachedConfig;
  }

  const defaults = getDefaultGatewayConfig();
  if (!isDatabaseConnected()) {
    cachedConfig = defaults;
    cachedAt = now;
    return defaults;
  }

  try {
    const doc = await AIProviderConfig.findOneAndUpdate(
      { key: 'default' },
      { $setOnInsert: { key: 'default' } },
      { upsert: true, returnDocument: 'after' }
    ).lean();

    // Auto-migrate untouched legacy default Gemini daily caps (1500 / 5M) to unlimited (0)
    if (
      doc &&
      !doc.updatedBy &&
      doc.providers?.gemini?.dailyRequestLimit === 1500 &&
      doc.providers?.gemini?.dailyTokenLimit === 5000000
    ) {
      await AIProviderConfig.updateOne(
        { key: 'default' },
        {
          $set: {
            'providers.gemini.dailyRequestLimit': 0,
            'providers.gemini.dailyTokenLimit': 0
          }
        }
      ).catch(() => {});
      doc.providers.gemini.dailyRequestLimit = 0;
      doc.providers.gemini.dailyTokenLimit = 0;
    }

    const merged = {
      ...defaults,
      ...doc,
      providers: {
        gemini: { ...defaults.providers.gemini, ...(doc?.providers?.gemini || {}) },
        groq: { ...defaults.providers.groq, ...(doc?.providers?.groq || {}) },
        ollama: { ...defaults.providers.ollama, ...(doc?.providers?.ollama || {}) }
      },
      cache: { ...defaults.cache, ...(doc?.cache || {}) },
      queue: { ...defaults.queue, ...(doc?.queue || {}) },
      budgets: { ...defaults.budgets, ...(doc?.budgets || {}) },
      featureFlags: { ...defaults.featureFlags, ...(doc?.featureFlags || {}) }
    };

    cachedConfig = merged;
    cachedAt = now;
    return merged;
  } catch {
    return defaults;
  }
}

export async function updateGatewayConfig(patch = {}, updatedBy = null) {
  const current = await getGatewayConfig({ bypassCache: true });
  const next = {
    defaultProvider: patch.defaultProvider || current.defaultProvider,
    fallbackEnabled:
      patch.fallbackEnabled !== undefined ? Boolean(patch.fallbackEnabled) : current.fallbackEnabled,
    providers: {
      gemini: { ...current.providers.gemini, ...(patch.providers?.gemini || {}) },
      groq: { ...current.providers.groq, ...(patch.providers?.groq || {}) },
      ollama: { ...current.providers.ollama, ...(patch.providers?.ollama || {}) }
    },
    cache: { ...current.cache, ...(patch.cache || {}) },
    queue: { ...current.queue, ...(patch.queue || {}) },
    budgets: { ...current.budgets, ...(patch.budgets || {}) },
    featureFlags: { ...current.featureFlags, ...(patch.featureFlags || {}) },
    updatedBy
  };

  if (isDatabaseConnected()) {
    await AIProviderConfig.findOneAndUpdate(
      { key: 'default' },
      { $set: next },
      { upsert: true, returnDocument: 'after', runValidators: true }
    );
  }
  invalidateGatewayConfigCache();
  return getGatewayConfig({ bypassCache: true });
}

export async function getProvidersHealthSnapshot() {
  const cfg = await getGatewayConfig();
  const names = listRegisteredProviders();
  const circuits = getAllCircuitSnapshots(names);

  return names.map((name) => {
    const adapter = getProviderAdapter(name);
    const pCfg = cfg.providers?.[name] || { enabled: true, priority: 10 };
    const configured = Boolean(adapter?.isConfigured?.());
    const circuit = circuits[name] || getProviderCircuitSnapshot(name);

    return {
      name,
      displayName: adapter?.displayName || name,
      enabled: pCfg.enabled !== false,
      configured,
      priority: Number(pCfg.priority || 10),
      model: pCfg.model || adapter?.getDefaultModel?.(pCfg) || '',
      embeddingModel: pCfg.embeddingModel || adapter?.getEmbeddingModel?.(pCfg) || '',
      capabilities: adapter?.capabilities || {},
      limits: {
        rpmLimit: Number(pCfg.rpmLimit ?? 30),
        tpmLimit: Number(pCfg.tpmLimit ?? 250000),
        dailyRequestLimit: Number(pCfg.dailyRequestLimit ?? 0),
        dailyTokenLimit: Number(pCfg.dailyTokenLimit ?? 0),
        unlimitedDailyQuota:
          Number(pCfg.dailyRequestLimit ?? 0) === 0 && Number(pCfg.dailyTokenLimit ?? 0) === 0
      },
      pricing: {
        costPer1kInputUsd: Number(pCfg.costPer1kInputUsd || 0),
        costPer1kOutputUsd: Number(pCfg.costPer1kOutputUsd || 0)
      },
      circuit,
      status: !pCfg.enabled
        ? 'DISABLED'
        : !configured
          ? 'UNCONFIGURED'
          : !circuit.available
            ? circuit.availabilityReason
            : 'HEALTHY'
    };
  });
}
