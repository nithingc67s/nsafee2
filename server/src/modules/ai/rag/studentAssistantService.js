import { Type } from '@google/genai';
import { z } from 'zod';
import Subject from '../../../models/Subject.js';
import AcademicResource from '../../../models/AcademicResource.js';
import AIConversation from '../../../models/AIConversation.js';
import ExamAttempt from '../../../models/ExamAttempt.js';
import Examination from '../../../models/Examination.js';
import Result from '../../../models/Result.js';
import Evaluation from '../../../models/Evaluation.js';
import { getFacultySubjectIds, getStudentSubjectIds } from '../../../middleware/rbacMiddleware.js';
import { generateStructuredJSONWithGemini } from '../services/geminiClient.js';
import { optimizeConversationHistory } from '../../../services/ai/promptOptimizer.js';
import { retrieveAcademicContext } from './retrievalService.js';
import { buildVerifiedCitations } from './citationService.js';

export const ASSISTANT_MODES = [
  'ASK_SYLLABUS',
  'EXPLAIN_CONCEPT',
  'PRACTICE_MCQ',
  'EXPLAIN_MCQ',
  'SUMMARIZE',
  'REVISION_PLAN',
  'RECOMMEND_TOPICS',
  'ANSWER_NOTES'
];

const AssistantResponseZodSchema = z.object({
  answer: z.string().min(1),
  insufficientContext: z.boolean().optional().default(false),
  citedSourceIndices: z.array(z.number().int().nonnegative()).optional().default([]),
  practiceMcqs: z
    .array(
      z.object({
        prompt: z.string().min(5),
        options: z
          .array(
            z.object({
              label: z.string().min(1),
              text: z.string().min(1)
            })
          )
          .min(2)
          .max(4),
        correctAnswer: z.string().min(1),
        explanation: z.string().min(3),
        topic: z.string().optional().default(''),
        difficulty: z.string().optional().default('MEDIUM')
      })
    )
    .optional()
    .default([]),
  followUpSuggestions: z.array(z.string()).max(4).optional().default([])
});

const ASSISTANT_RESPONSE_GEMINI_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    answer: { type: Type.STRING },
    insufficientContext: { type: Type.BOOLEAN },
    citedSourceIndices: { type: Type.ARRAY, items: { type: Type.INTEGER } },
    practiceMcqs: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          prompt: { type: Type.STRING },
          options: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                label: { type: Type.STRING },
                text: { type: Type.STRING }
              },
              required: ['label', 'text']
            }
          },
          correctAnswer: { type: Type.STRING },
          explanation: { type: Type.STRING },
          topic: { type: Type.STRING },
          difficulty: { type: Type.STRING }
        },
        required: ['prompt', 'options', 'correctAnswer', 'explanation']
      }
    },
    followUpSuggestions: { type: Type.ARRAY, items: { type: Type.STRING } }
  },
  required: ['answer']
};

const STUDENT_ASSISTANT_SYSTEM_INSTRUCTION = `You are the NSAFEE AI Academic Assistant embedded in the Student Dashboard.
Security & Academic Integrity Rules:
1. Answer strictly from the provided authorized subject syllabus, faculty study notes, uploaded course materials, and this student's own published performance summary.
2. NEVER fabricate or speculate about upcoming confidential examination questions, unpublished question papers, or restricted answer keys.
3. Always cite source tags like [SOURCE 1], [SOURCE 2] matching the provided excerpts whenever drawing from uploaded study materials.
4. Keep explanations clear, structured, encouraging, and academically accurate.
5. When mode is PRACTICE_MCQ, populate "practiceMcqs" with 3 to 5 crisp practice MCQs (each having 4 options A, B, C, D, one correctAnswer letter, and a clear explanation) AND a brief summary in "answer".
6. When mode is REVISION_PLAN or RECOMMEND_TOPICS, structure actionable, prioritized study guidance tied directly to the syllabus modules and the student's actual published performance metrics.`;

/**
 * Security Guard: Blocks AI academic assistant queries while a STUDENT has an active IN_PROGRESS examination attempt.
 */
