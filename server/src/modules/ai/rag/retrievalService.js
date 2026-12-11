import { BaseRetriever } from '@langchain/core/retrievers';
import { Document } from '@langchain/core/documents';
import { getActiveAIConfig } from '../config/aiConfig.js';
import { logAIInteraction } from '../services/aiTelemetryService.js';
import { resolveAuthorizedKnowledgeScope } from './accessScopeService.js';
import { generateQueryEmbedding } from './embeddingService.js';
import { searchVectorStore } from './vectorStoreService.js';
import { rerankRetrievedChunks } from './rerankingService.js';
import { buildGroundedContext } from './contextService.js';

/**
 * Shared NSAFEE Academic Knowledge Retrieval Engine.
 * Single centralized retrieval layer consumed by:
 *   1. Academic RAG Study Assistant
 *   2. AI Question Paper Generator
 *   3. AI Viva Examiner
 */
export async function retrieveAcademicContext({
  user,
  query,
  subjectId = null,
  courseId = null,
  departmentId = null,
  semester = null,
  unitTitle = '',
  documentTypes = [],
  topK = null,
  minScore = null,
  maxContextChars = null
}) {
  const started = Date.now();
  const cfg = await getActiveAIConfig();
  const effectiveTopK = Math.max(1, Math.min(20, Number(topK || cfg.ragTopK || 5)));
  const effectiveMinScore =
    minScore !== null && minScore !== undefined ? Number(minScore) : Number(cfg.ragMinScore ?? 0.55);

  // 1. Server-side RBAC scope & pre-filter enforcement
  const { preFilter, subject } = await resolveAuthorizedKnowledgeScope({
    user,
    subjectId,
    courseId,
    departmentId,
    semester,
    unitTitle,
    documentTypes
  });

  // 2. Embed query (non-strict so lexical fallback still operates when embeddings are unavailable in tests)
  let queryVector = [];
  try {
    const emb = await generateQueryEmbedding({
      user,
      query,
      strict: false,
      metadata: { subjectId: subjectId ? String(subjectId) : null }
    });
    queryVector = emb.vector || [];
  } catch {
    queryVector = [];
  }

  // 3. Vector search (Atlas $vectorSearch with identical preFilter fallback on local MongoDB)
  const { searchMode, candidates } = await searchVectorStore({
    user,
    query,
    queryVector,
    preFilter,
    topK: effectiveTopK
  });

  // 4. Re-rank & deduplicate
  const rankedChunks = rerankRetrievedChunks({
    query,
    candidates,
    topK: effectiveTopK,
    minScore: queryVector.length > 0 ? Math.min(effectiveMinScore, 0.35) : 0.05
  });

  // 5. Build token-budgeted context block
  const { selectedChunks, contextText, contextHash, totalContextChars } = await buildGroundedContext(
    rankedChunks,
    { maxContextChars }
  );

  const latencyMs = Date.now() - started;
  const avgScore =
    selectedChunks.length > 0
      ? Number(
          (selectedChunks.reduce((sum, c) => sum + Number(c.score || 0), 0) / selectedChunks.length).toFixed(4)
        )
      : 0;

  await logAIInteraction({
    user,
    feature: 'RAG_RETRIEVAL',
    model: cfg.embeddingModel,
    provider: searchMode,
    latencyMs,
    retrievedChunkCount: selectedChunks.length,
    groundingScore: avgScore,
    status: 'SUCCESS',
    metadata: {
      subjectId: subjectId ? String(subjectId) : null,
      candidateCount: candidates.length,
      selectedCount: selectedChunks.length,
      searchMode
    }
  });

  return {
    subject,
    preFilter,
    searchMode,
    totalCandidates: candidates.length,
    chunks: selectedChunks,
    contextText,
    contextHash,
    totalContextChars,
    avgScore,
    retrievalLatencyMs: latencyMs,
    hasSufficientContext: selectedChunks.length > 0 && contextText.length > 0
  };
}

/**
 * LangChain BaseRetriever adapter wrapping NSAFEE's shared RBAC retrieval engine.
 */
export class NSAFEEAcademicRetriever extends BaseRetriever {
  lc_namespace = ['nsafee', 'retrievers', 'academic'];

  constructor(options = {}) {
    super(options);
    this.user = options.user;
    this.subjectId = options.subjectId || null;
    this.courseId = options.courseId || null;
    this.departmentId = options.departmentId || null;
    this.semester = options.semester || null;
    this.unitTitle = options.unitTitle || '';
    this.documentTypes = options.documentTypes || [];
    this.topK = options.topK || null;
  }

  async _getRelevantDocuments(query) {
    const result = await retrieveAcademicContext({
      user: this.user,
      query,
      subjectId: this.subjectId,
      courseId: this.courseId,
      departmentId: this.departmentId,
      semester: this.semester,
      unitTitle: this.unitTitle,
      documentTypes: this.documentTypes,
      topK: this.topK
    });

    return result.chunks.map(
      (c) =>
        new Document({
          pageContent: c.text,
          metadata: {
            sourceTag: c.sourceTag,
            resourceId: c.resourceId,
            resourceTitle: c.resourceTitle,
            pageNumber: c.pageNumber,
            sectionTitle: c.sectionTitle,
            chunkIndex: c.chunkIndex,
            score: c.score
          }
        })
    );
  }
}
