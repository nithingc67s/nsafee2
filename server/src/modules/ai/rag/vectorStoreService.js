import mongoose from 'mongoose';
import { MongoDBAtlasVectorSearch } from '@langchain/mongodb';
import ResourceChunk from '../../../models/ResourceChunk.js';
import { cosineSimilarity, lexicalScore } from '../../../utils/fileExtractor.js';
import { getActiveAIConfig } from '../config/aiConfig.js';
import { detectVectorSearchCapability } from '../services/aiHealthService.js';
import { createLangChainEmbeddings } from '../services/langchainModels.js';

export const ATLAS_VECTOR_INDEX_DEFINITION = {
  name: 'nsafee_knowledge_vector_index',
  type: 'vectorSearch',
  collection: 'resourcechunks',
  definition: {
    fields: [
      {
        type: 'vector',
        path: 'embedding',
        numDimensions: 3072,
        similarity: 'cosine'
      },
      { type: 'filter', path: 'institutionId' },
      { type: 'filter', path: 'departmentId' },
      { type: 'filter', path: 'courseId' },
      { type: 'filter', path: 'subjectId' },
      { type: 'filter', path: 'semester' },
      { type: 'filter', path: 'accessScope' },
      { type: 'filter', path: 'documentType' },
      { type: 'filter', path: 'unitTitle' }
    ]
  }
};

export function getAtlasVectorStore({ user = null, indexName = '' } = {}) {
  const collection = mongoose.connection.db.collection(ResourceChunk.collection.name);
  const embeddings = createLangChainEmbeddings({ user, strict: false });
  return new MongoDBAtlasVectorSearch(embeddings, {
    collection,
    indexName: indexName || ATLAS_VECTOR_INDEX_DEFINITION.name,
    textKey: 'text',
    embeddingKey: 'embedding'
  });
}

export async function replaceResourceChunks({ resource, langchainDocs, vectors = null }) {
  await ResourceChunk.deleteMany({ resourceId: resource._id });

  if (!Array.isArray(langchainDocs) || langchainDocs.length === 0) {
    return [];
  }

  const docsToInsert = langchainDocs.map((doc, idx) => {
    const embedding = Array.isArray(vectors?.[idx]) ? vectors[idx] : [];
    const meta = doc.metadata || {};
    return {
      resourceId: resource._id,
      documentId: resource._id,
      institutionId: resource.institutionId || 'default-institution',
      departmentId: resource.departmentId || null,
      courseId: resource.courseId || null,
      subjectId: resource.subjectId,
      semester: Number(resource.semester || 1),
      accessScope: resource.accessScope || 'SUBJECT',
      documentType: resource.documentType || 'LECTURE_NOTES',
      documentTitle: resource.title || '',
      originalFilename: resource.originalFilename || '',
      unitTitle: resource.unitTitle || '',
      topic: resource.topic || '',
      sectionTitle: meta.sectionTitle || '',
      pageNumber: Number(meta.pageNumber || 1),
      version: Number(resource.version || 1),
      chunkIndex: Number(meta.chunkIndex ?? idx),
      text: doc.pageContent,
      embedding,
      tokenCount: Number(meta.tokenCount || doc.pageContent.split(/\s+/).length),
      metadata: {
        ...meta,
        resourceId: String(resource._id),
        documentId: String(resource._id),
        subjectId: String(resource.subjectId),
        departmentId: resource.departmentId ? String(resource.departmentId) : null,
        courseId: resource.courseId ? String(resource.courseId) : null,
        documentTitle: resource.title,
        originalFilename: resource.originalFilename,
        accessScope: resource.accessScope || 'SUBJECT',
        documentType: resource.documentType || 'LECTURE_NOTES',
        version: Number(resource.version || 1)
      }
    };
  });

  return ResourceChunk.insertMany(docsToInsert);
}

export async function deleteResourceChunks(resourceId) {
  return ResourceChunk.deleteMany({ resourceId });
}

