import { getActiveAIConfig } from '../../modules/ai/config/aiConfig.js';
import { AIServiceUnavailableError } from '../../modules/ai/utils/aiErrors.js';
import {
  AI_PRIORITIES,
  enqueueAITask,
  getAIQueueStats
} from '../../queues/aiQueue.js';
import { executeWithProviderFallback } from './fallbackManager.js';
import { selectProviderRoute } from './modelRouter.js';
import {
  buildOptimizedPrompt,
  evaluateCachePolicy,
  normalizePrompt
} from './promptOptimizer.js';
import { getGatewayConfig, getProvidersHealthSnapshot } from './providerManager.js';
import { getRedisStatus } from './redisClient.js';
import {
  buildExactCacheKey,
  coalesceInFlight,
  getExactCachedResponse,
  invalidateResponseCache,
  setExactCachedResponse
} from './responseCache.js';
import { computeSemanticVector, findSemanticCachedResponse } from './semanticCache.js';
import {
  calculateEstimatedCostUsd,
  checkDailyUsageBudgets,
  estimateTokens,
  validateTokenBudgetForRequest
} from './tokenManager.js';
import { recordAIUsage } from './usageTracker.js';

let gatewayTestOverride = null;

export function setGatewayTestOverride(overrideFn) {
  gatewayTestOverride = overrideFn;
}

export function getGatewayTestOverride() {
  return gatewayTestOverride;
}

function resolveInstitutionId(user, explicitInstitutionId) {
  return String(
    explicitInstitutionId ||
      user?.institutionId ||
      user?.departmentId ||
      'default-institution'
  );
}

function resolveRoleScope(user, explicitRoleScope) {
  if (explicitRoleScope) return String(explicitRoleScope).toUpperCase();
  const role = String(user?.role || '').toUpperCase();
  if (role === 'FACULTY' || role === 'ADMIN') return 'FACULTY';
  if (role === 'STUDENT') return 'STUDENT';
  return 'SHARED';
}

function resolveFeatureFlagKey(feature) {
  const f = String(feature || '').toUpperCase();
  if (f.startsWith('STUDENT_ASSISTANT_')) return 'RAG_CHAT';
  if (f.startsWith('QUESTION_PAPER')) return 'QUESTION_PAPER_GENERATION';
  if (f.startsWith('QUESTION_BANK')) return 'QUESTION_GENERATION';
  if (f.includes('VIVA_EVAL')) return 'VIVA_EVALUATION';
  if (f.includes('VIVA_TRANSCRIP')) return 'VIVA_TRANSCRIPTION';
  if (f.includes('VIVA')) return 'VIVA_QUESTION';
  return f;
}

function resolveDefaultPriority(feature) {
  const f = resolveFeatureFlagKey(feature);
  if (f === 'VIVA_QUESTION' || f === 'VIVA_EVALUATION' || f === 'VIVA_TRANSCRIPTION') {
    return AI_PRIORITIES.HIGH;
  }
  if (f === 'QUESTION_PAPER_GENERATION' || f === 'QUESTION_GENERATION') {
    return AI_PRIORITIES.LOW;
  }
  return AI_PRIORITIES.NORMAL;
}

/**
 * Centralized NSAFEE Intelligent AI Gateway.
 * Handles:
 * - Global & per-feature toggle checks
 * - Prompt normalization, secret redaction & token budget validation
 * - Multi-layer exact caching (Redis + Memory + MongoDB) with strict tenant/scope isolation
 * - Semantic similarity caching with strict institution/subject/scope/role/contextHash isolation
 * - Concurrent request coalescing (prevents thundering-herd duplicate API calls)
 * - Priority-based bounded concurrency queueing (BullMQ + in-process pool)
 * - Multi-provider routing (Gemini -> Groq -> Ollama) with RPM/TPM/daily limits, retries, circuit breakers & fallback
 * - Usage, cost & token savings tracking
 */
