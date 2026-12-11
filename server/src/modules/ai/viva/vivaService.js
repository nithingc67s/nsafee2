import { Type } from '@google/genai';
import { z } from 'zod';
import Viva from '../../../models/Viva.js';
import {
  generateStructuredJSONWithGemini,
  transcribeAudioWithGemini
} from '../services/geminiClient.js';
import { retrieveAcademicContext } from '../rag/retrievalService.js';
import { buildVerifiedCitations } from '../rag/citationService.js';
import {
  VIVA_EVALUATION_SYSTEM_INSTRUCTION,
  VIVA_QUESTION_SYSTEM_INSTRUCTION,
  vivaEvaluationPromptTemplate,
  vivaQuestionPromptTemplate
} from '../rag/promptService.js';
import { notifyUsers } from '../../../utils/notificationHelper.js';
import { transcribeAudioBuffer } from '../../../services/speech/speechToTextService.js';
import { syncVivaToResults } from '../../../services/viva/vivaResultsService.js';
import {
  BLOOM_LEVELS,
  computeAdaptiveDecision,
  computeEvaluationAverages,
  computePerformanceLevel,
  isDuplicateQuestion,
  QUESTION_TYPES,
  selectNextQuestionType,
  selectNextUncoveredTopic,
  summarizeVivaAggregateInsights,
  validateAndNormalizeEvaluation
} from './vivaAdaptiveEngine.js';

const VivaQuestionZodSchema = z.object({
  examinerGreeting: z.string().optional().default(''),
  question: z.string().min(5),
  topic: z.string().optional().default(''),
  questionType: z.string().optional().default('CONCEPTUAL'),
  bloomLevel: z.string().optional().default('UNDERSTAND'),
  focusRubric: z.string().optional().default(''),
  expectedKeyPoints: z.array(z.string()).optional().default([]),
  modelAnswer: z.string().optional().default(''),
  citedChunkIndices: z.array(z.number().int().nonnegative()).optional().default([])
});

const VIVA_QUESTION_GEMINI_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    examinerGreeting: { type: Type.STRING },
    question: { type: Type.STRING },
    topic: { type: Type.STRING },
    questionType: { type: Type.STRING },
    bloomLevel: { type: Type.STRING },
    focusRubric: { type: Type.STRING },
    expectedKeyPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
    modelAnswer: { type: Type.STRING },
    citedChunkIndices: { type: Type.ARRAY, items: { type: Type.INTEGER } }
  },
  required: ['question']
};

const VivaTurnEvalZodSchema = z.object({
  suggestedScore: z.number().min(0),
  feedback: z.string().min(5),
  evaluationBreakdown: z
    .object({
      technicalCorrectness: z.number().min(0).max(100).optional(),
      conceptualUnderstanding: z.number().min(0).max(100).optional(),
      completeness: z.number().min(0).max(100).optional(),
      relevance: z.number().min(0).max(100).optional(),
      problemSolving: z.number().min(0).max(100).optional(),
      clarity: z.number().min(0).max(100).optional(),
      technicalTerminology: z.number().min(0).max(100).optional()
    })
    .optional()
    .default({}),
  rubricBreakdown: z
    .object({
      conceptualAccuracy: z.number().min(0).max(100).optional(),
      depthOfUnderstanding: z.number().min(0).max(100).optional(),
      clarityAndTerminology: z.number().min(0).max(100).optional(),
      completeness: z.number().min(0).max(100).optional()
    })
    .optional()
    .default({}),
  strengths: z.array(z.string()).optional().default([]),
  weaknesses: z.array(z.string()).optional().default([]),
  improvementAreas: z.array(z.string()).optional().default([]),
  missingConcepts: z.array(z.string()).optional().default([]),
  incorrectExplanations: z.array(z.string()).optional().default([]),
  suggestions: z.array(z.string()).optional().default([]),
  modelAnswer: z.string().optional().default(''),
  followUpQuestion: z.string().optional().default(''),
  nextTopic: z.string().optional().default(''),
  nextQuestionType: z.string().optional().default(''),
  nextBloomLevel: z.string().optional().default(''),
  nextExpectedKeyPoints: z.array(z.string()).optional().default([]),
  nextFocusRubric: z.string().optional().default(''),
  nextModelAnswer: z.string().optional().default(''),
  overallSummary: z.string().optional().default(''),
  examinerClosing: z.string().optional().default(''),
  citedChunkIndices: z.array(z.number().int().nonnegative()).optional().default([])
});

const VIVA_TURN_EVAL_GEMINI_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    suggestedScore: { type: Type.NUMBER },
    feedback: { type: Type.STRING },
    evaluationBreakdown: {
      type: Type.OBJECT,
      properties: {
        technicalCorrectness: { type: Type.NUMBER },
        conceptualUnderstanding: { type: Type.NUMBER },
        completeness: { type: Type.NUMBER },
        relevance: { type: Type.NUMBER },
        problemSolving: { type: Type.NUMBER },
        clarity: { type: Type.NUMBER },
        technicalTerminology: { type: Type.NUMBER }
      }
    },
    rubricBreakdown: {
      type: Type.OBJECT,
      properties: {
        conceptualAccuracy: { type: Type.NUMBER },
        depthOfUnderstanding: { type: Type.NUMBER },
        clarityAndTerminology: { type: Type.NUMBER },
        completeness: { type: Type.NUMBER }
      }
    },
    strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
    weaknesses: { type: Type.ARRAY, items: { type: Type.STRING } },
    improvementAreas: { type: Type.ARRAY, items: { type: Type.STRING } },
    missingConcepts: { type: Type.ARRAY, items: { type: Type.STRING } },
    incorrectExplanations: { type: Type.ARRAY, items: { type: Type.STRING } },
    suggestions: { type: Type.ARRAY, items: { type: Type.STRING } },
    modelAnswer: { type: Type.STRING },
    followUpQuestion: { type: Type.STRING },
    nextTopic: { type: Type.STRING },
    nextQuestionType: { type: Type.STRING },
    nextBloomLevel: { type: Type.STRING },
    nextExpectedKeyPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
    nextFocusRubric: { type: Type.STRING },
    nextModelAnswer: { type: Type.STRING },
    overallSummary: { type: Type.STRING },
    examinerClosing: { type: Type.STRING },
    citedChunkIndices: { type: Type.ARRAY, items: { type: Type.INTEGER } }
  },
  required: ['suggestedScore', 'feedback']
};

const VivaQuestionSetItemZodSchema = z.object({
  questionText: z.string().min(5),
  questionType: z.string().optional().default('CONCEPTUAL'),
  difficulty: z.string().optional().default('MEDIUM'),
  bloomLevel: z.string().optional().default('UNDERSTAND'),
  topic: z.string().optional().default(''),
  maximumMarks: z.number().min(1).max(100).optional().default(10),
  expectedAnswer: z.string().optional().default(''),
  evaluationCriteria: z.string().optional().default(''),
  expectedKeyPoints: z.array(z.string()).optional().default([]),
  citedChunkIndices: z.array(z.number().int().nonnegative()).optional().default([])
});

const VivaQuestionSetZodSchema = z.object({
  questions: z.array(VivaQuestionSetItemZodSchema).min(1)
});

const VIVA_QUESTION_SET_GEMINI_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    questions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          questionText: { type: Type.STRING },
          questionType: { type: Type.STRING },
          difficulty: { type: Type.STRING },
          bloomLevel: { type: Type.STRING },
          topic: { type: Type.STRING },
          maximumMarks: { type: Type.NUMBER },
          expectedAnswer: { type: Type.STRING },
          evaluationCriteria: { type: Type.STRING },
          expectedKeyPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
          citedChunkIndices: { type: Type.ARRAY, items: { type: Type.INTEGER } }
        },
        required: ['questionText']
      }
    }
  },
  required: ['questions']
};

function normalizeEnumValue(val, allowed, fallback) {
  const upper = String(val || '').trim().toUpperCase();
  return allowed.includes(upper) ? upper : fallback;
}

function computeRubricAverages(turns = []) {
  const answered = turns.filter((t) => t.answeredAt && t.rubricBreakdown);
  if (answered.length === 0) {
    return {
      conceptualAccuracy: null,
      depthOfUnderstanding: null,
      clarityAndTerminology: null,
      completeness: null
    };
  }
  const avg = (key) => {
    const vals = answered
      .map((t) => t.rubricBreakdown?.[key])
      .filter((v) => typeof v === 'number' && !Number.isNaN(v));
    if (vals.length === 0) return null;
    return Number((vals.reduce((s, v) => s + v, 0) / vals.length).toFixed(1));
  };
  return {
    conceptualAccuracy: avg('conceptualAccuracy'),
    depthOfUnderstanding: avg('depthOfUnderstanding'),
    clarityAndTerminology: avg('clarityAndTerminology'),
    completeness: avg('completeness')
  };
}

function buildSyllabusFallbackContext(viva, subjectName, topicString) {
  const unitLines = (viva.subjectId?.units || [])
    .map((u) => `Unit ${u.unitNumber || ''}: ${u.title} (${(u.topics || []).join(', ')})`)
    .join('\n');
  const parts = [
    `Subject: ${subjectName}`,
    viva.courseName ? `Course: ${viva.courseName}` : '',
    `Assigned Topics: ${topicString}`,
    viva.subjectId?.syllabusSummary ? `Syllabus Summary: ${viva.subjectId.syllabusSummary}` : '',
    unitLines ? `Syllabus Units:\n${unitLines}` : '',
    viva.syllabusNotes ? `Faculty Reference Syllabus Notes:\n${viva.syllabusNotes}` : ''
  ].filter(Boolean);
  return parts.join('\n');
}

export function classifyEvaluationCorrectness(awardedMarks, maximumMarks = 10) {
  if (awardedMarks === null || awardedMarks === undefined || Number.isNaN(Number(awardedMarks))) {
    return 'PENDING';
  }
  const max = Math.max(1, Number(maximumMarks) || 10);
  const ratio = Number(awardedMarks) / max;
  if (ratio >= 0.75) return 'CORRECT';
  if (ratio >= 0.4) return 'PARTIALLY_CORRECT';
  return 'INCORRECT';
}

export function validateVivaQuestionItem(raw = {}, defaults = {}) {
  const questionText = String(raw.questionText ?? raw.question ?? '').trim();
  if (questionText.length < 5) {
    return { valid: false, error: 'Each viva question must be at least 5 characters long.' };
  }

  const rawMarks = Number(raw.maximumMarks ?? defaults.maximumMarks ?? 10);
  if (!Number.isFinite(rawMarks) || rawMarks < 1 || rawMarks > 100) {
    return { valid: false, error: 'Question maximumMarks must be a valid number between 1 and 100.' };
  }

  const questionId = String(raw.questionId || '').trim() || makeShortId('VQ');
  const difficulty = normalizeEnumValue(raw.difficulty, ['EASY', 'MEDIUM', 'HARD'], defaults.difficulty || 'MEDIUM');
  const bloomLevel = normalizeEnumValue(raw.bloomLevel, BLOOM_LEVELS, defaults.bloomLevel || 'UNDERSTAND');
  const questionType = normalizeEnumValue(raw.questionType, QUESTION_TYPES, defaults.questionType || 'CONCEPTUAL');
  const topic = String(raw.topic ?? defaults.topic ?? '').trim().slice(0, 160);
  const expectedAnswer = String(raw.expectedAnswer ?? raw.modelAnswer ?? '').trim().slice(0, 4000);
  const evaluationCriteria = String(raw.evaluationCriteria ?? raw.focusRubric ?? defaults.evaluationCriteria ?? '')
    .trim()
    .slice(0, 1500);
  const expectedKeyPoints = Array.isArray(raw.expectedKeyPoints)
    ? raw.expectedKeyPoints
        .map((k) => String(k || '').trim())
        .filter(Boolean)
        .slice(0, 8)
    : [];
  const citations = Array.isArray(raw.citations) ? raw.citations : [];

  return {
    valid: true,
    item: {
      questionId,
      questionText: questionText.slice(0, 2000),
      questionType,
      difficulty,
      bloomLevel,
      topic,
      maximumMarks: Number(rawMarks.toFixed(2)),
      expectedAnswer,
      evaluationCriteria,
      expectedKeyPoints,
      citations
    }
  };
}

