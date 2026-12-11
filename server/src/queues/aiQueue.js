import { Queue } from 'bullmq';
import { env } from '../config/env.js';
import { getRedisClient, getRedisStatus } from '../services/ai/redisClient.js';

export const AI_PRIORITIES = {
  HIGH: 1, // Interactive Live Viva / real-time student chat
  NORMAL: 5, // Standard RAG / Coding Coach
  LOW: 10 // Batch Question Paper / Bulk MCQ generation
};

let bullQueue = null;
let maxConcurrency = Math.max(1, Number(env.AI_MAX_CONCURRENT_REQUESTS || 8));
let activeCount = 0;
let peakQueueDepth = 0;
let totalProcessed = 0;
const pendingQueue = [];

function getBullQueueIfAvailable() {
  const redis = getRedisClient();
  if (!redis) return null;
  if (!bullQueue) {
    try {
      bullQueue = new Queue('nsafee-ai-gateway', {
        connection: redis.options
      });
    } catch {
      bullQueue = null;
    }
  }
  return bullQueue;
}

export function setQueueConcurrencyLimit(limit) {
  const parsed = Number(limit);
  if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 64) {
    maxConcurrency = Math.floor(parsed);
  }
}

function drainQueue() {
  while (activeCount < maxConcurrency && pendingQueue.length > 0) {
    // Pick highest priority (lowest numeric priority value), FIFO within same priority
    pendingQueue.sort((a, b) => a.priority - b.priority || a.enqueuedAt - b.enqueuedAt);
    const job = pendingQueue.shift();
    if (!job) break;

    activeCount += 1;
    Promise.resolve()
      .then(() => job.taskFn())
      .then((res) => {
        totalProcessed += 1;
        job.resolve(res);
      })
      .catch((err) => {
        totalProcessed += 1;
        job.reject(err);
      })
      .finally(() => {
        activeCount = Math.max(0, activeCount - 1);
        drainQueue();
      });
  }
}

/**
 * Schedules an AI task with priority-based concurrency control.
 * When BullMQ + Redis is connected, records lightweight job telemetry in BullMQ
 * while executing through the bounded priority worker pool.
 */
export function enqueueAITask(taskFn, { priority = AI_PRIORITIES.NORMAL, jobName = 'ai-task', metadata = {} } = {}) {
  const q = getBullQueueIfAvailable();
  if (q) {
    q.add(jobName, { ...metadata, enqueuedAt: Date.now() }, { priority, removeOnComplete: 50, removeOnFail: 50 }).catch(
      () => {}
    );
  }

  return new Promise((resolve, reject) => {
    pendingQueue.push({
      taskFn,
      priority: Number(priority || AI_PRIORITIES.NORMAL),
      enqueuedAt: Date.now(),
      resolve,
      reject
    });
    if (pendingQueue.length > peakQueueDepth) {
      peakQueueDepth = pendingQueue.length;
    }
    drainQueue();
  });
}

export function getAIQueueStats() {
  const redis = getRedisStatus();
  return {
    mode: redis.connected ? 'BULLMQ_REDIS' : 'IN_PROCESS_PRIORITY_QUEUE',
    redisStatus: redis.status,
    maxConcurrency,
    activeCount,
    waitingCount: pendingQueue.length,
    queueLength: activeCount + pendingQueue.length,
    peakQueueDepth,
    totalProcessed
  };
}

export async function closeAIQueue() {
  if (bullQueue) {
    try {
      await bullQueue.close();
    } catch {
      // ignore
    }
    bullQueue = null;
  }
}
