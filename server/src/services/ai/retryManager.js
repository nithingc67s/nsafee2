import {
  AIRateLimitError,
  AIServiceUnavailableError,
  AIUpstreamError,
  AIValidationError
} from '../../modules/ai/utils/aiErrors.js';
import { redactSecrets } from './promptOptimizer.js';

export const ERROR_CATEGORIES = {
  RATE_LIMIT: 'RATE_LIMIT',
  DAILY_QUOTA_EXHAUSTED: 'DAILY_QUOTA_EXHAUSTED',
  AUTH_ERROR: 'AUTH_ERROR',
  INVALID_REQUEST: 'INVALID_REQUEST',
  SERVER_ERROR: 'SERVER_ERROR',
  TIMEOUT: 'TIMEOUT',
  UNAVAILABLE: 'UNAVAILABLE'
};

export function parseRetryAfterMs(headersOrErr) {
  const raw =
    headersOrErr?.retryAfter ??
    headersOrErr?.headers?.get?.('retry-after') ??
    headersOrErr?.headers?.['retry-after'] ??
    headersOrErr?.response?.headers?.['retry-after'] ??
    null;

  if (raw === null || raw === undefined || raw === '') return 0;
  const asNum = Number(raw);
  if (Number.isFinite(asNum) && asNum > 0) {
    return Math.min(asNum * 1000, 300_000);
  }
  const asDate = Date.parse(String(raw));
  if (!Number.isNaN(asDate)) {
    return Math.max(0, Math.min(asDate - Date.now(), 300_000));
  }
  return 0;
}

export function classifyProviderError(rawErr, providerName = 'gemini') {
  const status = Number(rawErr?.status || rawErr?.statusCode || rawErr?.response?.status || 0);
  const rawMsg = redactSecrets(String(rawErr?.message || 'AI provider request failed.'));
  const retryAfterMs = Number(rawErr?.retryAfterMs || parseRetryAfterMs(rawErr) || 0);

  if (rawErr?.category && Object.values(ERROR_CATEGORIES).includes(rawErr.category)) {
    return rawErr;
  }

  // Timeout
  if (
    rawMsg === 'AI_REQUEST_TIMEOUT' ||
    rawErr?.name === 'AbortError' ||
    /timeout|timed out|etimedout/i.test(rawMsg)
  ) {
    const err = new AIUpstreamError(`${providerName} request timed out. Please retry.`, rawErr);
    err.statusCode = 504;
    err.category = ERROR_CATEGORIES.TIMEOUT;
    err.retryable = true;
    err.fallbackEligible = true;
    err.provider = providerName;
    return err;
  }

  // 429: Distinguish daily quota exhaustion vs transient RPM/TPM rate limit
  if (status === 429 || /rate limit|too many requests|resource_exhausted|quota/i.test(rawMsg)) {
    const isDailyExhausted =
      /daily|per day|rpd|tpd|quota exceeded|billing|exhausted for today/i.test(rawMsg) ||
      Boolean(rawErr?.dailyQuotaExhausted);

    const err = new AIRateLimitError(
      isDailyExhausted
        ? `${providerName} daily quota has been exhausted.`
        : `${providerName} rate limit reached. Retrying or switching provider.`
    );
    err.statusCode = 429;
    err.category = isDailyExhausted
      ? ERROR_CATEGORIES.DAILY_QUOTA_EXHAUSTED
      : ERROR_CATEGORIES.RATE_LIMIT;
    err.retryable = !isDailyExhausted;
    err.fallbackEligible = true;
    err.retryAfterMs = retryAfterMs;
    err.provider = providerName;
    return err;
  }

  // 401 / 403: Authentication or permission problems (DO NOT RETRY)
  if (
    status === 401 ||
    status === 403 ||
    /api key|unauthorized|permission_denied|unauthenticated|forbidden|invalid_api_key/i.test(rawMsg)
  ) {
    const err = new AIServiceUnavailableError(
      `${providerName} authentication or permission failed. Verify server credentials.`
    );
    err.statusCode = status === 401 ? 401 : 403;
    err.category = ERROR_CATEGORIES.AUTH_ERROR;
    err.retryable = false;
    err.fallbackEligible = true;
    err.provider = providerName;
    return err;
  }

  // 400 / 404: Invalid request, unsupported model, or schema mismatch (DO NOT RETRY blindly)
  if (
    status === 400 ||
    status === 404 ||
    rawErr instanceof AIValidationError ||
    rawErr?.code === 'AI_VALIDATION_ERROR' ||
    /model .* not found|is not supported for generatecontent/i.test(rawMsg)
  ) {
    const err = new AIValidationError(rawMsg || `Invalid request or unsupported model on ${providerName}.`);
    err.statusCode = status === 404 ? 404 : 400;
    err.category = ERROR_CATEGORIES.INVALID_REQUEST;
    err.retryable = false;
    err.fallbackEligible = status === 404;
    err.provider = providerName;
    return err;
  }

  // 500 / 502 / 503 / 504 or network connection refused
  if (
    [500, 502, 503, 504].includes(status) ||
    /econnrefused|enotfound|fetch failed|unavailable|overloaded|bad gateway|service unavailable/i.test(rawMsg)
  ) {
    const err = new AIUpstreamError(`${providerName} is temporarily unavailable.`, rawErr);
    err.statusCode = status || 503;
    err.category = ERROR_CATEGORIES.SERVER_ERROR;
    err.retryable = true;
    err.fallbackEligible = true;
    err.retryAfterMs = retryAfterMs;
    err.provider = providerName;
    return err;
  }

  const err = new AIUpstreamError(rawMsg || `${providerName} upstream failure.`, rawErr);
  err.statusCode = status || 502;
  err.category = ERROR_CATEGORIES.UNAVAILABLE;
  err.retryable = false;
  err.fallbackEligible = true;
  err.provider = providerName;
  return err;
}

export function computeBackoffDelayMs(attempt, { baseDelayMs = 400, maxDelayMs = 8000, retryAfterMs = 0 } = {}) {
  if (retryAfterMs > 0) {
    return Math.min(retryAfterMs, maxDelayMs);
  }
  const exp = baseDelayMs * 2 ** Math.max(0, attempt);
  const jitter = Math.floor(Math.random() * Math.min(250, exp * 0.3));
  return Math.min(exp + jitter, maxDelayMs);
}

export async function executeWithRetryAndTimeout(
  taskFn,
  {
    providerName = 'gemini',
    timeoutMs = 45000,
    maxRetries = 2,
    baseDelayMs = 400,
    sleepFn = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  } = {}
) {
  let lastError = null;
  const totalAttempts = Math.max(1, Number(maxRetries ?? 2) + 1);

  for (let attempt = 0; attempt < totalAttempts; attempt += 1) {
    let timer = null;
    try {
      const result = await Promise.race([
        taskFn({ attempt }),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('AI_REQUEST_TIMEOUT')), timeoutMs);
        })
      ]);
      if (timer) clearTimeout(timer);
      return result;
    } catch (rawErr) {
      if (timer) clearTimeout(timer);
      const classified = classifyProviderError(rawErr, providerName);
      lastError = classified;

      // Never retry permanent errors, daily quota exhaustion, auth errors, or invalid requests
      if (!classified.retryable || attempt >= totalAttempts - 1) {
        throw classified;
      }

      const delay = computeBackoffDelayMs(attempt, {
        baseDelayMs,
        retryAfterMs: classified.retryAfterMs
      });
      await sleepFn(delay);
    }
  }

  throw lastError;
}
