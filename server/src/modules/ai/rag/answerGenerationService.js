import { Type } from '@google/genai';
import { z } from 'zod';
import { optimizeConversationHistory } from '../../../services/ai/promptOptimizer.js';
import { generateStructuredJSONWithGemini } from '../services/geminiClient.js';
import { RAG_STUDY_SYSTEM_INSTRUCTION, ragStudyPromptTemplate } from './promptService.js';
import { buildVerifiedCitations } from './citationService.js';
import { retrieveAcademicContext } from './retrievalService.js';

const RagStudyResponseSchema = z.object({
  answer: z.string().min(1),
  citedChunkIndices: z.array(z.number().int().nonnegative()).optional().default([]),
  insufficientContext: z.boolean().optional().default(false),
  followUpSuggestions: z.array(z.string()).optional().default([])
});

const RAG_STUDY_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    answer: { type: Type.STRING },
    citedChunkIndices: { type: Type.ARRAY, items: { type: Type.INTEGER } },
    insufficientContext: { type: Type.BOOLEAN },
    followUpSuggestions: { type: Type.ARRAY, items: { type: Type.STRING } }
  },
  required: ['answer']
};

/**
 * Generates a citation-grounded academic response using the shared retrieval engine,
 * LangChain prompt templates, AI Gateway caching, and verified source citations.
 */
export async function generateGroundedStudyAnswer({
  user,
  query,
  subjectId,
  courseId = null,
  departmentId = null,
  semester = null,
  unitTitle = '',
  history = [],
  topK = null
}) {
  const retrieval = await retrieveAcademicContext({
    user,
    query,
    subjectId,
    courseId,
    departmentId,
    semester,
    unitTitle,
    topK
  });

  if (!retrieval.hasSufficientContext) {
    return {
      answer:
        'The uploaded academic materials for this subject do not contain sufficient information to answer this question. Please ask your faculty to upload relevant syllabus or lecture materials, or refine your query.',
      insufficientContext: true,
      citations: [],
      followUpSuggestions: [],
      model: 'retrieval-guard',
      provider: 'retrieval-guard',
      cacheStatus: 'BYPASS',
      searchMode: retrieval.searchMode,
      retrievalLatencyMs: retrieval.retrievalLatencyMs,
      groundingScore: 0,
      retrievedChunkCount: 0,
      noResourcesAvailable: retrieval.totalCandidates === 0
    };
  }

  const subjectName = retrieval.subject
    ? `${retrieval.subject.code} - ${retrieval.subject.name}`
    : 'Assigned Academic Subject';

  const { historyText } = optimizeConversationHistory(history, {
    maxRecentTurns: 4,
    maxSummaryChars: 600
  });

  const formattedMessages = await ragStudyPromptTemplate.formatMessages({
    subjectName,
    historyText,
    query: String(query || '').trim(),
    contextText: retrieval.contextText
  });

  const humanPrompt = formattedMessages
    .filter((m) => m._getType() !== 'system')
    .map((m) => String(m.content || ''))
    .join('\n\n');

  const isStandaloneQuery = !Array.isArray(history) || history.length === 0;
  const aiRes = await generateStructuredJSONWithGemini({
    user,
    feature: 'RAG_CHAT',
    systemInstruction: RAG_STUDY_SYSTEM_INSTRUCTION,
    prompt: humanPrompt,
    responseSchema: RAG_STUDY_RESPONSE_SCHEMA,
    zodSchema: RagStudyResponseSchema,
    subjectId: subjectId ? String(subjectId) : '',
    accessScope: user?.role === 'STUDENT' ? 'SUBJECT' : 'FACULTY_OR_SUBJECT',
    roleScope: user?.role === 'STUDENT' ? 'STUDENT' : 'FACULTY',
    contextHash: retrieval.contextHash || '',
    queryForSemanticCache: isStandaloneQuery ? String(query || '').trim() : '',
    cacheable: true,
    metadata: {
      subjectId: subjectId ? String(subjectId) : null,
      subjectName,
      chunkCount: retrieval.chunks.length,
      searchMode: retrieval.searchMode
    }
  });

  const citations = aiRes.data.insufficientContext
    ? []
    : buildVerifiedCitations(retrieval.chunks, aiRes.data.citedChunkIndices, aiRes.data.answer);

  return {
    answer: aiRes.data.answer,
    insufficientContext: Boolean(aiRes.data.insufficientContext),
    citations,
    followUpSuggestions: (aiRes.data.followUpSuggestions || []).slice(0, 3),
    model: aiRes.model,
    provider: aiRes.provider || 'gemini',
    cacheStatus: aiRes.cacheStatus || 'MISS',
    searchMode: retrieval.searchMode,
    retrievalLatencyMs: retrieval.retrievalLatencyMs,
    groundingScore: retrieval.avgScore,
    retrievedChunkCount: retrieval.chunks.length,
    noResourcesAvailable: false
  };
}
