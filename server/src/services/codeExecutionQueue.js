import crypto from 'node:crypto';
import { executeSubmissionIsolated, getInstalledRuntimes, EXECUTION_LIMITS } from '../workers/codeExecutionWorker.js';

const MAX_CONCURRENT_JOBS = 2;
const MAX_QUEUE_DEPTH = 30;
const JOB_HISTORY_LIMIT = 100;

let activeWorkers = 0;
const pendingQueue = [];
const jobStates = new Map();

function pruneJobHistory() {
  if (jobStates.size <= JOB_HISTORY_LIMIT) return;
  const oldestKeys = [...jobStates.keys()].slice(0, jobStates.size - JOB_HISTORY_LIMIT);
  for (const key of oldestKeys) {
    jobStates.delete(key);
  }
}

async function pumpQueue() {
  while (activeWorkers < MAX_CONCURRENT_JOBS && pendingQueue.length > 0) {
    const item = pendingQueue.shift();
    activeWorkers += 1;
    const state = jobStates.get(item.jobId);
    if (state) {
      state.status = 'PROCESSING';
      state.startedAt = new Date().toISOString();
    }

    executeSubmissionIsolated(item.payload)
      .then((result) => {
        if (state) {
          state.status = 'COMPLETED';
          state.completedAt = new Date().toISOString();
          state.verdict = result.verdict;
        }
        item.resolve({ ...result, jobId: item.jobId, lifecycleStatus: 'COMPLETED' });
      })
      .catch((err) => {
        if (state) {
          state.status = 'FAILED';
          state.completedAt = new Date().toISOString();
          state.error = err?.message || 'Execution worker failure.';
        }
        item.resolve({
          jobId: item.jobId,
          lifecycleStatus: 'FAILED',
          verdict: 'RUNTIME_ERROR',
          passedCount: 0,
          totalCount: item.payload.testCases?.length || 0,
          score: 0,
          maxScore: (item.payload.testCases || []).reduce((s, tc) => s + (Number(tc.weight) || 1), 0),
          executionTimeMs: 0,
          memoryKb: 0,
          errorOutput: err?.message || 'Isolated worker encountered an internal error.',
          testResults: []
        });
      })
      .finally(() => {
        activeWorkers -= 1;
        pruneJobHistory();
        pumpQueue();
      });
  }
}

export function enqueueCodeExecution(payload) {
  if (pendingQueue.length >= MAX_QUEUE_DEPTH) {
    const err = new Error('Code execution queue is temporarily at capacity. Please retry shortly.');
    err.status = 503;
    err.code = 'QUEUE_OVERLOADED';
    return Promise.reject(err);
  }

  const jobId = crypto.randomBytes(8).toString('hex');
  jobStates.set(jobId, {
    jobId,
    status: 'QUEUED',
    language: payload.language,
    queuedAt: new Date().toISOString(),
    startedAt: null,
    completedAt: null
  });

  return new Promise((resolve) => {
    pendingQueue.push({ jobId, payload, resolve });
    pumpQueue();
  });
}

export function getExecutionQueueStats() {
  const runtimes = getInstalledRuntimes();
  return {
    activeWorkers,
    queuedJobs: pendingQueue.length,
    maxConcurrentJobs: MAX_CONCURRENT_JOBS,
    maxQueueDepth: MAX_QUEUE_DEPTH,
    limits: EXECUTION_LIMITS,
    isolationMode: runtimes.isolationMode,
    externalJudgeConfigured: runtimes.externalJudgeConfigured,
    osResourceLimitsAvailable: runtimes.osResourceLimitsAvailable,
    languages: runtimes.languages
  };
}

export function getJobStatus(jobId) {
  return jobStates.get(jobId) || null;
}
