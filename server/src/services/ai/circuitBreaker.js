const DEFAULT_FAILURE_THRESHOLD = 3;
const DEFAULT_OPEN_DURATION_MS = 60_000;

const states = new Map();

function ensureState(providerName) {
  const key = String(providerName || '').toLowerCase();
  if (!states.has(key)) {
    states.set(key, {
      provider: key,
      status: 'CLOSED', // CLOSED | OPEN | HALF_OPEN
      consecutiveFailures: 0,
      totalFailures: 0,
      totalSuccesses: 0,
      lastFailureAt: null,
      lastSuccessAt: null,
      lastErrorCode: '',
      lastErrorMessage: '',
      openedAt: null,
      nextRetryAt: null,
      dailyQuotaExhaustedUntil: null,
      rateLimitedUntil: null
    });
  }
  return states.get(key);
}

function getNextUtcMidnightMs(now = Date.now()) {
  const d = new Date(now);
  d.setUTCHours(24, 0, 0, 0);
  return d.getTime();
}

export function canAttemptProvider(providerName, now = Date.now()) {
  const st = ensureState(providerName);

  if (st.dailyQuotaExhaustedUntil && now < st.dailyQuotaExhaustedUntil) {
    return {
      allowed: false,
      reason: 'DAILY_QUOTA_EXHAUSTED',
      retryAt: new Date(st.dailyQuotaExhaustedUntil).toISOString()
    };
  }
  if (st.dailyQuotaExhaustedUntil && now >= st.dailyQuotaExhaustedUntil) {
    st.dailyQuotaExhaustedUntil = null;
  }

  if (st.rateLimitedUntil && now < st.rateLimitedUntil) {
    return {
      allowed: false,
      reason: 'RATE_LIMITED_COOLDOWN',
      retryAt: new Date(st.rateLimitedUntil).toISOString()
    };
  }
  if (st.rateLimitedUntil && now >= st.rateLimitedUntil) {
    st.rateLimitedUntil = null;
  }

  if (st.status === 'OPEN') {
    if (st.nextRetryAt && now >= st.nextRetryAt) {
      st.status = 'HALF_OPEN';
      return { allowed: true, reason: 'HALF_OPEN_PROBE' };
    }
    return {
      allowed: false,
      reason: 'CIRCUIT_OPEN',
      retryAt: st.nextRetryAt ? new Date(st.nextRetryAt).toISOString() : null
    };
  }

  return { allowed: true, reason: 'HEALTHY' };
}

export function recordProviderSuccess(providerName) {
  const st = ensureState(providerName);
  st.status = 'CLOSED';
  st.consecutiveFailures = 0;
  st.totalSuccesses += 1;
  st.lastSuccessAt = new Date().toISOString();
  st.lastErrorCode = '';
  st.lastErrorMessage = '';
  st.openedAt = null;
  st.nextRetryAt = null;
  st.dailyQuotaExhaustedUntil = null;
  st.rateLimitedUntil = null;
  return { ...st };
}

export function recordProviderFailure(
  providerName,
  {
    errorCode = 'PROVIDER_ERROR',
    message = '',
    category = 'SERVER_ERROR',
    retryAfterMs = 0,
    failureThreshold = DEFAULT_FAILURE_THRESHOLD,
    openDurationMs = DEFAULT_OPEN_DURATION_MS
  } = {}
) {
  const st = ensureState(providerName);
  const now = Date.now();
  st.totalFailures += 1;
  st.lastFailureAt = new Date(now).toISOString();
  st.lastErrorCode = String(errorCode || 'PROVIDER_ERROR');
  st.lastErrorMessage = String(message || '').slice(0, 220);

  // Invalid request (400) is a caller error, not provider unavailability
  if (category === 'INVALID_REQUEST') {
    return { ...st };
  }

  if (category === 'DAILY_QUOTA_EXHAUSTED') {
    st.dailyQuotaExhaustedUntil = retryAfterMs > 0 ? now + retryAfterMs : getNextUtcMidnightMs(now);
    st.status = 'OPEN';
    st.openedAt = new Date(now).toISOString();
    st.nextRetryAt = st.dailyQuotaExhaustedUntil;
    return { ...st };
  }

  if (category === 'RATE_LIMIT') {
    const cooldown = retryAfterMs > 0 ? Math.min(retryAfterMs, 120_000) : 15_000;
    st.rateLimitedUntil = now + cooldown;
    st.consecutiveFailures += 1;
    if (st.consecutiveFailures >= failureThreshold) {
      st.status = 'OPEN';
      st.openedAt = new Date(now).toISOString();
      st.nextRetryAt = now + Math.max(openDurationMs, cooldown);
    }
    return { ...st };
  }

  if (category === 'AUTH_ERROR') {
    st.status = 'OPEN';
    st.openedAt = new Date(now).toISOString();
    st.nextRetryAt = now + Math.max(openDurationMs * 5, 300_000);
    st.consecutiveFailures = failureThreshold;
    return { ...st };
  }

  st.consecutiveFailures += 1;
  if (st.consecutiveFailures >= failureThreshold || st.status === 'HALF_OPEN') {
    st.status = 'OPEN';
    st.openedAt = new Date(now).toISOString();
    st.nextRetryAt = now + openDurationMs;
  }
  return { ...st };
}

export function resetProviderCircuit(providerName) {
  if (!providerName || providerName === 'all') {
    states.clear();
    return { reset: 'all' };
  }
  const key = String(providerName).toLowerCase();
  states.delete(key);
  return ensureState(key);
}

export function getProviderCircuitSnapshot(providerName) {
  const st = ensureState(providerName);
  const check = canAttemptProvider(providerName);
  return {
    ...st,
    available: check.allowed,
    availabilityReason: check.reason,
    nextRetryAtIso: st.nextRetryAt ? new Date(st.nextRetryAt).toISOString() : null,
    dailyQuotaExhaustedUntilIso: st.dailyQuotaExhaustedUntil
      ? new Date(st.dailyQuotaExhaustedUntil).toISOString()
      : null
  };
}

export function getAllCircuitSnapshots(providerNames = ['gemini', 'groq', 'ollama']) {
  const out = {};
  for (const name of providerNames) {
    out[name] = getProviderCircuitSnapshot(name);
  }
  return out;
}