export async function assertNoActiveExamRestriction(user) {
  if (!user || user.role !== 'STUDENT') return null;

  const activeAttempt = await ExamAttempt.findOne({
    studentId: user._id,
    status: 'IN_PROGRESS',
    $or: [{ expiresAt: { $gt: new Date() } }, { expiresAt: null }]
  })
    .populate('examId', 'title subjectId')
    .lean();

  if (activeAttempt) {
    const err = new Error(
      `AI Academic Assistant is disabled during an active examination attempt (${activeAttempt.examId?.title || 'In-Progress Exam'}). Submit your examination to resume study assistance.`
    );
    err.statusCode = 403;
    err.code = 'EXAM_SECURITY_RESTRICTED';
    throw err;
  }

  return null;
}

/**
 * Loads ONLY the authenticated student's own published Results & Evaluation topic performance.
 */
async function getStudentPerformanceContext(studentId, subjectId) {
  const results = await Result.find({ studentId, isPublished: true })
    .populate({
      path: 'examId',
      select: 'title subjectId totalMarks',
      populate: { path: 'subjectId', select: 'code name' }
    })
    .sort({ createdAt: -1 })
    .limit(12)
    .lean();

  const subjectResults = results.filter(
    (r) => !subjectId || String(r.examId?.subjectId?._id || r.examId?.subjectId) === String(subjectId)
  );

  const evalIds = subjectResults.map((r) => r.evaluationId).filter(Boolean);
  const evaluations = evalIds.length
    ? await Evaluation.find({ _id: { $in: evalIds }, studentId })
        .populate('items.questionId', 'topic unitTitle difficulty bloomLevel')
        .lean()
    : [];

  const topicStats = new Map();
  for (const ev of evaluations) {
    for (const item of ev.items || []) {
      const topic = item.questionId?.topic || item.questionId?.unitTitle || 'General';
      const maxM = Number(item.maxMarks || 0);
      const awarded = Number(item.marksAwarded || 0);
      if (maxM <= 0) continue;
      if (!topicStats.has(topic)) {
        topicStats.set(topic, { topic, awarded: 0, max: 0, count: 0 });
      }
      const entry = topicStats.get(topic);
      entry.awarded += awarded;
      entry.max += maxM;
      entry.count += 1;
    }
  }

  const topicBreakdown = Array.from(topicStats.values())
    .map((t) => ({
      topic: t.topic,
      accuracyPercent: Math.round((t.awarded / Math.max(0.01, t.max)) * 100),
      questionCount: t.count
    }))
    .sort((a, b) => a.accuracyPercent - b.accuracyPercent);

  const avgPercentage =
    subjectResults.length > 0
      ? Number(
          (
            subjectResults.reduce((sum, r) => sum + Number(r.percentage || 0), 0) / subjectResults.length
          ).toFixed(1)
        )
      : null;

  return {
    publishedResultCount: subjectResults.length,
    averagePercentage: avgPercentage,
    weakTopics: topicBreakdown.filter((t) => t.accuracyPercent < 70).slice(0, 6),
    strongTopics: topicBreakdown.filter((t) => t.accuracyPercent >= 70).slice(-4),
    recentExams: subjectResults.slice(0, 5).map((r) => ({
      examTitle: r.examId?.title || 'Examination',
      percentage: r.percentage,
      grade: r.grade
    }))
  };
}

