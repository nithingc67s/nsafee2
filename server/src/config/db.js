import mongoose from 'mongoose';
import { env } from './env.js';

let memoryServer = null;
let connectionMode = 'disconnected';

const VALID_MONGO_SCHEME = /^mongodb(\+srv)?:\/\/.+/i;

export function normalizeMongoUri(rawUri) {
  if (typeof rawUri !== 'string') return '';
  const cleaned = rawUri.trim().replace(/^["']|["']$/g, '').trim();
  if (!cleaned) return '';
  return VALID_MONGO_SCHEME.test(cleaned) ? cleaned : '';
}

export function isDatabaseConnected() {
  return mongoose.connection.readyState === 1;
}

export function getDatabaseStatus() {
  return {
    connected: isDatabaseConnected(),
    readyState: mongoose.connection.readyState,
    mode: connectionMode,
    host: mongoose.connection.host || null,
    name: mongoose.connection.name || null
  };
}

export async function connectDatabase({ allowEmbedded = !env.isProduction && !env.isTest, uriOverride = '' } = {}) {
  if (isDatabaseConnected()) {
    return getDatabaseStatus();
  }

  const rawUri = (uriOverride || process.env.MONGODB_URI || env.MONGODB_URI || '').trim();
  const targetUri = normalizeMongoUri(rawUri);

  if (rawUri && !targetUri) {
    console.warn(
      '[MongoDB] Ignoring invalid MONGODB_URI (expected scheme "mongodb://" or "mongodb+srv://").' +
        (allowEmbedded ? ' Falling back to embedded development MongoDB.' : '')
    );
  }

  if (targetUri) {
    try {
      await mongoose.connect(targetUri, {
        serverSelectionTimeoutMS: 8000,
        maxPoolSize: 15
      });
      connectionMode = 'mongodb';
      console.log(`[MongoDB] Connected (${connectionMode}): ${mongoose.connection.name} @ ${mongoose.connection.host}`);
      return getDatabaseStatus();
    } catch (err) {
      console.warn(`[MongoDB] External connection failed (${err.message}).`);
      if (!allowEmbedded) {
        connectionMode = 'disconnected';
        return getDatabaseStatus();
      }
      console.warn('[MongoDB] Falling back to embedded development MongoDB.');
    }
  }

  if (!allowEmbedded) {
    connectionMode = 'disconnected';
    console.warn('[MongoDB] MONGODB_URI not configured. Operational API endpoints will return 503 DB_UNAVAILABLE.');
    return getDatabaseStatus();
  }

  try {
    const { MongoMemoryServer } = await import('mongodb-memory-server');
    memoryServer = await MongoMemoryServer.create({
      instance: { dbName: 'nsafee_dev' }
    });
    const memUri = memoryServer.getUri();
    await mongoose.connect(memUri, { maxPoolSize: 10 });
    connectionMode = 'embedded-mongodb';
    console.log(`[MongoDB] Connected (${connectionMode}): ${mongoose.connection.name}`);
    return getDatabaseStatus();
  } catch (err) {
    connectionMode = 'disconnected';
    console.error('[MongoDB] Failed to start embedded MongoDB:', err.message);
    return getDatabaseStatus();
  }
}

export async function disconnectDatabase() {
  try {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
  } finally {
    if (memoryServer) {
      await memoryServer.stop();
      memoryServer = null;
    }
    connectionMode = 'disconnected';
  }
}
