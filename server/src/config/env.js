import 'dotenv/config';
import crypto from 'node:crypto';

const NODE_ENV = process.env.NODE_ENV || 'development';
const isProduction = NODE_ENV === 'production';
const isTest = NODE_ENV === 'test' || Boolean(process.env.VITEST);

function parseOrigins(raw) {
  if (!raw) {
    return ['http://localhost:3000', 'http://127.0.0.1:3000', 'http://127.0.0.1:3101'];
  }
  return raw
    .split(',')
    .map((o) => o.trim())
    .filter((o) => o && o !== '*');
}

function resolveSecret(envKey) {
  const val = process.env[envKey];
  if (val && val.length >= 16) return val;
  if (isProduction) {
    console.warn(`[Config] ${envKey} is missing or weak in production; generating ephemeral runtime key.`);
  }
  return crypto.randomBytes(32).toString('hex');
}

export const env = {
  NODE_ENV,
  isProduction,
  isTest,
  MONGODB_URI: (process.env.MONGODB_URI || '').trim(),
  JWT_ACCESS_SECRET: resolveSecret('JWT_ACCESS_SECRET', 'nsafee-dev-access-secret'),
  JWT_REFRESH_SECRET: resolveSecret('JWT_REFRESH_SECRET', 'nsafee-dev-refresh-secret'),
  JWT_MEDIA_SECRET: resolveSecret('JWT_MEDIA_SECRET', 'nsafee-dev-media-secret'),
  JWT_ACCESS_EXPIRES_IN: process.env.JWT_ACCESS_EXPIRES_IN || '15m',
  JWT_REFRESH_EXPIRES_IN: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
  CORS_ORIGINS: parseOrigins(process.env.CORS_ORIGINS),
  GEMINI_API_KEY: (process.env.GEMINI_API_KEY || '').trim(),
  GEMINI_MODEL: (process.env.GEMINI_MODEL || process.env.AI_TEXT_MODEL || 'gemini-4-hydrogen').trim(),
  GEMINI_EMBEDDING_MODEL: (process.env.GEMINI_EMBEDDING_MODEL || process.env.AI_EMBEDDING_MODEL || 'gemini-embedding-2').trim(),
  GEMINI_TRANSCRIBE_MODEL: (process.env.GEMINI_TRANSCRIBE_MODEL || 'gemini-3.5-transcribe').trim(),
  GROQ_API_KEY: (process.env.GROQ_API_KEY || '').trim(),
  GROQ_MODEL: (process.env.GROQ_MODEL || 'llama-3.3-70b-versatile').trim(),
  OLLAMA_BASE_URL: (process.env.OLLAMA_BASE_URL || '').trim().replace(/\/+$/, ''),
  OLLAMA_MODEL: (process.env.OLLAMA_MODEL || 'llama3.1:8b').trim(),
  OLLAMA_EMBEDDING_MODEL: (process.env.OLLAMA_EMBEDDING_MODEL || 'nomic-embed-text').trim(),
  REDIS_URL: (process.env.REDIS_URL || '').trim(),
  AI_TEXT_MODEL: (process.env.GEMINI_MODEL || process.env.AI_TEXT_MODEL || 'gemini-4-hydrogen').trim(),
  AI_EMBEDDING_MODEL: (process.env.GEMINI_EMBEDDING_MODEL || process.env.AI_EMBEDDING_MODEL || 'gemini-embedding-2').trim(),
  AI_DEFAULT_PROVIDER: (process.env.AI_DEFAULT_PROVIDER || 'gemini').trim().toLowerCase(),
  AI_FALLBACK_ENABLED: String(process.env.AI_FALLBACK_ENABLED ?? 'true').toLowerCase() !== 'false',
  AI_CACHE_TTL: Math.max(60, Math.min(86400 * 7, Number(process.env.AI_CACHE_TTL || 3600))),
  AI_SEMANTIC_CACHE_THRESHOLD: Math.max(0.7, Math.min(0.99, Number(process.env.AI_SEMANTIC_CACHE_THRESHOLD || 0.90))),
  AI_MAX_CONCURRENT_REQUESTS: Math.max(1, Math.min(64, Number(process.env.AI_MAX_CONCURRENT_REQUESTS || 8))),
  AI_REQUEST_TIMEOUT_MS: Number(process.env.AI_REQUEST_TIMEOUT || process.env.AI_REQUEST_TIMEOUT_MS || 45000),
  AI_MAX_RETRIES: Number(process.env.AI_MAX_RETRIES ?? 2),
  VECTOR_INDEX_NAME: (process.env.VECTOR_INDEX_NAME || 'nsafee_knowledge_vector_index').trim(),
  RAG_CHUNK_SIZE: Math.max(200, Math.min(2000, Number(process.env.RAG_CHUNK_SIZE || 600))),
  RAG_CHUNK_OVERLAP: Math.max(20, Math.min(500, Number(process.env.RAG_CHUNK_OVERLAP || 100))),
  RAG_TOP_K: Math.max(1, Math.min(20, Number(process.env.RAG_TOP_K || 5))),
  RAG_MIN_SCORE: Math.max(0, Math.min(1, Number(process.env.RAG_MIN_SCORE || 0.55))),
  RAG_MAX_CONTEXT_CHARS: Math.max(2000, Math.min(32000, Number(process.env.RAG_MAX_CONTEXT_CHARS || 12000))),
  AI_STORAGE_DIR: (process.env.AI_STORAGE_DIR || 'server/storage/academic-documents').trim(),
  N8N_WEBHOOK_URL: (process.env.N8N_WEBHOOK_URL || '').trim(),
  N8N_WEBHOOK_SECRET: (process.env.N8N_WEBHOOK_SECRET || '').trim(),
  CODE_EXECUTION_PROVIDER: (
    process.env.CODE_EXECUTION_PROVIDER ||
    (isTest && !process.env.CODE_JUDGE_URL && !process.env.JUDGE0_API_URL ? 'isolated_worker' : 'judge0')
  )
    .trim()
    .toLowerCase(),
  CODE_JUDGE_URL: (process.env.CODE_JUDGE_URL || process.env.JUDGE0_API_URL || (!isTest ? 'http://localhost:2358' : ''))
    .trim()
    .replace(/\/+$/, ''),
  CODE_JUDGE_API_KEY: (process.env.CODE_JUDGE_API_KEY || process.env.JUDGE0_API_KEY || '').trim(),
  CODE_JUDGE_API_HOST: (process.env.CODE_JUDGE_API_HOST || process.env.JUDGE0_API_HOST || '').trim(),
  CODE_JUDGE_TIMEOUT: Number(process.env.CODE_JUDGE_TIMEOUT || process.env.JUDGE0_TIMEOUT_MS || 10000),
  CODE_JUDGE_POLL_INTERVAL_MS: Number(process.env.CODE_JUDGE_POLL_INTERVAL_MS || 350),
  JUDGE0_API_URL: (process.env.CODE_JUDGE_URL || process.env.JUDGE0_API_URL || '').trim().replace(/\/+$/, ''),
  JUDGE0_API_KEY: (process.env.CODE_JUDGE_API_KEY || process.env.JUDGE0_API_KEY || '').trim(),
  JUDGE0_API_HOST: (process.env.CODE_JUDGE_API_HOST || process.env.JUDGE0_API_HOST || '').trim(),
  JUDGE0_TIMEOUT_MS: Number(process.env.CODE_JUDGE_TIMEOUT || process.env.JUDGE0_TIMEOUT_MS || 10000),
  WEBRTC_ICE_SERVERS: (process.env.WEBRTC_ICE_SERVERS || '').trim(),
  TURN_SERVER_URLS: (process.env.TURN_SERVER_URLS || '').trim(),
  TURN_SHARED_SECRET: (process.env.TURN_SHARED_SECRET || '').trim(),
  TURN_USERNAME: (process.env.TURN_USERNAME || '').trim(),
  TURN_CREDENTIAL: (process.env.TURN_CREDENTIAL || '').trim(),
  TURN_CREDENTIAL_TTL_SECONDS: Math.max(60, Math.min(86400, Number(process.env.TURN_CREDENTIAL_TTL_SECONDS || 600))),
  VIVA_RECORDINGS_DIR: (process.env.VIVA_RECORDINGS_DIR || 'server/storage/viva-recordings').trim(),
  VIVA_AUDIO_DIR: (process.env.VIVA_AUDIO_DIR || 'server/storage/viva-audio').trim(),
  STT_PROVIDER: (process.env.STT_PROVIDER || 'auto').trim().toLowerCase(),
  OPENAI_API_KEY: (process.env.OPENAI_API_KEY || '').trim(),
  OPENAI_WHISPER_MODEL: (process.env.OPENAI_WHISPER_MODEL || 'whisper-1').trim(),
  WHISPER_API_URL: (process.env.WHISPER_API_URL || '').trim().replace(/\/+$/, ''),
  WHISPER_API_KEY: (process.env.WHISPER_API_KEY || '').trim(),
  STT_TIMEOUT_MS: Math.max(5000, Math.min(120000, Number(process.env.STT_TIMEOUT_MS || 45000))),
  LIVEKIT_URL: (process.env.LIVEKIT_URL || '').trim(),
  LIVEKIT_API_KEY: (process.env.LIVEKIT_API_KEY || '').trim(),
  LIVEKIT_API_SECRET: (process.env.LIVEKIT_API_SECRET || '').trim(),
  LIVEKIT_EGRESS_S3_BUCKET: (process.env.LIVEKIT_EGRESS_S3_BUCKET || '').trim(),
  LIVEKIT_EGRESS_S3_REGION: (process.env.LIVEKIT_EGRESS_S3_REGION || '').trim(),
  LIVEKIT_EGRESS_S3_ACCESS_KEY: (process.env.LIVEKIT_EGRESS_S3_ACCESS_KEY || '').trim(),
  LIVEKIT_EGRESS_S3_SECRET: (process.env.LIVEKIT_EGRESS_S3_SECRET || '').trim()
};

export function resolveServerPort() {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--port' && args[i + 1]) {
      const p = Number(args[i + 1]);
      if (Number.isInteger(p) && p > 0) return p;
    }
    if (args[i].startsWith('--port=')) {
      const p = Number(args[i].split('=')[1]);
      if (Number.isInteger(p) && p > 0) return p;
    }
  }
  if (process.env.NSAFEE_PORT) {
    const p = Number(process.env.NSAFEE_PORT);
    if (Number.isInteger(p) && p > 0) return p;
  }
  if (process.env.npm_config_port) {
    const p = Number(process.env.npm_config_port);
    if (Number.isInteger(p) && p > 0) return p;
  }
  if (isProduction && process.env.PORT) {
    const p = Number(process.env.PORT);
    if (Number.isInteger(p) && p > 0 && p !== 8080) return p;
  }
  return 3000;
}
