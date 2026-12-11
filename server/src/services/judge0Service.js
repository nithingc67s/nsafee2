import crypto from 'node:crypto';
import { env } from '../config/env.js';

export const CANONICAL_LANGUAGES = ['javascript', 'java', 'python', 'c', 'cpp'];

export const JUDGE0_LIMITS = {
  MAX_SOURCE_BYTES: 64 * 1024,
  MAX_INPUT_BYTES: 32 * 1024,
  MAX_OUTPUT_BYTES: 64 * 1024,
  MAX_TEST_CASES: 25,
  MIN_CPU_TIME_SEC: 0.5,
  MAX_CPU_TIME_SEC: 15,
  MIN_MEMORY_KB: 32768,
  MAX_MEMORY_KB: 512000,
  MIN_TIMEOUT_MS: 2000,
  MAX_TIMEOUT_MS: 60000,
  LANGUAGE_CACHE_TTL_MS: 60 * 1000,
  FAILURE_CACHE_TTL_MS: 5 * 1000
};

const LANGUAGE_META_DEFAULTS = {
  javascript: {
    id: 'javascript',
    displayName: 'JavaScript (Node.js)',
    monacoLanguage: 'javascript',
    fileName: 'solution.js'
  },
  java: {
    id: 'java',
    displayName: 'Java',
    monacoLanguage: 'java',
    fileName: 'Main.java'
  },
  python: {
    id: 'python',
    displayName: 'Python 3',
    monacoLanguage: 'python',
    fileName: 'solution.py'
  },
  c: {
    id: 'c',
    displayName: 'C',
    monacoLanguage: 'c',
    fileName: 'main.c'
  },
  cpp: {
    id: 'cpp',
    displayName: 'C++',
    monacoLanguage: 'cpp',
    fileName: 'main.cpp'
  }
};

// In-memory short-lived cache for Judge0 language discovery & health checks
const discoveryCache = {
  baseUrl: '',
  fetchedAt: 0,
  healthy: false,
  languages: null,
  availableLanguages: [],
  rawLanguages: [],
  error: null,
  latencyMs: 0,
  version: null
};

export function clearJudge0Cache() {
  discoveryCache.baseUrl = '';
  discoveryCache.fetchedAt = 0;
  discoveryCache.healthy = false;
  discoveryCache.languages = null;
  discoveryCache.availableLanguages = [];
  discoveryCache.rawLanguages = [];
  discoveryCache.error = null;
  discoveryCache.latencyMs = 0;
  discoveryCache.version = null;
}

export function createJudge0Error(message, { statusCode = 503, code = 'EXECUTION_SERVICE_UNAVAILABLE', details = null } = {}) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.status = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

export function isValidJudge0Url(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function sanitizeJudge0Url(rawUrl) {
  if (!rawUrl) return '';
  try {
    const parsed = new URL(rawUrl);
    parsed.username = '';
    parsed.password = '';
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

/**
 * Reads live Judge0 CE configuration from environment variables.
 * Supports CODE_JUDGE_* (primary) and legacy JUDGE0_* aliases.
 * Never returns or exposes API keys to clients.
 */
export function getJudge0Config() {
  const isTest = process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);
  const rawUrl = (
    process.env.CODE_JUDGE_URL ||
    process.env.JUDGE0_API_URL ||
    (!isTest ? env.CODE_JUDGE_URL || 'http://localhost:2358' : '')
  )
    .trim()
    .replace(/\/+$/, '');

  const apiKey = (process.env.CODE_JUDGE_API_KEY || process.env.JUDGE0_API_KEY || env.CODE_JUDGE_API_KEY || '').trim();
  const apiHost = (process.env.CODE_JUDGE_API_HOST || process.env.JUDGE0_API_HOST || env.CODE_JUDGE_API_HOST || '').trim();

  const rawTimeout = Number(
    process.env.CODE_JUDGE_TIMEOUT || process.env.JUDGE0_TIMEOUT_MS || env.CODE_JUDGE_TIMEOUT || 10000
  );
  const timeoutMs = Number.isFinite(rawTimeout)
    ? Math.max(JUDGE0_LIMITS.MIN_TIMEOUT_MS, Math.min(JUDGE0_LIMITS.MAX_TIMEOUT_MS, rawTimeout))
    : 10000;

  const rawPollInterval = Number(process.env.CODE_JUDGE_POLL_INTERVAL_MS || env.CODE_JUDGE_POLL_INTERVAL_MS || 350);
  const pollIntervalMs = Number.isFinite(rawPollInterval) ? Math.max(25, Math.min(3000, rawPollInterval)) : 350;

  return {
    baseUrl: rawUrl,
    configured: isValidJudge0Url(rawUrl),
    apiKey,
    apiHost,
    timeoutMs,
    pollIntervalMs
  };
}

function buildHeaders(config, includeJsonContentType = true) {
  const headers = { Accept: 'application/json' };
  if (includeJsonContentType) {
    headers['Content-Type'] = 'application/json';
  }
  if (config.apiKey) {
    headers['X-Auth-Token'] = config.apiKey;
    headers['X-RapidAPI-Key'] = config.apiKey;
  }
  if (config.apiHost) {
    headers['X-RapidAPI-Host'] = config.apiHost;
  }
  return headers;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal
    });
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw createJudge0Error(`Judge0 request timed out after ${timeoutMs}ms.`, {
        statusCode: 504,
        code: 'EXECUTION_SERVICE_TIMEOUT'
      });
    }
    throw createJudge0Error(
      'Code execution engine (Judge0 CE) is unreachable. Ensure the Judge0 service/container is running.',
      {
        statusCode: 503,
        code: 'EXECUTION_SERVICE_UNAVAILABLE',
        details: err?.cause?.code || err?.code || err?.message || 'NETWORK_ERROR'
      }
    );
  } finally {
    clearTimeout(timer);
  }
}

