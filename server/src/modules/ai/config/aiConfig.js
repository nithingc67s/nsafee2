import { AI_DEFAULTS, isAIConfigured } from '../../../config/aiConfig.js';
import { isDatabaseConnected } from '../../../config/db.js';
import { env } from '../../../config/env.js';
import SystemSettings from '../../../models/SystemSettings.js';

const APPROVED_MODEL_FALLBACKS = {
  textModel: 'gemini-4-hydrogen',
  embeddingModel: 'gemini-embedding-2',
  transcribeModel: 'gemini-3.5-transcribe',
  ttsModel: 'gemini-3.8-flash-lite-tts'
};

const DEPRECATED_MODEL_REGEX = /^gemini-(1\.0|1\.5|2\.0|pro)/i;

export function sanitizeModelName(candidate, fallbackKey) {
  const cleaned = String(candidate || '').trim();
  if (!cleaned || DEPRECATED_MODEL_REGEX.test(cleaned)) {
    return APPROVED_MODEL_FALLBACKS[fallbackKey] || AI_DEFAULTS[fallbackKey];
  }
  return cleaned;
}

export function getEnvAIConfig() {
  return {
    provider: 'gemini',
    apiKeyConfigured: isAIConfigured(),
    textModel: sanitizeModelName(env.GEMINI_MODEL || AI_DEFAULTS.textModel, 'textModel'),
    embeddingModel: sanitizeModelName(env.GEMINI_EMBEDDING_MODEL || AI_DEFAULTS.embeddingModel, 'embeddingModel'),
    transcribeModel: sanitizeModelName(env.GEMINI_TRANSCRIBE_MODEL || AI_DEFAULTS.transcribeModel, 'transcribeModel'),
    ttsModel: sanitizeModelName(env.GEMINI_TTS_MODEL || 'gemini-3.8-flash-lite-tts', 'ttsModel'),
    timeoutMs: env.AI_REQUEST_TIMEOUT_MS || AI_DEFAULTS.timeoutMs,
    maxRetries: env.AI_MAX_RETRIES ?? AI_DEFAULTS.maxRetries,
    vectorIndexName: env.VECTOR_INDEX_NAME || AI_DEFAULTS.vectorIndexName,
    ragChunkSize: env.RAG_CHUNK_SIZE || AI_DEFAULTS.ragChunkSize,
    ragChunkOverlap: env.RAG_CHUNK_OVERLAP || AI_DEFAULTS.ragChunkOverlap,
    ragTopK: env.RAG_TOP_K || AI_DEFAULTS.ragTopK,
    ragMinScore: env.RAG_MIN_SCORE ?? AI_DEFAULTS.ragMinScore,
    ragMaxContextChars: env.RAG_MAX_CONTEXT_CHARS || AI_DEFAULTS.ragMaxContextChars,
    storageDir: env.AI_STORAGE_DIR || 'server/storage/academic-documents'
  };
}

export async function getActiveAIConfig() {
  const base = getEnvAIConfig();
  let settings = null;
  if (isDatabaseConnected()) {
    try {
      settings = await SystemSettings.findOne({ key: 'default' }).lean();
    } catch {
      settings = null;
    }
  }

  return {
    ...base,
    aiEnabled: settings ? settings.aiEnabled !== false : true,
    provider: settings?.aiProvider || base.provider,
    textModel: sanitizeModelName(settings?.textModel || base.textModel, 'textModel'),
    embeddingModel: sanitizeModelName(settings?.embeddingModel || base.embeddingModel, 'embeddingModel'),
    transcribeModel: sanitizeModelName(settings?.transcribeModel || base.transcribeModel, 'transcribeModel'),
    ttsModel: sanitizeModelName(settings?.ttsModel || base.ttsModel, 'ttsModel'),
    vectorIndexName: settings?.vectorIndexName || base.vectorIndexName,
    ragTopK: Number(settings?.ragTopK || base.ragTopK),
    ragMinScore: settings?.ragMinScore !== undefined ? Number(settings.ragMinScore) : base.ragMinScore,
    ragChunkSize: Number(settings?.ragChunkSize || base.ragChunkSize),
    ragChunkOverlap: Number(settings?.ragChunkOverlap || base.ragChunkOverlap)
  };
}

export { AI_DEFAULTS, isAIConfigured };
