import mongoose from 'mongoose';
import { getDatabaseStatus, isDatabaseConnected } from '../../../config/db.js';
import { getGatewayStatus } from '../../../services/ai/aiGateway.js';
import { getAIGatewayAnalytics } from '../../../services/ai/usageTracker.js';
import { getActiveAIConfig } from '../config/aiConfig.js';
import { getAIMetricsSummary } from './aiTelemetryService.js';
import AcademicResource from '../../../models/AcademicResource.js';
import ResourceChunk from '../../../models/ResourceChunk.js';

export async function detectVectorSearchCapability(indexName) {
  if (!isDatabaseConnected() || !mongoose.connection.db) {
    return {
      mode: 'DISCONNECTED',
      atlasSearchSupported: false,
      indexName,
      indexReady: false
    };
  }

  const dbStatus = getDatabaseStatus();
  const isSrvOrAtlas =
    dbStatus.mode === 'mongodb' &&
    /mongodb\.net/i.test(String(dbStatus.host || ''));

  try {
    const collection = mongoose.connection.db.collection(ResourceChunk.collection.name);
    if (typeof collection.listSearchIndexes === 'function') {
      const indexes = await collection.listSearchIndexes(indexName).toArray();
      if (indexes.length > 0) {
        return {
          mode: 'ATLAS_VECTOR_SEARCH',
          atlasSearchSupported: true,
          indexName,
          indexReady: indexes.some((idx) => idx.status === 'READY' || idx.queryable === true)
        };
      }
    }
  } catch {
    // Standalone or embedded MongoDB does not support Atlas $listSearchIndexes
  }

  return {
    mode: isSrvOrAtlas ? 'ATLAS_INDEX_PENDING_FALLBACK' : 'LOCAL_COSINE_FALLBACK',
    atlasSearchSupported: false,
    indexName,
    indexReady: false
  };
}

export async function getAIHealthStatus() {
  const cfg = await getActiveAIConfig();
  const [vectorSearch, metrics, documentCount, chunkCount, gateway, gatewayAnalytics24h] = await Promise.all([
    detectVectorSearchCapability(cfg.vectorIndexName),
    getAIMetricsSummary({ windowHours: 24 }).catch(() => null),
    isDatabaseConnected() ? AcademicResource.countDocuments().catch(() => 0) : 0,
    isDatabaseConnected() ? ResourceChunk.countDocuments().catch(() => 0) : 0,
    getGatewayStatus().catch(() => null),
    getAIGatewayAnalytics({ windowDays: 1 }).catch(() => null)
  ]);

  const anyProviderConfigured = Boolean(
    cfg.apiKeyConfigured || gateway?.providers?.some((p) => p.enabled && p.configured)
  );

  return {
    status: cfg.aiEnabled && anyProviderConfigured ? 'READY' : cfg.aiEnabled ? 'UNCONFIGURED_API_KEY' : 'DISABLED',
    aiEnabled: cfg.aiEnabled,
    provider: gateway?.defaultProvider || cfg.provider,
    geminiApiKeyConfigured: cfg.apiKeyConfigured,
    models: {
      text: cfg.textModel,
      embedding: cfg.embeddingModel,
      transcribe: cfg.transcribeModel
    },
    langchain: {
      enabled: true,
      packages: ['@langchain/core', '@langchain/textsplitters', '@langchain/mongodb']
    },
    rag: {
      chunkSize: cfg.ragChunkSize,
      chunkOverlap: cfg.ragChunkOverlap,
      topK: cfg.ragTopK,
      minScore: cfg.ragMinScore,
      maxContextChars: cfg.ragMaxContextChars
    },
    vectorSearch,
    knowledgeBase: {
      documents: documentCount,
      chunks: chunkCount
    },
    gateway,
    gatewayMetrics24h: gatewayAnalytics24h?.totals || null,
    metrics24h: metrics
  };
}
