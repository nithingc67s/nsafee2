import { env } from './env.js';

export const AI_DEFAULTS = {
  provider: 'gemini',
  textModel: env.GEMINI_MODEL || 'gemini-4-hydrogen',
  embeddingModel: env.GEMINI_EMBEDDING_MODEL || 'gemini-embedding-2',
  transcribeModel: env.GEMINI_TRANSCRIBE_MODEL || 'gemini-3.5-transcribe',
  timeoutMs: env.AI_REQUEST_TIMEOUT_MS || 45000,
  maxRetries: env.AI_MAX_RETRIES ?? 1,
  vectorIndexName: env.VECTOR_INDEX_NAME || 'nsafee_knowledge_vector_index',
  ragChunkSize: env.RAG_CHUNK_SIZE || 600,
  ragChunkOverlap: env.RAG_CHUNK_OVERLAP || 100,
  ragTopK: env.RAG_TOP_K || 5,
  ragMinScore: env.RAG_MIN_SCORE ?? 0.55,
  ragMaxContextChars: env.RAG_MAX_CONTEXT_CHARS || 12000
};

export function isAIConfigured() {
  return Boolean((process.env.GEMINI_API_KEY || env.GEMINI_API_KEY || '').trim());
}