export async function getStudentAssistantContext({ user }) {
  let subjectIds = [];
  if (user.role === 'STUDENT') {
    subjectIds = await getStudentSubjectIds(user._id);
  } else if (user.role === 'FACULTY') {
    subjectIds = await getFacultySubjectIds(user._id);
  }

  const subjectsQuery = user.role === 'ADMIN' ? { isActive: true } : { _id: { $in: subjectIds }, isActive: true };
  const subjects = await Subject.find(subjectsQuery)
    .select('code name semester syllabusSummary units')
    .sort({ code: 1 })
    .lean();

  // Count strictly student-authorized resources (never FACULTY_ONLY for students)
  const resFilter = { subjectId: { $in: subjects.map((s) => s._id) } };
  if (user.role === 'STUDENT') {
    resFilter.accessScope = { $ne: 'FACULTY_ONLY' };
  }
  const resources = await AcademicResource.find(resFilter)
    .select('subjectId title documentType originalFilename')
    .lean();

  const docsBySubject = {};
  for (const r of resources) {
    const sid = String(r.subjectId);
    if (!docsBySubject[sid]) docsBySubject[sid] = [];
    docsBySubject[sid].push({
      _id: r._id,
      title: r.title,
      documentType: r.documentType,
      originalFilename: r.originalFilename
    });
  }

  let activeExamRestricted = false;
  let activeExamTitle = '';
  if (user.role === 'STUDENT') {
    const activeAttempt = await ExamAttempt.findOne({
      studentId: user._id,
      status: 'IN_PROGRESS',
      $or: [{ expiresAt: { $gt: new Date() } }, { expiresAt: null }]
    })
      .populate('examId', 'title')
      .lean();
    if (activeAttempt) {
      activeExamRestricted = true;
      activeExamTitle = activeAttempt.examId?.title || 'In-Progress Examination';
    }
  }

  const performance = user.role === 'STUDENT' ? await getStudentPerformanceContext(user._id, null) : null;

  const conversations = await AIConversation.find({ userId: user._id })
    .populate('subjectId', 'code name')
    .select('title subjectId lastActivityAt createdAt messages')
    .sort({ lastActivityAt: -1 })
    .limit(20)
    .lean();

  return {
    activeExamRestricted,
    activeExamTitle,
    subjects: subjects.map((s) => ({
      ...s,
      authorizedResources: docsBySubject[String(s._id)] || [],
      authorizedResourceCount: (docsBySubject[String(s._id)] || []).length
    })),
    performance,
    conversations: conversations.map((c) => ({
      _id: c._id,
      title: c.title,
      subjectId: c.subjectId,
      messageCount: (c.messages || []).length,
      lastActivityAt: c.lastActivityAt
    }))
  };
}

