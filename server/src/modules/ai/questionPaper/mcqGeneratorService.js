import { Type } from '@google/genai';
import { z } from 'zod';
import Subject from '../../../models/Subject.js';
import Question from '../../../models/Question.js';
import AcademicResource from '../../../models/AcademicResource.js';
import ResourceChunk from '../../../models/ResourceChunk.js';
import { generateStructuredJSONWithGemini } from '../services/geminiClient.js';
import { retrieveAcademicContext } from '../rag/retrievalService.js';
import { jaccardSimilarity } from './questionPaperService.js';

const VALID_OPTION_LABELS = ['A', 'B', 'C', 'D'];
const VALID_BLOOM_LEVELS = ['REMEMBER', 'UNDERSTAND', 'APPLY', 'ANALYZE', 'EVALUATE', 'CREATE'];
const VALID_DIFFICULTIES = ['EASY', 'MEDIUM', 'HARD'];

const GeneratedMcqZodSchema = z.object({
  questions: z
    .array(
      z.object({
        prompt: z.string().min(8),
        options: z
          .array(
            z.object({
              label: z.string().min(1),
              text: z.string().min(1)
            })
          )
          .min(4)
          .max(4),
        correctAnswer: z.string().min(1),
        explanation: z.string().min(5),
        difficulty: z.enum(['EASY', 'MEDIUM', 'HARD']),
        bloomLevel: z.enum(['REMEMBER', 'UNDERSTAND', 'APPLY', 'ANALYZE', 'EVALUATE', 'CREATE']),
        module: z.string().min(1),
        topic: z.string().min(1),
        marks: z.number().positive().optional().default(1),
        syllabusReference: z.string().min(2)
      })
    )
    .min(1)
});

const GENERATED_MCQ_GEMINI_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    questions: {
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
          difficulty: { type: Type.STRING },
          bloomLevel: { type: Type.STRING },
          module: { type: Type.STRING },
          topic: { type: Type.STRING },
          marks: { type: Type.NUMBER },
          syllabusReference: { type: Type.STRING }
        },
        required: [
          'prompt',
          'options',
          'correctAnswer',
          'explanation',
          'difficulty',
          'bloomLevel',
          'module',
          'topic',
          'syllabusReference'
        ]
      }
    }
  },
  required: ['questions']
};

const MCQ_SYSTEM_INSTRUCTION = `You are an expert university examination item writer for NSAFEE.
Generate academically rigorous, unambiguous Multiple Choice Questions (MCQs) strictly aligned with the provided syllabus modules, topics, and academic reference excerpts.
Rules:
1. Every MCQ MUST have EXACTLY 4 distinct options labeled A, B, C, and D.
2. Every MCQ MUST have EXACTLY ONE unambiguously correct answer label (A, B, C, or D).
3. Avoid "All of the above" or "None of the above" unless pedagogically essential; make distractors plausible and conceptually distinct.
4. Provide a concise, technically accurate explanation justifying why the correct answer is right.
5. Tag every question with its exact module/unit name, topic, difficulty (EASY, MEDIUM, HARD), Bloom's Taxonomy level (REMEMBER, UNDERSTAND, APPLY, ANALYZE, EVALUATE, CREATE), marks, and explicit syllabusReference (e.g., "Module 2: Memory Management — Virtual Memory & Paging").
6. Never repeat or closely paraphrase any existing Question Bank item provided in the avoid list.`;

/**
 * Extracts structured modules and topics from a Subject's MongoDB record AND
 * any uploaded SYLLABUS / academic resource documents indexed in NSAFEE.
 */