export async function executeAIRequest({
  user = null,
  feature = 'RAG_CHAT',
  taskType = '',
  mode = 'json', // text | json | embedding | transcription
  systemInstruction = '',
  prompt = '',
  responseSchema = null,
  zodSchema = null,
  texts = [],
  audioBuffer = null,
  mimeType = 'audio/webm',
  modelOverride = '',
  preferredProvider = '',
  promptVersion = 'v1',
  language = 'en',
  institutionId = '',
  subjectId = '',
  accessScope = 'SUBJECT',
  roleScope = '',
  contextHash = '',
  queryForSemanticCache = '',
  cacheable = undefined,
  containsPersonalData = false,
  isPrivateExamContent = false,
  responseLengthHint = '',
  maxOutputTokens = null,
  priority = null,
  timeoutMs = null,
  maxRetries = null,
  retryBaseDelayMs = 400,
  sleepFn = undefined,
  strict = true,
  metadata = {}
}) {
  const started = Date.now();
  const safeFeature = String(feature || 'RAG_CHAT').toUpperCase();
  const featureFlagKey = resolveFeatureFlagKey(safeFeature);
  const safeTaskType = String(taskType || safeFeature).toUpperCase();
  const resolvedInstitutionId = resolveInstitutionId(user, institutionId);
  const resolvedRoleScope = resolveRoleScope(user, roleScope);
  const resolvedAccessScope = String(accessScope || 'SUBJECT').toUpperCase();
  const resolvedSubjectId = String(subjectId || metadata?.subjectId || '');

  const [systemAiCfg, gatewayCfg] = await Promise.all([
    getActiveAIConfig(),
    getGatewayConfig()
  ]);

  // 1. Global & per-feature enablement check
  if (!systemAiCfg.aiEnabled || gatewayCfg?.featureFlags?.[featureFlagKey] === false) {
    await recordAIUsage({
      user,
      institutionId: resolvedInstitutionId,
      feature: safeFeature,
      provider: gatewayCfg?.defaultProvider || 'gemini',
      model: modelOverride || systemAiCfg.textModel || 'disabled',
      durationMs: Date.now() - started,
      cacheStatus: 'BYPASS',
      status: 'ERROR',
      httpStatus: 503,
      errorCode: 'AI_DISABLED',
      metadata
    });
    if (mode === 'embedding' && !strict) return { embeddings: null, model: 'disabled', provider: 'none' };
    throw new AIServiceUnavailableError(
      !systemAiCfg.aiEnabled
        ? 'AI features are currently disabled by system administrator.'
        : `AI feature ${safeFeature} is currently disabled by system administrator.`
    );
  }

  // 2. Legacy test override compatibility (preserves all existing unit/integration tests)
  if (gatewayTestOverride) {
    try {
      const overridePayload =
        mode === 'embedding'
          ? { feature: 'EMBEDDING', texts, metadata }
          : mode === 'transcription'
            ? {
                feature: 'VIVA_TRANSCRIPTION',
                mimeType,
                byteLength: audioBuffer?.length || 0,
                metadata
              }
            : { feature: safeFeature, prompt, systemInstruction, metadata, mode };

      const raw = await gatewayTestOverride(overridePayload);
      const model =
        modelOverride ||
        (mode === 'embedding'
          ? systemAiCfg.embeddingModel
          : mode === 'transcription'
            ? systemAiCfg.transcribeModel
            : systemAiCfg.textModel);

      if (mode === 'embedding') {
        const inputTok = texts.reduce((sum, t) => sum + estimateTokens(t), 0);
        await recordAIUsage({
          user,
          institutionId: resolvedInstitutionId,
          feature: 'EMBEDDING',
          provider: 'test-override',
          model,
          inputTokens: inputTok,
          durationMs: Date.now() - started,
          cacheStatus: 'BYPASS',
          status: 'SUCCESS',
          metadata: { count: texts.length, ...metadata }
        });
        return { embeddings: raw, data: raw, model, provider: 'test-override', cacheStatus: 'BYPASS' };
      }

      if (mode === 'transcription') {
        const transcript = typeof raw === 'string' ? raw : String(raw?.transcript || '');
        const outTok = estimateTokens(transcript);
        await recordAIUsage({
          user,
          institutionId: resolvedInstitutionId,
          feature: 'VIVA_TRANSCRIPTION',
          provider: 'test-override',
          model,
          outputTokens: outTok,
          durationMs: Date.now() - started,
          cacheStatus: 'BYPASS',
          status: 'SUCCESS',
          metadata
        });
        return {
          transcript: transcript.trim(),
          data: transcript.trim(),
          model,
          provider: 'test-override',
          cacheStatus: 'BYPASS'
        };
      }

      if (mode === 'json') {
        let candidate = raw;
        if (typeof candidate === 'string') {
          try {
            candidate = JSON.parse(candidate);
          } catch {
            const parseErr = new Error('AI examiner returned malformed JSON output. Please retry.');
            parseErr.statusCode = 502;
            parseErr.code = 'AI_MALFORMED_RESPONSE';
            throw parseErr;
          }
        }
        let parsed = candidate;
        if (zodSchema) {
          try {
            parsed = zodSchema.parse(candidate);
          } catch {
            const schemaErr = new Error('AI examiner response did not match the expected evaluation structure. Please retry.');
            schemaErr.statusCode = 502;
            schemaErr.code = 'AI_SCHEMA_MISMATCH';
            throw schemaErr;
          }
        }
        const inTok = estimateTokens(prompt);
        const outTok = estimateTokens(JSON.stringify(parsed));
        await recordAIUsage({
          user,
          institutionId: resolvedInstitutionId,
          feature: safeFeature,
          provider: 'test-override',
          model,
          inputTokens: inTok,
          outputTokens: outTok,
          durationMs: Date.now() - started,
          cacheStatus: 'BYPASS',
          status: 'SUCCESS',
          metadata
        });
        return { data: parsed, model, provider: 'test-override', cacheStatus: 'BYPASS' };
      }

      const text = typeof raw === 'string' ? raw : JSON.stringify(raw);
      await recordAIUsage({
        user,
        institutionId: resolvedInstitutionId,
        feature: safeFeature,
        provider: 'test-override',
        model,
        inputTokens: estimateTokens(prompt),
        outputTokens: estimateTokens(text),
        durationMs: Date.now() - started,
        cacheStatus: 'BYPASS',
        status: 'SUCCESS',
        metadata
      });
      return { text, data: text, model, provider: 'test-override', cacheStatus: 'BYPASS' };
    } catch (err) {
      await recordAIUsage({
        user,
        institutionId: resolvedInstitutionId,
        feature: safeFeature,
        provider: 'test-override',
        model: modelOverride || systemAiCfg.textModel,
        durationMs: Date.now() - started,
        cacheStatus: 'BYPASS',
        status: 'ERROR',
        httpStatus: err.statusCode || 500,
        errorCode: err.code || 'AI_ERROR',
        metadata
      });
      throw err;
    }
  }

  // 3. Optimize prompt & validate per-request token budget
  let finalSystem = systemInstruction;
  let finalPrompt = prompt;
  let promptHash = '';
  let estimatedInputTokens = 0;
  let outputTokenLimit = gatewayCfg?.budgets?.maxOutputTokensPerRequest || 4096;

  if (mode === 'text' || mode === 'json') {
    const optimized = buildOptimizedPrompt({
      systemInstruction,
      prompt,
      responseLengthHint
    });
    finalSystem = optimized.systemInstruction;
    finalPrompt = optimized.prompt;
    promptHash = optimized.promptHash;

    const budgetCheck = validateTokenBudgetForRequest({
      systemInstruction: finalSystem,
      prompt: finalPrompt,
      maxInputTokens: gatewayCfg?.budgets?.maxInputTokensPerRequest || 24000,
      requestedMaxOutputTokens: maxOutputTokens,
      maxOutputTokensCap: gatewayCfg?.budgets?.maxOutputTokensPerRequest || 4096
    });
    estimatedInputTokens = budgetCheck.estimatedInputTokens;
    outputTokenLimit = budgetCheck.outputTokenLimit;
  } else if (mode === 'embedding') {
    estimatedInputTokens = texts.reduce((sum, t) => sum + estimateTokens(t), 0);
  } else if (mode === 'transcription') {
    estimatedInputTokens = estimateTokens(prompt) + Math.ceil((audioBuffer?.length || 0) / 1024);
  }

  // 4. Cache policy evaluation (enforces strict non-cacheable rules for private/sensitive data)
  const cachePolicy =
    mode === 'text' || mode === 'json'
      ? evaluateCachePolicy({
          feature: safeFeature,
          prompt: finalPrompt,
          cacheable,
          containsPersonalData,
          isPrivateExamContent,
          accessScope: resolvedAccessScope
        })
      : { allowExact: false, allowSemantic: false, reason: 'NON_TEXT_MODE' };

  const exactEnabled = Boolean(gatewayCfg?.cache?.exactCacheEnabled && cachePolicy.allowExact);
  const semanticEnabled = Boolean(
    gatewayCfg?.cache?.semanticCacheEnabled && cachePolicy.allowSemantic
  );

  const cacheKey = exactEnabled
    ? buildExactCacheKey({
        prompt: finalPrompt,
        systemInstruction: finalSystem,
        feature: safeFeature,
        taskType: safeTaskType,
        model: modelOverride || 'auto',
        promptVersion,
        language,
        institutionId: resolvedInstitutionId,
        accessScope: resolvedAccessScope,
        roleScope: resolvedRoleScope,
        subjectId: resolvedSubjectId,
        contextHash,
        responseMode: mode
      })
    : '';

  // 5. Exact cache lookup (Redis L1 -> Memory L0 -> MongoDB L2)
  if (exactEnabled && cacheKey) {
    const exactHit = await getExactCachedResponse({
      cacheKey,
      institutionId: resolvedInstitutionId,
      accessScope: resolvedAccessScope,
      roleScope: resolvedRoleScope,
      subjectId: resolvedSubjectId
    });

    if (exactHit?.hit) {
      let payload = exactHit.data;
      let valid = true;
      if (mode === 'json' && zodSchema) {
        try {
          payload = zodSchema.parse(payload);
        } catch {
          valid = false;
        }
      }
      if (valid) {
        await recordAIUsage({
          user,
          institutionId: resolvedInstitutionId,
          feature: safeFeature,
          provider: exactHit.provider || 'cache',
          model: exactHit.model || 'cached',
          inputTokens: 0,
          outputTokens: 0,
          tokenCountSource: 'cached',
          savedInputTokens: exactHit.inputTokens || estimatedInputTokens,
          savedOutputTokens: exactHit.outputTokens || estimateTokens(payload),
          durationMs: Date.now() - started,
          estimatedCostUsd: 0,
          cacheStatus: 'HIT_EXACT',
          status: 'SUCCESS',
          metadata: { cacheLayer: exactHit.layer, ...metadata }
        });
        return mode === 'text'
          ? {
              text: String(payload),
              data: String(payload),
              model: exactHit.model,
              provider: exactHit.provider,
              cacheStatus: 'HIT_EXACT',
              cacheLayer: exactHit.layer
            }
          : {
              data: payload,
              model: exactHit.model,
              provider: exactHit.provider,
              cacheStatus: 'HIT_EXACT',
              cacheLayer: exactHit.layer
            };
      }
    }
  }

  // 6. Semantic cache lookup (only for allowed academic queries with matching isolation metadata)
  let semanticVector = [];
  if (semanticEnabled) {
    const semanticSourceText = normalizePrompt(queryForSemanticCache || finalPrompt);
    semanticVector = await computeSemanticVector(semanticSourceText);

    if (semanticVector.length > 0) {
      const semHit = await findSemanticCachedResponse({
        queryEmbedding: semanticVector,
        feature: safeFeature,
        taskType: safeTaskType,
        institutionId: resolvedInstitutionId,
        accessScope: resolvedAccessScope,
        roleScope: resolvedRoleScope,
        subjectId: resolvedSubjectId,
        contextHash,
        language,
        promptVersion,
        responseMode: mode,
        threshold: gatewayCfg?.cache?.semanticThreshold || 0.9
      });

      if (semHit?.hit) {
        let payload = semHit.data;
        let valid = true;
        if (mode === 'json' && zodSchema) {
          try {
            payload = zodSchema.parse(payload);
          } catch {
            valid = false;
          }
        }
        if (valid) {
          await recordAIUsage({
            user,
            institutionId: resolvedInstitutionId,
            feature: safeFeature,
            provider: semHit.provider || 'cache',
            model: semHit.model || 'cached',
            inputTokens: 0,
            outputTokens: 0,
            tokenCountSource: 'cached',
            savedInputTokens: semHit.inputTokens || estimatedInputTokens,
            savedOutputTokens: semHit.outputTokens || estimateTokens(payload),
            durationMs: Date.now() - started,
            estimatedCostUsd: 0,
            cacheStatus: 'HIT_SEMANTIC',
            status: 'SUCCESS',
            metadata: { similarity: semHit.similarity, ...metadata }
          });
          return mode === 'text'
            ? {
                text: String(payload),
                data: String(payload),
                model: semHit.model,
                provider: semHit.provider,
                cacheStatus: 'HIT_SEMANTIC',
                similarity: semHit.similarity
              }
            : {
                data: payload,
                model: semHit.model,
                provider: semHit.provider,
                cacheStatus: 'HIT_SEMANTIC',
                similarity: semHit.similarity
              };
        }
      }
    }
  }

  // 7. Enforce daily per-user and per-institution token budgets before hitting upstream providers
  await checkDailyUsageBudgets({
    user,
    institutionId: resolvedInstitutionId,
    estimatedInputTokens,
    budgets: gatewayCfg?.budgets || {}
  });

  // 8. Select optimal provider route & execute through request coalescing + priority queue + fallback
  const taskPriority = priority ?? resolveDefaultPriority(safeFeature);
  const resolvedTimeout =
    timeoutMs ||
    (mode === 'transcription'
      ? Math.max(gatewayCfg?.queue?.requestTimeoutMs || 45000, 90000)
      : gatewayCfg?.queue?.requestTimeoutMs || 45000);
  const resolvedRetries = maxRetries ?? gatewayCfg?.queue?.maxRetries ?? 2;

  const runUpstream = async () => {
    const route = selectProviderRoute({
      config: gatewayCfg,
      feature: safeFeature,
      mode,
      estimatedInputTokens,
      preferredProvider,
      modelOverride
    });

    return enqueueAITask(
      () =>
        executeWithProviderFallback({
          candidates: route.candidates,
          skipped: route.skipped,
          mode,
          systemInstruction: finalSystem,
          prompt: finalPrompt,
          responseSchema,
          zodSchema,
          texts,
          audioBuffer,
          mimeType,
          estimatedInputTokens,
          maxOutputTokens: outputTokenLimit,
          timeoutMs: resolvedTimeout,
          maxRetries: resolvedRetries,
          retryBaseDelayMs,
          sleepFn
        }),
      {
        priority: taskPriority,
        jobName: `${safeFeature}:${mode}`,
        metadata: {
          feature: safeFeature,
          institutionId: resolvedInstitutionId,
          userRole: user?.role || 'SYSTEM'
        }
      }
    );
  };

  try {
    const { value: result, coalesced } = exactEnabled && cacheKey
      ? await coalesceInFlight(cacheKey, runUpstream)
      : { value: await runUpstream(), coalesced: false };

    const durationMs = Date.now() - started;

    if (coalesced) {
      await recordAIUsage({
        user,
        institutionId: resolvedInstitutionId,
        feature: safeFeature,
        provider: result.provider,
        model: result.model,
        inputTokens: 0,
        outputTokens: 0,
        tokenCountSource: 'cached',
        savedInputTokens: result.usage?.inputTokens || estimatedInputTokens,
        savedOutputTokens: result.usage?.outputTokens || 0,
        durationMs,
        estimatedCostUsd: 0,
        cacheStatus: 'COALESCED',
        status: 'SUCCESS',
        metadata
      });
      return {
        ...result,
        cacheStatus: 'COALESCED'
      };
    }

    const inputTokens = Number(result.usage?.inputTokens || estimatedInputTokens);
    const outputTokens = Number(result.usage?.outputTokens || 0);
    const estimatedCostUsd = calculateEstimatedCostUsd({
      inputTokens,
      outputTokens,
      providerConfig: result.providerConfig
    });

    // Store in exact & semantic cache when allowed
    if (exactEnabled && cacheKey && (mode === 'text' || mode === 'json')) {
      const payloadToCache = mode === 'text' ? result.text : result.data;
      await setExactCachedResponse({
        cacheKey,
        promptHash,
        normalizedPrompt: queryForSemanticCache || finalPrompt,
        feature: safeFeature,
        taskType: safeTaskType,
        provider: result.provider,
        model: result.model,
        promptVersion,
        language,
        institutionId: resolvedInstitutionId,
        accessScope: resolvedAccessScope,
        roleScope: resolvedRoleScope,
        subjectId: resolvedSubjectId,
        contextHash,
        embedding: semanticEnabled ? semanticVector : [],
        responseMode: mode,
        responsePayload: payloadToCache,
        inputTokens,
        outputTokens,
        ttlSeconds: gatewayCfg?.cache?.ttlSeconds || 3600
      });
    }

    await recordAIUsage({
      user,
      institutionId: resolvedInstitutionId,
      feature: safeFeature,
      provider: result.provider,
      model: result.model,
      inputTokens,
      outputTokens,
      tokenCountSource: result.usage?.tokenCountSource || 'estimated',
      durationMs,
      estimatedCostUsd,
      cacheStatus: exactEnabled ? 'MISS' : 'BYPASS',
      status: result.fallbackUsed ? 'FALLBACK' : 'SUCCESS',
      httpStatus: 200,
      fallbackUsed: result.fallbackUsed,
      attemptedProviders: result.attemptedProviders,
      metadata: {
        ...metadata,
        cachePolicyReason: cachePolicy.reason
      }
    });

    return {
      ...result,
      cacheStatus: exactEnabled ? 'MISS' : 'BYPASS',
      estimatedCostUsd
    };
  } catch (err) {
    const durationMs = Date.now() - started;
    const isRateLimited =
      err?.statusCode === 429 ||
      err?.category === 'RATE_LIMIT' ||
      err?.category === 'DAILY_QUOTA_EXHAUSTED' ||
      Number(err?.rateLimitedCount || 0) > 0;

    await recordAIUsage({
      user,
      institutionId: resolvedInstitutionId,
      feature: safeFeature,
      provider: err?.provider || gatewayCfg?.defaultProvider || 'gemini',
      model: modelOverride || systemAiCfg.textModel || 'unknown',
      durationMs,
      cacheStatus: exactEnabled ? 'MISS' : 'BYPASS',
      status: isRateLimited ? 'RATE_LIMITED' : 'ERROR',
      httpStatus: Number(err?.statusCode || 502),
      errorCode: err?.code || err?.category || 'AI_GATEWAY_ERROR',
      fallbackUsed: (err?.attemptedProviders?.length || 0) > 1,
      attemptedProviders: err?.attemptedProviders || [],
      metadata
    });

    if (mode === 'embedding' && !strict) {
      return { embeddings: null, data: null, model: modelOverride || systemAiCfg.embeddingModel, provider: 'none' };
    }
    throw err;
  }
}

export async function executeTextAI(params) {
  return executeAIRequest({ ...params, mode: 'text' });
}

export async function executeStructuredAI(params) {
  return executeAIRequest({ ...params, mode: 'json' });
}

export async function executeEmbeddings(params) {
  return executeAIRequest({ ...params, feature: 'EMBEDDING', mode: 'embedding' });
}

export async function executeTranscription(params) {
  return executeAIRequest({ ...params, feature: 'VIVA_TRANSCRIPTION', mode: 'transcription' });
}

export async function invalidateAICache(scope = {}) {
  return invalidateResponseCache(scope);
}

export async function getGatewayStatus() {
  const [config, providers] = await Promise.all([
    getGatewayConfig(),
    getProvidersHealthSnapshot()
  ]);
  return {
    defaultProvider: config.defaultProvider,
    fallbackEnabled: config.fallbackEnabled,
    providers,
    cache: config.cache,
    queue: getAIQueueStats(),
    redis: getRedisStatus(),
    budgets: config.budgets,
    featureFlags: config.featureFlags
  };
}
