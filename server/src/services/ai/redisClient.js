import Redis from 'ioredis';
import { env } from '../../config/env.js';

let redisInstance = null;
let redisStatus = 'NOT_CONFIGURED'; // NOT_CONFIGURED | CONNECTING | CONNECTED | DEGRADED
let lastError = '';
let forcedUnavailable = false;

export function setRedisForcedUnavailable(flag) {
  forcedUnavailable = Boolean(flag);
}

export function getRedisClient() {
  if (forcedUnavailable) return null;
  const url = (process.env.REDIS_URL || env.REDIS_URL || '').trim();
  if (!url) {
    redisStatus = 'NOT_CONFIGURED';
    return null;
  }

  if (redisInstance) {
    return redisInstance.status === 'ready' ? redisInstance : null;
  }

  try {
    redisStatus = 'CONNECTING';
    const client = new Redis(url, {
      maxRetriesPerRequest: 1,
      enableReadyCheck: true,
      lazyConnect: true,
      connectTimeout: 2500,
      retryStrategy: (times) => {
        if (times > 3) return null;
        return Math.min(times * 500, 2000);
      }
    });

    client.on('ready', () => {
      redisStatus = 'CONNECTED';
      lastError = '';
    });
    client.on('error', (err) => {
      redisStatus = 'DEGRADED';
      lastError = String(err?.message || 'Redis connection error').slice(0, 180);
    });
    client.on('close', () => {
      if (redisStatus === 'CONNECTED') {
        redisStatus = 'DEGRADED';
      }
    });

    redisInstance = client;
    client.connect().catch((err) => {
      redisStatus = 'DEGRADED';
      lastError = String(err?.message || 'Redis unavailable').slice(0, 180);
    });

    return client.status === 'ready' ? client : null;
  } catch (err) {
    redisStatus = 'DEGRADED';
    lastError = String(err?.message || 'Redis init failed').slice(0, 180);
    return null;
  }
}

export function getRedisStatus() {
  const configured = Boolean((process.env.REDIS_URL || env.REDIS_URL || '').trim());
  if (forcedUnavailable) {
    return {
      configured,
      connected: false,
      status: 'DEGRADED',
      fallbackMode: 'IN_MEMORY_AND_MONGODB',
      lastError: 'Temporarily unavailable (simulated or disconnected)'
    };
  }
  const connected = Boolean(redisInstance && redisInstance.status === 'ready');
  const status = !configured ? 'NOT_CONFIGURED' : connected ? 'CONNECTED' : redisStatus;
  return {
    configured,
    connected,
    status,
    fallbackMode: connected ? 'REDIS_PRIMARY' : 'IN_MEMORY_AND_MONGODB',
    lastError: connected ? '' : lastError
  };
}

export async function safeRedisGet(key) {
  const client = getRedisClient();
  if (!client) return null;
  try {
    return await client.get(key);
  } catch (err) {
    redisStatus = 'DEGRADED';
    lastError = String(err?.message || 'Redis GET failed').slice(0, 180);
    return null;
  }
}

export async function safeRedisSet(key, value, ttlSeconds = 3600) {
  const client = getRedisClient();
  if (!client) return false;
  try {
    await client.set(key, value, 'EX', Math.max(1, Math.round(ttlSeconds)));
    return true;
  } catch (err) {
    redisStatus = 'DEGRADED';
    lastError = String(err?.message || 'Redis SET failed').slice(0, 180);
    return false;
  }
}

export async function safeRedisDeleteByPrefix(prefix) {
  const client = getRedisClient();
  if (!client) return 0;
  try {
    let cursor = '0';
    let deleted = 0;
    do {
      const [nextCursor, keys] = await client.scan(cursor, 'MATCH', `${prefix}*`, 'COUNT', 100);
      cursor = nextCursor;
      if (keys.length > 0) {
        deleted += await client.del(...keys);
      }
    } while (cursor !== '0');
    return deleted;
  } catch {
    return 0;
  }
}

export async function closeRedisClient() {
  if (redisInstance) {
    try {
      await redisInstance.quit();
    } catch {
      redisInstance.disconnect();
    }
    redisInstance = null;
    redisStatus = 'NOT_CONFIGURED';
  }
}