function parseVersionTuple(name) {
  const match = String(name || '').match(/(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
  if (!match) return [0, 0, 0];
  return [Number(match[1] || 0), Number(match[2] || 0), Number(match[3] || 0)];
}

function compareVersionDesc(a, b) {
  const va = parseVersionTuple(a.name);
  const vb = parseVersionTuple(b.name);
  for (let i = 0; i < 3; i += 1) {
    if (vb[i] !== va[i]) return vb[i] - va[i];
  }
  return Number(b.id || 0) - Number(a.id || 0);
}

/**
 * Dynamically maps Judge0's GET /languages/ entries to NSAFEE's 5 canonical languages.
 * Picks the highest available version for each language without hardcoding Judge0 IDs.
 * Any language absent from Judge0's response is marked available: false.
 */
export function mapJudge0LanguagesToNsafee(rawList = []) {
  const entries = (Array.isArray(rawList) ? rawList : [])
    .filter((item) => item && Number.isInteger(Number(item.id)) && Number(item.id) > 0 && typeof item.name === 'string')
    .map((item) => ({ id: Number(item.id), name: item.name.trim() }));

  const matchers = {
    javascript: (name) => /^javascript\s*\(node\.?js/i.test(name) || (/node\.?js/i.test(name) && !/typescript/i.test(name)),
    java: (name) => /^java\s*\(/i.test(name) && !/^javascript/i.test(name),
    python: (name) => /^python\s*\(3\./i.test(name) || /^python\s*3/i.test(name),
    c: (name) => /^c\s*\((gcc|clang)/i.test(name),
    cpp: (name) => /^c\+\+\s*\((gcc|clang)/i.test(name)
  };

  // Fallback matcher for Python if a Judge0 instance labels Python 3 as "Python (PyPy 3...)" or generic "Python (...)"
  const pythonFallback = (name) => /^python\b/i.test(name) && !/^python\s*\(2\./i.test(name) && !/^python\s*2\b/i.test(name);

  const languages = {};
  const availableLanguages = [];

  for (const key of CANONICAL_LANGUAGES) {
    const meta = LANGUAGE_META_DEFAULTS[key];
    let matches = entries.filter((entry) => matchers[key](entry.name));
    if (key === 'python' && matches.length === 0) {
      matches = entries.filter((entry) => pythonFallback(entry.name));
    }

    matches.sort(compareVersionDesc);
    const chosen = matches[0] || null;

    if (chosen) {
      availableLanguages.push(key);
      languages[key] = {
        id: key,
        available: true,
        label: chosen.name,
        displayName: meta.displayName,
        monacoLanguage: meta.monacoLanguage,
        fileName: meta.fileName,
        judge0LanguageId: chosen.id,
        judge0Name: chosen.name
      };
    } else {
      languages[key] = {
        id: key,
        available: false,
        label: `${meta.displayName} (Unavailable)`,
        displayName: meta.displayName,
        monacoLanguage: meta.monacoLanguage,
        fileName: meta.fileName,
        judge0LanguageId: null,
        judge0Name: null
      };
    }
  }

  return { languages, availableLanguages };
}

function buildEmptyLanguagesMap() {
  const languages = {};
  for (const key of CANONICAL_LANGUAGES) {
    const meta = LANGUAGE_META_DEFAULTS[key];
    languages[key] = {
      id: key,
      available: false,
      label: `${meta.displayName} (Unavailable)`,
      displayName: meta.displayName,
      monacoLanguage: meta.monacoLanguage,
      fileName: meta.fileName,
      judge0LanguageId: null,
      judge0Name: null
    };
  }
  return languages;
}

/**
 * Fetches available languages dynamically from Judge0 CE (`GET /languages/`).
 * Never assumes availability until Judge0 responds successfully.
 */
export async function fetchJudge0Languages({ forceRefresh = false } = {}) {
  const config = getJudge0Config();
  if (!config.configured) {
    return {
      healthy: false,
      configured: false,
      status: 'UNCONFIGURED',
      provider: 'JUDGE0',
      languages: buildEmptyLanguagesMap(),
      availableLanguages: [],
      rawCount: 0,
      latencyMs: 0,
      version: null,
      error: 'CODE_JUDGE_URL is not configured with a valid http/https Judge0 CE endpoint.'
    };
  }

  const now = Date.now();
  const cacheTtl = discoveryCache.healthy ? JUDGE0_LIMITS.LANGUAGE_CACHE_TTL_MS : JUDGE0_LIMITS.FAILURE_CACHE_TTL_MS;
  if (
    !forceRefresh &&
    discoveryCache.baseUrl === config.baseUrl &&
    discoveryCache.fetchedAt > 0 &&
    now - discoveryCache.fetchedAt < cacheTtl &&
    discoveryCache.languages
  ) {
    return {
      healthy: discoveryCache.healthy,
      configured: true,
      status: discoveryCache.healthy ? 'ONLINE' : 'OFFLINE',
      provider: 'JUDGE0',
      languages: discoveryCache.languages,
      availableLanguages: [...discoveryCache.availableLanguages],
      rawCount: discoveryCache.rawLanguages.length,
      latencyMs: discoveryCache.latencyMs,
      version: discoveryCache.version,
      error: discoveryCache.error
    };
  }

  const startedAt = Date.now();
  const healthTimeout = Math.min(config.timeoutMs, 5000);
  const headers = buildHeaders(config, false);

  try {
    let response = await fetchWithTimeout(`${config.baseUrl}/languages/`, { method: 'GET', headers }, healthTimeout);
    if (response.status === 404) {
      response = await fetchWithTimeout(`${config.baseUrl}/languages`, { method: 'GET', headers }, healthTimeout);
    }

    if (response.status === 401 || response.status === 403) {
      throw createJudge0Error('Judge0 authentication failed. Check CODE_JUDGE_API_KEY configuration.', {
        statusCode: 502,
        code: 'EXECUTION_AUTH_ERROR'
      });
    }
    if (response.status === 429) {
      throw createJudge0Error('Judge0 API rate limit exceeded while fetching runtimes.', {
        statusCode: 429,
        code: 'EXECUTION_RATE_LIMITED'
      });
    }
    if (!response.ok) {
      const bodyText = await response.text().catch(() => '');
      throw createJudge0Error(`Judge0 /languages/ returned HTTP ${response.status}: ${bodyText.slice(0, 160)}`, {
        statusCode: 503,
        code: 'EXECUTION_SERVICE_UNAVAILABLE'
      });
    }

    const rawList = await response.json();
    if (!Array.isArray(rawList)) {
      throw createJudge0Error('Judge0 /languages/ returned an unexpected payload format.', {
        statusCode: 502,
        code: 'EXECUTION_INVALID_RESPONSE'
      });
    }

    const latencyMs = Date.now() - startedAt;
    const { languages, availableLanguages } = mapJudge0LanguagesToNsafee(rawList);

    // Optional lightweight /about probe for Judge0 version (best-effort, non-blocking failure)
    let version = null;
    try {
      const aboutRes = await fetchWithTimeout(
        `${config.baseUrl}/about`,
        { method: 'GET', headers },
        Math.min(2000, healthTimeout)
      );
      if (aboutRes.ok) {
        const aboutJson = await aboutRes.json().catch(() => null);
        if (aboutJson?.version) version = String(aboutJson.version);
      }
    } catch {
      // Optional metadata endpoint; ignore if unavailable
    }

    discoveryCache.baseUrl = config.baseUrl;
    discoveryCache.fetchedAt = Date.now();
    discoveryCache.healthy = true;
    discoveryCache.languages = languages;
    discoveryCache.availableLanguages = availableLanguages;
    discoveryCache.rawLanguages = rawList;
    discoveryCache.error = null;
    discoveryCache.latencyMs = latencyMs;
    discoveryCache.version = version;

    return {
      healthy: true,
      configured: true,
      status: 'ONLINE',
      provider: 'JUDGE0',
      languages,
      availableLanguages,
      rawCount: rawList.length,
      latencyMs,
      version,
      error: null
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const emptyLangs = buildEmptyLanguagesMap();
    const message = err?.message || 'Unable to reach Judge0 execution engine.';

    discoveryCache.baseUrl = config.baseUrl;
    discoveryCache.fetchedAt = Date.now();
    discoveryCache.healthy = false;
    discoveryCache.languages = emptyLangs;
    discoveryCache.availableLanguages = [];
    discoveryCache.rawLanguages = [];
    discoveryCache.error = message;
    discoveryCache.latencyMs = latencyMs;
    discoveryCache.version = null;

    return {
      healthy: false,
      configured: true,
      status: 'OFFLINE',
      provider: 'JUDGE0',
      languages: emptyLangs,
      availableLanguages: [],
      rawCount: 0,
      latencyMs,
      version: null,
      error: message
    };
  }
}

export async function checkJudge0Health({ forceRefresh = false } = {}) {
  const discovery = await fetchJudge0Languages({ forceRefresh });
  const config = getJudge0Config();
  return {
    healthy: discovery.healthy,
    configured: discovery.configured,
    status: discovery.status,
    endpoint: sanitizeJudge0Url(config.baseUrl),
    version: discovery.version,
    latencyMs: discovery.latencyMs,
    availableLanguageCount: discovery.availableLanguages.length,
    checkedAt: new Date().toISOString(),
    error: discovery.error
  };
}

export async function resolveJudge0Language(nsafeeLanguage, { forceRefresh = false } = {}) {
  const normalizedLang = String(nsafeeLanguage || '').trim().toLowerCase();
  if (!CANONICAL_LANGUAGES.includes(normalizedLang)) {
    throw createJudge0Error(`Unsupported programming language "${nsafeeLanguage}".`, {
      statusCode: 400,
      code: 'INVALID_LANGUAGE'
    });
  }

  let discovery = await fetchJudge0Languages({ forceRefresh });
  if (!discovery.healthy) {
    // One fresh retry if cache was stale/offline
    if (!forceRefresh) {
      discovery = await fetchJudge0Languages({ forceRefresh: true });
    }
    if (!discovery.healthy) {
      throw createJudge0Error(
        discovery.error || 'Code execution service (Judge0 CE) is currently unavailable. Please try again later.',
        {
          statusCode: 503,
          code: 'EXECUTION_SERVICE_UNAVAILABLE'
        }
      );
    }
  }

  const langEntry = discovery.languages?.[normalizedLang];
  if (!langEntry || !langEntry.available || !Number.isInteger(langEntry.judge0LanguageId)) {
    throw createJudge0Error(
      `Language "${normalizedLang}" is not available on the configured Judge0 CE instance.`,
      {
        statusCode: 400,
        code: 'LANGUAGE_NOT_AVAILABLE'
      }
    );
  }

  return langEntry;
}

/**
 * Normalizes stdout and expected output across platforms:
 * - Converts CRLF / CR line endings to LF
 * - Removes trailing horizontal whitespace per line
 * - Removes leading/trailing blank lines
 */
export function normalizeExecutionOutput(value) {
  return String(value ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .trim();
}

/**
 * Submits a single source code run to Judge0 CE asynchronously (`wait=false`).
 * Endpoint: POST /submissions?base64_encoded=false&wait=false
 */
export async function submitToJudge0({
  sourceCode,
  languageId,
  stdin = '',
  cpuTimeLimitSec = 2,
  memoryLimitKb = 131072,
  timeoutMs
}) {
  const config = getJudge0Config();
  if (!config.configured) {
    throw createJudge0Error('CODE_JUDGE_URL is not configured.', {
      statusCode: 503,
      code: 'EXECUTION_SERVICE_UNAVAILABLE'
    });
  }

  if (typeof sourceCode !== 'string' || !sourceCode.trim()) {
    throw createJudge0Error('Source code cannot be empty.', {
      statusCode: 400,
      code: 'EMPTY_CODE'
    });
  }
  if (!Number.isInteger(Number(languageId)) || Number(languageId) <= 0) {
    throw createJudge0Error(`Invalid Judge0 language_id: ${languageId}`, {
      statusCode: 400,
      code: 'INVALID_LANGUAGE_ID'
    });
  }

  const clampedCpu = Math.max(
    JUDGE0_LIMITS.MIN_CPU_TIME_SEC,
    Math.min(JUDGE0_LIMITS.MAX_CPU_TIME_SEC, Number(cpuTimeLimitSec) || 2)
  );
  const clampedMemory = Math.max(
    JUDGE0_LIMITS.MIN_MEMORY_KB,
    Math.min(JUDGE0_LIMITS.MAX_MEMORY_KB, Math.round(Number(memoryLimitKb) || 131072))
  );
  const reqTimeout = Math.min(timeoutMs || config.timeoutMs, JUDGE0_LIMITS.MAX_TIMEOUT_MS);

  const response = await fetchWithTimeout(
    `${config.baseUrl}/submissions?base64_encoded=false&wait=false`,
    {
      method: 'POST',
      headers: buildHeaders(config, true),
      body: JSON.stringify({
        source_code: sourceCode,
        language_id: Number(languageId),
        stdin: String(stdin ?? ''),
        cpu_time_limit: clampedCpu,
        wall_time_limit: Math.min(20, Number((clampedCpu * 2 + 2).toFixed(2))),
        memory_limit: clampedMemory
      })
    },
    reqTimeout
  );

  if (response.status === 429) {
    throw createJudge0Error('Code execution rate limit exceeded on Judge0. Please retry in a few seconds.', {
      statusCode: 429,
      code: 'EXECUTION_RATE_LIMITED'
    });
  }
  if (response.status === 401 || response.status === 403) {
    throw createJudge0Error('Judge0 rejected API credentials. Verify CODE_JUDGE_API_KEY.', {
      statusCode: 502,
      code: 'EXECUTION_AUTH_ERROR'
    });
  }
  if (response.status === 400 || response.status === 422) {
    const errText = await response.text().catch(() => '');
    throw createJudge0Error(`Judge0 rejected the submission payload: ${errText.slice(0, 220)}`, {
      statusCode: 400,
      code: 'INVALID_SUBMISSION'
    });
  }
  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw createJudge0Error(`Judge0 submission failed (HTTP ${response.status}): ${errText.slice(0, 200)}`, {
      statusCode: 503,
      code: 'EXECUTION_SERVICE_UNAVAILABLE'
    });
  }

  const payload = await response.json().catch(() => null);
  const token = payload?.token ? String(payload.token).trim() : '';
  if (!token) {
    throw createJudge0Error('Judge0 did not return a submission token.', {
      statusCode: 502,
      code: 'EXECUTION_TOKEN_ERROR'
    });
  }

  return { token };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Polls Judge0 CE (`GET /submissions/{token}?base64_encoded=false`) until terminal status.
 * Status 1 = In Queue, Status 2 = Processing. Enforces bounded maxWaitMs.
 */
export async function pollJudge0Submission(token, { maxWaitMs, pollIntervalMs } = {}) {
  const config = getJudge0Config();
  if (!config.configured) {
    throw createJudge0Error('CODE_JUDGE_URL is not configured.', {
      statusCode: 503,
      code: 'EXECUTION_SERVICE_UNAVAILABLE'
    });
  }
  if (!token || typeof token !== 'string') {
    throw createJudge0Error('Missing Judge0 submission token for polling.', {
      statusCode: 400,
      code: 'INVALID_SUBMISSION_TOKEN'
    });
  }

  const deadlineMs = Math.max(1000, Math.min(JUDGE0_LIMITS.MAX_TIMEOUT_MS, Number(maxWaitMs || config.timeoutMs)));
  const intervalMs = Math.max(25, Math.min(3000, Number(pollIntervalMs || config.pollIntervalMs)));
  const startedAt = Date.now();
  const headers = buildHeaders(config, false);
  const encodedToken = encodeURIComponent(token);

  let attempts = 0;
  while (true) {
    attempts += 1;
    const elapsed = Date.now() - startedAt;
    const remaining = deadlineMs - elapsed;
    if (remaining <= 0) {
      throw createJudge0Error(
        `Execution timed out while waiting for Judge0 result after ${deadlineMs}ms (token: ${token.slice(0, 8)}…).`,
        {
          statusCode: 504,
          code: 'EXECUTION_POLL_TIMEOUT'
        }
      );
    }

    const response = await fetchWithTimeout(
      `${config.baseUrl}/submissions/${encodedToken}?base64_encoded=false`,
      { method: 'GET', headers },
      Math.max(1000, remaining)
    );

    if (response.status === 429) {
      throw createJudge0Error('Judge0 polling rate limit exceeded. Please retry shortly.', {
        statusCode: 429,
        code: 'EXECUTION_RATE_LIMITED'
      });
    }
    if (response.status === 404) {
      throw createJudge0Error('Judge0 submission token not found or expired.', {
        statusCode: 502,
        code: 'EXECUTION_TOKEN_NOT_FOUND'
      });
    }
    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw createJudge0Error(`Judge0 polling failed (HTTP ${response.status}): ${errText.slice(0, 200)}`, {
        statusCode: 503,
        code: 'EXECUTION_SERVICE_UNAVAILABLE'
      });
    }

    const data = await response.json().catch(() => null);
    const statusId = Number(data?.status?.id || 0);
    if (!data || !Number.isFinite(statusId) || statusId <= 0) {
      throw createJudge0Error('Judge0 returned a malformed submission status payload.', {
        statusCode: 502,
        code: 'EXECUTION_INVALID_RESPONSE'
      });
    }

    // Status 1 = In Queue, Status 2 = Processing -> keep polling until terminal state
    if (statusId !== 1 && statusId !== 2) {
      return {
        ...data,
        token,
        pollAttempts: attempts
      };
    }

    const waitBeforeNext = Math.min(intervalMs, Math.max(0, deadlineMs - (Date.now() - startedAt)));
    if (waitBeforeNext <= 0) {
      throw createJudge0Error(
        `Execution timed out while waiting for Judge0 result after ${deadlineMs}ms (status: ${data?.status?.description || statusId}).`,
        {
          statusCode: 504,
          code: 'EXECUTION_POLL_TIMEOUT'
        }
      );
    }
    await sleep(waitBeforeNext);
  }
}

/**
 * Maps Judge0 status ID + metadata into NSAFEE canonical verdict names.
 */
export function mapJudge0StatusToVerdict(statusId, statusDescription = '', { memoryKb = 0, memoryLimitKb = 0, message = '', stderr = '' } = {}) {
  const id = Number(statusId || 0);
  const combinedText = `${statusDescription} ${message} ${stderr}`.toLowerCase();

  if (id === 3) return 'ACCEPTED';
  if (id === 4) return 'WRONG_ANSWER';
  if (id === 5) return 'TIME_LIMIT_EXCEEDED';
  if (id === 6) return 'COMPILATION_ERROR';

  if (
    /memory limit|out of memory|cannot allocate memory|bad_alloc|oom/i.test(combinedText) ||
    (id === 12 && memoryLimitKb > 0 && memoryKb >= memoryLimitKb * 0.98)
  ) {
    return 'MEMORY_LIMIT_EXCEEDED';
  }

  if (id >= 7 && id <= 14) return 'RUNTIME_ERROR';
  return 'RUNTIME_ERROR';
}

/**
 * Normalizes a single Judge0 execution response against a test case.
 */
export function normalizeJudge0CaseResult(rawResult, {
  caseIndex,
  input = '',
  expectedOutput = '',
  isHidden = false,
  weight = 1,
  memoryLimitKb = 131072,
  hideHiddenDetails = true
} = {}) {
  const statusId = Number(rawResult?.status?.id || 0);
  const statusDescription = String(rawResult?.status?.description || '');
  const stdout = normalizeExecutionOutput(rawResult?.stdout ?? '');
  const stderr = String(rawResult?.stderr ?? '').trim();
  const compileOutput = String(rawResult?.compile_output ?? '').trim();
  const message = String(rawResult?.message ?? '').trim();
  const executionTimeMs = Math.max(0, Math.round((Number(rawResult?.time || 0) || 0) * 1000));
  const memoryKb = Math.max(0, Math.round(Number(rawResult?.memory || 0) || 0));

  const rawVerdict = mapJudge0StatusToVerdict(statusId, statusDescription, {
    memoryKb,
    memoryLimitKb,
    message,
    stderr
  });

  const expectedNorm = normalizeExecutionOutput(expectedOutput);
  const isCustomInput = !isHidden && String(expectedOutput ?? '') === '';

  let caseVerdict = rawVerdict;
  let passed = false;

  if (
    rawVerdict === 'COMPILATION_ERROR' ||
    rawVerdict === 'TIME_LIMIT_EXCEEDED' ||
    rawVerdict === 'MEMORY_LIMIT_EXCEEDED' ||
    rawVerdict === 'RUNTIME_ERROR'
  ) {
    passed = false;
  } else if (isCustomInput) {
    passed = statusId === 3;
    caseVerdict = passed ? 'ACCEPTED' : rawVerdict;
  } else {
    passed = statusId === 3 && stdout === expectedNorm;
    caseVerdict = passed ? 'ACCEPTED' : 'WRONG_ANSWER';
  }

  const combinedError = [compileOutput, stderr, message]
    .filter(Boolean)
    .join('\n')
    .trim();

  const maskHidden = Boolean(hideHiddenDetails && isHidden);
  const safeError = maskHidden && !compileOutput
    ? (caseVerdict === 'TIME_LIMIT_EXCEEDED'
        ? 'Time Limit Exceeded'
        : caseVerdict === 'MEMORY_LIMIT_EXCEEDED'
          ? 'Memory Limit Exceeded'
          : caseVerdict === 'RUNTIME_ERROR'
            ? (statusDescription || 'Runtime Error on hidden test case')
            : '')
    : combinedError.slice(0, 1200);

  return {
    caseIndex,
    isHidden: Boolean(isHidden),
    weight: Number(weight) || 1,
    passed,
    verdict: caseVerdict,
    statusId,
    statusDescription,
    input: maskHidden ? '[Hidden Test Case]' : String(input ?? ''),
    expectedOutput: maskHidden ? '[Hidden]' : String(expectedOutput ?? ''),
    actualOutput: maskHidden ? (passed ? '[Passed]' : '[Hidden]') : stdout,
    error: safeError,
    compileOutput: compileOutput.slice(0, 1500),
    stderr: maskHidden ? '' : stderr.slice(0, 1200),
    executionTimeMs,
    memoryKb,
    token: rawResult?.token || ''
  };
}

/**
 * Evaluates code against multiple test cases using Judge0 CE API:
 * - Resolves language_id dynamically from Judge0 /languages/
 * - Submits each test case asynchronously (wait=false) and polls until complete
 * - Enforces CPU time & memory limits
 * - Normalizes output and compares against expected output
 * - Masks hidden test case inputs & expected outputs strictly
 */
export async function evaluateTestCasesWithJudge0({
  language,
  code,
  testCases = [],
  timeLimitMs = 1500,
  memoryLimitMb = 128,
  hideHiddenDetails = true,
  timeoutMs,
  pollIntervalMs
}) {
  const sourceCode = String(code ?? '');
  if (!sourceCode.trim()) {
    throw createJudge0Error('Source code cannot be empty.', {
      statusCode: 400,
      code: 'EMPTY_CODE'
    });
  }
  if (Buffer.byteLength(sourceCode, 'utf8') > JUDGE0_LIMITS.MAX_SOURCE_BYTES) {
    throw createJudge0Error(`Source code exceeds maximum allowed size (${JUDGE0_LIMITS.MAX_SOURCE_BYTES / 1024} KB).`, {
      statusCode: 400,
      code: 'CODE_TOO_LARGE'
    });
  }

  const safeCases = Array.isArray(testCases) ? testCases : [];
  if (safeCases.length === 0) {
    throw createJudge0Error('At least one test case is required for evaluation.', {
      statusCode: 400,
      code: 'NO_TEST_CASES'
    });
  }
  if (safeCases.length > JUDGE0_LIMITS.MAX_TEST_CASES) {
    throw createJudge0Error(`Test case count exceeds maximum (${JUDGE0_LIMITS.MAX_TEST_CASES}).`, {
      statusCode: 400,
      code: 'TOO_MANY_TEST_CASES'
    });
  }

  const langEntry = await resolveJudge0Language(language);
  const cpuTimeLimitSec = Math.max(
    JUDGE0_LIMITS.MIN_CPU_TIME_SEC,
    Math.min(JUDGE0_LIMITS.MAX_CPU_TIME_SEC, Number(timeLimitMs || 1500) / 1000)
  );
  const memoryLimitKb = Math.max(
    JUDGE0_LIMITS.MIN_MEMORY_KB,
    Math.min(JUDGE0_LIMITS.MAX_MEMORY_KB, Math.round(Number(memoryLimitMb || 128) * 1024))
  );

  const maxScore = safeCases.reduce((sum, tc) => sum + (Number(tc?.weight) || 1), 0);
  let passedCount = 0;
  let score = 0;
  let totalTimeMs = 0;
  let peakMemoryKb = 0;
  let primaryError = '';
  let sawCompileError = false;
  let sawTle = false;
  let sawMle = false;
  let sawRuntimeError = false;
  const testResults = [];

  for (let idx = 0; idx < safeCases.length; idx += 1) {
    const tc = safeCases[idx];
    const weight = Number(tc?.weight) || 1;
    const stdin = String(tc?.input ?? '').slice(0, JUDGE0_LIMITS.MAX_INPUT_BYTES);

    const { token } = await submitToJudge0({
      sourceCode,
      languageId: langEntry.judge0LanguageId,
      stdin,
      cpuTimeLimitSec,
      memoryLimitKb,
      timeoutMs
    });

    const rawResult = await pollJudge0Submission(token, {
      maxWaitMs: timeoutMs,
      pollIntervalMs
    });

    const caseResult = normalizeJudge0CaseResult(rawResult, {
      caseIndex: idx + 1,
      input: stdin,
      expectedOutput: tc?.expectedOutput ?? '',
      isHidden: Boolean(tc?.isHidden),
      weight,
      memoryLimitKb,
      hideHiddenDetails
    });

    totalTimeMs += caseResult.executionTimeMs;
    if (caseResult.memoryKb > peakMemoryKb) peakMemoryKb = caseResult.memoryKb;

    if (caseResult.passed) {
      passedCount += 1;
      score += weight;
    }

    if (caseResult.verdict === 'COMPILATION_ERROR') {
      sawCompileError = true;
      primaryError = primaryError || caseResult.compileOutput || caseResult.error || 'Compilation Error';
    } else if (caseResult.verdict === 'TIME_LIMIT_EXCEEDED') {
      sawTle = true;
      primaryError = primaryError || 'Time Limit Exceeded';
    } else if (caseResult.verdict === 'MEMORY_LIMIT_EXCEEDED') {
      sawMle = true;
      primaryError = primaryError || 'Memory Limit Exceeded';
    } else if (caseResult.verdict === 'RUNTIME_ERROR') {
      sawRuntimeError = true;
      primaryError = primaryError || caseResult.error || caseResult.statusDescription || 'Runtime Error';
    }

    testResults.push({
      caseIndex: caseResult.caseIndex,
      isHidden: caseResult.isHidden,
      weight: caseResult.weight,
      passed: caseResult.passed,
      input: caseResult.input,
      expectedOutput: caseResult.expectedOutput,
      actualOutput: caseResult.actualOutput,
      error: caseResult.error,
      executionTimeMs: caseResult.executionTimeMs,
      memoryKb: caseResult.memoryKb,
      statusDescription: caseResult.statusDescription
    });

    // Short-circuit remaining test cases on compilation error (identical compile failure across all cases)
    if (sawCompileError) break;
  }

  let verdict = 'WRONG_ANSWER';
  if (sawCompileError) verdict = 'COMPILATION_ERROR';
  else if (passedCount === safeCases.length && safeCases.length > 0) verdict = 'ACCEPTED';
  else if (sawTle) verdict = 'TIME_LIMIT_EXCEEDED';
  else if (sawMle) verdict = 'MEMORY_LIMIT_EXCEEDED';
  else if (sawRuntimeError) verdict = 'RUNTIME_ERROR';
  else if (passedCount > 0) verdict = 'PARTIAL_ACCEPTED';

  return {
    jobId: crypto.randomUUID(),
    provider: 'JUDGE0',
    lifecycleStatus: 'COMPLETED',
    verdict,
    language: langEntry.id,
    judge0LanguageId: langEntry.judge0LanguageId,
    judge0LanguageName: langEntry.judge0Name,
    passedCount,
    totalCount: safeCases.length,
    score: Number(score.toFixed(2)),
    maxScore: Number(maxScore.toFixed(2)),
    executionTimeMs: totalTimeMs,
    memoryKb: peakMemoryKb,
    errorOutput: primaryError.slice(0, 2000),
    testResults
  };
}
