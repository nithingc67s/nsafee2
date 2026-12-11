import { enqueueCodeExecution, getExecutionQueueStats as getWorkerQueueStats } from './codeExecutionQueue.js';
import { getInstalledRuntimes, normalizeOutput, EXECUTION_LIMITS } from '../workers/codeExecutionWorker.js';
import {
  CANONICAL_LANGUAGES,
  checkJudge0Health,
  clearJudge0Cache,
  evaluateTestCasesWithJudge0,
  fetchJudge0Languages,
  getJudge0Config,
  isValidJudge0Url,
  normalizeExecutionOutput,
  sanitizeJudge0Url
} from './judge0Service.js';

/**
 * Resolves the active code execution provider:
 * - Always uses JUDGE0 when CODE_JUDGE_URL / JUDGE0_API_URL is configured or CODE_EXECUTION_PROVIDER=judge0.
 * - Never executes student code directly on the NSAFEE backend host in development/production.
 * - Allows ISOLATED_WORKER only when explicitly requested (providerOverride='isolated_worker' /
 *   CODE_EXECUTION_PROVIDER=isolated_worker) or in local Vitest unit/integration tests that do not
 *   configure a Judge0 URL.
 */
export function resolveActiveProvider(providerOverride = '') {
  const override = String(providerOverride || '').trim().toLowerCase();
  if (override === 'judge0') return 'JUDGE0';
  if (override === 'isolated_worker') return 'ISOLATED_WORKER';

  const envMode = String(process.env.CODE_EXECUTION_PROVIDER || '').trim().toLowerCase();
  if (envMode === 'judge0') return 'JUDGE0';
  if (envMode === 'isolated_worker') return 'ISOLATED_WORKER';

  const explicitUrl = (process.env.CODE_JUDGE_URL || process.env.JUDGE0_API_URL || '').trim();
  if (isValidJudge0Url(explicitUrl)) {
    return 'JUDGE0';
  }

  const isTest = process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);
  if (isTest) {
    return 'ISOLATED_WORKER';
  }

  return 'JUDGE0';
}

/**
 * Synchronous snapshot of execution provider capabilities (preserves backwards compatibility
 * for synchronous unit-test callers; never exposes Judge0 API keys).
 */
export function getExecutionProviderStats(providerOverride = '') {
  const activeProvider = resolveActiveProvider(providerOverride);
  const workerStats = getWorkerQueueStats();
  const judge0Config = getJudge0Config();

  if (activeProvider === 'JUDGE0') {
    const languages = {};
    for (const lang of CANONICAL_LANGUAGES) {
      languages[lang] = {
        id: lang,
        available: false,
        label: lang,
        monacoLanguage: lang,
        judge0LanguageId: null
      };
    }
    return {
      ...workerStats,
      provider: 'JUDGE0',
      isolationMode: 'JUDGE0_CE_SANDBOX',
      judge0Configured: judge0Config.configured,
      externalJudgeConfigured: judge0Config.configured,
      endpoint: sanitizeJudge0Url(judge0Config.baseUrl),
      healthy: false,
      status: judge0Config.configured ? 'UNKNOWN' : 'UNCONFIGURED',
      languages,
      runtimes: languages,
      availableLanguages: [],
      limits: EXECUTION_LIMITS
    };
  }

  const installed = getInstalledRuntimes();
  const availableLanguages = Object.entries(installed.languages || {})
    .filter(([, meta]) => Boolean(meta?.available))
    .map(([lang]) => lang);

  return {
    ...workerStats,
    provider: 'ISOLATED_WORKER',
    healthy: availableLanguages.length > 0,
    status: availableLanguages.length > 0 ? 'ONLINE' : 'OFFLINE',
    judge0Configured: judge0Config.configured,
    runtimes: installed,
    languages: installed.languages || {},
    availableLanguages,
    limits: EXECUTION_LIMITS
  };
}

/**
 * Live async runtime discovery for API endpoints (`GET /api/coding/runtimes`).
 * Dynamically queries Judge0 CE `GET /languages/` and never shows a language as available
 * unless Judge0 actually provides it.
 */
export async function getExecutionProviderStatsAsync({ forceRefresh = false, providerOverride = '' } = {}) {
  const activeProvider = resolveActiveProvider(providerOverride);
  const workerStats = getWorkerQueueStats();
  const judge0Config = getJudge0Config();

  if (activeProvider === 'JUDGE0') {
    const discovery = await fetchJudge0Languages({ forceRefresh });
    return {
      ...workerStats,
      provider: 'JUDGE0',
      isolationMode: 'JUDGE0_CE_SANDBOX',
      judge0Configured: discovery.configured,
      externalJudgeConfigured: discovery.configured,
      endpoint: sanitizeJudge0Url(judge0Config.baseUrl),
      healthy: discovery.healthy,
      status: discovery.status,
      version: discovery.version,
      latencyMs: discovery.latencyMs,
      error: discovery.error,
      languages: discovery.languages,
      runtimes: discovery.languages,
      availableLanguages: discovery.availableLanguages,
      rawLanguageCount: discovery.rawCount,
      limits: EXECUTION_LIMITS
    };
  }

  return getExecutionProviderStats('isolated_worker');
}

/**
 * Unified backend execution abstraction:
 * - Executes strictly through Judge0 CE when JUDGE0 is active (zero silent host fallback).
 * - Masks hidden test case inputs and expected outputs before returning to callers.
 */
export async function executeCodeAgainstCases({
  language,
  code,
  testCases = [],
  timeLimitMs = 1500,
  memoryLimitMb = 128,
  hideHiddenDetails = true,
  providerOverride = '',
  timeoutMs,
  pollIntervalMs
}) {
  const safeCases = Array.isArray(testCases) ? testCases : [];
  if (Buffer.byteLength(String(code || ''), 'utf8') > EXECUTION_LIMITS.MAX_SOURCE_BYTES) {
    const err = new Error('Source code exceeds maximum allowed size (64 KB).');
    err.statusCode = 400;
    err.code = 'CODE_TOO_LARGE';
    throw err;
  }
  if (safeCases.length > EXECUTION_LIMITS.MAX_TEST_CASES) {
    const err = new Error(`Test case count exceeds maximum (${EXECUTION_LIMITS.MAX_TEST_CASES}).`);
    err.statusCode = 400;
    err.code = 'TOO_MANY_TEST_CASES';
    throw err;
  }

  const activeProvider = resolveActiveProvider(providerOverride);
  if (activeProvider === 'JUDGE0') {
    return evaluateTestCasesWithJudge0({
      language,
      code,
      testCases: safeCases,
      timeLimitMs,
      memoryLimitMb,
      hideHiddenDetails,
      timeoutMs,
      pollIntervalMs
    });
  }

  const workerResult = await enqueueCodeExecution({
    language,
    code,
    testCases: safeCases,
    timeLimitMs,
    memoryLimitMb
  });

  const sanitizedResults = (workerResult.testResults || []).map((tr) => {
    if (hideHiddenDetails && tr.isHidden) {
      return {
        ...tr,
        input: '[Hidden Test Case]',
        expectedOutput: '[Hidden]',
        actualOutput: tr.passed ? '[Passed]' : '[Hidden]'
      };
    }
    return tr;
  });

  return {
    ...workerResult,
    provider: 'ISOLATED_WORKER',
    testResults: sanitizedResults
  };
}

export {
  checkJudge0Health,
  fetchJudge0Languages,
  clearJudge0Cache,
  normalizeExecutionOutput,
  normalizeOutput,
  EXECUTION_LIMITS
};
