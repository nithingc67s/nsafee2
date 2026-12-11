import { createLangChainEmbeddings } from '../services/langchainModels.js';
import { getActiveAIConfig } from '../config/aiConfig.js';

const DEFAULT_BATCH_SIZE = 16;

export async function generateDocumentEmbeddings({ user = null, texts = [], strict = false, metadata = {} }) {
  const cfg = await getActiveAIConfig();
  const embeddings = createLangChainEmbeddings({
    user,
    strict,
    model: cfg.embeddingModel,
    metadata
  });

  const allVectors = [];
  for (let i = 0; i < texts.length; i += DEFAULT_BATCH_SIZE) {
    const batch = texts.slice(i, i + DEFAULT_BATCH_SIZE);
    const vectors = await embeddings.embedDocuments(batch);
    if (!Array.isArray(vectors) || vectors.length !== batch.length) {
      if (strict) {
        throw new Error('Embedding service returned incomplete vector batch.');
      }
      return {
        vectors: null,
        model: cfg.embeddingModel,
        dimensions: 0
      };
    }
    allVectors.push(...vectors);
  }

  return {
    vectors: allVectors,
    model: cfg.embeddingModel,
    dimensions: allVectors[0]?.length || 0
  };
}

export async function generateQueryEmbedding({ user = null, query = '', strict = false, metadata = {} }) {
  const cfg = await getActiveAIConfig();
  const embeddings = createLangChainEmbeddings({
    user,
    strict,
    model: cfg.embeddingModel,
    metadata
  });
  const vector = await embeddings.embedQuery(String(query || '').trim());
  return {
    vector: Array.isArray(vector) ? vector : [],
    model: cfg.embeddingModel,
    dimensions: Array.isArray(vector) ? vector.length : 0
  };
}
