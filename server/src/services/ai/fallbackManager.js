import {
  AIServiceUnavailableError,
  AIUpstreamError
} from '../../modules/ai/utils/aiErrors.js';
import { checkAndConsumeProviderRateLimit } from '../../queues/aiRateLimiter.js';
import { recordProviderFailure, recordProviderSuccess } from './circuitBreaker.js';
import {
  classifyProviderError,
  ERROR_CATEGORIES,
  executeWithRetryAndTimeout
} from './retryManager.js';
import { normalizeProviderUsage } from './tokenManager.js';

function cleanAndParseJsonText(rawText) {
  const str = String(rawText || '').trim();
  if (!str) {
    throw new Error('Provider returned an empty JSON response.');
  }
  const stripped = str
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    return JSON.parse(stripped);
  } catch {
    // Attempt extracting the outermost JSON object or array if provider wrapped text around it
    const firstObj = stripped.indexOf('{');
    const lastObj = stripped.lastIndexOf('}');
    if (firstObj !== -1 && lastObj > firstObj) {
      return JSON.parse(stripped.slice(firstObj, lastObj + 1));
    }
    const firstArr = stripped.indexOf('[');
    const lastArr = stripped.lastIndexOf(']');
    if (firstArr !== -1 && lastArr > firstArr) {
      return JSON.parse(stripped.slice(firstArr, lastArr + 1));
    }
    throw new Error('Provider returned invalid JSON syntax.');
  }
}

async function invokeSingleCandidate({
  candidate,
  mode,
  systemInstruction,
  prompt,
  responseSchema,
  zodSchema,
  texts,
  audioBuffer,
  mimeType,
  maxOutputTokens,
  timeoutMs
}) {
  const { adapter, model, reasoningLevel, provider } = candidate;

  if (mode === 'text') {
    const out = await adapter.generateText({
      model,
      systemInstruction,
      prompt,
      maxOutputTokens,
      reasoningLevel,
      timeoutMs
    });
    const text = String(out?.text || '').trim();
    const usage = normalizeProviderUsage(out?.usage, `${systemInstruction}\n${prompt}`, text);
    return {
      text,
      data: text,
      usage,
      provider,
      model: out?.model || model
    };
  }

  if (mode === 'json') {
    const out = await adapter.generateJSON({
      model,
      systemInstruction,
      prompt,
      responseSchema,
      maxOutputTokens,
      reasoningLevel,
      timeoutMs
    });
    const rawText = String(out?.rawText || out?.text || '').trim();
    let parsedRaw;
    try {
      parsedRaw = cleanAndParseJsonText(rawText);
    } catch (parseErr) {
      const err = new AIUpstreamError(`${provider} returned malformed JSON output.`, parseErr);
      err.statusCode = 502;
      err.category = ERROR_CATEGORIES.SERVER_ERROR;
      err.retryable = true;
      err.fallbackEligible = true;
      err.provider = provider;
      throw err;
    }

    let validated = parsedRaw;
    if (zodSchema) {
      try {
        validated = zodSchema.parse(parsedRaw);
      } catch (zodErr) {
        const err = new AIUpstreamError(
          `${provider} response did not conform to required schema.`,
          zodErr
        );
        err.statusCode = 502;
        err.category = ERROR_CATEGORIES.SERVER_ERROR;
        err.retryable = true;
        err.fallbackEligible = true;
        err.provider = provider;
        throw err;
      }
    }

    const usage = normalizeProviderUsage(
      out?.usage,
      `${systemInstruction}\n${prompt}`,
      rawText || JSON.stringify(validated)
    );
    return {
      data: validated,
      text: rawText,
      usage,
      provider,
      model: out?.model || model
    };
  }

  if (mode === 'embedding') {
    const out = await adapter.embedTexts({
      model,
      texts,
      timeoutMs
    });
    const embeddings = Array.isArray(out?.embeddings) ? out.embeddings : [];
    if (embeddings.length !== texts.length) {
      const err = new AIUpstreamError(`${provider} returned incomplete embeddings.`);
      err.statusCode = 502;
      err.category = ERROR_CATEGORIES.SERVER_ERROR;
      err.retryable = true;
      err.fallbackEligible = true;
      err.provider = provider;
      throw err;
    }
    const usage = normalizeProviderUsage(out?.usage, texts.join('\n'), '');
    return {
      embeddings,
      data: embeddings,
      usage,
      provider,
      model: out?.model || model
    };
  }

  if (mode === 'transcription') {
    const out = await adapter.transcribeAudio({
      model,
      audioBuffer,
      mimeType,
      prompt,
      timeoutMs
    });
    const transcript = String(out?.transcript || '').trim();
    const usage = normalizeProviderUsage(out?.usage, prompt, transcript);
    return {
      transcript,
      data: transcript,
      usage,
      provider,
      model: out?.model || model
    };
  }

  throw new Error(`Unsupported AI gateway mode: ${mode}`);
}

/**
 * Executes an AI call across an ordered list of provider candidates with:
 * - Per-provider RPM / TPM / daily rate-limit enforcement
 * - Categorized retry with exponential backoff + jitter + Retry-After honoring
 * - Circuit breaker & daily quota lockout recording
 * - Automatic ordered fallback preserving identical Zod output contract
 */