export function computeOverallVivaEvaluationStatus(viva) {
  if (!viva) return 'NOT_STARTED';
  if (viva.status === 'REVIEWED') return 'REVIEWED';

  const turns = Array.isArray(viva.turns) ? viva.turns : [];
  const answeredTurns = turns.filter((t) => Boolean(t.answeredAt));
  if (answeredTurns.length === 0) {
    return viva.status === 'IN_PROGRESS' ? 'IN_PROGRESS' : 'NOT_STARTED';
  }

  const hasPending = answeredTurns.some(
    (t) => t.evaluationStatus === 'PENDING_AI_EVALUATION' || t.evaluationStatus === 'PENDING'
  );
  if (hasPending) return 'PENDING_AI_EVALUATION';

  const allEvaluated = answeredTurns.every(
    (t) =>
      t.evaluationStatus === 'EVALUATED' ||
      (t.aiSuggestedScore !== null && t.aiSuggestedScore !== undefined)
  );
  if (['COMPLETED', 'REVIEWED'].includes(viva.status) && allEvaluated) {
    return 'EVALUATED';
  }
  return allEvaluated && viva.status !== 'IN_PROGRESS' ? 'EVALUATED' : 'IN_PROGRESS';
}

function recalculateVivaMetrics(viva) {
  const totalScore = Number(
    (viva.turns || []).reduce((sum, t) => sum + (t.aiSuggestedScore || 0), 0).toFixed(2)
  );
  const maxTotal = Math.max(1, Number(viva.maxTotalScore || 40));
  const effectiveScore =
    viva.facultyFinalScore !== null && viva.facultyFinalScore !== undefined
      ? Number(viva.facultyFinalScore)
      : totalScore;
  const pct = Number(((effectiveScore / maxTotal) * 100).toFixed(1));

  viva.aiSuggestedTotalScore = totalScore;
  viva.percentage = pct;
  viva.rubricAverages = computeRubricAverages(viva.turns);
  viva.evaluationAverages = computeEvaluationAverages(viva.turns);
  viva.evaluationStatus = computeOverallVivaEvaluationStatus(viva);

  const insights = summarizeVivaAggregateInsights(viva.turns, viva.topics);
  viva.overallStrengths = insights.overallStrengths;
  viva.overallWeaknesses = insights.overallWeaknesses;
  viva.recommendedTopics = insights.recommendedTopics;

  if (['COMPLETED', 'REVIEWED'].includes(viva.status)) {
    viva.performanceLevel = computePerformanceLevel(pct);
  }
}

