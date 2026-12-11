import {
  executeCodeAgainstCases,
  getExecutionProviderStats,
  getExecutionProviderStatsAsync,
  resolveActiveProvider,
  checkJudge0Health,
  fetchJudge0Languages,
  clearJudge0Cache,
  normalizeExecutionOutput
} from '../services/executionService.js';
import { getInstalledRuntimes, normalizeOutput, EXECUTION_LIMITS } from '../workers/codeExecutionWorker.js';

export {
  getInstalledRuntimes,
  getExecutionProviderStats as getExecutionQueueStats,
  getExecutionProviderStatsAsync,
  resolveActiveProvider,
  checkJudge0Health,
  fetchJudge0Languages,
  clearJudge0Cache,
  normalizeExecutionOutput,
  normalizeOutput,
  EXECUTION_LIMITS
};

/**
 * Executes untrusted student code through the backend execution abstraction.
 * Uses Judge0 CE API (async submit + bounded polling + dynamic language discovery)
 * and never executes submitted code directly inside the Express server process.
 */
export async function runCodeAgainstCases({
  language,
  code,
  testCases,
  timeLimitMs = 1500,
  memoryLimitMb = 128,
  hideHiddenDetails = true,
  providerOverride = '',
  timeoutMs,
  pollIntervalMs
}) {
  return executeCodeAgainstCases({
    language,
    code,
    testCases: Array.isArray(testCases) ? testCases : [],
    timeLimitMs,
    memoryLimitMb,
    hideHiddenDetails,
    providerOverride,
    timeoutMs,
    pollIntervalMs
  });
}
