export class AIServiceUnavailableError extends Error {
  constructor(
    message = 'AI service is not configured. Set GEMINI_API_KEY on the server or enable AI in Admin settings.'
  ) {
    super(message);
    this.name = 'AIServiceUnavailableError';
    this.statusCode = 503;
    this.code = 'AI_SERVICE_UNAVAILABLE';
  }
}

export class AIRateLimitError extends Error {
  constructor(message = 'AI provider rate limit exceeded. Please retry shortly.') {
    super(message);
    this.name = 'AIRateLimitError';
    this.statusCode = 429;
    this.code = 'AI_RATE_LIMITED';
  }
}

export class AIValidationError extends Error {
  constructor(message = 'Invalid AI request payload or schema output.', details = null) {
    super(message);
    this.name = 'AIValidationError';
    this.statusCode = 400;
    this.code = 'AI_VALIDATION_ERROR';
    this.details = details;
  }
}

export class AIContextInsufficientError extends Error {
  constructor(
    message = 'Insufficient indexed academic study material available to ground this AI response.'
  ) {
    super(message);
    this.name = 'AIContextInsufficientError';
    this.statusCode = 404;
    this.code = 'INSUFFICIENT_ACADEMIC_CONTEXT';
  }
}

export class AIUpstreamError extends Error {
  constructor(message = 'AI model request failed. Please try again.', originalError = null) {
    super(message);
    this.name = 'AIUpstreamError';
    this.statusCode = 502;
    this.code = 'AI_UPSTREAM_ERROR';
    this.cause = originalError;
  }
}

function extractReadableMessage(rawMsg) {
  const str = String(rawMsg || 'AI request failed.').trim();
  if (str.startsWith('{') && str.endsWith('}')) {
    try {
      const parsed = JSON.parse(str);
      const inner = parsed?.error?.message || parsed?.message;
      if (inner && typeof inner === 'string') return inner.trim();
    } catch {
      // Keep original string if not valid JSON
    }
  }
  return str;
}

export function classifyGeminiError(err) {
  if (
    err instanceof AIServiceUnavailableError ||
    err instanceof AIRateLimitError ||
    err instanceof AIValidationError ||
    err instanceof AIContextInsufficientError ||
    err instanceof AIUpstreamError
  ) {
    return err;
  }

  const rawMsg = String(err?.message || 'AI request failed.');
  const msg = extractReadableMessage(rawMsg);
  const status = Number(err?.status || err?.statusCode || 0);

  if (status === 429 || /rate limit|quota|resource_exhausted/i.test(rawMsg)) {
    const rateErr = new AIRateLimitError('Gemini API quota or rate limit exceeded. Please retry shortly.');
    rateErr.retryable = true;
    return rateErr;
  }

  if (status === 401 || status === 403 || /api key|permission_denied|unauthenticated/i.test(rawMsg)) {
    return new AIServiceUnavailableError(
      'Gemini API authentication failed. Verify the server GEMINI_API_KEY configuration.'
    );
  }

  if (status === 503 || /unavailable|high demand|overloaded/i.test(rawMsg)) {
    const busyErr = new AIUpstreamError(
      'The AI model is temporarily experiencing high demand. Please retry in a few seconds.',
      err
    );
    busyErr.retryable = true;
    return busyErr;
  }

  if (rawMsg === 'AI_REQUEST_TIMEOUT' || /timeout|timed out|abort/i.test(rawMsg)) {
    return new AIUpstreamError('AI model request timed out. Please retry.', err);
  }

  return new AIUpstreamError(msg, err);
}