export async function generateVivaQuestionsForSession({
  user,
  vivaId,
  count,
  topics = [],
  difficulty,
  questionTypes,
  bloomLevels,
  instructions
}) {
  const viva = await Viva.findById(vivaId).populate('subjectId', 'code name syllabusSummary units');
  if (!viva) {
    const err = new Error('Viva session not found.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }

  const hasAnsweredTurns = (viva.turns || []).some((t) => Boolean(t.answeredAt));
  if (hasAnsweredTurns || ['COMPLETED', 'REVIEWED', 'CANCELLED'].includes(viva.status)) {
    const err = new Error('Questions cannot be regenerated after a student has already answered or completed the viva.');
    err.statusCode = 409;
    err.code = 'VIVA_QUESTIONS_LOCKED';
    throw err;
  }

  const targetCount = Math.max(1, Math.min(15, Number(count || viva.maxQuestions || 4)));
  const resolvedDifficulty = normalizeEnumValue(difficulty, ['EASY', 'MEDIUM', 'HARD'], viva.difficulty || 'MEDIUM');
  const resolvedTopics =
    Array.isArray(topics) && topics.length > 0
      ? topics.map((t) => String(t || '').trim()).filter(Boolean)
      : viva.topics || [];
  const resolvedTypes =
    Array.isArray(questionTypes) && questionTypes.length > 0
      ? questionTypes
      : viva.questionTypes?.length > 0
        ? viva.questionTypes
        : ['CONCEPTUAL', 'TECHNICAL', 'APPLICATION'];
  const resolvedBlooms =
    Array.isArray(bloomLevels) && bloomLevels.length > 0
      ? bloomLevels
      : viva.bloomLevels?.length > 0
        ? viva.bloomLevels
        : ['UNDERSTAND', 'APPLY', 'ANALYZE'];

  const subjectName = `${viva.subjectId?.code || ''} - ${viva.subjectId?.name || 'Course Subject'}`.trim();
  const topicString = resolvedTopics.join(', ') || viva.subjectId?.name || viva.title;
  const defaultPerQuestionMarks = Number(
    (Math.max(1, Number(viva.maxTotalScore || targetCount * 10)) / targetCount).toFixed(2)
  );

  let retrieval = { hasSufficientContext: false, chunks: [], contextText: '', avgScore: 0 };
  try {
    retrieval = await retrieveAcademicContext({
      user,
      query: `${viva.subjectId?.name || ''} ${topicString} ${viva.title}`,
      subjectId: viva.subjectId?._id,
      topK: 6
    });
  } catch {
    // Fallback cleanly to subject syllabus metadata
  }

  const syllabusFallback = buildSyllabusFallbackContext(viva, subjectName, topicString);
  const contextText = retrieval.hasSufficientContext
    ? `${retrieval.contextText}\n\n${viva.syllabusNotes ? `Additional Faculty Notes:\n${viva.syllabusNotes}` : ''}`.trim()
    : syllabusFallback;

  const extraInstructions = String(instructions || viva.instructions || '').trim();

  const prompt = `Generate EXACTLY ${targetCount} distinct, non-repetitive, syllabus-grounded oral viva examination questions for "${subjectName}".
Viva Title: ${viva.title}
${viva.courseName ? `Course: ${viva.courseName}` : ''}
Selected Topics / Modules: ${topicString}
Target Difficulty: ${resolvedDifficulty}
Allowed Question Types: ${resolvedTypes.join(', ')}
Target Bloom's Taxonomy Levels: ${resolvedBlooms.join(', ')}
Default Marks per Question: ${defaultPerQuestionMarks}
Evaluation Criteria: ${viva.evaluationCriteria || 'Technical correctness, conceptual understanding, completeness, relevance, problem-solving, clarity, and technical terminology.'}
${extraInstructions ? `Additional Faculty Instructions: ${extraInstructions}` : ''}

GROUNDED SYLLABUS & COURSE CONTEXT:
${contextText}

Return strictly valid JSON containing a "questions" array of ${targetCount} objects. Each object MUST include:
- questionText: clear, specific oral examination question (spoken-friendly, probing real understanding)
- questionType: one of ${resolvedTypes.join(', ')}
- difficulty: "EASY", "MEDIUM", or "HARD"
- bloomLevel: one of ${resolvedBlooms.join(', ')}
- topic: specific syllabus topic tested
- maximumMarks: positive numeric marks (default ${defaultPerQuestionMarks})
- expectedAnswer: concise, technically accurate reference answer for faculty review & AI grading
- evaluationCriteria: concise rubric describing what earns full vs partial credit
- expectedKeyPoints: array of 3-5 key technical points expected in a strong answer
- citedChunkIndices: array of 0-based source chunk indices used (or [] if using syllabus metadata)`;

  const res = await generateStructuredJSONWithGemini({
    user,
    feature: 'VIVA_QUESTION_SET',
    systemInstruction: VIVA_QUESTION_SYSTEM_INSTRUCTION,
    prompt,
    responseSchema: VIVA_QUESTION_SET_GEMINI_SCHEMA,
    zodSchema: VivaQuestionSetZodSchema,
    cacheable: false,
    metadata: {
      vivaId: String(viva._id),
      subjectName,
      requestedCount: targetCount,
      ragGrounded: retrieval.hasSufficientContext
    }
  });

  const rawQuestions = Array.isArray(res.data?.questions) ? res.data.questions : [];
  const validated = [];
  const seenPrompts = [];

  for (let i = 0; i < rawQuestions.length && validated.length < targetCount; i += 1) {
    const raw = rawQuestions[i];
    const check = validateVivaQuestionItem(raw, {
      difficulty: resolvedDifficulty,
      questionType: resolvedTypes[i % resolvedTypes.length],
      bloomLevel: resolvedBlooms[i % resolvedBlooms.length],
      topic: resolvedTopics[i % Math.max(1, resolvedTopics.length)] || viva.subjectId?.name || '',
      maximumMarks: defaultPerQuestionMarks,
      evaluationCriteria: viva.evaluationCriteria || ''
    });
    if (!check.valid) continue;
    if (isDuplicateQuestion(check.item.questionText, seenPrompts)) continue;

    if (retrieval.hasSufficientContext) {
      check.item.citations = buildVerifiedCitations(
        retrieval.chunks,
        raw.citedChunkIndices || [],
        check.item.questionText
      );
    }

    seenPrompts.push(check.item.questionText);
    validated.push(check.item);
  }

  if (validated.length === 0) {
    const err = new Error('AI returned an empty or invalid set of viva questions. Please retry question generation.');
    err.statusCode = 502;
    err.code = 'AI_INVALID_QUESTIONS';
    throw err;
  }

  viva.questions = validated;
  viva.maxQuestions = validated.length;
  viva.maxTotalScore = Number(
    validated.reduce((sum, q) => sum + Number(q.maximumMarks || defaultPerQuestionMarks), 0).toFixed(2)
  );
  viva.ragGrounded = viva.ragGrounded || retrieval.hasSufficientContext;
  if (retrieval.avgScore > 0) {
    viva.groundingScore = retrieval.avgScore;
  }
  viva.participantEvents.push({
    userId: user._id,
    role: user.role,
    action: 'AI_QUESTIONS_GENERATED',
    at: new Date(),
    detail: `Generated ${validated.length} AI viva question(s) via ${res.model || 'Gemini'}.`
  });

  await viva.save();
  return {
    viva,
    questions: viva.questions,
    model: res.model,
    provider: res.provider
  };
}

export async function updateVivaQuestions({ user, vivaId, questions }) {
  const viva = await Viva.findById(vivaId).populate('subjectId', 'code name semester syllabusSummary units');
  if (!viva) {
    const err = new Error('Viva session not found.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }

  const hasAnsweredTurns = (viva.turns || []).some((t) => Boolean(t.answeredAt));
  if (!['DRAFT', 'SCHEDULED'].includes(viva.status) || hasAnsweredTurns) {
    const err = new Error('Viva questions can only be edited while the session is in DRAFT or SCHEDULED state before student answers are submitted.');
    err.statusCode = 409;
    err.code = 'VIVA_QUESTIONS_LOCKED';
    throw err;
  }

  if (!Array.isArray(questions) || questions.length === 0) {
    const err = new Error('At least one valid viva question is required.');
    err.statusCode = 400;
    err.code = 'VALIDATION_ERROR';
    throw err;
  }
  if (questions.length > 15) {
    const err = new Error('A viva session can contain at most 15 questions.');
    err.statusCode = 400;
    err.code = 'VALIDATION_ERROR';
    throw err;
  }

  const normalizedList = [];
  const seenPrompts = [];

  for (let i = 0; i < questions.length; i += 1) {
    const check = validateVivaQuestionItem(questions[i], {
      difficulty: viva.difficulty || 'MEDIUM',
      questionType: viva.questionTypes?.[i % Math.max(1, (viva.questionTypes || []).length)] || 'CONCEPTUAL',
      bloomLevel: viva.bloomLevels?.[i % Math.max(1, (viva.bloomLevels || []).length)] || 'UNDERSTAND',
      topic: viva.topics?.[i % Math.max(1, (viva.topics || []).length)] || '',
      maximumMarks: 10,
      evaluationCriteria: viva.evaluationCriteria || ''
    });
    if (!check.valid) {
      const err = new Error(`Question ${i + 1}: ${check.error}`);
      err.statusCode = 400;
      err.code = 'VALIDATION_ERROR';
      throw err;
    }
    if (isDuplicateQuestion(check.item.questionText, seenPrompts)) {
      const err = new Error(`Question ${i + 1} duplicates an earlier question prompt.`);
      err.statusCode = 400;
      err.code = 'DUPLICATE_QUESTION';
      throw err;
    }
    seenPrompts.push(check.item.questionText);
    normalizedList.push(check.item);
  }

  viva.questions = normalizedList;
  viva.maxQuestions = normalizedList.length;
  viva.maxTotalScore = Number(
    normalizedList.reduce((sum, q) => sum + Number(q.maximumMarks || 10), 0).toFixed(2)
  );
  viva.participantEvents.push({
    userId: user._id,
    role: user.role,
    action: 'FACULTY_QUESTIONS_UPDATED',
    at: new Date(),
    detail: `Updated ${normalizedList.length} viva question(s) (max marks: ${viva.maxTotalScore}).`
  });

  await viva.save();
  return viva;
}

export async function publishVivaSession({ user, vivaId, allowAdaptiveWithoutPreset = false }) {
  const viva = await Viva.findById(vivaId)
    .populate('subjectId', 'code name semester syllabusSummary units')
    .populate('studentId', 'name email rollNumber')
    .populate('facultyId', 'name email');
  if (!viva) {
    const err = new Error('Viva session not found.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }

  if (['COMPLETED', 'REVIEWED', 'CANCELLED', 'MISSED'].includes(viva.status)) {
    const err = new Error(`Cannot publish a viva session that is already ${viva.status}.`);
    err.statusCode = 409;
    err.code = 'VIVA_CLOSED';
    throw err;
  }

  const questionCount = Array.isArray(viva.questions) ? viva.questions.length : 0;
  if (questionCount === 0 && !allowAdaptiveWithoutPreset) {
    const err = new Error('Generate or add at least one viva question before publishing to students.');
    err.statusCode = 400;
    err.code = 'QUESTIONS_REQUIRED';
    throw err;
  }

  const wasDraft = viva.status === 'DRAFT' || viva.publicationStatus === 'DRAFT';
  viva.publicationStatus = 'PUBLISHED';
  if (viva.status === 'DRAFT') {
    viva.status = 'SCHEDULED';
  }
  viva.participantEvents.push({
    userId: user._id,
    role: user.role,
    action: 'VIVA_PUBLISHED',
    at: new Date(),
    detail: `Published viva to student with ${questionCount || viva.maxQuestions} question(s).`
  });

  await viva.save();

  if (wasDraft) {
    const studentLink = viva.deliveryFormat === 'LIVE_VIDEO' ? `/student/viva/room/${viva._id}` : '/student/viva';
    await notifyUsers({
      recipientIds: [viva.studentId?._id || viva.studentId],
      senderId: user._id,
      type: 'VIVA',
      title: `AI Viva Assigned: ${viva.title}`,
      message: `Your faculty has published an AI oral viva ("${viva.title}", ${questionCount || viva.maxQuestions} questions, ${viva.durationMinutes} min).`,
      link: studentLink
    });
  }

  return viva;
}

export async function completeGroundedVivaSession({ user, vivaId, reason = 'Session completed by student.' }) {
  const viva = await Viva.findById(vivaId).populate('subjectId', 'code name syllabusSummary units');
  if (!viva) {
    const err = new Error('Viva session not found.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }
  if (user.role === 'STUDENT' && String(viva.studentId) !== String(user._id)) {
    const err = new Error('You are not authorized to access this viva session.');
    err.statusCode = 403;
    err.code = 'FORBIDDEN';
    throw err;
  }
  if (['COMPLETED', 'REVIEWED'].includes(viva.status)) {
    return viva;
  }
  if (viva.status !== 'IN_PROGRESS') {
    const err = new Error('Only an in-progress viva session can be completed.');
    err.statusCode = 400;
    err.code = 'VIVA_NOT_IN_PROGRESS';
    throw err;
  }

  viva.status = 'COMPLETED';
  viva.endedAt = new Date();
  viva.processingTurnNumber = null;
  recalculateVivaMetrics(viva);

  const answeredCount = viva.turns.filter((t) => t.answeredAt).length;
  if (!viva.aiSummary) {
    viva.aiSummary =
      answeredCount > 0
        ? `Viva finalized after ${answeredCount} answered question(s) (${reason}). Advisory AI evaluation saved; awaiting Faculty confirmation.`
        : `Viva session ended before responses were recorded (${reason}).`;
  }
  if (!viva.examinerClosing) {
    viva.examinerClosing =
      'Thank you for participating in this viva voce examination. Your transcript and evaluation report have been recorded for faculty review.';
  }
  viva.participantEvents.push({
    userId: user._id,
    role: user.role,
    action: 'ASYNC_VIVA_COMPLETED',
    at: new Date(),
    detail: String(reason || '').slice(0, 300)
  });

  await viva.save();
  return viva;
}

export async function startGroundedVivaSession({ user, vivaId }) {
  const viva = await Viva.findById(vivaId).populate('subjectId', 'code name syllabusSummary units');
  if (!viva) {
    const err = new Error('Viva session not found.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }
  if (String(viva.studentId) !== String(user._id)) {
    const err = new Error('You are not authorized to access this viva session.');
    err.statusCode = 403;
    err.code = 'FORBIDDEN';
    throw err;
  }

  if (viva.status === 'DRAFT' || viva.publicationStatus === 'DRAFT') {
    const err = new Error('This viva examination has not been published by faculty yet.');
    err.statusCode = 403;
    err.code = 'VIVA_NOT_PUBLISHED';
    throw err;
  }

  // Session recovery on page refresh / reconnection
  if (viva.status === 'IN_PROGRESS' && viva.turns.length > 0) {
    if (viva.expiresAt && Date.now() > new Date(viva.expiresAt).getTime()) {
      return completeGroundedVivaSession({
        user,
        vivaId: viva._id,
        reason: 'Examination timer expired.'
      });
    }
    return viva;
  }
  if (['COMPLETED', 'REVIEWED'].includes(viva.status)) {
    const err = new Error('This viva is already complete.');
    err.statusCode = 409;
    err.code = 'VIVA_ALREADY_COMPLETED';
    throw err;
  }
  if (['CANCELLED', 'MISSED'].includes(viva.status)) {
    const err = new Error(`This viva session is ${viva.status.toLowerCase()} and cannot be started.`);
    err.statusCode = 409;
    err.code = 'VIVA_UNAVAILABLE';
    throw err;
  }

  // Enforce single active async viva session per student when configured
  if (viva.singleActiveSession !== false) {
    const otherActive = await Viva.findOne({
      _id: { $ne: viva._id },
      studentId: user._id,
      deliveryFormat: 'ASYNC_ORAL',
      status: 'IN_PROGRESS',
      $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }]
    })
      .select('_id title')
      .lean();
    if (otherActive) {
      const err = new Error(
        `You already have an active viva session in progress ("${otherActive.title}"). Please complete or resume it before starting another.`
      );
      err.statusCode = 409;
      err.code = 'ACTIVE_SESSION_EXISTS';
      err.activeVivaId = String(otherActive._id);
      throw err;
    }
  }

  const subjectName = `${viva.subjectId.code} - ${viva.subjectId.name}`;
  const now = new Date();
  const durationMs = Math.max(5, Number(viva.durationMinutes || 20)) * 60 * 1000;

  // Fast, deterministic start when faculty has already generated/curated AI viva questions
  if (Array.isArray(viva.questions) && viva.questions.length > 0) {
    const firstQ = viva.questions[0];
    const resolvedTopic = String(firstQ.topic || viva.topics?.[0] || viva.subjectId.name || '').trim();
    const resolvedBloom = normalizeEnumValue(firstQ.bloomLevel, BLOOM_LEVELS, 'UNDERSTAND');
    const resolvedQType = normalizeEnumValue(firstQ.questionType, QUESTION_TYPES, 'CONCEPTUAL');
    const resolvedDiff = normalizeEnumValue(firstQ.difficulty, ['EASY', 'MEDIUM', 'HARD'], viva.difficulty || 'MEDIUM');
    const firstMaxMarks = Number(firstQ.maximumMarks || 10);

    viva.status = 'IN_PROGRESS';
    viva.evaluationStatus = 'IN_PROGRESS';
    viva.startedAt = viva.startedAt || now;
    viva.expiresAt = new Date(viva.startedAt.getTime() + durationMs);
    viva.maxQuestions = viva.questions.length;
    viva.maxTotalScore = Number(
      viva.questions.reduce((sum, q) => sum + Number(q.maximumMarks || 10), 0).toFixed(2)
    );
    viva.currentDifficulty = resolvedDiff;
    viva.examinerGreeting =
      viva.examinerGreeting ||
      `Welcome to your ${subjectName} oral viva examination ("${viva.title}"). You will answer ${viva.questions.length} syllabus-grounded question(s) within ${viva.durationMinutes} minutes. Explain your reasoning clearly and concisely.`;

    if (resolvedTopic && !viva.coveredTopics.includes(resolvedTopic)) {
      viva.coveredTopics.push(resolvedTopic);
    }
    viva.difficultyHistory = [
      {
        questionNumber: 1,
        difficulty: resolvedDiff,
        bloomLevel: resolvedBloom,
        action: 'OPENING',
        scoreRatio: null
      }
    ];
    viva.turns.push({
      questionId: firstQ.questionId || makeShortId('VQ'),
      questionNumber: 1,
      topic: resolvedTopic,
      question: firstQ.questionText,
      questionType: resolvedQType,
      bloomLevel: resolvedBloom,
      difficulty: resolvedDiff,
      adaptiveAction: 'OPENING',
      expectedKeyPoints: firstQ.expectedKeyPoints || [],
      focusRubric: firstQ.evaluationCriteria || viva.evaluationCriteria || '',
      modelAnswer: firstQ.expectedAnswer || '',
      citations: firstQ.citations || [],
      evaluationStatus: 'UNANSWERED',
      evaluationResult: {
        awardedMarks: null,
        maximumMarks: firstMaxMarks,
        correctness: 'PENDING',
        explanation: '',
        feedback: '',
        evaluatedAt: null
      },
      maxScore: firstMaxMarks,
      askedAt: now
    });
    viva.participantEvents.push({
      userId: user._id,
      role: user.role,
      action: 'ASYNC_VIVA_STARTED',
      at: now,
      detail: `Started AI Viva with ${viva.questions.length} prepared question(s) (${viva.durationMinutes} min).`
    });

    await viva.save();
    return viva;
  }

  // Dynamic adaptive opening question generation when no preset question set was generated beforehand
  const topicString = (viva.topics || []).join(', ') || viva.subjectId.name;
  const firstTopic = selectNextUncoveredTopic(viva.topics, [], viva.subjectId.name);
  const firstQuestionType = selectNextQuestionType({
    configuredTypes: viva.questionTypes,
    adaptiveAction: 'OPENING',
    turnIndex: 0
  });
  const firstBloom = normalizeEnumValue(viva.bloomLevels?.[0], BLOOM_LEVELS, 'UNDERSTAND');
  const perQuestionMarks = Number((Math.max(1, viva.maxTotalScore || 40) / Math.max(1, viva.maxQuestions || 4)).toFixed(2));

  // Retrieve grounded context via shared RAG retrieval engine
  let retrieval = { hasSufficientContext: false, chunks: [], contextText: '', avgScore: 0 };
  try {
    retrieval = await retrieveAcademicContext({
      user,
      query: `${viva.subjectId.name} ${firstTopic} ${topicString} ${viva.title}`,
      subjectId: viva.subjectId._id,
      topK: 4
    });
  } catch {
    // Allow fallback to syllabus metadata if student has no uploaded RAG docs yet
  }

  const syllabusFallback = buildSyllabusFallbackContext(viva, subjectName, topicString);
  const contextText = retrieval.hasSufficientContext
    ? `${retrieval.contextText}\n\n${viva.syllabusNotes ? `Additional Faculty Notes:\n${viva.syllabusNotes}` : ''}`.trim()
    : syllabusFallback;

  const formattedMessages = await vivaQuestionPromptTemplate.formatMessages({
    subjectName,
    courseName: viva.courseName || viva.subjectId.name,
    topics: topicString,
    targetTopic: firstTopic,
    difficulty: viva.difficulty,
    questionType: firstQuestionType,
    bloomLevel: firstBloom,
    evaluationCriteria:
      viva.evaluationCriteria ||
      'Technical correctness, conceptual understanding, completeness, relevance, problem-solving, clarity, and technical terminology.',
    questionNumber: 1,
    maxQuestions: viva.maxQuestions,
    priorQuestions: 'None (Opening Question)',
    priorTranscript: 'None (Opening Question)',
    contextText
  });

  const humanPrompt = formattedMessages
    .filter((m) => m._getType() !== 'system')
    .map((m) => String(m.content || ''))
    .join('\n\n');

  const qRes = await generateStructuredJSONWithGemini({
    user,
    feature: 'VIVA_QUESTION',
    systemInstruction: VIVA_QUESTION_SYSTEM_INSTRUCTION,
    prompt: humanPrompt,
    responseSchema: VIVA_QUESTION_GEMINI_SCHEMA,
    zodSchema: VivaQuestionZodSchema,
    cacheable: false,
    metadata: { vivaId: String(viva._id), subjectName, ragGrounded: retrieval.hasSufficientContext }
  });

  const citations = retrieval.hasSufficientContext
    ? buildVerifiedCitations(retrieval.chunks, qRes.data.citedChunkIndices || [], qRes.data.question)
    : [];

  const resolvedTopic = String(qRes.data.topic || firstTopic || '').trim();
  const resolvedBloom = normalizeEnumValue(qRes.data.bloomLevel, BLOOM_LEVELS, firstBloom);
  const resolvedQType = normalizeEnumValue(qRes.data.questionType, QUESTION_TYPES, firstQuestionType);

  viva.status = 'IN_PROGRESS';
  viva.evaluationStatus = 'IN_PROGRESS';
  viva.startedAt = viva.startedAt || now;
  viva.expiresAt = new Date(viva.startedAt.getTime() + durationMs);
  viva.currentDifficulty = viva.difficulty || 'MEDIUM';
  viva.ragGrounded = retrieval.hasSufficientContext;
  viva.groundingScore = retrieval.avgScore || 0;
  viva.examinerGreeting =
    String(qRes.data.examinerGreeting || '').trim() ||
    `Welcome to your ${subjectName} oral viva examination ("${viva.title}"). We will go through ${viva.maxQuestions} adaptive questions within ${viva.durationMinutes} minutes. Take a moment to think clearly and explain your reasoning step by step.`;
  if (resolvedTopic && !viva.coveredTopics.includes(resolvedTopic)) {
    viva.coveredTopics.push(resolvedTopic);
  }
  viva.difficultyHistory = [
    {
      questionNumber: 1,
      difficulty: viva.currentDifficulty,
      bloomLevel: resolvedBloom,
      action: 'OPENING',
      scoreRatio: null
    }
  ];
  viva.turns.push({
    questionId: makeShortId('VQ'),
    questionNumber: 1,
    topic: resolvedTopic,
    question: qRes.data.question.trim(),
    questionType: resolvedQType,
    bloomLevel: resolvedBloom,
    difficulty: viva.currentDifficulty,
    adaptiveAction: 'OPENING',
    expectedKeyPoints: qRes.data.expectedKeyPoints || [],
    focusRubric: qRes.data.focusRubric || '',
    modelAnswer: qRes.data.modelAnswer || '',
    citations,
    evaluationStatus: 'UNANSWERED',
    evaluationResult: {
      awardedMarks: null,
      maximumMarks: perQuestionMarks,
      correctness: 'PENDING',
      explanation: '',
      feedback: '',
      evaluatedAt: null
    },
    maxScore: perQuestionMarks,
    askedAt: now
  });
  viva.participantEvents.push({
    userId: user._id,
    role: user.role,
    action: 'ASYNC_VIVA_STARTED',
    at: now,
    detail: `Started AI Viva with ${viva.maxQuestions} questions (${viva.durationMinutes} min).`
  });

  await viva.save();
  return viva;
}

export async function transcribeVivaAudioResponse({
  user,
  vivaId,
  audioBuffer,
  mimeType,
  language = 'en-IN',
  preferredProvider = ''
}) {
  const buf = Buffer.isBuffer(audioBuffer) ? audioBuffer : Buffer.from(audioBuffer || []);
  if (buf.length < 100) {
    const err = new Error('Recorded audio is empty or too short. Please record clearly or type your response.');
    err.statusCode = 400;
    err.code = 'EMPTY_AUDIO';
    throw err;
  }

  const viva = await Viva.findById(vivaId).lean();
  if (!viva) {
    const err = new Error('Viva session not found.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }
  if (String(viva.studentId) !== String(user._id)) {
    const err = new Error('Forbidden.');
    err.statusCode = 403;
    err.code = 'FORBIDDEN';
    throw err;
  }
  if (viva.status !== 'IN_PROGRESS') {
    const err = new Error('Viva session is not currently in progress.');
    err.statusCode = 400;
    err.code = 'VIVA_NOT_IN_PROGRESS';
    throw err;
  }

  return transcribeAudioBuffer({
    audioBuffer: buf,
    mimeType,
    language: language || viva.voiceLanguage || 'en-IN',
    preferredProvider
  });
}

export async function saveVivaAnswerDraft({
  user,
  vivaId,
  answerText = '',
  questionId = '',
  questionNumber = null
}) {
  const viva = await Viva.findById(vivaId);
  if (!viva) {
    const err = new Error('Viva session not found.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }
  if (String(viva.studentId) !== String(user._id)) {
    const err = new Error('Forbidden.');
    err.statusCode = 403;
    err.code = 'FORBIDDEN';
    throw err;
  }
  if (viva.status !== 'IN_PROGRESS' || !Array.isArray(viva.turns) || viva.turns.length === 0) {
    const err = new Error('Viva session is not currently in progress.');
    err.statusCode = 400;
    err.code = 'VIVA_NOT_IN_PROGRESS';
    throw err;
  }

  const currentTurn = viva.turns[viva.turns.length - 1];
  if (!currentTurn || currentTurn.answeredAt) {
    const err = new Error('No open question is awaiting an answer.');
    err.statusCode = 409;
    err.code = 'TURN_ALREADY_ANSWERED';
    throw err;
  }

  if (questionId && currentTurn.questionId && String(questionId) !== String(currentTurn.questionId)) {
    const err = new Error('Draft questionId does not match the active viva question.');
    err.statusCode = 400;
    err.code = 'QUESTION_MISMATCH';
    throw err;
  }
  if (
    questionNumber !== null &&
    questionNumber !== undefined &&
    Number(questionNumber) !== Number(currentTurn.questionNumber)
  ) {
    const err = new Error('Draft questionNumber does not match the active viva question.');
    err.statusCode = 400;
    err.code = 'QUESTION_MISMATCH';
    throw err;
  }

  currentTurn.draftAnswer = String(answerText || '').slice(0, 10000);
  currentTurn.draftUpdatedAt = new Date();
  await viva.save();

  return {
    questionId: currentTurn.questionId || '',
    questionNumber: currentTurn.questionNumber,
    draftAnswer: currentTurn.draftAnswer,
    draftUpdatedAt: currentTurn.draftUpdatedAt
  };
}

export async function submitGroundedVivaAnswer({
  user,
  vivaId,
  answerText,
  responseMode = 'TEXT',
  transcript = '',
  audioDurationSeconds = 0,
  questionId = '',
  questionNumber = null
}) {
  const cleanAnswer = String(answerText || '').trim();
  if (cleanAnswer.length < 3) {
    const err = new Error('Please provide an oral or written response (minimum 3 characters).');
    err.statusCode = 400;
    err.code = 'VALIDATION_ERROR';
    throw err;
  }

  const preCheck = await Viva.findById(vivaId).select('studentId status turns processingTurnNumber expiresAt').lean();
  if (!preCheck) {
    const err = new Error('Viva session not found.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }
  if (String(preCheck.studentId) !== String(user._id)) {
    const err = new Error('Forbidden.');
    err.statusCode = 403;
    err.code = 'FORBIDDEN';
    throw err;
  }
  if (preCheck.status !== 'IN_PROGRESS' || !Array.isArray(preCheck.turns) || preCheck.turns.length === 0) {
    const err = new Error('Start the viva before submitting answers.');
    err.statusCode = 400;
    err.code = 'VIVA_NOT_IN_PROGRESS';
    throw err;
  }

  const latestTurnMeta = preCheck.turns[preCheck.turns.length - 1];
  if (latestTurnMeta.answeredAt) {
    const err = new Error('This turn has already been answered.');
    err.statusCode = 409;
    err.code = 'TURN_ALREADY_ANSWERED';
    throw err;
  }
  if (questionId && latestTurnMeta.questionId && String(questionId) !== String(latestTurnMeta.questionId)) {
    const err = new Error('Submitted questionId does not match the active viva question.');
    err.statusCode = 400;
    err.code = 'QUESTION_MISMATCH';
    throw err;
  }
  if (
    questionNumber !== null &&
    questionNumber !== undefined &&
    Number(questionNumber) !== Number(latestTurnMeta.questionNumber)
  ) {
    const err = new Error('Submitted questionNumber does not match the active viva question.');
    err.statusCode = 400;
    err.code = 'QUESTION_MISMATCH';
    throw err;
  }

  // Atomic per-turn lock prevents duplicate/concurrent submissions on double-click or race conditions
  const locked = await Viva.findOneAndUpdate(
    {
      _id: vivaId,
      status: 'IN_PROGRESS',
      $or: [{ processingTurnNumber: null }, { processingTurnNumber: { $exists: false } }]
    },
    { $set: { processingTurnNumber: latestTurnMeta.questionNumber } },
    { returnDocument: 'after' }
  ).populate('subjectId', 'code name syllabusSummary units');

  if (!locked) {
    const err = new Error('Your previous response is still being evaluated. Please wait a moment.');
    err.statusCode = 409;
    err.code = 'DUPLICATE_SUBMISSION';
    throw err;
  }

  try {
    const viva = locked;
    const currentTurn = viva.turns[viva.turns.length - 1];
    if (!currentTurn || currentTurn.answeredAt) {
      const err = new Error('This turn has already been answered.');
      err.statusCode = 409;
      err.code = 'TURN_ALREADY_ANSWERED';
      throw err;
    }

    const hasPresetQuestions = Array.isArray(viva.questions) && viva.questions.length > 0;
    const effectiveMaxQuestions = hasPresetQuestions ? viva.questions.length : viva.maxQuestions;
    const timerExpired = Boolean(viva.expiresAt && Date.now() > new Date(viva.expiresAt).getTime());
    const isFinalTurn = viva.turns.length >= effectiveMaxQuestions || timerExpired;
    const normalizedMode = responseMode === 'VOICE' ? 'VOICE' : 'TEXT';
    const normalizedTranscript = transcript || (normalizedMode === 'VOICE' ? cleanAnswer : '');
    const normalizedAudioSecs = Math.max(0, Number(audioDurationSeconds || 0));

    // PERSIST-FIRST GUARANTEE:
    // Save student answer to MongoDB BEFORE invoking Gemini so answers are never lost on AI outage.
    if (hasPresetQuestions || isFinalTurn) {
      currentTurn.studentAnswer = cleanAnswer;
      currentTurn.draftAnswer = '';
      currentTurn.responseMode = normalizedMode;
      currentTurn.transcript = normalizedTranscript;
      currentTurn.audioDurationSeconds = normalizedAudioSecs;
      currentTurn.answeredAt = new Date();
      currentTurn.evaluationStatus = 'PENDING';
      currentTurn.evaluationError = '';
      currentTurn.evaluationResult = {
        awardedMarks: null,
        maximumMarks: currentTurn.maxScore,
        correctness: 'PENDING',
        explanation: '',
        feedback: '',
        evaluatedAt: null
      };
      await viva.save();
    } else {
      // Preserve draft answer in DB for dynamic adaptive non-final turns in case Gemini fails before follow-up generation
      currentTurn.draftAnswer = cleanAnswer;
      currentTurn.draftUpdatedAt = new Date();
      await viva.save();
    }

    const subjectName = `${viva.subjectId.code} - ${viva.subjectId.name}`;
    const priorQuestions = viva.turns.map((t) => t.question);
    const priorTranscript = viva.turns
      .slice(0, -1)
      .map(
        (t) =>
          `Q${t.questionNumber} [${t.difficulty}/${t.bloomLevel}]: ${t.question} | A: ${t.studentAnswer} | Score: ${t.aiSuggestedScore ?? 'PENDING'}/${t.maxScore}`
      )
      .join('\n');

    const nextTargetTopic = selectNextUncoveredTopic(viva.topics, viva.coveredTopics, viva.subjectId.name);
    const previewNextType = selectNextQuestionType({
      configuredTypes: viva.questionTypes,
      adaptiveAction: 'MAINTAIN',
      turnIndex: viva.turns.length
    });
    const previewNextBloom = normalizeEnumValue(
      viva.bloomLevels?.[viva.turns.length % Math.max(1, (viva.bloomLevels || []).length)],
      BLOOM_LEVELS,
      currentTurn.bloomLevel || 'APPLY'
    );

    // Shared RAG retrieval to ground viva evaluation & next adaptive follow-up question
    let retrieval = { hasSufficientContext: false, chunks: [], contextText: '', avgScore: 0 };
    try {
      retrieval = await retrieveAcademicContext({
        user,
        query: `${currentTurn.question} ${nextTargetTopic} ${(viva.topics || []).join(' ')} ${cleanAnswer.slice(0, 300)}`,
        subjectId: viva.subjectId._id,
        topK: 4
      });
    } catch {
      // Fallback cleanly if no RAG documents exist for this subject
    }

    const syllabusFallback = buildSyllabusFallbackContext(
      viva,
      subjectName,
      (viva.topics || []).join(', ') || viva.subjectId.name
    );
    const contextText = retrieval.hasSufficientContext
      ? `${retrieval.contextText}\n\n${viva.syllabusNotes ? `Additional Faculty Notes:\n${viva.syllabusNotes}` : ''}`.trim()
      : syllabusFallback;

    const formattedMessages = await vivaEvaluationPromptTemplate.formatMessages({
      subjectName,
      courseName: viva.courseName || viva.subjectId.name,
      topics: (viva.topics || []).join(', ') || viva.subjectId.name,
      difficulty: currentTurn.difficulty || viva.currentDifficulty || viva.difficulty,
      questionType: currentTurn.questionType || 'CONCEPTUAL',
      bloomLevel: currentTurn.bloomLevel || 'UNDERSTAND',
      evaluationCriteria:
        currentTurn.focusRubric ||
        viva.evaluationCriteria ||
        'Technical correctness, conceptual understanding, completeness, relevance, problem-solving, clarity, and technical terminology.',
      priorQuestions: priorQuestions.map((q, i) => `${i + 1}. ${q}`).join('\n'),
      priorTranscript: priorTranscript || 'None',
      question: currentTurn.question,
      expectedKeyPoints: (currentTurn.expectedKeyPoints || []).join('; ') || 'Conceptual rigor and clarity',
      focusRubric: currentTurn.focusRubric || 'Evaluate accuracy, depth, terminology, and completeness.',
      studentAnswer: cleanAnswer,
      maxScore: currentTurn.maxScore,
      isFinalTurn: isFinalTurn || hasPresetQuestions ? 'YES' : 'NO',
      nextTargetTopic,
      nextQuestionType: previewNextType,
      nextBloomLevel: previewNextBloom,
      adaptiveGuidance:
        'If student score >= 80%, increase difficulty and ask a deeper application/analysis question. If 50-79%, ask a targeted clarification or elaboration follow-up on missing concepts. If < 50%, simplify to verify foundational conceptual understanding.',
      contextText
    });

    const humanPrompt = formattedMessages
      .filter((m) => m._getType() !== 'system')
      .map((m) => String(m.content || ''))
      .join('\n\n');

    let evalRes = null;
    let evalFailed = false;
    let evalErrorMessage = '';

    try {
      evalRes = await generateStructuredJSONWithGemini({
        user,
        feature: 'VIVA_EVALUATION',
        systemInstruction: VIVA_EVALUATION_SYSTEM_INSTRUCTION,
        prompt: humanPrompt,
        responseSchema: VIVA_TURN_EVAL_GEMINI_SCHEMA,
        zodSchema: VivaTurnEvalZodSchema,
        containsPersonalData: true,
        cacheable: false,
        metadata: { vivaId: String(viva._id), isFinalTurn, ragGrounded: retrieval.hasSufficientContext }
      });
    } catch (aiErr) {
      if (!hasPresetQuestions && !isFinalTurn) {
        // Dynamic adaptive non-final turn needs AI to continue safely; draftAnswer is already saved in DB
        throw aiErr;
      }
      evalFailed = true;
      evalErrorMessage = String(aiErr?.message || 'AI evaluation temporarily unavailable.').slice(0, 500);
    }

    let adaptive = {
      action: 'MAINTAIN',
      nextDifficulty: currentTurn.difficulty || viva.currentDifficulty || 'MEDIUM',
      nextBloom: currentTurn.bloomLevel || 'UNDERSTAND',
      scoreRatio: null,
      directive: ''
    };

    if (!evalFailed && evalRes?.data) {
      const normalized = validateAndNormalizeEvaluation(evalRes.data, currentTurn.maxScore);
      const wordCount = cleanAnswer.split(/\s+/).filter(Boolean).length;

      adaptive = computeAdaptiveDecision({
        score: normalized.suggestedScore,
        maxScore: currentTurn.maxScore,
        currentDifficulty: currentTurn.difficulty || viva.currentDifficulty || viva.difficulty,
        currentBloom: currentTurn.bloomLevel || 'UNDERSTAND',
        configuredBlooms: viva.bloomLevels,
        answerWordCount: wordCount,
        missingConceptsCount: normalized.missingConcepts.length
      });

      currentTurn.studentAnswer = cleanAnswer;
      currentTurn.draftAnswer = '';
      currentTurn.responseMode = normalizedMode;
      currentTurn.transcript = normalizedTranscript;
      currentTurn.audioDurationSeconds = normalizedAudioSecs;
      currentTurn.aiFeedback = normalized.feedback;
      currentTurn.aiSuggestedScore = normalized.suggestedScore;
      currentTurn.rubricBreakdown = normalized.rubricBreakdown;
      currentTurn.evaluationBreakdown = normalized.evaluationBreakdown;
      currentTurn.strengths = normalized.strengths;
      currentTurn.weaknesses = normalized.weaknesses;
      currentTurn.improvementAreas = normalized.improvementAreas;
      currentTurn.missingConcepts = normalized.missingConcepts;
      currentTurn.incorrectExplanations = normalized.incorrectExplanations;
      currentTurn.suggestions = normalized.suggestions;
      if (normalized.modelAnswer) {
        currentTurn.modelAnswer = normalized.modelAnswer;
      }
      if (retrieval.hasSufficientContext) {
        currentTurn.citations = buildVerifiedCitations(
          retrieval.chunks,
          evalRes.data.citedChunkIndices || [],
          normalized.feedback
        );
      }
      currentTurn.answeredAt = currentTurn.answeredAt || new Date();
      currentTurn.evaluationStatus = 'EVALUATED';
      currentTurn.evaluationError = '';
      currentTurn.evaluationResult = {
        awardedMarks: normalized.suggestedScore,
        maximumMarks: currentTurn.maxScore,
        correctness: classifyEvaluationCorrectness(normalized.suggestedScore, currentTurn.maxScore),
        explanation: normalized.modelAnswer || currentTurn.modelAnswer || '',
        feedback: normalized.feedback,
        evaluatedAt: new Date()
      };
    } else {
      // Answer is already persisted; queue AI evaluation without blocking the student!
      currentTurn.evaluationStatus = 'PENDING_AI_EVALUATION';
      currentTurn.evaluationError = evalErrorMessage;
      currentTurn.evaluationResult = {
        awardedMarks: null,
        maximumMarks: currentTurn.maxScore,
        correctness: 'PENDING',
        explanation: '',
        feedback: 'Your answer has been saved securely. AI evaluation is pending and will be completed shortly.',
        evaluatedAt: null
      };
    }

    // Record score ratio on current difficultyHistory entry
    const histEntry = viva.difficultyHistory.find(
      (h) => Number(h.questionNumber) === Number(currentTurn.questionNumber)
    );
    if (histEntry && adaptive.scoreRatio !== null) {
      histEntry.scoreRatio = adaptive.scoreRatio;
    }

    viva.ragGrounded = viva.ragGrounded || retrieval.hasSufficientContext;
    if (retrieval.avgScore > 0) {
      viva.groundingScore = retrieval.avgScore;
    }

    if (isFinalTurn) {
      viva.status = 'COMPLETED';
      viva.endedAt = new Date();
      const hasPendingTurns = viva.turns.some(
        (t) => t.answeredAt && ['PENDING', 'PENDING_AI_EVALUATION'].includes(t.evaluationStatus)
      );
      viva.aiSummary = hasPendingTurns
        ? 'Viva completed and all student answers have been saved securely. One or more answers are queued for AI evaluation (PENDING_AI_EVALUATION).'
        : String(evalRes?.data?.overallSummary || '').trim() ||
          'Viva completed. Detailed 7-criterion advisory AI evaluation saved; awaiting Faculty review and approval.';
      viva.examinerClosing =
        String(evalRes?.data?.examinerClosing || '').trim() ||
        'Thank you for completing this viva voce examination. Your answers have been recorded for evaluation and faculty review.';
    } else if (hasPresetQuestions) {
      // Advance deterministically to the next faculty-approved AI question (works even if AI evaluation is pending)
      const nextPreset = viva.questions[viva.turns.length];
      const nextQuestionNumber = viva.turns.length + 1;
      const nextTopic = String(nextPreset.topic || nextTargetTopic || '').trim();
      const nextBloom = normalizeEnumValue(nextPreset.bloomLevel, BLOOM_LEVELS, 'UNDERSTAND');
      const nextQType = normalizeEnumValue(nextPreset.questionType, QUESTION_TYPES, 'CONCEPTUAL');
      const nextDiff = normalizeEnumValue(nextPreset.difficulty, ['EASY', 'MEDIUM', 'HARD'], viva.difficulty || 'MEDIUM');
      const nextMaxMarks = Number(nextPreset.maximumMarks || 10);

      viva.currentDifficulty = nextDiff;
      if (nextTopic && !viva.coveredTopics.includes(nextTopic)) {
        viva.coveredTopics.push(nextTopic);
      }
      viva.difficultyHistory.push({
        questionNumber: nextQuestionNumber,
        difficulty: nextDiff,
        bloomLevel: nextBloom,
        action: adaptive.action || 'MAINTAIN',
        scoreRatio: null
      });
      viva.turns.push({
        questionId: nextPreset.questionId || makeShortId('VQ'),
        questionNumber: nextQuestionNumber,
        topic: nextTopic,
        question: nextPreset.questionText,
        questionType: nextQType,
        bloomLevel: nextBloom,
        difficulty: nextDiff,
        adaptiveAction: adaptive.action || 'MAINTAIN',
        expectedKeyPoints: nextPreset.expectedKeyPoints || [],
        focusRubric: nextPreset.evaluationCriteria || viva.evaluationCriteria || '',
        modelAnswer: nextPreset.expectedAnswer || '',
        citations: nextPreset.citations || [],
        evaluationStatus: 'UNANSWERED',
        evaluationResult: {
          awardedMarks: null,
          maximumMarks: nextMaxMarks,
          correctness: 'PENDING',
          explanation: '',
          feedback: '',
          evaluatedAt: null
        },
        maxScore: nextMaxMarks,
        askedAt: new Date()
      });
    } else {
      let nextQuestionText = String(evalRes.data.followUpQuestion || '').trim();
      let nextTopic = String(evalRes.data.nextTopic || nextTargetTopic || '').trim();
      let nextExpectedKeyPoints = evalRes.data.nextExpectedKeyPoints || [];
      let nextFocusRubric = evalRes.data.nextFocusRubric || '';
      let nextModelAnswer = evalRes.data.nextModelAnswer || '';
      let nextBloom = normalizeEnumValue(evalRes.data.nextBloomLevel, BLOOM_LEVELS, adaptive.nextBloom);
      let nextQuestionType = normalizeEnumValue(
        evalRes.data.nextQuestionType,
        QUESTION_TYPES,
        selectNextQuestionType({
          configuredTypes: viva.questionTypes,
          adaptiveAction: adaptive.action,
          turnIndex: viva.turns.length
        })
      );

      // Deduplicate against previously asked questions; regenerate cleanly once if needed
      if (!nextQuestionText || isDuplicateQuestion(nextQuestionText, priorQuestions)) {
        try {
          const regenMessages = await vivaQuestionPromptTemplate.formatMessages({
            subjectName,
            courseName: viva.courseName || viva.subjectId.name,
            topics: (viva.topics || []).join(', ') || viva.subjectId.name,
            targetTopic: nextTargetTopic,
            difficulty: adaptive.nextDifficulty,
            questionType: nextQuestionType,
            bloomLevel: adaptive.nextBloom,
            evaluationCriteria:
              viva.evaluationCriteria ||
              'Technical correctness, conceptual understanding, completeness, relevance, problem-solving, clarity, and technical terminology.',
            questionNumber: viva.turns.length + 1,
            maxQuestions: viva.maxQuestions,
            priorQuestions: priorQuestions.map((q, i) => `${i + 1}. ${q}`).join('\n'),
            priorTranscript: `${priorTranscript}\nQ${currentTurn.questionNumber}: ${currentTurn.question} | A: ${cleanAnswer}`,
            contextText
          });
          const regenPrompt = regenMessages
            .filter((m) => m._getType() !== 'system')
            .map((m) => String(m.content || ''))
            .join('\n\n');
          const regenRes = await generateStructuredJSONWithGemini({
            user,
            feature: 'VIVA_QUESTION',
            systemInstruction: VIVA_QUESTION_SYSTEM_INSTRUCTION,
            prompt: `${regenPrompt}\n\nADAPTIVE DIRECTIVE: ${adaptive.directive}`,
            responseSchema: VIVA_QUESTION_GEMINI_SCHEMA,
            zodSchema: VivaQuestionZodSchema,
            cacheable: false,
            metadata: { vivaId: String(viva._id), dedupeRetry: true }
          });
          if (regenRes.data?.question && !isDuplicateQuestion(regenRes.data.question, priorQuestions)) {
            nextQuestionText = regenRes.data.question.trim();
            nextTopic = regenRes.data.topic || nextTargetTopic;
            nextExpectedKeyPoints = regenRes.data.expectedKeyPoints || nextExpectedKeyPoints;
            nextFocusRubric = regenRes.data.focusRubric || nextFocusRubric;
            nextModelAnswer = regenRes.data.modelAnswer || nextModelAnswer;
            nextBloom = normalizeEnumValue(regenRes.data.bloomLevel, BLOOM_LEVELS, adaptive.nextBloom);
            nextQuestionType = normalizeEnumValue(regenRes.data.questionType, QUESTION_TYPES, nextQuestionType);
          }
        } catch {
          // Fall back gracefully to non-duplicate topic probe below
        }
      }

      if (!nextQuestionText || isDuplicateQuestion(nextQuestionText, priorQuestions)) {
        nextTopic = nextTargetTopic;
        nextQuestionText = `Moving to ${nextTargetTopic} (${adaptive.nextDifficulty} — ${adaptive.nextBloom}): Explain how ${nextTargetTopic} works in practice and walk through a concrete edge case or trade-off.`;
      }

      const nextCitations = retrieval.hasSufficientContext
        ? buildVerifiedCitations(retrieval.chunks, evalRes.data.citedChunkIndices || [])
        : [];
      const nextQuestionNumber = viva.turns.length + 1;
      const perQuestionMarks = Number(
        (Math.max(1, viva.maxTotalScore || 40) / Math.max(1, viva.maxQuestions || 4)).toFixed(2)
      );

      viva.currentDifficulty = adaptive.nextDifficulty;
      if (nextTopic && !viva.coveredTopics.includes(nextTopic)) {
        viva.coveredTopics.push(nextTopic);
      }
      viva.difficultyHistory.push({
        questionNumber: nextQuestionNumber,
        difficulty: adaptive.nextDifficulty,
        bloomLevel: nextBloom,
        action: adaptive.action,
        scoreRatio: null
      });
      viva.turns.push({
        questionId: makeShortId('VQ'),
        questionNumber: nextQuestionNumber,
        topic: nextTopic,
        question: nextQuestionText,
        questionType: nextQuestionType,
        bloomLevel: nextBloom,
        difficulty: adaptive.nextDifficulty,
        adaptiveAction: adaptive.action,
        expectedKeyPoints: nextExpectedKeyPoints,
        focusRubric: nextFocusRubric,
        modelAnswer: nextModelAnswer,
        citations: nextCitations,
        evaluationStatus: 'UNANSWERED',
        evaluationResult: {
          awardedMarks: null,
          maximumMarks: perQuestionMarks,
          correctness: 'PENDING',
          explanation: '',
          feedback: '',
          evaluatedAt: null
        },
        maxScore: perQuestionMarks,
        askedAt: new Date()
      });
    }

    recalculateVivaMetrics(viva);
    viva.processingTurnNumber = null;
    await viva.save();
    return viva;
  } catch (err) {
    // Release atomic turn lock so the student can safely retry after transient AI errors!
    await Viva.findByIdAndUpdate(vivaId, { $set: { processingTurnNumber: null } }).catch(() => {});
    throw err;
  }
}

export async function evaluatePendingVivaAnswers({ user, vivaId }) {
  const viva = await Viva.findById(vivaId)
    .populate('subjectId', 'code name semester syllabusSummary units')
    .populate('studentId', 'name email rollNumber')
    .populate('facultyId', 'name email');
  if (!viva) {
    const err = new Error('Viva session not found.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }

  const pendingTurns = (viva.turns || []).filter(
    (t) => Boolean(t.answeredAt) && ['PENDING', 'PENDING_AI_EVALUATION'].includes(t.evaluationStatus)
  );
  if (pendingTurns.length === 0) {
    return { viva, evaluatedCount: 0, remainingPending: 0, failedTurns: [] };
  }

  const subjectName = `${viva.subjectId?.code || ''} - ${viva.subjectId?.name || 'Course Subject'}`.trim();
  const syllabusFallback = buildSyllabusFallbackContext(
    viva,
    subjectName,
    (viva.topics || []).join(', ') || viva.subjectId?.name || viva.title
  );

  let evaluatedCount = 0;
  const failedTurns = [];

  for (const turn of pendingTurns) {
    try {
      let retrieval = { hasSufficientContext: false, chunks: [], contextText: '', avgScore: 0 };
      try {
        retrieval = await retrieveAcademicContext({
          user,
          query: `${turn.question} ${turn.topic || ''} ${String(turn.studentAnswer || '').slice(0, 300)}`,
          subjectId: viva.subjectId?._id,
          topK: 4
        });
      } catch {
        // Fallback to syllabus metadata
      }

      const contextText = retrieval.hasSufficientContext
        ? `${retrieval.contextText}\n\n${viva.syllabusNotes ? `Additional Faculty Notes:\n${viva.syllabusNotes}` : ''}`.trim()
        : syllabusFallback;

      const formattedMessages = await vivaEvaluationPromptTemplate.formatMessages({
        subjectName,
        courseName: viva.courseName || viva.subjectId?.name || '',
        topics: (viva.topics || []).join(', ') || viva.subjectId?.name || '',
        difficulty: turn.difficulty || viva.difficulty || 'MEDIUM',
        questionType: turn.questionType || 'CONCEPTUAL',
        bloomLevel: turn.bloomLevel || 'UNDERSTAND',
        evaluationCriteria:
          turn.focusRubric ||
          viva.evaluationCriteria ||
          'Technical correctness, conceptual understanding, completeness, relevance, problem-solving, clarity, and technical terminology.',
        priorQuestions: viva.turns.map((q, i) => `${i + 1}. ${q.question}`).join('\n'),
        priorTranscript: 'Deferred batch evaluation of saved student response.',
        question: turn.question,
        expectedKeyPoints: (turn.expectedKeyPoints || []).join('; ') || 'Conceptual rigor and clarity',
        focusRubric: turn.focusRubric || 'Evaluate accuracy, depth, terminology, and completeness.',
        studentAnswer: turn.studentAnswer,
        maxScore: turn.maxScore,
        isFinalTurn: 'YES',
        nextTargetTopic: turn.topic || viva.subjectId?.name || '',
        nextQuestionType: turn.questionType || 'CONCEPTUAL',
        nextBloomLevel: turn.bloomLevel || 'UNDERSTAND',
        adaptiveGuidance: 'Evaluate the saved student response accurately against the rubric and reference answer.',
        contextText
      });

      const humanPrompt = formattedMessages
        .filter((m) => m._getType() !== 'system')
        .map((m) => String(m.content || ''))
        .join('\n\n');

      const evalRes = await generateStructuredJSONWithGemini({
        user,
        feature: 'VIVA_EVALUATION',
        systemInstruction: VIVA_EVALUATION_SYSTEM_INSTRUCTION,
        prompt: humanPrompt,
        responseSchema: VIVA_TURN_EVAL_GEMINI_SCHEMA,
        zodSchema: VivaTurnEvalZodSchema,
        containsPersonalData: true,
        cacheable: false,
        metadata: { vivaId: String(viva._id), deferredEvaluation: true, questionNumber: turn.questionNumber }
      });

      const normalized = validateAndNormalizeEvaluation(evalRes.data, turn.maxScore);
      turn.aiFeedback = normalized.feedback;
      turn.aiSuggestedScore = normalized.suggestedScore;
      turn.rubricBreakdown = normalized.rubricBreakdown;
      turn.evaluationBreakdown = normalized.evaluationBreakdown;
      turn.strengths = normalized.strengths;
      turn.weaknesses = normalized.weaknesses;
      turn.improvementAreas = normalized.improvementAreas;
      turn.missingConcepts = normalized.missingConcepts;
      turn.incorrectExplanations = normalized.incorrectExplanations;
      turn.suggestions = normalized.suggestions;
      if (normalized.modelAnswer) {
        turn.modelAnswer = normalized.modelAnswer;
      }
      turn.evaluationStatus = 'EVALUATED';
      turn.evaluationError = '';
      turn.evaluationResult = {
        awardedMarks: normalized.suggestedScore,
        maximumMarks: turn.maxScore,
        correctness: classifyEvaluationCorrectness(normalized.suggestedScore, turn.maxScore),
        explanation: normalized.modelAnswer || turn.modelAnswer || '',
        feedback: normalized.feedback,
        evaluatedAt: new Date()
      };
      evaluatedCount += 1;
    } catch (turnErr) {
      turn.evaluationStatus = 'PENDING_AI_EVALUATION';
      turn.evaluationError = String(turnErr?.message || 'AI evaluation failed.').slice(0, 500);
      failedTurns.push({
        questionNumber: turn.questionNumber,
        error: turn.evaluationError
      });
    }
  }

  recalculateVivaMetrics(viva);
  const remainingPending = (viva.turns || []).filter(
    (t) => Boolean(t.answeredAt) && ['PENDING', 'PENDING_AI_EVALUATION'].includes(t.evaluationStatus)
  ).length;
  if (remainingPending === 0 && ['COMPLETED', 'REVIEWED'].includes(viva.status)) {
    viva.aiSummary =
      'All saved viva answers have been evaluated by AI. Detailed 7-criterion advisory marks are ready for Faculty review.';
  }

  viva.participantEvents.push({
    userId: user._id,
    role: user.role,
    action: 'PENDING_ANSWERS_EVALUATED',
    at: new Date(),
    detail: `Evaluated ${evaluatedCount} pending answer(s); ${remainingPending} remaining.`
  });

  await viva.save();
  return { viva, evaluatedCount, remainingPending, failedTurns };
}

export async function reviewAndApproveViva({
  user,
  vivaId,
  facultyFinalScore,
  facultyRemarks = '',
  turnOverrides = [],
  publish = true
}) {
  const viva = await Viva.findById(vivaId);
  if (!viva) {
    const err = new Error('Viva session not found.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }

  if (Array.isArray(turnOverrides) && turnOverrides.length > 0) {
    for (const ov of turnOverrides) {
      const turn = viva.turns.find((t) => Number(t.questionNumber) === Number(ov.questionNumber));
      if (!turn) continue;
      const rawOverride =
        ov.facultyTurnScoreOverride !== undefined && ov.facultyTurnScoreOverride !== null
          ? ov.facultyTurnScoreOverride
          : ov.score;
      if (rawOverride !== undefined && rawOverride !== null && rawOverride !== '') {
        const numericOverride = Number(rawOverride);
        if (Number.isFinite(numericOverride)) {
          turn.facultyTurnScoreOverride = Math.max(0, Math.min(turn.maxScore, numericOverride));
        }
      }
      if (typeof ov.facultyTurnComment === 'string') {
        turn.facultyTurnComment = ov.facultyTurnComment.trim().slice(0, 1000);
      }
    }
  }

  const score = Math.max(0, Math.min(viva.maxTotalScore, Number(facultyFinalScore)));
  if (Number.isNaN(score)) {
    const err = new Error('Valid facultyFinalScore is required.');
    err.statusCode = 400;
    err.code = 'VALIDATION_ERROR';
    throw err;
  }

  viva.facultyFinalScore = score;
  viva.facultyRemarks = String(facultyRemarks || '');
  viva.status = 'REVIEWED';
  viva.reviewedBy = user._id;
  viva.reviewedAt = new Date();
  if (publish) {
    viva.published = true;
    viva.publishedAt = new Date();
  }
  recalculateVivaMetrics(viva);
  await viva.save();

  // Integrate faculty-approved viva marks into the NSAFEE Results collection (idempotent, no duplicates)
  await syncVivaToResults({
    viva,
    publishedBy: user._id,
    publish
  }).catch(() => {});

  if (publish) {
    await notifyUsers({
      recipientIds: [viva.studentId],
      senderId: user._id,
      type: 'VIVA',
      title: `Viva Result Published: ${viva.title}`,
      message: `Your faculty-approved oral viva score (${score}/${viva.maxTotalScore}) is now available in Results.`,
      link: '/student/results'
    });
  }

  return viva;
}

// =========================================================================
// Role Sanitization, Validation & Live Video Viva AI Examiner
// =========================================================================

/**
 * Strips all faculty-private fields (notes, answer keys / expectedKeyPoints,
 * focusRubric, premature modelAnswer, AI suggestions, AI evaluation reports,
 * and restricted recordings) whenever serializing a Viva session to a STUDENT.
 */
export function sanitizeVivaForRole(vivaDoc, role) {
  if (!vivaDoc) return null;
  const obj = typeof vivaDoc.toObject === 'function' ? vivaDoc.toObject() : { ...vivaDoc };
  if (role !== 'STUDENT') {
    return obj;
  }

  const sanitized = { ...obj };
  delete sanitized.privateFacultyNotes;
  delete sanitized.aiSuggestions;
  delete sanitized.aiEvaluationReport;
  delete sanitized.recordings;
  delete sanitized.processingTurnNumber;
  delete sanitized.questions;

  // Never expose expected key points or unasked faculty syllabus questions to students
  if (Array.isArray(obj.syllabusQuestions)) {
    sanitized.syllabusQuestions = obj.syllabusQuestions
      .filter((q) => q.asked)
      .map((q) => ({
        questionId: q.questionId,
        question: q.question,
        topic: q.topic,
        asked: true,
        askedAt: q.askedAt
      }));
  }

  const isCompletedOrReviewed = ['COMPLETED', 'REVIEWED'].includes(obj.status);

  // CRITICAL FIX: Strip expectedKeyPoints, focusRubric, internal evaluationError, and premature
  // reference explanations/modelAnswer on ALL delivery formats until completed/reviewed!
  if (Array.isArray(obj.turns)) {
    sanitized.turns = obj.turns.map((t) => {
      const cleanTurn = {
        ...t,
        expectedKeyPoints: [],
        focusRubric: '',
        evaluationError: ''
      };
      if (t.evaluationResult && typeof t.evaluationResult === 'object') {
        cleanTurn.evaluationResult = {
          ...t.evaluationResult,
          explanation: isCompletedOrReviewed && t.answeredAt ? t.evaluationResult.explanation || '' : ''
        };
      }
      if (!isCompletedOrReviewed || !t.answeredAt) {
        cleanTurn.modelAnswer = '';
      }
      if (!obj.published) {
        cleanTurn.facultyTurnScoreOverride = null;
      }
      return cleanTurn;
    });
  }

  if (!obj.published) {
    sanitized.facultyFinalScore = null;
    sanitized.facultyRemarks = '';
  }

  return sanitized;
}

export function validateVivaMarksSubmission({ facultyFinalScore, maxTotalScore }) {
  const max = Number(maxTotalScore);
  const score = Number(facultyFinalScore);
  if (!Number.isFinite(max) || max <= 0) {
    return { valid: false, error: 'Session maximum marks must be a positive number.' };
  }
  if (!Number.isFinite(score) || score < 0 || score > max) {
    return {
      valid: false,
      error: `Final marks must be a valid number between 0 and ${max}.`
    };
  }
  return { valid: true, normalizedScore: Number(score.toFixed(2)) };
}

export function canActivateVivaRecording({ settings, meetingConfig }) {
  if (!settings?.vivaRecordingAuthorized) {
    return {
      allowed: false,
      reason: 'Recording is not authorized by institutional policy. Ask an Administrator to authorize viva recordings.'
    };
  }
  if (!meetingConfig?.facultyConsentRecording || !meetingConfig?.studentConsentRecording) {
    return {
      allowed: false,
      reason: 'Explicit recording consent is required from BOTH Faculty and Student before recording can start.'
    };
  }
  return { allowed: true };
}

const SyllabusQuestionsZodSchema = z.object({
  questions: z
    .array(
      z.object({
        question: z.string().min(6),
        topic: z.string().optional().default(''),
        difficulty: z.enum(['EASY', 'MEDIUM', 'HARD']).optional().default('MEDIUM'),
        expectedKeyPoints: z.array(z.string()).optional().default([])
      })
    )
    .min(1)
});

const SYLLABUS_QUESTIONS_GEMINI_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    questions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          question: { type: Type.STRING },
          topic: { type: Type.STRING },
          difficulty: { type: Type.STRING },
          expectedKeyPoints: { type: Type.ARRAY, items: { type: Type.STRING } }
        },
        required: ['question']
      }
    }
  },
  required: ['questions']
};

const LiveFollowUpZodSchema = z.object({
  answerSummary: z.string().min(5),
  detectedConcepts: z.array(z.string()).optional().default([]),
  suggestions: z
    .array(
      z.object({
        kind: z.enum(['FOLLOW_UP', 'SYLLABUS', 'CONCEPT_PROBE']).optional().default('FOLLOW_UP'),
        question: z.string().min(6),
        topic: z.string().optional().default(''),
        rationale: z.string().optional().default('')
      })
    )
    .min(1)
});

const LIVE_FOLLOWUP_GEMINI_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    answerSummary: { type: Type.STRING },
    detectedConcepts: { type: Type.ARRAY, items: { type: Type.STRING } },
    suggestions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          kind: { type: Type.STRING },
          question: { type: Type.STRING },
          topic: { type: Type.STRING },
          rationale: { type: Type.STRING }
        },
        required: ['question']
      }
    }
  },
  required: ['answerSummary', 'suggestions']
};

const LiveFinalReportZodSchema = z.object({
  summary: z.string().min(10),
  detectedConcepts: z.array(z.string()).optional().default([]),
  strengths: z.array(z.string()).optional().default([]),
  improvementAreas: z.array(z.string()).optional().default([]),
  rubricBreakdown: z.object({
    conceptualAccuracy: z.number().min(0).max(100),
    depthOfUnderstanding: z.number().min(0).max(100),
    clarityAndTerminology: z.number().min(0).max(100),
    completeness: z.number().min(0).max(100)
  }),
  suggestedMarks: z.number().min(0)
});

const LIVE_FINAL_REPORT_GEMINI_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    summary: { type: Type.STRING },
    detectedConcepts: { type: Type.ARRAY, items: { type: Type.STRING } },
    strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
    improvementAreas: { type: Type.ARRAY, items: { type: Type.STRING } },
    rubricBreakdown: {
      type: Type.OBJECT,
      properties: {
        conceptualAccuracy: { type: Type.NUMBER },
        depthOfUnderstanding: { type: Type.NUMBER },
        clarityAndTerminology: { type: Type.NUMBER },
        completeness: { type: Type.NUMBER }
      },
      required: ['conceptualAccuracy', 'depthOfUnderstanding', 'clarityAndTerminology', 'completeness']
    },
    suggestedMarks: { type: Type.NUMBER }
  },
  required: ['summary', 'rubricBreakdown', 'suggestedMarks']
};

function makeShortId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export async function generateLiveVivaSyllabusQuestions({ user, vivaId, count = 5, topics = [] }) {
  const viva = await Viva.findById(vivaId).populate('subjectId', 'code name syllabusSummary units');
  if (!viva) {
    const err = new Error('Viva session not found.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }

  const targetCount = Math.max(1, Math.min(12, Number(count) || viva.maxQuestions || 5));
  const unitTitles = (viva.subjectId?.units || []).map((u) => `${u.title}: ${(u.topics || []).join(', ')}`).join('\n');
  const topicList = (topics.length > 0 ? topics : viva.topics || []).join(', ') || viva.subjectId?.name || 'Core Syllabus';

  let retrieval = { hasSufficientContext: false, chunks: [], contextText: '', avgScore: 0 };
  try {
    retrieval = await retrieveAcademicContext({
      user,
      query: `${viva.subjectId?.name || ''} ${topicList} ${viva.title}`,
      subjectId: viva.subjectId?._id,
      topK: 5
    });
  } catch {
    // Fallback cleanly to subject syllabus metadata
  }

  const syllabusContext = retrieval.hasSufficientContext
    ? retrieval.contextText
    : `Subject: ${viva.subjectId?.code || ''} ${viva.subjectId?.name || ''}\nSummary: ${viva.subjectId?.syllabusSummary || ''}\nUnits:\n${unitTitles || topicList}`;

  const prompt = `Generate ${targetCount} distinct, probing technical oral viva examination questions for "${viva.subjectId?.code || ''} — ${viva.subjectId?.name || ''}".
Difficulty target: ${viva.difficulty}.
Focus topics: ${topicList}.
Viva Mode: ${viva.vivaMode}.
Avoid duplicating existing questions: ${(viva.syllabusQuestions || []).map((q) => q.question).join(' | ') || 'None'}.

GROUNDED SYLLABUS / COURSE MATERIAL:
${syllabusContext}

Return strictly valid JSON with "questions": array of { question, topic, difficulty ("EASY"|"MEDIUM"|"HARD"), expectedKeyPoints (3-4 concise examiner key points) }.`;

  const res = await generateStructuredJSONWithGemini({
    user,
    feature: 'LIVE_VIVA_SYLLABUS_QUESTIONS',
    systemInstruction:
      'You are an expert university oral viva examiner. Generate crisp, spoken-friendly technical viva questions grounded strictly in the provided syllabus and course materials.',
    prompt,
    responseSchema: SYLLABUS_QUESTIONS_GEMINI_SCHEMA,
    zodSchema: SyllabusQuestionsZodSchema,
    metadata: { vivaId: String(viva._id), count: targetCount }
  });

  const appended = res.data.questions.slice(0, targetCount).map((q) => ({
    questionId: makeShortId('VQ'),
    question: q.question.trim(),
    topic: q.topic || viva.topics?.[0] || '',
    difficulty: ['EASY', 'MEDIUM', 'HARD'].includes(q.difficulty) ? q.difficulty : viva.difficulty,
    expectedKeyPoints: (q.expectedKeyPoints || []).slice(0, 5),
    asked: false,
    askedAt: null,
    source: 'AI_SYLLABUS'
  }));

  viva.syllabusQuestions.push(...appended);
  viva.ragGrounded = viva.ragGrounded || retrieval.hasSufficientContext;
  if (retrieval.avgScore > 0) viva.groundingScore = retrieval.avgScore;
  await viva.save();

  return { viva, generated: appended };
}

export async function suggestLiveVivaFollowUp({ user, vivaId, latestAnswer = '', currentQuestion = '' }) {
  const viva = await Viva.findById(vivaId).populate('subjectId', 'code name syllabusSummary units');
  if (!viva) {
    const err = new Error('Viva session not found.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }

  const recentTranscript = (viva.liveTranscript || [])
    .slice(-12)
    .map((e) => `[${e.speakerRole} - ${e.speakerName}]: ${e.text}`)
    .join('\n');

  const answerInput = String(latestAnswer || '').trim() || recentTranscript;
  if (!answerInput) {
    const err = new Error('Provide a recent student response or enable live transcription before requesting AI follow-ups.');
    err.statusCode = 400;
    err.code = 'VALIDATION_ERROR';
    throw err;
  }

  let retrieval = { hasSufficientContext: false, contextText: '' };
  try {
    retrieval = await retrieveAcademicContext({
      user,
      query: `${viva.subjectId?.name || ''} ${currentQuestion} ${answerInput.slice(0, 300)}`,
      subjectId: viva.subjectId?._id,
      topK: 4
    });
  } catch {
    // Fallback to subject metadata
  }

  const prompt = `You are assisting a university Faculty examiner during a LIVE two-way video viva for "${viva.subjectId?.code || ''} — ${viva.subjectId?.name || ''}".
Topics: ${(viva.topics || []).join(', ') || viva.subjectId?.name}.
Current/last question: ${currentQuestion || viva.activePromptQuestion || 'General subject inquiry'}.

LIVE TRANSCRIPT / STUDENT RESPONSE:
${answerInput}

COURSE CONTEXT:
${retrieval.hasSufficientContext ? retrieval.contextText : viva.subjectId?.syllabusSummary || viva.subjectId?.name}

Analyze the student's response and return strictly valid JSON with:
- answerSummary: concise 2-sentence summary of what the student answered and any technical gap
- detectedConcepts: array of technical concepts accurately or partially referenced
- suggestions: 2-3 targeted follow-up questions ({ kind: "FOLLOW_UP"|"CONCEPT_PROBE"|"SYLLABUS", question, topic, rationale }) for the faculty examiner to ask next.`;

  const res = await generateStructuredJSONWithGemini({
    user,
    feature: 'LIVE_VIVA_FOLLOWUP_SUGGEST',
    systemInstruction:
      'You are a real-time AI Viva Co-Examiner assisting faculty. Keep suggestions concise, technically sharp, and immediately askable aloud.',
    prompt,
    responseSchema: LIVE_FOLLOWUP_GEMINI_SCHEMA,
    zodSchema: LiveFollowUpZodSchema,
    metadata: { vivaId: String(viva._id) }
  });

  const newSuggestions = res.data.suggestions.slice(0, 3).map((s) => ({
    suggestionId: makeShortId('VS'),
    kind: s.kind || 'FOLLOW_UP',
    question: s.question.trim(),
    topic: s.topic || '',
    detectedConcepts: (res.data.detectedConcepts || []).slice(0, 8),
    answerSummary: res.data.answerSummary,
    rationale: s.rationale || '',
    used: false,
    createdAt: new Date()
  }));

  viva.aiSuggestions.push(...newSuggestions);
  await viva.save();

  return {
    viva,
    answerSummary: res.data.answerSummary,
    detectedConcepts: res.data.detectedConcepts || [],
    suggestions: newSuggestions
  };
}

export async function generateLiveVivaFinalReport({ user, vivaId }) {
  const viva = await Viva.findById(vivaId).populate('subjectId', 'code name syllabusSummary');
  if (!viva) {
    const err = new Error('Viva session not found.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }

  const transcriptText = (viva.liveTranscript || [])
    .map((e) => `[${e.speakerRole}]: ${e.text}`)
    .join('\n');
  const askedQuestions = (viva.syllabusQuestions || [])
    .filter((q) => q.asked)
    .map((q, idx) => `Q${idx + 1}: ${q.question} (Topic: ${q.topic})`)
    .join('\n');

  if (!transcriptText && !viva.privateFacultyNotes && !askedQuestions) {
    const err = new Error('At least one transcript entry, asked question, or faculty note is needed to generate an AI viva report.');
    err.statusCode = 400;
    err.code = 'INSUFFICIENT_EVIDENCE';
    throw err;
  }

  const prompt = `Generate a structured ADVISORY viva evaluation report for "${viva.title}" (${viva.subjectId?.code || ''} — ${viva.subjectId?.name || ''}).
Maximum Marks: ${viva.maxTotalScore}.
Difficulty: ${viva.difficulty}.

QUESTIONS ASKED:
${askedQuestions || 'Conducted verbally by examiner.'}

LIVE VIVA TRANSCRIPT:
${transcriptText || '(No transcript recorded)'}

FACULTY OBSERVATION NOTES:
${viva.privateFacultyNotes || '(None provided)'}

Evaluate correctness/conceptual accuracy, technical depth, clarity & terminology, and completeness (each 0-100), suggest marks out of ${viva.maxTotalScore}, detect covered technical concepts, and list strengths and areas for improvement. Remember: Faculty holds final grading authority.`;

  const res = await generateStructuredJSONWithGemini({
    user,
    feature: 'LIVE_VIVA_FINAL_REPORT',
    systemInstruction:
      'You are an academic AI Viva Evaluation Assistant. Produce fair, evidence-grounded advisory rubric scores and clear justification. Never fabricate student statements not present in the transcript or notes.',
    prompt,
    responseSchema: LIVE_FINAL_REPORT_GEMINI_SCHEMA,
    zodSchema: LiveFinalReportZodSchema,
    metadata: { vivaId: String(viva._id) }
  });

  const clampedMarks = Math.max(0, Math.min(viva.maxTotalScore, Number(res.data.suggestedMarks.toFixed(2))));

  viva.aiEvaluationReport = {
    summary: res.data.summary,
    detectedConcepts: (res.data.detectedConcepts || []).slice(0, 12),
    strengths: (res.data.strengths || []).slice(0, 6),
    improvementAreas: (res.data.improvementAreas || []).slice(0, 6),
    rubricBreakdown: res.data.rubricBreakdown,
    suggestedMarks: clampedMarks,
    maxMarks: viva.maxTotalScore,
    generatedAt: new Date()
  };
  viva.aiSuggestedTotalScore = clampedMarks;
  viva.aiSummary = res.data.summary;
  viva.rubricAverages = res.data.rubricBreakdown;
  await viva.save();

  return { viva, report: viva.aiEvaluationReport };
}