export async function extractSubjectSyllabus({ subjectId }) {
  const subject = await Subject.findById(subjectId)
    .populate('courseId', 'code name')
    .populate('departmentId', 'code name')
    .lean();

  if (!subject) {
    const err = new Error('Subject not found.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }

  const resources = await AcademicResource.find({ subjectId: subject._id })
    .select('title documentType unitTitle topic tags chunkCount originalFilename accessScope createdAt')
    .sort({ documentType: 1, createdAt: -1 })
    .lean();

  const syllabusResourceIds = resources
    .filter((r) => r.documentType === 'SYLLABUS')
    .map((r) => r._id);

  const chunks = await ResourceChunk.find({
    subjectId: subject._id,
    ...(syllabusResourceIds.length > 0 ? { resourceId: { $in: syllabusResourceIds } } : {})
  })
    .select('unitTitle sectionTitle text pageNumber documentType')
    .sort({ chunkIndex: 1 })
    .limit(40)
    .lean();

  const moduleMap = new Map();
  let unitCounter = 1;

  for (const unit of subject.units || []) {
    const title = String(unit.title || '').trim();
    if (!title) continue;
    const key = title.toLowerCase();
    const topics = Array.isArray(unit.topics)
      ? unit.topics.map((t) => String(t || '').trim()).filter(Boolean)
      : [];
    moduleMap.set(key, {
      unitNumber: Number(unit.unitNumber) || unitCounter,
      title,
      topics: Array.from(new Set(topics)),
      source: 'SUBJECT_SYLLABUS'
    });
    unitCounter += 1;
  }

  // Enrich with headings/modules extracted from uploaded SYLLABUS or resource chunks
  for (const res of resources) {
    const uTitle = String(res.unitTitle || '').trim();
    const rTopic = String(res.topic || '').trim();
    if (uTitle) {
      const key = uTitle.toLowerCase();
      if (!moduleMap.has(key)) {
        moduleMap.set(key, {
          unitNumber: unitCounter++,
          title: uTitle,
          topics: rTopic ? [rTopic] : [],
          source: res.documentType === 'SYLLABUS' ? 'UPLOADED_SYLLABUS' : 'ACADEMIC_RESOURCE'
        });
      } else if (rTopic) {
        const entry = moduleMap.get(key);
        if (!entry.topics.some((t) => t.toLowerCase() === rTopic.toLowerCase())) {
          entry.topics.push(rTopic);
        }
      }
    }
  }

  // Parse explicit "Unit X:" or "Module X:" lines from uploaded syllabus chunk texts
  const moduleHeadingRegex = /^(?:unit|module)\s*(\d+)\s*[:\-–]\s*(.+)$/gim;
  for (const chunk of chunks) {
    const text = String(chunk.text || '');
    let match = moduleHeadingRegex.exec(text);
    while (match) {
      const num = Number(match[1]) || unitCounter;
      const heading = String(match[2] || '').trim().slice(0, 120);
      if (heading && !moduleMap.has(heading.toLowerCase())) {
        moduleMap.set(heading.toLowerCase(), {
          unitNumber: num,
          title: heading,
          topics: [],
          source: 'UPLOADED_SYLLABUS'
        });
        unitCounter = Math.max(unitCounter, num + 1);
      }
      match = moduleHeadingRegex.exec(text);
    }
    const secTitle = String(chunk.sectionTitle || '').trim();
    if (secTitle && secTitle.length >= 3 && secTitle.length <= 100 && !/^(page|section\s*\d+)$/i.test(secTitle)) {
      const firstMod = Array.from(moduleMap.values())[0];
      if (firstMod && !firstMod.topics.some((t) => t.toLowerCase() === secTitle.toLowerCase()) && firstMod.topics.length < 12) {
        firstMod.topics.push(secTitle);
      }
    }
  }

  const modules = Array.from(moduleMap.values()).sort((a, b) => a.unitNumber - b.unitNumber);
  const allTopics = Array.from(
    new Set(
      modules
        .flatMap((m) => m.topics)
        .concat(resources.map((r) => String(r.topic || '').trim()).filter(Boolean))
    )
  );

  const pendingDraftCount = await Question.countDocuments({
    subjectId: subject._id,
    isActive: true,
    approvalStatus: 'PENDING'
  });

  const approvedBankCount = await Question.countDocuments({
    subjectId: subject._id,
    isActive: true,
    approvalStatus: 'APPROVED'
  });

  return {
    subject: {
      _id: subject._id,
      code: subject.code,
      name: subject.name,
      semester: subject.semester,
      credits: subject.credits,
      syllabusSummary: subject.syllabusSummary || '',
      course: subject.courseId || null,
      department: subject.departmentId || null
    },
    modules,
    topics: allTopics,
    resources,
    stats: {
      moduleCount: modules.length,
      topicCount: allTopics.length,
      syllabusResourceCount: syllabusResourceIds.length,
      totalResourceCount: resources.length,
      approvedBankCount,
      pendingDraftCount
    }
  };
}

/**
 * Deterministic answer validation and duplicate detection for a single MCQ.
 */
export function validateMcqItem(rawMcq, existingPrompts = [], priorBatchPrompts = []) {
  const issues = [];
  const prompt = String(rawMcq?.prompt || '').trim();
  if (prompt.length < 8) {
    issues.push('Question stem is too short or missing.');
  }

  // Normalize options to A, B, C, D
  const rawOptions = Array.isArray(rawMcq?.options) ? rawMcq.options : [];
  const normalizedOptions = rawOptions.slice(0, 4).map((opt, idx) => ({
    label: VALID_OPTION_LABELS[idx],
    text: String(opt?.text ?? opt ?? '').trim()
  }));

  if (normalizedOptions.length !== 4 || normalizedOptions.some((o) => !o.text)) {
    issues.push('MCQ must contain exactly 4 non-empty options (A, B, C, D).');
  }

  const uniqueOptionTexts = new Set(normalizedOptions.map((o) => o.text.toLowerCase()).filter(Boolean));
  if (uniqueOptionTexts.size < 4 && normalizedOptions.length === 4) {
    issues.push('All 4 MCQ options must be distinct.');
  }

  // Normalize single correct answer
  const rawAnswer = Array.isArray(rawMcq?.correctAnswers)
    ? rawMcq.correctAnswers[0]
    : rawMcq?.correctAnswer;
  let answerLabel = String(rawAnswer || '').trim().toUpperCase().replace(/[^A-D]/g, '').slice(0, 1);

  if (!VALID_OPTION_LABELS.includes(answerLabel)) {
    // Try matching by option text if model returned text instead of letter
    const matchByText = normalizedOptions.find(
      (o) => o.text.toLowerCase() === String(rawAnswer || '').trim().toLowerCase()
    );
    if (matchByText) {
      answerLabel = matchByText.label;
    } else {
      issues.push('Correct answer must be exactly one valid option label (A, B, C, or D).');
    }
  }

  const explanation = String(rawMcq?.explanation || rawMcq?.modelAnswer || '').trim();
  if (!explanation) {
    issues.push('Explanation for the correct answer is missing.');
  }

  const difficulty = VALID_DIFFICULTIES.includes(String(rawMcq?.difficulty || '').toUpperCase())
    ? String(rawMcq.difficulty).toUpperCase()
    : 'MEDIUM';

  const bloomLevel = VALID_BLOOM_LEVELS.includes(String(rawMcq?.bloomLevel || '').toUpperCase())
    ? String(rawMcq.bloomLevel).toUpperCase()
    : 'UNDERSTAND';

  const unitTitle = String(rawMcq?.module || rawMcq?.unitTitle || '').trim();
  const topic = String(rawMcq?.topic || '').trim();
  const syllabusReference = String(
    rawMcq?.syllabusReference || [unitTitle, topic].filter(Boolean).join(' — ')
  ).trim();
  const marks = Math.max(0.5, Number(rawMcq?.marks) || 1);

  if (!syllabusReference) {
    issues.push('Syllabus reference is missing.');
  }

  // Duplicate detection against Question Bank and earlier MCQs in batch
  let maxSim = 0;
  for (const prev of existingPrompts) {
    const sim = jaccardSimilarity(prompt, prev);
    if (sim > maxSim) maxSim = sim;
  }
  for (const prev of priorBatchPrompts) {
    const sim = jaccardSimilarity(prompt, prev);
    if (sim > maxSim) maxSim = sim;
  }

  const duplicateWarning = maxSim >= 0.72;
  if (duplicateWarning) {
    issues.push(`Potential duplicate detected (${Math.round(maxSim * 100)}% overlap with existing bank or batch item).`);
  }

  return {
    valid: issues.filter((i) => !i.startsWith('Potential duplicate')).length === 0,
    duplicateWarning,
    duplicateSimilarity: maxSim,
    issues,
    normalized: {
      unitTitle,
      topic,
      type: 'MCQ',
      prompt,
      options: normalizedOptions,
      correctAnswers: answerLabel ? [answerLabel] : [],
      explanation,
      modelAnswer: explanation,
      syllabusReference,
      marks,
      difficulty,
      bloomLevel,
      duplicateWarning,
      duplicateSimilarity: maxSim,
      validationIssues: issues
    }
  };
}

/**
 * Computes exact per-difficulty counts summing to `count`.
 */
export function normalizeDifficultyDistribution(count, rawDist = {}) {
  const easy = Math.max(0, Number(rawDist.EASY ?? rawDist.easy ?? 0));
  const medium = Math.max(0, Number(rawDist.MEDIUM ?? rawDist.medium ?? 0));
  const hard = Math.max(0, Number(rawDist.HARD ?? rawDist.hard ?? 0));
  const sum = easy + medium + hard;

  if (sum === count) {
    return { EASY: easy, MEDIUM: medium, HARD: hard };
  }
  if (sum === 0) {
    const e = Math.round(count * 0.3);
    const h = Math.round(count * 0.25);
    const m = Math.max(0, count - e - h);
    return { EASY: e, MEDIUM: m, HARD: h };
  }
  // Treat as proportions / weights
  const e = Math.round((easy / sum) * count);
  const h = Math.round((hard / sum) * count);
  const m = Math.max(0, count - e - h);
  return { EASY: e, MEDIUM: m, HARD: h };
}

export async function generateSyllabusMcqs({
  user,
  subjectId,
  selectedModules = [],
  selectedTopics = [],
  count = 5,
  difficultyDistribution = {},
  bloomLevels = ['UNDERSTAND', 'APPLY', 'ANALYZE'],
  marksPerQuestion = 1,
  saveAsDrafts = true
}) {
  const syllabus = await extractSubjectSyllabus({ subjectId });
  const targetCount = Math.min(25, Math.max(1, Math.round(Number(count) || 5)));
  const dist = normalizeDifficultyDistribution(targetCount, difficultyDistribution);
  const activeBlooms = (Array.isArray(bloomLevels) ? bloomLevels : [])
    .map((b) => String(b || '').toUpperCase())
    .filter((b) => VALID_BLOOM_LEVELS.includes(b));
  const finalBlooms = activeBlooms.length > 0 ? activeBlooms : ['UNDERSTAND', 'APPLY', 'ANALYZE'];
  const marks = Math.max(0.5, Number(marksPerQuestion) || 1);

  const chosenModules =
    Array.isArray(selectedModules) && selectedModules.length > 0
      ? selectedModules
      : syllabus.modules.map((m) => m.title);
  const chosenTopics =
    Array.isArray(selectedTopics) && selectedTopics.length > 0
      ? selectedTopics
      : syllabus.modules
          .filter((m) => chosenModules.length === 0 || chosenModules.includes(m.title))
          .flatMap((m) => m.topics);

  const retrievalQuery = [
    `${syllabus.subject.code} ${syllabus.subject.name}`,
    chosenModules.join(', '),
    chosenTopics.join(', ')
  ]
    .filter(Boolean)
    .join(' — ');

  const retrieval = await retrieveAcademicContext({
    user,
    query: retrievalQuery,
    subjectId: syllabus.subject._id,
    topK: 8
  });

  const existingDocs = await Question.find({ subjectId: syllabus.subject._id, isActive: true })
    .select('prompt')
    .sort({ createdAt: -1 })
    .limit(60)
    .lean();
  const existingPrompts = existingDocs.map((d) => d.prompt);

  const syllabusStructureText = syllabus.modules
    .filter((m) => chosenModules.length === 0 || chosenModules.includes(m.title))
    .map((m) => `Module ${m.unitNumber}: ${m.title}\n  Topics: ${m.topics.join(', ') || 'General module concepts'}`)
    .join('\n');

  const referenceContext = retrieval.hasSufficientContext
    ? retrieval.contextText
    : `Official Subject Syllabus Summary: ${syllabus.subject.syllabusSummary || syllabus.subject.name}`;

  const prompt = `Generate EXACTLY ${targetCount} distinct Multiple Choice Questions (MCQs) for the subject "${syllabus.subject.code} — ${syllabus.subject.name}" (Semester ${syllabus.subject.semester}).

TARGET SYLLABUS MODULES & TOPICS:
${syllabusStructureText || `Subject: ${syllabus.subject.name}`}
Focus Topics: ${chosenTopics.join(', ') || syllabus.subject.name}

REQUIRED DIFFICULTY DISTRIBUTION (total = ${targetCount}):
- EASY: ${dist.EASY}
- MEDIUM: ${dist.MEDIUM}
- HARD: ${dist.HARD}

ALLOWED BLOOM'S TAXONOMY LEVELS (distribute across these):
${finalBlooms.join(', ')}

MARKS PER QUESTION: ${marks}

EXISTING QUESTION BANK PROMPTS TO AVOID DUPLICATING:
${existingPrompts.slice(0, 15).map((p) => `- ${p}`).join('\n') || '- None'}

GROUNDED ACADEMIC & SYLLABUS REFERENCE CONTEXT:
${referenceContext}

Return strictly valid JSON with "questions" containing exactly ${targetCount} MCQs. Every MCQ must have 4 options (A, B, C, D), 1 correctAnswer (A/B/C/D), explanation, difficulty, bloomLevel, module, topic, marks (${marks}), and syllabusReference.`;

  const aiRes = await generateStructuredJSONWithGemini({
    user,
    feature: 'QUESTION_BANK_MCQ_GENERATION',
    systemInstruction: MCQ_SYSTEM_INSTRUCTION,
    prompt,
    responseSchema: GENERATED_MCQ_GEMINI_SCHEMA,
    zodSchema: GeneratedMcqZodSchema,
    subjectId: String(syllabus.subject._id),
    isPrivateExamContent: true,
    cacheable: false,
    metadata: {
      subjectId: String(syllabus.subject._id),
      requestedCount: targetCount,
      ragGrounded: retrieval.hasSufficientContext
    }
  });

  const priorBatchPrompts = [];
  const validatedEntries = aiRes.data.questions.slice(0, targetCount).map((raw) => {
    const res = validateMcqItem({ ...raw, marks }, existingPrompts, priorBatchPrompts);
    priorBatchPrompts.push(res.normalized.prompt);
    return res;
  });

  let savedDrafts = [];
  if (saveAsDrafts) {
    const docsToInsert = validatedEntries.map((entry) => ({
      subjectId: syllabus.subject._id,
      ...entry.normalized,
      approvalStatus: 'PENDING',
      source: 'AI_GENERATED',
      createdBy: user._id,
      approvedBy: null,
      isActive: true
    }));
    const inserted = await Question.insertMany(docsToInsert);
    const ids = inserted.map((d) => d._id);
    savedDrafts = await Question.find({ _id: { $in: ids } })
      .populate('subjectId', 'code name')
      .sort({ createdAt: 1 })
      .lean();
  } else {
    savedDrafts = validatedEntries.map((e) => ({
      ...e.normalized,
      approvalStatus: 'PENDING',
      source: 'AI_GENERATED'
    }));
  }

  return {
    requiresFacultyApproval: true,
    model: aiRes.model,
    ragGrounded: retrieval.hasSufficientContext,
    searchMode: retrieval.searchMode,
    distributionApplied: dist,
    bloomLevelsApplied: finalBlooms,
    summary: {
      requestedCount: targetCount,
      generatedCount: savedDrafts.length,
      validCount: validatedEntries.filter((e) => e.valid).length,
      duplicateCount: validatedEntries.filter((e) => e.duplicateWarning).length,
      invalidCount: validatedEntries.filter((e) => !e.valid).length
    },
    drafts: savedDrafts
  };
}

export async function regenerateSingleMcqDraft({ user, draftId, instructions = '' }) {
  const existing = await Question.findById(draftId);
  if (!existing || !existing.isActive) {
    const err = new Error('Draft MCQ not found.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }

  const syllabus = await extractSubjectSyllabus({ subjectId: existing.subjectId });
  const existingDocs = await Question.find({ subjectId: existing.subjectId, isActive: true })
    .select('prompt')
    .sort({ createdAt: -1 })
    .limit(50)
    .lean();
  const avoidPrompts = existingDocs.map((d) => d.prompt);

  const retrieval = await retrieveAcademicContext({
    user,
    query: `${syllabus.subject.name} ${existing.unitTitle} ${existing.topic}`,
    subjectId: existing.subjectId,
    topK: 5
  });

  const prompt = `Generate EXACTLY 1 completely new, distinct replacement Multiple Choice Question (MCQ) for "${syllabus.subject.code} — ${syllabus.subject.name}".
Module: ${existing.unitTitle || syllabus.modules[0]?.title || 'Core Syllabus'}
Topic: ${existing.topic || syllabus.topics[0] || syllabus.subject.name}
Difficulty: ${existing.difficulty}
Bloom Level: ${existing.bloomLevel}
Marks: ${existing.marks}
${instructions ? `Faculty Refinement Instruction: ${instructions}` : ''}

PREVIOUS VERSION TO REPLACE (write a fresh, different question):
- ${existing.prompt}

OTHER EXISTING QUESTIONS TO AVOID:
${avoidPrompts.slice(0, 12).map((p) => `- ${p}`).join('\n')}

REFERENCE CONTEXT:
${retrieval.hasSufficientContext ? retrieval.contextText : syllabus.subject.syllabusSummary || syllabus.subject.name}

Return JSON with "questions" containing exactly 1 MCQ with 4 distinct options (A, B, C, D), 1 correctAnswer, explanation, difficulty, bloomLevel, module, topic, marks, and syllabusReference.`;

  const aiRes = await generateStructuredJSONWithGemini({
    user,
    feature: 'QUESTION_BANK_MCQ_REGENERATE',
    systemInstruction: MCQ_SYSTEM_INSTRUCTION,
    prompt,
    responseSchema: GENERATED_MCQ_GEMINI_SCHEMA,
    zodSchema: GeneratedMcqZodSchema,
    metadata: { subjectId: String(existing.subjectId), draftId: String(existing._id) }
  });

  const otherPrompts = avoidPrompts.filter((p) => p !== existing.prompt);
  const validated = validateMcqItem(
    { ...aiRes.data.questions[0], marks: existing.marks },
    otherPrompts,
    []
  );

  Object.assign(existing, validated.normalized, {
    approvalStatus: 'PENDING',
    approvedBy: null
  });
  await existing.save();

  return Question.findById(existing._id).populate('subjectId', 'code name').lean();
}

export async function updateMcqDraft({ draftId, patch = {} }) {
  const existing = await Question.findById(draftId);
  if (!existing || !existing.isActive) {
    const err = new Error('Draft MCQ not found.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }

  const candidate = {
    prompt: patch.prompt ?? existing.prompt,
    options: patch.options ?? existing.options,
    correctAnswers: patch.correctAnswers ?? existing.correctAnswers,
    correctAnswer: patch.correctAnswer ?? (patch.correctAnswers?.[0] || existing.correctAnswers?.[0]),
    explanation: patch.explanation ?? existing.explanation,
    difficulty: patch.difficulty ?? existing.difficulty,
    bloomLevel: patch.bloomLevel ?? existing.bloomLevel,
    unitTitle: patch.unitTitle ?? patch.module ?? existing.unitTitle,
    topic: patch.topic ?? existing.topic,
    marks: patch.marks ?? existing.marks,
    syllabusReference: patch.syllabusReference ?? existing.syllabusReference
  };

  const otherDocs = await Question.find({
    subjectId: existing.subjectId,
    isActive: true,
    _id: { $ne: existing._id }
  })
    .select('prompt')
    .limit(60)
    .lean();

  const validated = validateMcqItem(
    candidate,
    otherDocs.map((d) => d.prompt),
    []
  );

  Object.assign(existing, validated.normalized);
  await existing.save();

  return {
    question: await Question.findById(existing._id).populate('subjectId', 'code name').lean(),
    validation: {
      valid: validated.valid,
      duplicateWarning: validated.duplicateWarning,
      duplicateSimilarity: validated.duplicateSimilarity,
      issues: validated.issues
    }
  };
}

export async function approveMcqDraft({ user, draftId }) {
  const existing = await Question.findById(draftId);
  if (!existing || !existing.isActive) {
    const err = new Error('Draft MCQ not found.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }

  const otherDocs = await Question.find({
    subjectId: existing.subjectId,
    isActive: true,
    approvalStatus: 'APPROVED',
    _id: { $ne: existing._id }
  })
    .select('prompt')
    .limit(60)
    .lean();

  const validated = validateMcqItem(existing.toObject(), otherDocs.map((d) => d.prompt), []);
  if (!validated.valid) {
    const err = new Error(`Cannot approve invalid MCQ: ${validated.issues.join(' ')}`);
    err.statusCode = 400;
    err.code = 'VALIDATION_ERROR';
    throw err;
  }

  existing.options = validated.normalized.options;
  existing.correctAnswers = validated.normalized.correctAnswers;
  existing.explanation = validated.normalized.explanation;
  existing.modelAnswer = validated.normalized.explanation;
  existing.syllabusReference = validated.normalized.syllabusReference;
  existing.duplicateWarning = validated.duplicateWarning;
  existing.duplicateSimilarity = validated.duplicateSimilarity;
  existing.validationIssues = validated.issues;
  existing.approvalStatus = 'APPROVED';
  existing.approvedBy = user._id;
  await existing.save();

  return Question.findById(existing._id).populate('subjectId', 'code name').lean();
}

export async function rejectMcqDraft({ draftId }) {
  const existing = await Question.findById(draftId);
  if (!existing) {
    const err = new Error('Draft MCQ not found.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }
  existing.approvalStatus = 'REJECTED';
  existing.isActive = false;
  await existing.save();
  return { ok: true, id: String(existing._id) };
}
