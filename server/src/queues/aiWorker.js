import { Worker } from 'bullmq';
import { getRedisClient } from '../services/ai/redisClient.js';

let workerInstance = null;

/**
 * Optional BullMQ background worker for asynchronous AI telemetry/batch jobs
 * when Redis is configured and reachable.
 */
export function startAIWorker({ concurrency = 4, processor = null } = {}) {
  if (workerInstance) return workerInstance;
  const redis = getRedisClient();
  if (!redis) return null;

  try {
    workerInstance = new Worker(
      'nsafee-ai-gateway',
      async (job) => {
        if (typeof processor === 'function') {
          return processor(job);
        }
        return { acknowledged: true, jobId: job.id, name: job.name };
      },
      {
        connection: redis.options,
        concurrency: Math.max(1, Number(concurrency || 4))
      }
    );
    workerInstance.on('error', () => {
      // Non-fatal; gateway gracefully operates with in-process priority pool
    });
    return workerInstance;
  } catch {
    workerInstance = null;
    return null;
  }
}

export async function stopAIWorker() {
  if (workerInstance) {
    try {
      await workerInstance.close();
    } catch {
      // ignore
    }
    workerInstance = null;
  }
}

export function getAIWorkerStatus() {
  return {
    running: Boolean(workerInstance)
  };
}