/**
 * Executes semantic similarity search against MongoDB Atlas Vector Search when available,
 * transparently falling back to exact pre-filtered cosine + lexical scoring on standalone/embedded MongoDB.
 */
export async function searchVectorStore({
  user = null,
  query = '',
  queryVector = [],
  preFilter = {},
  topK = 5
}) {
  const cfg = await getActiveAIConfig();
  const candidateLimit = Math.max(topK * 3, 15);
  const capability = await detectVectorSearchCapability(cfg.vectorIndexName);

  // 1. MongoDB Atlas Vector Search path via @langchain/mongodb
  if (capability.atlasSearchSupported && capability.indexReady && queryVector.length > 0) {
    try {
      const store = getAtlasVectorStore({ user, indexName: cfg.vectorIndexName });
      const results = await store.similaritySearchVectorWithScore(queryVector, candidateLimit, {
        preFilter
      });

      return {
        searchMode: 'ATLAS_VECTOR_SEARCH',
        candidates: results.map(([doc, score]) => {
          const meta = doc.metadata || {};
          return {
            chunkId: meta._id ? String(meta._id) : '',
            resourceId: meta.resourceId ? String(meta.resourceId) : meta.documentId ? String(meta.documentId) : '',
            resourceTitle: meta.documentTitle || meta.resourceTitle || 'Academic Document',
            originalFilename: meta.originalFilename || '',
            documentType: meta.documentType || 'LECTURE_NOTES',
            accessScope: meta.accessScope || 'SUBJECT',
            unitTitle: meta.unitTitle || '',
            topic: meta.topic || '',
            sectionTitle: meta.sectionTitle || '',
            pageNumber: Number(meta.pageNumber || 1),
            chunkIndex: Number(meta.chunkIndex || 0),
            text: doc.pageContent || '',
            vectorScore: Number(score || 0),
            lexicalScore: lexicalScore(query, doc.pageContent || '')
          };
        })
      };
    } catch {
      // Fall through cleanly if Atlas index is building or incompatible dimension
    }
  }

  // 2. Pre-filtered MongoDB cosine + lexical fallback (identical server-side RBAC preFilter)
  const rawChunks = await ResourceChunk.find(preFilter)
    .populate('resourceId', 'title originalFilename unitTitle topic documentType accessScope')
    .limit(600)
    .lean();

  const candidates = rawChunks.map((c) => {
    const hasMatchingVector =
      queryVector.length > 0 &&
      Array.isArray(c.embedding) &&
      c.embedding.length === queryVector.length;
    const vecScore = hasMatchingVector ? cosineSimilarity(queryVector, c.embedding) : 0;
    const lex = lexicalScore(query, c.text);

    return {
      chunkId: String(c._id),
      resourceId: String(c.resourceId?._id || c.resourceId || c.documentId || ''),
      resourceTitle: c.documentTitle || c.resourceId?.title || 'Academic Document',
      originalFilename: c.originalFilename || c.resourceId?.originalFilename || '',
      documentType: c.documentType || c.resourceId?.documentType || 'LECTURE_NOTES',
      accessScope: c.accessScope || c.resourceId?.accessScope || 'SUBJECT',
      unitTitle: c.unitTitle || c.resourceId?.unitTitle || '',
      topic: c.topic || c.resourceId?.topic || '',
      sectionTitle: c.sectionTitle || '',
      pageNumber: Number(c.pageNumber || 1),
      chunkIndex: Number(c.chunkIndex || 0),
      text: c.text || '',
      vectorScore: Number(vecScore.toFixed(4)),
      lexicalScore: Number(lex.toFixed(4)),
      hasVector: hasMatchingVector
    };
  });

  return {
    searchMode: capability.mode === 'ATLAS_VECTOR_SEARCH' ? 'ATLAS_VECTOR_SEARCH' : 'LOCAL_COSINE_FALLBACK',
    candidates
  };
}