export async function executeWithProviderFallback({
  candidates = [],
  skipped = [],
  mode = 'json',
  systemInstruction = '',
  prompt = '',
  responseSchema = null,
  zodSchema = null,
  texts = [],
  audioBuffer = null,
  mimeType = 'audio/webm',
  estimatedInputTokens = 0,
  maxOutputTokens = 4096,
  timeoutMs = 45000,
  maxRetries = 2,
  retryBaseDelayMs = 400,
  sleepFn = undefined
}) {
  if (!Array.isArray(candidates) || candidates.length === 0) {
    const reasons = skipped.map((s) => `${s.provider}:${s.reason}`).join(', ');
    const err = new AIServiceUnavailableError(
      reasons
        ? `No AI providers are currently available (${reasons}).`
        : 'No configured AI providers are currently available.'
    );
    err.statusCode = 503;
    err.attemptedProviders = [];
    throw err;
  }

  const attemptedProviders = [];
  const failureTrace = [];
  let lastError = null;
  let rateLimitedCount = 0;

  for (let idx = 0; idx < candidates.length; idx += 1) {
    const candidate = candidates[idx];
    const providerName = candidate.provider;
    attemptedProviders.push(providerName);

    // 1. Pre-flight provider RPM/TPM/daily rate limit check
    const rl = await checkAndConsumeProviderRateLimit({
      provider: providerName,
      estimatedTokens: Math.max(1, estimatedInputTokens),
      limits: candidate.providerConfig || {}
    });

    if (!rl.allowed) {
      rateLimitedCount += 1;
      recordProviderFailure(providerName, {
        errorCode: rl.reason,
        message: `${providerName} local limiter triggered: ${rl.reason}`,
        category: rl.category,
        retryAfterMs: rl.retryAfterMs || 0
      });
      const rlErr = classifyProviderError(
        {
          status: 429,
          message:
            rl.category === ERROR_CATEGORIES.DAILY_QUOTA_EXHAUSTED
              ? `${providerName} daily quota limit reached (${rl.reason}).`
              : `${providerName} rate limit reached (${rl.reason}).`,
          dailyQuotaExhausted: rl.category === ERROR_CATEGORIES.DAILY_QUOTA_EXHAUSTED,
          retryAfterMs: rl.retryAfterMs || 0
        },
        providerName
      );
      lastError = rlErr;
      failureTrace.push({
        provider: providerName,
        category: rlErr.category,
        statusCode: rlErr.statusCode,
        message: rlErr.message
      });
      continue;
    }

    // 2. Execute with retry + timeout against this candidate
    try {
      const result = await executeWithRetryAndTimeout(
        () =>
          invokeSingleCandidate({
            candidate,
            mode,
            systemInstruction,
            prompt,
            responseSchema,
            zodSchema,
            texts,
            audioBuffer,
            mimeType,
            maxOutputTokens,
            timeoutMs
          }),
        {
          providerName,
          timeoutMs,
          maxRetries,
          baseDelayMs: retryBaseDelayMs,
          ...(sleepFn ? { sleepFn } : {})
        }
      );

      recordProviderSuccess(providerName);
      return {
        ...result,
        providerConfig: candidate.providerConfig || {},
        fallbackUsed: idx > 0,
        attemptedProviders,
        failureTrace,
        rateLimitedCount
      };
    } catch (rawErr) {
      const err = classifyProviderError(rawErr, providerName);
      lastError = err;

      if (
        err.category === ERROR_CATEGORIES.RATE_LIMIT ||
        err.category === ERROR_CATEGORIES.DAILY_QUOTA_EXHAUSTED ||
        err.statusCode === 429
      ) {
        rateLimitedCount += 1;
      }

      recordProviderFailure(providerName, {
        errorCode: err.code || err.category || 'PROVIDER_ERROR',
        message: err.message,
        category: err.category,
        retryAfterMs: err.retryAfterMs || 0
      });

      failureTrace.push({
        provider: providerName,
        category: err.category,
        statusCode: err.statusCode,
        message: err.message
      });

      // Do not fallback on caller-side 400 validation errors
      if (err.fallbackEligible === false) {
        err.attemptedProviders = attemptedProviders;
        err.failureTrace = failureTrace;
        err.rateLimitedCount = rateLimitedCount;
        throw err;
      }
    }
  }

  // All providers failed
  const finalErr =
    lastError ||
    new AIServiceUnavailableError('All configured AI providers failed to complete the request.');
  finalErr.attemptedProviders = attemptedProviders;
  finalErr.failureTrace = failureTrace;
  finalErr.rateLimitedCount = rateLimitedCount;
  if (candidates.length > 1 && finalErr.statusCode !== 400) {
    finalErr.message = `All AI providers unavailable (${failureTrace
      .map((f) => `${f.provider}: ${f.category}`)
      .join('; ')}). Please retry shortly.`;
    if (!finalErr.statusCode || finalErr.statusCode === 401 || finalErr.statusCode === 403) {
      finalErr.statusCode = 503;
    }
  }
  throw finalErr;
}
