import mongoose from 'mongoose';
import { env } from '../config/env.js';

const providerEntrySchema = new mongoose.Schema(
  {
    enabled: { type: Boolean, default: true },
    priority: { type: Number, default: 1, min: 1, max: 100 },
    model: { type: String, default: '' },
    embeddingModel: { type: String, default: '' },
    rpmLimit: { type: Number, default: 30, min: 1, max: 10000 },
    tpmLimit: { type: Number, default: 250000, min: 1000, max: 100000000 },
    dailyRequestLimit: { type: Number, default: 0, min: 0, max: 10000000 },
    dailyTokenLimit: { type: Number, default: 0, min: 0, max: 1000000000 },
    costPer1kInputUsd: { type: Number, default: 0.00015, min: 0 },
    costPer1kOutputUsd: { type: Number, default: 0.0006, min: 0 },
    maxContextTokens: { type: Number, default: 128000, min: 2048 }
  },
  { _id: false }
);

const aiProviderConfigSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, default: 'default' },
    defaultProvider: {
      type: String,
      enum: ['gemini', 'groq', 'ollama'],
      default: env.AI_DEFAULT_PROVIDER || 'gemini'
    },
    fallbackEnabled: { type: Boolean, default: env.AI_FALLBACK_ENABLED !== false },
    providers: {
      gemini: {
        type: providerEntrySchema,
        default: () => ({
          enabled: true,
          priority: 1,
          model: env.GEMINI_MODEL || 'gemini-4-hydrogen',
          embeddingModel: env.GEMINI_EMBEDDING_MODEL || 'gemini-embedding-2',
          rpmLimit: 30,
          tpmLimit: 250000,
          dailyRequestLimit: 0,
          dailyTokenLimit: 0,
          costPer1kInputUsd: 0.00015,
          costPer1kOutputUsd: 0.0006,
          maxContextTokens: 128000
        })
      },
      groq: {
        type: providerEntrySchema,
        default: () => ({
          enabled: true,
          priority: 2,
          model: env.GROQ_MODEL || 'llama-3.3-70b-versatile',
          embeddingModel: '',
          rpmLimit: 30,
          tpmLimit: 120000,
          dailyRequestLimit: 1000,
          dailyTokenLimit: 2000000,
          costPer1kInputUsd: 0.00059,
          costPer1kOutputUsd: 0.00079,
          maxContextTokens: 128000
        })
      },
      ollama: {
        type: providerEntrySchema,
        default: () => ({
          enabled: true,
          priority: 3,
          model: env.OLLAMA_MODEL || 'llama3.1:8b',
          embeddingModel: env.OLLAMA_EMBEDDING_MODEL || 'nomic-embed-text',
          rpmLimit: 60,
          tpmLimit: 500000,
          dailyRequestLimit: 100000,
          dailyTokenLimit: 50000000,
          costPer1kInputUsd: 0,
          costPer1kOutputUsd: 0,
          maxContextTokens: 32768
        })
      }
    },
    cache: {
      exactCacheEnabled: { type: Boolean, default: true },
      semanticCacheEnabled: { type: Boolean, default: true },
      ttlSeconds: { type: Number, default: env.AI_CACHE_TTL || 3600, min: 60, max: 604800 },
      semanticThreshold: {
        type: Number,
        default: env.AI_SEMANTIC_CACHE_THRESHOLD || 0.9,
        min: 0.7,
        max: 0.99
      }
    },
    queue: {
      maxConcurrentRequests: {
        type: Number,
        default: env.AI_MAX_CONCURRENT_REQUESTS || 8,
        min: 1,
        max: 64
      },
      requestTimeoutMs: {
        type: Number,
        default: env.AI_REQUEST_TIMEOUT_MS || 45000,
        min: 5000,
        max: 180000
      },
      maxRetries: { type: Number, default: env.AI_MAX_RETRIES ?? 2, min: 0, max: 5 }
    },
    budgets: {
      perUserDailyTokenLimit: { type: Number, default: 250000, min: 1000 },
      institutionDailyTokenLimit: { type: Number, default: 5000000, min: 10000 },
      maxInputTokensPerRequest: { type: Number, default: 24000, min: 512 },
      maxOutputTokensPerRequest: { type: Number, default: 4096, min: 128 }
    },
    featureFlags: {
      QUESTION_GENERATION: { type: Boolean, default: true },
      QUESTION_PAPER_GENERATION: { type: Boolean, default: true },
      RAG_CHAT: { type: Boolean, default: true },
      VIVA_QUESTION: { type: Boolean, default: true },
      VIVA_EVALUATION: { type: Boolean, default: true },
      VIVA_TRANSCRIPTION: { type: Boolean, default: true },
      DESCRIPTIVE_EVALUATION: { type: Boolean, default: true },
      CODING_COACH: { type: Boolean, default: true },
      EMBEDDING: { type: Boolean, default: true }
    },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
  },
  { timestamps: true }
);

export default mongoose.models.AIProviderConfig ||
  mongoose.model('AIProviderConfig', aiProviderConfigSchema);
