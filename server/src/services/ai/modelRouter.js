import { canAttemptProvider } from './circuitBreaker.js';
import { getProviderAdapter, listRegisteredProviders } from './providerManager.js';

const TASK_REASONING_PROFILE = {
  QUESTION_PAPER_GENERATION: { reasoningLevel: 'MEDIUM', preferLowCost: false },
  QUESTION_GENERATION: { reasoningLevel: 'LOW', preferLowCost: true },
  DESCRIPTIVE_EVALUATION: { reasoningLevel: 'MEDIUM', preferLowCost: false },
  VIVA_QUESTION: { reasoningLevel: 'LOW', preferLowCost: true },
  VIVA_EVALUATION: { reasoningLevel: 'MEDIUM', preferLowCost: false },
  RAG_CHAT: { reasoningLevel: 'LOW', preferLowCost: true },
  CODING_COACH: { reasoningLevel: 'LOW', preferLowCost: true },
  EMBEDDING: { reasoningLevel: 'LOW', preferLowCost: true },
  VIVA_TRANSCRIPTION: { reasoningLevel: 'LOW', preferLowCost: true }
};

export function getTaskProfile(feature = 'RAG_CHAT') {
  return (
    TASK_REASONING_PROFILE[String(feature || '').toUpperCase()] || {
      reasoningLevel: 'LOW',
      preferLowCost: true
    }
  );
}

/**
 * Selects an ordered list of compatible, healthy provider candidates based on:
 * - Task capability requirements (embeddings, transcription, JSON schema, context size)
 * - Configured default provider & priority ranking
 * - Circuit breaker & daily quota exhaustion status
 * - Token budget compatibility & estimated cost
 */
export function selectProviderRoute({
  config,
  feature = 'RAG_CHAT',
  mode = 'json', // text | json | embedding | transcription
  estimatedInputTokens = 0,
  preferredProvider = '',
  modelOverride = ''
}) {
  const profile = getTaskProfile(feature);
  const allNames = listRegisteredProviders();
  const candidates = [];
  const skipped = [];

  for (const name of allNames) {
    const adapter = getProviderAdapter(name);
    if (!adapter) continue;

    const pCfg = config?.providers?.[name] || { enabled: true, priority: 50 };
    if (pCfg.enabled === false) {
      skipped.push({ provider: name, reason: 'DISABLED_IN_CONFIG' });
      continue;
    }

    if (!adapter.isConfigured()) {
      skipped.push({ provider: name, reason: 'NOT_CONFIGURED' });
      continue;
    }

    // Capability checks
    if (mode === 'embedding' && !adapter.capabilities?.embeddings) {
      skipped.push({ provider: name, reason: 'NO_EMBEDDING_SUPPORT' });
      continue;
    }
    if (mode === 'transcription' && !adapter.capabilities?.transcription) {
      skipped.push({ provider: name, reason: 'NO_TRANSCRIPTION_SUPPORT' });
      continue;
    }
    if (mode === 'json' && !adapter.capabilities?.jsonSchema) {
      skipped.push({ provider: name, reason: 'NO_JSON_SUPPORT' });
      continue;
    }

    const maxCtx = Number(pCfg.maxContextTokens || adapter.capabilities?.maxContextTokens || 32768);
    if (estimatedInputTokens > maxCtx * 0.9) {
      skipped.push({ provider: name, reason: 'CONTEXT_LIMIT_EXCEEDED' });
      continue;
    }

    const circuitCheck = canAttemptProvider(name);
    if (!circuitCheck.allowed) {
      skipped.push({ provider: name, reason: circuitCheck.reason, retryAt: circuitCheck.retryAt });
      continue;
    }

    const basePriority = Number(pCfg.priority || 10);
    const isExplicitPreferred =
      preferredProvider && String(preferredProvider).toLowerCase() === name;
    const isDefault =
      !preferredProvider &&
      String(config?.defaultProvider || 'gemini').toLowerCase() === name;

    const estimatedCostRank =
      Number(pCfg.costPer1kInputUsd || 0) + Number(pCfg.costPer1kOutputUsd || 0);

    const model =
      modelOverride && (isExplicitPreferred || isDefault || name === 'gemini')
        ? modelOverride
        : mode === 'embedding'
          ? adapter.getEmbeddingModel?.(pCfg) || pCfg.embeddingModel
          : adapter.getDefaultModel?.(pCfg) || pCfg.model;

    candidates.push({
      provider: name,
      adapter,
      model,
      providerConfig: pCfg,
      reasoningLevel: profile.reasoningLevel,
      effectivePriority: isExplicitPreferred ? -100 : isDefault ? -10 : basePriority,
      estimatedCostRank
    });
  }

  candidates.sort((a, b) => {
    if (a.effectivePriority !== b.effectivePriority) {
      return a.effectivePriority - b.effectivePriority;
    }
    if (profile.preferLowCost && a.estimatedCostRank !== b.estimatedCostRank) {
      return a.estimatedCostRank - b.estimatedCostRank;
    }
    return a.provider.localeCompare(b.provider);
  });

  // If fallback is disabled, restrict strictly to the top candidate
  const finalCandidates =
    config?.fallbackEnabled === false && candidates.length > 1 ? [candidates[0]] : candidates;

  return {
    candidates: finalCandidates,
    skipped,
    profile
  };
}