export async function runStudentAcademicAssistant({
  user,
  subjectId,
  mode = 'ASK_SYLLABUS',
  query,
  conversationId = null,
  mcqContext = null
}) {
  // 1. Enforce active examination security restriction
  await assertNoActiveExamRestriction(user);

  const normalizedMode = ASSISTANT_MODES.includes(String(mode || '').toUpperCase())
    ? String(mode).toUpperCase()
    : 'ASK_SYLLABUS';

  // 2. Retrieve strictly RBAC-scoped RAG chunks (throws 403 if student is not enrolled in subjectId)
  const retrieval = await retrieveAcademicContext({
    user,
    query: String(query || '').trim(),
    subjectId,
    topK: normalizedMode === 'SUMMARIZE' ? 10 : 6
  });

  const subject = retrieval.subject || (await Subject.findById(subjectId).lean());
  if (!subject) {
    const err = new Error('Subject not found.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }

  // 3. Load existing conversation strictly owned by req.user._id
  let conversation = null;
  if (conversationId) {
    conversation = await AIConversation.findOne({ _id: conversationId, userId: user._id });
  }
  const priorMessages = conversation?.messages || [];
  const { historyText } = optimizeConversationHistory(priorMessages, {
    maxRecentTurns: 4,
    maxSummaryChars: 600
  });

  // 4. Load student's own published performance ONLY for personalized modes so general syllabus queries stay token-efficient and safely cacheable
  const isPersonalizedMode = ['REVISION_PLAN', 'RECOMMEND_TOPICS'].includes(normalizedMode);
  const performance =
    user.role === 'STUDENT' && isPersonalizedMode
      ? await getStudentPerformanceContext(user._id, subject._id)
      : null;

  const upcomingExams = await Examination.find({
    subjectId: subject._id,
    status: { $in: ['SCHEDULED', 'PUBLISHED'] },
    endTime: { $gt: new Date() }
  })
    .select('title assessmentType startTime durationMinutes totalMarks')
    .sort({ startTime: 1 })
    .limit(3)
    .lean();

  const syllabusText = [
    `Subject: ${subject.code} — ${subject.name} (Semester ${subject.semester})`,
    subject.syllabusSummary ? `Summary: ${subject.syllabusSummary}` : '',
    (subject.units || []).length > 0
      ? `Official Syllabus Modules:\n${subject.units
          .map((u) => `- Module ${u.unitNumber}: ${u.title} | Topics: ${(u.topics || []).join(', ')}`)
          .join('\n')}`
      : ''
  ]
    .filter(Boolean)
    .join('\n');

  const modeDirectives = {
    ASK_SYLLABUS: 'Answer the student question clearly using the syllabus and uploaded study notes, with [SOURCE N] citations.',
    EXPLAIN_CONCEPT:
      'Break down the difficult concept step-by-step with intuition, key definitions, an illustrative example, and common exam pitfalls.',
    PRACTICE_MCQ:
      'Generate 3 to 5 syllabus-aligned practice MCQs in "practiceMcqs" (each with 4 options A, B, C, D, single correctAnswer, and explanation) plus a concise study overview in "answer".',
    EXPLAIN_MCQ:
      'Explain clearly why the correct MCQ answer is right, why each distractor is incorrect, and the underlying syllabus concept.',
    SUMMARIZE:
      'Provide a concise, well-structured bullet summary of the key concepts, formulas, and definitions from the uploaded study notes and syllabus.',
    REVISION_PLAN:
      'Create a structured, realistic examination revision schedule organized by syllabus modules, prioritizing weaker areas and upcoming exam dates.',
    RECOMMEND_TOPICS:
      'Recommend high-priority topics to study next based directly on the student performance summary and syllabus structure, explaining why each topic matters.',
    ANSWER_NOTES:
      'Answer strictly from the uploaded faculty notes and reference excerpts below, citing [SOURCE N] tags accurately.'
  };

  const performanceSection = performance
    ? `AUTHENTICATED STUDENT PUBLISHED PERFORMANCE (PRIVATE TO THIS STUDENT):
- Published results in subject: ${performance.publishedResultCount}
- Average score: ${performance.averagePercentage !== null ? `${performance.averagePercentage}%` : 'No published exams yet'}
- Weak topics (<70%): ${performance.weakTopics.map((t) => `${t.topic} (${t.accuracyPercent}%)`).join(', ') || 'None recorded yet'}
- Strong topics (>=70%): ${performance.strongTopics.map((t) => `${t.topic} (${t.accuracyPercent}%)`).join(', ') || 'None recorded yet'}
- Upcoming exams: ${upcomingExams.map((e) => `${e.title} (${new Date(e.startTime).toLocaleDateString()})`).join(', ') || 'None scheduled'}`
    : '';

  const mcqSection = mcqContext
    ? `MCQ TO EXPLAIN:\nQuestion: ${mcqContext.prompt || ''}\nOptions: ${JSON.stringify(mcqContext.options || [])}\nCorrect Answer: ${mcqContext.correctAnswer || ''}\nStudent Selected: ${mcqContext.selectedAnswer || ''}`
    : '';

  const prompt = `ASSISTANT MODE: ${normalizedMode}
MODE INSTRUCTION: ${modeDirectives[normalizedMode]}

AUTHORIZED SUBJECT SYLLABUS (FROM NSAFEE MONGODB):
${syllabusText}

${performanceSection}
${mcqSection}

AUTHORIZED RETRIEVED STUDY MATERIALS (FACULTY_ONLY & UNPUBLISHED PAPERS EXCLUDED):
${retrieval.hasSufficientContext ? retrieval.contextText : 'No uploaded document excerpts matched directly; ground response strictly in the Official Subject Syllabus above and state clearly when referring to syllabus scope.'}

RECENT CONVERSATION HISTORY:
${historyText || 'New study session'}

STUDENT REQUEST:
${String(query || '').trim()}

Return valid JSON with "answer", "insufficientContext", "citedSourceIndices", "practiceMcqs" (populate for PRACTICE_MCQ mode, empty array otherwise), and up to 3 helpful "followUpSuggestions".`;

  const canCacheAcademicMode =
    !isPersonalizedMode &&
    !mcqContext &&
    priorMessages.length === 0 &&
    ['ASK_SYLLABUS', 'EXPLAIN_CONCEPT', 'SUMMARIZE', 'ANSWER_NOTES'].includes(normalizedMode);

  const aiRes = await generateStructuredJSONWithGemini({
    user,
    feature: `STUDENT_ASSISTANT_${normalizedMode}`,
    systemInstruction: STUDENT_ASSISTANT_SYSTEM_INSTRUCTION,
    prompt,
    responseSchema: ASSISTANT_RESPONSE_GEMINI_SCHEMA,
    zodSchema: AssistantResponseZodSchema,
    subjectId: String(subject._id),
    accessScope: user.role === 'STUDENT' ? 'SUBJECT' : 'FACULTY_OR_SUBJECT',
    roleScope: user.role === 'STUDENT' ? 'STUDENT' : 'FACULTY',
    contextHash: retrieval.contextHash || '',
    queryForSemanticCache: canCacheAcademicMode ? `${normalizedMode}:${String(query || '').trim()}` : '',
    cacheable: canCacheAcademicMode,
    containsPersonalData: isPersonalizedMode || Boolean(performance),
    metadata: {
      subjectId: String(subject._id),
      mode: normalizedMode,
      retrievedChunkCount: retrieval.chunks.length
    }
  });

  // Build verified document citations + include syllabus reference badge if grounded in syllabus
  let citations = retrieval.hasSufficientContext
    ? buildVerifiedCitations(retrieval.chunks, aiRes.data.citedSourceIndices, aiRes.data.answer)
    : [];

  if (citations.length === 0) {
    citations = [
      {
        index: 1,
        sourceTag: 'SYLLABUS',
        documentId: String(subject._id),
        resourceTitle: `${subject.code} Official Subject Syllabus`,
        originalFilename: `${subject.code}-syllabus`,
        documentType: 'SYLLABUS',
        pageNumber: 1,
        sectionTitle: (subject.units || [])[0]?.title || subject.name,
        unitTitle: (subject.units || [])[0]?.title || '',
        chunkIndex: 0,
        score: 1,
        excerpt: (subject.syllabusSummary || subject.name).slice(0, 220)
      }
    ];
  }

  if (!conversation) {
    conversation = await AIConversation.create({
      userId: user._id,
      userRole: user.role,
      subjectId: subject._id,
      title: `${subject.code}: ${String(query).trim().slice(0, 65)}`,
      messages: []
    });
  }

  conversation.messages.push({
    role: 'user',
    mode: normalizedMode,
    content: String(query).trim()
  });
  conversation.messages.push({
    role: 'assistant',
    mode: normalizedMode,
    content: aiRes.data.answer,
    practiceMcqs: aiRes.data.practiceMcqs || [],
    citations,
    insufficientContext: Boolean(aiRes.data.insufficientContext),
    followUpSuggestions: aiRes.data.followUpSuggestions || [],
    model: aiRes.model,
    searchMode: retrieval.hasSufficientContext ? retrieval.searchMode : 'SYLLABUS_GROUNDED',
    groundingScore: retrieval.avgScore || 1,
    retrievalLatencyMs: retrieval.latencyMs
  });
  conversation.lastActivityAt = new Date();
  await conversation.save();

  const assistantMsg = conversation.messages[conversation.messages.length - 1];

  return {
    conversationId: String(conversation._id),
    messageId: String(assistantMsg._id),
    mode: normalizedMode,
    answer: aiRes.data.answer,
    practiceMcqs: aiRes.data.practiceMcqs || [],
    citations,
    insufficientContext: Boolean(aiRes.data.insufficientContext),
    followUpSuggestions: aiRes.data.followUpSuggestions || [],
    model: aiRes.model,
    searchMode: retrieval.hasSufficientContext ? retrieval.searchMode : 'SYLLABUS_GROUNDED',
    groundingScore: retrieval.avgScore || 1,
    retrievalLatencyMs: retrieval.latencyMs
  };
}
