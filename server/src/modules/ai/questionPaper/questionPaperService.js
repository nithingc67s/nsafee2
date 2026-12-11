import crypto from 'crypto';
import JSZip from 'jszip';
import { Type } from '@google/genai';
import { z } from 'zod';
import QuestionPaper from '../../../models/QuestionPaper.js';
import QuestionPaperTemplate from '../../../models/QuestionPaperTemplate.js';
import Question, { QUESTION_TYPES } from '../../../models/Question.js';
import Examination from '../../../models/Examination.js';
import Subject from '../../../models/Subject.js';
import SystemSettings from '../../../models/SystemSettings.js';
import { generateStructuredJSONWithGemini } from '../services/geminiClient.js';
import { retrieveAcademicContext } from '../rag/retrievalService.js';
import { buildVerifiedCitations } from '../rag/citationService.js';
import {
  QUESTION_PAPER_SYSTEM_INSTRUCTION,
  questionPaperPromptTemplate
} from '../rag/promptService.js';
import {
  PAPER_VARIANTS,
  QUESTION_TYPE_LABELS,
  UNIVERSITY_TEMPLATE_VERSION,
  buildPaperAnswerKey,
  buildTemplateSnapshot,
  computeAttemptableMarks,
  exportFixedUniversityDocxBuffer,
  exportFixedUniversityPdfBuffer,
  jaccardSimilarity,
  validateFixedUniversityPaper,
  validatePaperConfiguration
} from './universityTemplateRenderer.js';

export {
  jaccardSimilarity,
  PAPER_VARIANTS,
  QUESTION_TYPE_LABELS,
  UNIVERSITY_TEMPLATE_VERSION,
  buildPaperAnswerKey,
  buildTemplateSnapshot,
  computeAttemptableMarks,
  validatePaperConfiguration
};

const SubquestionZodSchema = z.object({
  label: z.string().optional().default('a'),
  prompt: z.string().min(3),
  marks: z.number().positive(),
  modelAnswer: z.string().optional().default(''),
  rubric: z.string().optional().default('')
});

const PaperQuestionZodSchema = z.object({
  sectionName: z.string().optional().default('Section A'),
  sectionInstructions: z.string().optional().default(''),
  type: z.enum(QUESTION_TYPES),
  customTypeLabel: z.string().optional().default(''),
  prompt: z.string().min(5),
  options: z.array(z.object({ label: z.string(), text: z.string() })).optional().default([]),
  subquestions: z.array(SubquestionZodSchema).optional().default([]),
  correctAnswers: z.array(z.string()).optional().default([]),
  explanation: z.string().optional().default(''),
  modelAnswer: z.string().optional().default(''),
  keyEvaluationPoints: z.array(z.string()).optional().default([]),
  solutionSteps: z.array(z.string()).optional().default([]),
  finalAnswer: z.string().optional().default(''),
  expectedLogic: z.string().optional().default(''),
  testCases: z
    .array(z.object({ input: z.string().default(''), output: z.string().default('') }))
    .optional()
    .default([]),
  rubric: z.string().optional().default(''),
  marks: z.number().positive(),
  difficulty: z.enum(['EASY', 'MEDIUM', 'HARD']),
  bloomLevel: z.enum(['REMEMBER', 'UNDERSTAND', 'APPLY', 'ANALYZE', 'EVALUATE', 'CREATE']),
  module: z.string().optional().default(''),
  topic: z.string().optional().default(''),
  syllabusReference: z.string().optional().default(''),
  internalChoiceGroup: z.string().optional().default(''),
  choiceOptionLabel: z.string().optional().default(''),
  sourceChunkIndices: z.array(z.number().int().nonnegative()).optional().default([])
});

const GeneratedPaperZodSchema = z.object({
  questions: z.array(PaperQuestionZodSchema).min(1)
});

const SingleQuestionZodSchema = z.object({
  question: PaperQuestionZodSchema
});

const PAPER_QUESTION_GEMINI_ITEM_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    sectionName: { type: Type.STRING },
    type: { type: Type.STRING },
    customTypeLabel: { type: Type.STRING },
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
    subquestions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          label: { type: Type.STRING },
          prompt: { type: Type.STRING },
          marks: { type: Type.NUMBER },
          modelAnswer: { type: Type.STRING },
          rubric: { type: Type.STRING }
        },
        required: ['label', 'prompt', 'marks']
      }
    },
    correctAnswers: { type: Type.ARRAY, items: { type: Type.STRING } },
    explanation: { type: Type.STRING },
    modelAnswer: { type: Type.STRING },
    keyEvaluationPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
    solutionSteps: { type: Type.ARRAY, items: { type: Type.STRING } },
    finalAnswer: { type: Type.STRING },
    expectedLogic: { type: Type.STRING },
    testCases: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          input: { type: Type.STRING },
          output: { type: Type.STRING }
        },
        required: ['input', 'output']
      }
    },
    rubric: { type: Type.STRING },
    marks: { type: Type.NUMBER },
    difficulty: { type: Type.STRING },
    bloomLevel: { type: Type.STRING },
    module: { type: Type.STRING },
    topic: { type: Type.STRING },
    syllabusReference: { type: Type.STRING },
    internalChoiceGroup: { type: Type.STRING },
    choiceOptionLabel: { type: Type.STRING },
    sourceChunkIndices: { type: Type.ARRAY, items: { type: Type.INTEGER } }
  },
  required: ['type', 'prompt', 'marks', 'difficulty', 'bloomLevel']
};

const GENERATED_PAPER_GEMINI_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    questions: {
      type: Type.ARRAY,
      items: PAPER_QUESTION_GEMINI_ITEM_SCHEMA
    }
  },
  required: ['questions']
};

const SINGLE_QUESTION_GEMINI_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    question: PAPER_QUESTION_GEMINI_ITEM_SCHEMA
  },
  required: ['question']
};

export function validateQuestionPaperDraft(
  questions = [],
  targetTotalMarks = 0,
  existingPrompts = [],
  { sections = [], expectedModules = [], template = null } = {}
) {
  const { validatedQuestions, validationReport } = validateFixedUniversityPaper({
    questions,
    sections,
    targetTotalMarks,
    expectedModules,
    existingPrompts,
    template
  });
  return { validatedQuestions, validationReport };
}

/**
 * Resolves the requested institutional QuestionPaperTemplate.
 * Never silently invents an institutional template when `requireTemplate` is true or `templateId` is missing.
 */
export async function resolveInstitutionalTemplate({ templateId = null, requireTemplate = false } = {}) {
  if (templateId) {
    const found = await QuestionPaperTemplate.findOne({ _id: templateId, isActive: true }).lean();
    if (!found) {
      const err = new Error('Selected institutional question paper template was not found or is inactive.');
      err.statusCode = 404;
      err.code = 'TEMPLATE_NOT_FOUND';
      throw err;
    }
    return found;
  }

  const defaultTemplate = await QuestionPaperTemplate.findOne({ isActive: true })
    .sort({ isDefault: -1, createdAt: 1 })
    .lean();

  if (!defaultTemplate && requireTemplate) {
    const err = new Error(
      'No institutional question paper template is configured yet. An Administrator must upload or configure a fixed template before generating papers.'
    );
    err.statusCode = 400;
    err.code = 'TEMPLATE_REQUIRED';
    throw err;
  }

  return defaultTemplate || null;
}

/**
 * Parses an uploaded template file (.json, .docx, .txt, .md, .pdf) into structured institutional template fields.
 */
export async function parseUploadedTemplateBuffer({ buffer, originalname = '', mimetype = '' }) {
  const ext = String(originalname || '').toLowerCase().split('.').pop() || '';
  let rawText = '';

  if (ext === 'json' || mimetype === 'application/json') {
    let parsed = null;
    try {
      parsed = JSON.parse(buffer.toString('utf8'));
    } catch {
      const err = new Error('Uploaded JSON template file is not valid JSON.');
      err.statusCode = 400;
      err.code = 'INVALID_TEMPLATE_FILE';
      throw err;
    }
    return {
      name: String(parsed.name || originalname.replace(/\.json$/i, '') || 'Uploaded Institutional Template').slice(0, 160),
      code: String(parsed.code || `TPL-${Date.now().toString(36).toUpperCase()}`).toUpperCase().replace(/[^A-Z0-9_-]/g, '-').slice(0, 40),
      description: String(parsed.description || 'Imported from institutional JSON template.').slice(0, 500),
      institutionName: String(parsed.institutionName || '').trim(),
      departmentName: String(parsed.departmentName || '').trim(),
      headerSubtitle: String(parsed.headerSubtitle || '').trim(),
      institutionLogoUrl: String(parsed.institutionLogoUrl || '').trim(),
      defaultAcademicYear: String(parsed.defaultAcademicYear || '2025-2026').trim(),
      defaultExamTitle: String(parsed.defaultExamTitle || 'University Examination').trim(),
      defaultInstructions: String(parsed.defaultInstructions || '').trim(),
      footerText: String(parsed.footerText || 'Confidential — Institutional Examination Cell').trim(),
      numberingStyle: ['Q1', 'NUMERIC', 'ALPHA_SUB'].includes(parsed.numberingStyle) ? parsed.numberingStyle : 'Q1',
      internalChoiceLabel: String(parsed.internalChoiceLabel || 'OR').trim().slice(0, 20),
      showPageNumbers: parsed.showPageNumbers !== false,
      showBloomTags: parsed.showBloomTags !== false,
      showModuleTags: parsed.showModuleTags !== false,
      supportedQuestionTypes: Array.isArray(parsed.supportedQuestionTypes)
        ? parsed.supportedQuestionTypes.filter((t) => QUESTION_TYPES.includes(t))
        : [...QUESTION_TYPES],
      customQuestionTypes: Array.isArray(parsed.customQuestionTypes)
        ? parsed.customQuestionTypes.map((c) => String(c).trim()).filter(Boolean)
        : [],
      extractedPreview: JSON.stringify(parsed, null, 2).slice(0, 1500)
    };
  }

  if (ext === 'docx' || mimetype.includes('wordprocessingml')) {
    try {
      const zip = await JSZip.loadAsync(buffer);
      const docXml = await zip.file('word/document.xml')?.async('string');
      if (!docXml) throw new Error('Missing document.xml');
      rawText = docXml
        .replace(/<\/w:p>/g, '\n')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+\n/g, '\n')
        .replace(/[ \t]{2,}/g, ' ')
        .trim();
    } catch {
      const err = new Error('Could not parse uploaded DOCX template. Ensure it is a valid .docx file.');
      err.statusCode = 400;
      err.code = 'INVALID_TEMPLATE_FILE';
      throw err;
    }
  } else {
    rawText = buffer.toString('utf8').replace(/\0/g, '').trim();
  }

  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const detectedInstitution =
    lines.find((l) => /institute|university|college|academy|board/i.test(l)) || lines[0] || '';
  const detectedDept = lines.find((l) => /department|school of|faculty of/i.test(l)) || '';
  const instructionLines = lines.filter((l) => /instruction|answer all|marks|choice|note:/i.test(l)).slice(0, 5);

  return {
    name: originalname.replace(/\.(docx|txt|md|pdf)$/i, '').slice(0, 160) || 'Uploaded Institutional Template',
    code: `TPL-${Date.now().toString(36).toUpperCase()}`,
    description: `Uploaded from ${originalname || 'institutional template file'}.`,
    institutionName: detectedInstitution.slice(0, 200),
    departmentName: detectedDept.slice(0, 180),
    headerSubtitle: 'Official Institutional Examination Template',
    defaultAcademicYear: '2025-2026',
    defaultExamTitle: 'University Examination',
    defaultInstructions:
      instructionLines.join('\n') ||
      '1. Answer all sections carefully.\n2. Figures to the right indicate full marks.\n3. Where internal choice (OR) is provided, answer any ONE alternative.',
    footerText: 'Confidential — Institutional Examination Cell',
    numberingStyle: 'Q1',
    internalChoiceLabel: 'OR',
    showPageNumbers: true,
    showBloomTags: true,
    showModuleTags: true,
    supportedQuestionTypes: [...QUESTION_TYPES],
    customQuestionTypes: [],
    extractedPreview: rawText.slice(0, 1500)
  };
}

/**
 * Deterministic slot mapper: maps mixed Question Bank + AI-generated questions onto the fixed blueprint
 * sections, exact marks per question, exact question type, and explicit internal choice OR pairs so AI
 * NEVER alters the institutional template structure or counts.
 */
function alignQuestionsToFixedBlueprint(rawQuestions = [], sections = [], bankItemsBySection = new Map()) {
  if (!Array.isArray(sections) || sections.length === 0) return rawQuestions;

  const consumedAiIndices = new Set();
  const sectionStates = sections.map((sec, sIdx) => {
    const attemptableCount = Math.max(1, Number(sec.count || 1));
    const choicePairs = Math.min(attemptableCount, Math.max(0, Number(sec.internalChoices || 0)));
    const mandatorySingles = attemptableCount - choicePairs;
    const totalExpectedInSection = attemptableCount + choicePairs;
    const marksPerQ = Number(sec.marksPerQuestion || 2);
    const secName = sec.name;
    const secType = sec.questionType || 'SHORT_ANSWER';
    const secCustomLabel = sec.customTypeLabel || '';
    const secInstructions = sec.sectionInstructions || '';

    const bankItems = (bankItemsBySection.get(sIdx) || []).map((bq) => ({
      ...bq,
      sectionName: secName,
      sectionInstructions: secInstructions,
      type: secType,
      customTypeLabel: secCustomLabel,
      marks: marksPerQ,
      sourceType: 'QUESTION_BANK'
    }));

    return {
      sIdx,
      secName,
      secType,
      secCustomLabel,
      secInstructions,
      marksPerQ,
      mandatorySingles,
      choicePairs,
      totalExpectedInSection,
      bankItems,
      neededFromAi: Math.max(0, totalExpectedInSection - bankItems.length),
      aiPicked: []
    };
  });

  // Pass 1 across ALL sections: exact sectionName match (prevents earlier sections stealing later sections' items)
  for (const state of sectionStates) {
    rawQuestions.forEach((q, qIdx) => {
      if (state.aiPicked.length >= state.neededFromAi || consumedAiIndices.has(qIdx)) return;
      if (String(q.sectionName || '').trim().toLowerCase() === String(state.secName || '').trim().toLowerCase()) {
        consumedAiIndices.add(qIdx);
        state.aiPicked.push({ ...q, sourceType: 'AI_GENERATED' });
      }
    });
  }

  // Pass 2 across ALL sections: exact questionType match from unclaimed AI pool
  for (const state of sectionStates) {
    rawQuestions.forEach((q, qIdx) => {
      if (state.aiPicked.length >= state.neededFromAi || consumedAiIndices.has(qIdx)) return;
      if (String(q.type || '').toUpperCase() === String(state.secType).toUpperCase()) {
        consumedAiIndices.add(qIdx);
        state.aiPicked.push({ ...q, sourceType: 'AI_GENERATED' });
      }
    });
  }

  // Pass 3 across ALL sections: remaining unclaimed AI items
  for (const state of sectionStates) {
    rawQuestions.forEach((q, qIdx) => {
      if (state.aiPicked.length >= state.neededFromAi || consumedAiIndices.has(qIdx)) return;
      consumedAiIndices.add(qIdx);
      state.aiPicked.push({ ...q, sourceType: 'AI_GENERATED' });
    });
  }

  const aligned = [];
  for (const state of sectionStates) {
    const {
      sIdx,
      secName,
      secType,
      secCustomLabel,
      secInstructions,
      marksPerQ,
      mandatorySingles,
      choicePairs,
      totalExpectedInSection,
      bankItems,
      aiPicked
    } = state;
    const chosen = [...bankItems, ...aiPicked].slice(0, totalExpectedInSection);

    let itemIdx = 0;
    for (let m = 0; m < mandatorySingles && itemIdx < chosen.length; m += 1) {
      const q = chosen[itemIdx++];
      aligned.push({
        ...q,
        sectionName: secName,
        sectionInstructions: secInstructions,
        type: secType,
        customTypeLabel: secType === 'CUSTOM' ? secCustomLabel || q.customTypeLabel || 'Custom' : '',
        marks: marksPerQ,
        internalChoiceGroup: '',
        choiceOptionLabel: '',
        isInternalChoice: false
      });
    }

    for (let p = 0; p < choicePairs; p += 1) {
      const groupId = `SEC${sIdx + 1}-OR${p + 1}`;
      const optA = chosen[itemIdx++];
      const optB = chosen[itemIdx++];
      if (optA) {
        aligned.push({
          ...optA,
          sectionName: secName,
          sectionInstructions: secInstructions,
          type: secType,
          customTypeLabel: secType === 'CUSTOM' ? secCustomLabel || optA.customTypeLabel || 'Custom' : '',
          marks: marksPerQ,
          internalChoiceGroup: groupId,
          choiceOptionLabel: 'A',
          isInternalChoice: true
        });
      }
      if (optB) {
        aligned.push({
          ...optB,
          sectionName: secName,
          sectionInstructions: secInstructions,
          type: secType,
          customTypeLabel: secType === 'CUSTOM' ? secCustomLabel || optB.customTypeLabel || 'Custom' : '',
          marks: marksPerQ,
          internalChoiceGroup: groupId,
          choiceOptionLabel: 'B',
          isInternalChoice: true
        });
      }
    }
  }

  return aligned.length > 0 ? aligned : rawQuestions;
}

/**
 * Selects eligible APPROVED Question Bank items for hybrid generation, avoiding duplicates across sets.
 */
function selectApprovedBankQuestionsForSections({
  approvedBankDocs = [],
  sections = [],
  usedBankIds = new Set(),
  useQuestionBank = false
}) {
  const bankItemsBySection = new Map();
  if (!useQuestionBank || approvedBankDocs.length === 0) return bankItemsBySection;

  sections.forEach((sec, sIdx) => {
    const attemptable = Math.max(1, Number(sec.count || 1));
    const choicePairs = Math.min(attemptable, Math.max(0, Number(sec.internalChoices || 0)));
    const totalExpected = attemptable + choicePairs;

    // Respect explicit useBankCount if provided, else reuse up to ~35% (min 1 when >=2 items, keeping >=1 AI slot)
    const explicitQuota =
      sec.useBankCount !== undefined && sec.useBankCount !== null
        ? Math.min(totalExpected, Math.max(0, Number(sec.useBankCount)))
        : totalExpected >= 2
          ? Math.min(totalExpected - 1, Math.max(1, Math.floor(totalExpected * 0.35)))
          : 0;

    if (explicitQuota <= 0) return;

    const secModules = (Array.isArray(sec.modules) ? sec.modules : []).map((m) => String(m).toLowerCase());
    const secDiff = String(sec.difficulty || 'MIXED').toUpperCase();

    const matches = approvedBankDocs.filter((doc) => {
      if (usedBankIds.has(String(doc._id))) return false;
      if (String(doc.type || '').toUpperCase() !== String(sec.questionType || '').toUpperCase()) return false;
      if (secDiff !== 'MIXED' && ['EASY', 'MEDIUM', 'HARD'].includes(secDiff) && doc.difficulty !== secDiff) {
        return false;
      }
      if (secModules.length > 0 && doc.unitTitle) {
        const u = String(doc.unitTitle).toLowerCase();
        if (!secModules.some((m) => u.includes(m) || m.includes(u))) return false;
      }
      return true;
    });

    const chosen = matches.slice(0, explicitQuota);
    if (chosen.length > 0) {
      bankItemsBySection.set(
        sIdx,
        chosen.map((doc) => {
          usedBankIds.add(String(doc._id));
          return {
            type: doc.type,
            prompt: doc.prompt,
            options: Array.isArray(doc.options) ? doc.options : [],
            correctAnswers: Array.isArray(doc.correctAnswers) ? doc.correctAnswers : [],
            explanation: doc.explanation || doc.modelAnswer || '',
            modelAnswer: doc.modelAnswer || doc.explanation || '',
            rubric: doc.rubric || '',
            marks: Number(sec.marksPerQuestion || doc.marks || 2),
            difficulty: doc.difficulty || 'MEDIUM',
            bloomLevel: doc.bloomLevel || 'UNDERSTAND',
            module: doc.unitTitle || sec.modules?.[0] || '',
            topic: doc.topic || '',
            syllabusReference: doc.syllabusReference || [doc.unitTitle, doc.topic].filter(Boolean).join(' — '),
            sourceType: 'QUESTION_BANK',
            sourceBankQuestionId: doc._id
          };
        })
      );
    }
  });

  return bankItemsBySection;
}

async function generateSingleVariantPaper({
  user,
  subject,
  blueprint,
  sections,
  targetTotalMarks,
  retrieval,
  existingPrompts,
  peerVariantPrompts = [],
  variant = null,
  paperSetId = '',
  paperSetCount = 1,
  template = null,
  templateSnapshot = null,
  approvedBankDocs = [],
  usedBankIds = new Set(),
  extraInstructions = ''
}) {
  const topics = Array.isArray(blueprint.topics) ? blueprint.topics.filter(Boolean) : [];
  const selectedModules = Array.isArray(blueprint.selectedModules)
    ? blueprint.selectedModules.filter(Boolean)
    : blueprint.unitTitle
      ? [blueprint.unitTitle]
      : (subject.units || []).map((u) => u.title);

  const bankItemsBySection = selectApprovedBankQuestionsForSections({
    approvedBankDocs,
    sections,
    usedBankIds,
    useQuestionBank: Boolean(blueprint.useQuestionBank)
  });

  const sectionsSpecLines = [];
  let totalAiQuestionsNeeded = 0;

  sections.forEach((s, i) => {
    const attemptable = Math.max(1, Number(s.count || 1));
    const choicePairs = Math.min(attemptable, Math.max(0, Number(s.internalChoices || 0)));
    const totalItems = attemptable + choicePairs;
    const bankUsed = (bankItemsBySection.get(i) || []).length;
    const aiNeeded = Math.max(0, totalItems - bankUsed);
    totalAiQuestionsNeeded += aiNeeded;
    const secMarks = Number((attemptable * Number(s.marksPerQuestion || 2)).toFixed(2));
    const typeDisplay = s.questionType === 'CUSTOM' && s.customTypeLabel ? `CUSTOM (${s.customTypeLabel})` : s.questionType;
    const subInfo = Number(s.subquestionsCount || 0) > 0
      ? `, each structured into ${s.subquestionsCount} subquestions (a, b${s.subquestionsCount > 2 ? ', ...' : ''}) whose marks sum to ${s.marksPerQuestion}`
      : '';
    const diffInfo = s.difficulty ? `, Difficulty: ${s.difficulty}` : '';
    const bloomInfo = s.bloomLevel ? `, Bloom: ${s.bloomLevel}` : '';
    const modInfo = Array.isArray(s.modules) && s.modules.length > 0 ? `, Modules: ${s.modules.join('; ')}` : '';
    const topicInfo = Array.isArray(s.topics) && s.topics.length > 0 ? `, Topics: ${s.topics.join('; ')}` : '';

    if (aiNeeded > 0) {
      sectionsSpecLines.push(
        `${i + 1}. "${s.name}": generate EXACTLY ${aiNeeded} ${typeDisplay} question(s) at ${s.marksPerQuestion} marks each (section total ${secMarks} marks${
          choicePairs > 0 ? `, including ${choicePairs} internal OR choice pair(s)` : ''
        }${diffInfo}${bloomInfo}${modInfo}${topicInfo}${subInfo})`
      );
    }
  });

  const difficultyDistribution = blueprint.difficultyDistribution
    ? JSON.stringify(blueprint.difficultyDistribution)
    : blueprint.difficulty || 'MEDIUM';

  const bloomDistribution = blueprint.bloomDistribution
    ? JSON.stringify(blueprint.bloomDistribution)
    : blueprint.bloomLevel || 'UNDERSTAND, APPLY, ANALYZE';

  const contextText = retrieval.hasSufficientContext
    ? retrieval.contextText
    : `Official subject syllabus summary: ${subject.syllabusSummary || subject.name}\nSyllabus units: ${(
        subject.units || []
      )
        .map((u) => `Module ${u.unitNumber}: ${u.title} (${(u.topics || []).join(', ')})`)
        .join('; ')}`;

  let aiRawQuestions = [];
  let aiModelName = 'question-bank-only';

  if (totalAiQuestionsNeeded > 0) {
    const bankPromptsInThisPaper = Array.from(bankItemsBySection.values())
      .flat()
      .map((q) => q.prompt);

    const formattedMessages = await questionPaperPromptTemplate.formatMessages({
      subjectName: `${subject.code} - ${subject.name}`,
      title: blueprint.title || `${subject.code} ${blueprint.examType || 'MIDTERM'} Examination`,
      examType: blueprint.examType || 'MIDTERM',
      durationMinutes: Number(blueprint.durationMinutes || 90),
      totalMarks: targetTotalMarks,
      unitTitle: selectedModules.join(', ') || blueprint.unitTitle || 'Full Syllabus',
      topics: topics.join(', ') || subject.name,
      sectionsSpec: sectionsSpecLines.join('\n'),
      difficultyDistribution,
      bloomDistribution,
      existingPrompts:
        [...existingPrompts.slice(0, 10), ...bankPromptsInThisPaper.slice(0, 8), ...peerVariantPrompts.slice(0, 14)].join(
          '\n- '
        ) || 'None',
      contextText
    });

    const syllabusStrictRule = blueprint.allowOutsideSyllabus
      ? 'Primary focus is the selected syllabus modules; closely related applied extensions are permitted.'
      : 'STRICT SYLLABUS BOUNDARY: Every question MUST come strictly from the selected syllabus modules and topics listed above. Do NOT generate out-of-syllabus questions.';

    const typeAnswerKeyRule =
      'ANSWER KEY REQUIREMENTS: For MCQ provide 4 options (A-D), correctAnswers, and concise explanation. For SHORT_ANSWER/SHORT_ESSAY/LONG_ANSWER/DESCRIPTIVE/CASE_STUDY provide concise modelAnswer and 2-4 keyEvaluationPoints. For NUMERICAL provide concise solutionSteps array and finalAnswer. For CODING provide expectedLogic and 2 sample testCases (input/output). Keep each explanation/modelAnswer/rubric concise (1-2 sentences).';

    const variantHeader = variant
      ? `\n\nVARIANT DIRECTIVE — ${variant.label} (${variant.focus}):\n${variant.directive}\n${syllabusStrictRule}\n${typeAnswerKeyRule}\nGenerate completely original questions distinct from any sibling set prompts listed above. Tag every question with its exact "sectionName", "type", "module", "topic", "syllabusReference", and "explanation".`
      : `\n\n${syllabusStrictRule}\n${typeAnswerKeyRule}\nTag every question with its exact "sectionName", "type", "module", "topic", "syllabusReference", and "explanation".`;

    const refinementNote = extraInstructions ? `\n\nFACULTY REFINEMENT NOTE: ${extraInstructions}` : '';

    const humanPrompt =
      formattedMessages
        .filter((m) => m._getType() !== 'system')
        .map((m) => String(m.content || ''))
        .join('\n\n') +
      variantHeader +
      refinementNote;

    const aiRes = await generateStructuredJSONWithGemini({
      user,
      feature: variant ? `QUESTION_PAPER_VARIANT_${variant.code}` : 'QUESTION_PAPER_GENERATION',
      systemInstruction: QUESTION_PAPER_SYSTEM_INSTRUCTION,
      prompt: humanPrompt,
      responseSchema: GENERATED_PAPER_GEMINI_SCHEMA,
      zodSchema: GeneratedPaperZodSchema,
      subjectId: String(subject._id),
      isPrivateExamContent: true,
      cacheable: false,
      metadata: {
        subjectId: String(subject._id),
        paperSetId,
        variantCode: variant?.code || '',
        targetTotalMarks,
        ragGrounded: retrieval.hasSufficientContext,
        retrievedChunkCount: retrieval.chunks.length
      }
    });

    aiRawQuestions = aiRes.data.questions || [];
    aiModelName = aiRes.model;
  }

  const alignedQuestions = alignQuestionsToFixedBlueprint(aiRawQuestions, sections, bankItemsBySection);

  const enrichedQuestions = alignedQuestions.map((q) => {
    const citations =
      q.sourceType !== 'QUESTION_BANK' && retrieval.hasSufficientContext
        ? buildVerifiedCitations(retrieval.chunks, q.sourceChunkIndices || [], q.prompt)
        : [];
    return {
      ...q,
      module: q.module || selectedModules[0] || '',
      explanation: q.explanation || q.modelAnswer || '',
      modelAnswer: q.modelAnswer || q.explanation || '',
      syllabusReference:
        q.syllabusReference || [q.module || selectedModules[0], q.topic].filter(Boolean).join(' — '),
      citations
    };
  });

  const { validatedQuestions, validationReport } = validateFixedUniversityPaper({
    questions: enrichedQuestions,
    sections,
    targetTotalMarks,
    expectedModules: selectedModules,
    existingPrompts: existingPrompts.filter(
      (ep) => !enrichedQuestions.some((eq) => eq.sourceType === 'QUESTION_BANK' && eq.prompt === ep)
    ),
    peerVariantPrompts,
    template: templateSnapshot || template
  });

  const paperSources = retrieval.hasSufficientContext
    ? buildVerifiedCitations(
        retrieval.chunks,
        retrieval.chunks.map((_, idx) => idx)
      )
    : [];

  const baseTitle =
    blueprint.title ||
    templateSnapshot?.defaultExamTitle ||
    `${subject.code} ${blueprint.examType || 'MIDTERM'} Question Paper`;
  const finalTitle = variant ? `${baseTitle} — ${variant.label}` : baseTitle;

  const paper = await QuestionPaper.create({
    institutionId: 'default-institution',
    departmentId: subject.departmentId,
    courseId: subject.courseId,
    subjectId: subject._id,
    subjectCode: blueprint.subjectCode || subject.code,
    semester: Number(blueprint.semester || subject.semester || 1),
    academicYear: blueprint.academicYear || templateSnapshot?.defaultAcademicYear || '2025-2026',
    examDate: blueprint.examDate || '',
    templateId: template?._id || null,
    templateSnapshot: templateSnapshot || buildTemplateSnapshot(template),
    paperSetId,
    paperSetCount,
    variantCode: variant?.code || '',
    variantFocus: variant?.focus || '',
    templateVersion: templateSnapshot?.code || UNIVERSITY_TEMPLATE_VERSION,
    title: finalTitle.slice(0, 220),
    examType: blueprint.examType || 'MIDTERM',
    durationMinutes: Number(blueprint.durationMinutes || 90),
    totalMarks: validationReport.computedTotalMarks || targetTotalMarks,
    unitTitle: blueprint.unitTitle || selectedModules.join(', '),
    selectedModules,
    topics,
    allowOutsideSyllabus: Boolean(blueprint.allowOutsideSyllabus),
    useQuestionBank: Boolean(blueprint.useQuestionBank),
    instructions:
      blueprint.instructions ||
      templateSnapshot?.defaultInstructions ||
      'Answer all sections carefully. Where internal choice (OR) is provided, answer any ONE alternative from the pair. Allocate time proportionally to the marks indicated.',
    blueprint: {
      sections,
      difficultyDistribution,
      bloomDistribution,
      selectedModules,
      topics,
      targetTotalMarks,
      templateId: template?._id ? String(template._id) : null,
      templateCode: templateSnapshot?.code || '',
      patternName: blueprint.patternName || templateSnapshot?.name || 'Institutional Fixed Template'
    },
    questions: validatedQuestions,
    sources: paperSources,
    validationReport: {
      ...validationReport,
      ragGrounded: retrieval.hasSufficientContext
    },
    status: 'DRAFT',
    generatedBy: user._id,
    model: aiModelName,
    searchMode: retrieval.searchMode,
    groundingScore: retrieval.avgScore
  });

  return QuestionPaper.findById(paper._id)
    .populate('subjectId', 'code name semester')
    .populate('generatedBy', 'name email role')
    .lean();
}

export async function generateGroundedQuestionPaper({ user, blueprint }) {
  const subject = await Subject.findById(blueprint.subjectId).lean();
  if (!subject) {
    const err = new Error('Subject not found.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }

  const template = await resolveInstitutionalTemplate({
    templateId: blueprint.templateId || null,
    requireTemplate: Boolean(blueprint.requireTemplate)
  });
  const settings = await SystemSettings.findOne({ key: 'default' }).lean().catch(() => null);
  const templateSnapshot = buildTemplateSnapshot(template, settings?.institutionName);

  const sections =
    Array.isArray(blueprint.sections) && blueprint.sections.length > 0
      ? blueprint.sections
      : [
          {
            name: 'Section A — Objective & Conceptual',
            questionType: blueprint.types?.[0] || 'MCQ',
            count: Math.max(1, Number(blueprint.count || 3)),
            marksPerQuestion: Number(blueprint.marksPerQuestion || 2),
            internalChoices: 0
          }
        ];

  const preValidation = validatePaperConfiguration({
    blueprint: { ...blueprint, sections },
    template,
    subject,
    requireTemplate: Boolean(blueprint.requireTemplate)
  });

  if (!preValidation.valid) {
    const err = new Error(preValidation.errors[0] || 'Question paper configuration is invalid.');
    err.statusCode = 400;
    err.code = 'CONFIG_VALIDATION_FAILED';
    err.details = preValidation;
    throw err;
  }

  const targetTotalMarks = preValidation.enteredMaxMarks || preValidation.computedAttemptableMarks;
  const topics = Array.isArray(blueprint.topics) ? blueprint.topics.filter(Boolean) : [];
  const retrievalQuery = [
    subject.name,
    blueprint.unitTitle || '',
    topics.join(', '),
    sections.map((s) => `${s.name} ${s.questionType}`).join(' ')
  ]
    .filter(Boolean)
    .join(' — ');

  const retrieval = await retrieveAcademicContext({
    user,
    query: retrievalQuery,
    subjectId: subject._id,
    unitTitle: blueprint.unitTitle || '',
    topK: 8
  });

  const approvedBankDocs = await Question.find({
    subjectId: subject._id,
    isActive: true,
    approvalStatus: 'APPROVED'
  })
    .sort({ createdAt: -1 })
    .limit(60)
    .lean();
  const existingPrompts = approvedBankDocs.map((d) => d.prompt);

  return generateSingleVariantPaper({
    user,
    subject,
    blueprint,
    sections,
    targetTotalMarks,
    retrieval,
    existingPrompts,
    template,
    templateSnapshot,
    approvedBankDocs,
    paperSetCount: 1
  });
}

/**
 * Generates 1 to 4 alternative question paper sets (Set A Balanced, Set B Conceptual,
 * Set C Application-focused, Set D Analytical) strictly following the selected institutional
 * template and faculty-entered question structure.
 */
export async function generateDynamicQuestionPaperSets({ user, blueprint }) {
  const subject = await Subject.findById(blueprint.subjectId).lean();
  if (!subject) {
    const err = new Error('Subject not found.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }

  const template = await resolveInstitutionalTemplate({
    templateId: blueprint.templateId || null,
    requireTemplate: Boolean(blueprint.requireTemplate)
  });
  const settings = await SystemSettings.findOne({ key: 'default' }).lean().catch(() => null);
  const templateSnapshot = buildTemplateSnapshot(template, settings?.institutionName);

  const sections =
    Array.isArray(blueprint.sections) && blueprint.sections.length > 0
      ? blueprint.sections
      : [
          {
            name: 'Section A — Objective & Short Conceptual',
            questionType: 'MCQ',
            count: 4,
            marksPerQuestion: 2,
            internalChoices: 0
          },
          {
            name: 'Section B — Structured Analytical & Applied',
            questionType: 'DESCRIPTIVE',
            count: 2,
            marksPerQuestion: 6,
            internalChoices: 1
          }
        ];

  const paperSetCount = Math.min(4, Math.max(1, Number(blueprint.paperSetCount || 4)));

  const preValidation = validatePaperConfiguration({
    blueprint: { ...blueprint, sections, paperSetCount },
    template,
    subject,
    requireTemplate: Boolean(blueprint.requireTemplate)
  });

  if (!preValidation.valid) {
    const err = new Error(preValidation.errors[0] || 'Question paper configuration is invalid.');
    err.statusCode = 400;
    err.code = 'CONFIG_VALIDATION_FAILED';
    err.details = preValidation;
    throw err;
  }

  const targetTotalMarks = preValidation.enteredMaxMarks || preValidation.computedAttemptableMarks;
  const selectedModules = Array.isArray(blueprint.selectedModules) && blueprint.selectedModules.length > 0
    ? blueprint.selectedModules.filter(Boolean)
    : (subject.units || []).map((u) => u.title);
  const topics = Array.isArray(blueprint.topics) ? blueprint.topics.filter(Boolean) : [];

  const retrievalQuery = [
    `${subject.code} ${subject.name}`,
    selectedModules.join(', '),
    topics.join(', ')
  ]
    .filter(Boolean)
    .join(' — ');

  const retrieval = await retrieveAcademicContext({
    user,
    query: retrievalQuery,
    subjectId: subject._id,
    topK: 10
  });

  const approvedBankDocs = await Question.find({
    subjectId: subject._id,
    isActive: true,
    approvalStatus: 'APPROVED'
  })
    .sort({ createdAt: -1 })
    .limit(80)
    .lean();
  const existingPrompts = approvedBankDocs.map((d) => d.prompt);

  const paperSetId = `SET-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const selectedVariants = PAPER_VARIANTS.slice(0, paperSetCount);
  const usedBankIds = new Set();

  // Generate in controlled waves of up to 2 variants to prevent upstream burst spikes while maintaining fast turnaround
  const wave1Variants = selectedVariants.slice(0, 2);
  const wave2Variants = selectedVariants.slice(2);

  const wave1Papers = await Promise.all(
    wave1Variants.map((variant, idx) =>
      generateSingleVariantPaper({
        user,
        subject,
        blueprint: { ...blueprint, selectedModules, topics },
        sections,
        targetTotalMarks,
        retrieval,
        existingPrompts,
        peerVariantPrompts: [],
        variant,
        paperSetId,
        paperSetCount,
        template,
        templateSnapshot,
        approvedBankDocs,
        usedBankIds,
        extraInstructions: `Set Slot ${idx + 1} of ${paperSetCount} (${variant.code} — ${variant.focus}): emphasize uniquely framed scenarios and angles distinct from the other examination sets.`
      })
    )
  );

  const wave1Prompts = wave1Papers.flatMap((p) => (p.questions || []).map((q) => q.prompt));

  const wave2Papers =
    wave2Variants.length > 0
      ? await Promise.all(
          wave2Variants.map((variant, idx) =>
            generateSingleVariantPaper({
              user,
              subject,
              blueprint: { ...blueprint, selectedModules, topics },
              sections,
              targetTotalMarks,
              retrieval,
              existingPrompts,
              peerVariantPrompts: wave1Prompts,
              variant,
              paperSetId,
              paperSetCount,
              template,
              templateSnapshot,
              approvedBankDocs,
              usedBankIds,
              extraInstructions: `Set Slot ${idx + 3} of ${paperSetCount} (${variant.code} — ${variant.focus}): emphasize uniquely framed scenarios and angles distinct from all sibling sets.`
            })
          )
        )
      : [];

  const rawGeneratedPapers = [...wave1Papers, ...wave2Papers];

  // Post-generation cross-variant duplicate validation across all sets
  const generatedPapers = await Promise.all(
    rawGeneratedPapers.map(async (paper, idx) => {
      const peerPrompts = rawGeneratedPapers
        .filter((_, otherIdx) => otherIdx !== idx)
        .flatMap((other) => (other.questions || []).map((q) => q.prompt));

      const { validationReport } = validateFixedUniversityPaper({
        questions: paper.questions || [],
        sections,
        targetTotalMarks,
        expectedModules: selectedModules,
        existingPrompts: [],
        peerVariantPrompts: peerPrompts,
        template: templateSnapshot
      });

      const mergedReport = {
        ...(paper.validationReport || {}),
        crossVariantDuplicateCount: validationReport.crossVariantDuplicateCount
      };

      await QuestionPaper.updateOne(
        { _id: paper._id },
        { $set: { 'validationReport.crossVariantDuplicateCount': validationReport.crossVariantDuplicateCount } }
      );

      return {
        ...paper,
        validationReport: mergedReport
      };
    })
  );

  return {
    requiresFacultyApproval: true,
    paperSetId,
    paperSetCount,
    template: templateSnapshot,
    templateVersion: templateSnapshot.code || UNIVERSITY_TEMPLATE_VERSION,
    papers: generatedPapers,
    comparisonSummary: generatedPapers.map((p) => ({
      paperId: String(p._id),
      variantCode: p.variantCode,
      variantFocus: p.variantFocus,
      title: p.title,
      totalMarks: p.totalMarks,
      questionCount: (p.questions || []).length,
      bankReusedCount: p.validationReport?.bankReusedCount ?? 0,
      aiGeneratedCount: p.validationReport?.aiGeneratedCount ?? (p.questions || []).length,
      marksMatch: p.validationReport?.marksMatch ?? true,
      internalChoiceValid: p.validationReport?.internalChoiceValid ?? true,
      syllabusCoveragePercent: p.validationReport?.syllabusCoveragePercent ?? 100,
      duplicateCount: p.validationReport?.duplicateCount ?? 0,
      crossVariantDuplicateCount: p.validationReport?.crossVariantDuplicateCount ?? 0,
      status: p.status
    }))
  };
}

// Backwards-compatible alias
export async function generateFourVariantQuestionPapers({ user, blueprint }) {
  return generateDynamicQuestionPaperSets({
    user,
    blueprint: { paperSetCount: 4, ...blueprint }
  });
}

/**
 * Regenerates ONE specific question inside an existing paper using Gemini while preserving
 * its exact section, question type, marks, difficulty, Bloom level, internal choice slot,
 * and avoiding duplicates with all sibling questions.
 */
export async function regenerateSinglePaperQuestion({ user, paperId, questionId, instructions = '' }) {
  const paper = await QuestionPaper.findById(paperId);
  if (!paper) {
    const err = new Error('Question paper not found.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }

  const targetIdx = paper.questions.findIndex(
    (q, idx) => String(q._id) === String(questionId) || String(idx) === String(questionId)
  );
  if (targetIdx === -1) {
    const err = new Error('Target question not found in question paper.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }

  const subject = await Subject.findById(paper.subjectId).lean();
  const targetQ = paper.questions[targetIdx];
  const otherPrompts = paper.questions.map((q) => q.prompt);

  const retrieval = await retrieveAcademicContext({
    user,
    query: `${subject?.name || ''} ${targetQ.module || ''} ${targetQ.topic || ''} ${targetQ.type}`,
    subjectId: paper.subjectId,
    topK: 5
  });

  const subqDirective =
    targetQ.subquestions?.length > 0
      ? `Structure into ${targetQ.subquestions.length} subquestions (a, b...) whose marks sum to ${targetQ.marks}.`
      : '';

  const prompt = `Regenerate ONE completely fresh, original replacement examination question for "${subject?.code || ''} — ${subject?.name || ''}".
MUST MATCH THESE EXACT PARAMETERS:
- Section: ${targetQ.sectionName}
- Question Type: ${targetQ.type}${targetQ.customTypeLabel ? ` (${targetQ.customTypeLabel})` : ''}
- Marks: ${targetQ.marks}
- Difficulty: ${targetQ.difficulty}
- Bloom's Taxonomy Level: ${targetQ.bloomLevel}
- Target Syllabus Module: ${targetQ.module || (paper.selectedModules || []).join(', ') || 'Official Syllabus'}
- Topic: ${targetQ.topic || 'Subject syllabus topic'}
${subqDirective}
${instructions ? `- Faculty Instructions: ${instructions}` : ''}

AVOID DUPLICATING THESE EXISTING QUESTIONS:
${otherPrompts.slice(0, 15).map((p) => `- ${p}`).join('\n')}

GROUNDED SYLLABUS / COURSE CONTEXT:
${retrieval.hasSufficientContext ? retrieval.contextText : subject?.syllabusSummary || subject?.name || ''}

Return strictly valid JSON with a single "question" object including rich answer key fields (options+correctAnswers+explanation for MCQ; modelAnswer+keyEvaluationPoints for short/long/essay/descriptive/case study; solutionSteps+finalAnswer for numerical; expectedLogic+testCases for coding).`;

  const aiRes = await generateStructuredJSONWithGemini({
    user,
    feature: 'QUESTION_PAPER_SINGLE_QUESTION_REGEN',
    systemInstruction: QUESTION_PAPER_SYSTEM_INSTRUCTION,
    prompt,
    responseSchema: SINGLE_QUESTION_GEMINI_SCHEMA,
    zodSchema: SingleQuestionZodSchema,
    metadata: { paperId: String(paper._id), questionId: String(targetQ._id) }
  });

  const fresh = aiRes.data.question;
  paper.questions[targetIdx] = {
    ...targetQ.toObject(),
    ...fresh,
    _id: targetQ._id,
    sectionName: targetQ.sectionName,
    sectionInstructions: targetQ.sectionInstructions,
    type: targetQ.type,
    customTypeLabel: targetQ.customTypeLabel,
    marks: targetQ.marks,
    internalChoiceGroup: targetQ.internalChoiceGroup,
    choiceOptionLabel: targetQ.choiceOptionLabel,
    isInternalChoice: targetQ.isInternalChoice,
    sourceType: 'AI_GENERATED',
    sourceBankQuestionId: null
  };

  const { validatedQuestions, validationReport } = validateFixedUniversityPaper({
    questions: paper.questions.map((q) => (q.toObject ? q.toObject() : q)),
    sections: paper.blueprint?.sections || [],
    targetTotalMarks: paper.blueprint?.targetTotalMarks || paper.totalMarks,
    expectedModules: paper.selectedModules || [],
    template: paper.templateSnapshot
  });

  paper.questions = validatedQuestions;
  paper.totalMarks = validationReport.computedTotalMarks || paper.totalMarks;
  paper.validationReport = { ...paper.validationReport, ...validationReport };
  paper.status = 'DRAFT';
  paper.approvedBy = null;
  paper.approvedAt = null;
  await paper.save();

  return QuestionPaper.findById(paper._id)
    .populate('subjectId', 'code name semester')
    .populate('generatedBy', 'name role')
    .lean();
}

/**
 * Replaces a single question in a paper with a faculty-approved Question Bank question
 * belonging to the same subject.
 */
export async function replacePaperQuestionFromBank({ paperId, questionId, bankQuestionId }) {
  const paper = await QuestionPaper.findById(paperId);
  if (!paper) {
    const err = new Error('Question paper not found.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }

  const targetIdx = paper.questions.findIndex(
    (q, idx) => String(q._id) === String(questionId) || String(idx) === String(questionId)
  );
  if (targetIdx === -1) {
    const err = new Error('Target question not found in question paper.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }

  const bankQ = await Question.findById(bankQuestionId).lean();
  if (!bankQ || !bankQ.isActive) {
    const err = new Error('Question Bank item not found.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }

  if (bankQ.approvalStatus !== 'APPROVED') {
    const err = new Error('Only faculty-approved Question Bank questions can be inserted into a paper.');
    err.statusCode = 400;
    err.code = 'UNAPPROVED_BANK_QUESTION';
    throw err;
  }

  if (String(bankQ.subjectId) !== String(paper.subjectId)) {
    const err = new Error('Selected Question Bank item belongs to a different subject.');
    err.statusCode = 403;
    err.code = 'SUBJECT_MISMATCH';
    throw err;
  }

  const targetQ = paper.questions[targetIdx];
  paper.questions[targetIdx] = {
    ...targetQ.toObject(),
    _id: targetQ._id,
    type: bankQ.type,
    prompt: bankQ.prompt,
    options: Array.isArray(bankQ.options) ? bankQ.options : [],
    correctAnswers: Array.isArray(bankQ.correctAnswers) ? bankQ.correctAnswers : [],
    explanation: bankQ.explanation || bankQ.modelAnswer || '',
    modelAnswer: bankQ.modelAnswer || bankQ.explanation || '',
    rubric: bankQ.rubric || '',
    marks: targetQ.marks,
    difficulty: bankQ.difficulty || targetQ.difficulty,
    bloomLevel: bankQ.bloomLevel || targetQ.bloomLevel,
    module: bankQ.unitTitle || targetQ.module,
    topic: bankQ.topic || targetQ.topic,
    syllabusReference: bankQ.syllabusReference || targetQ.syllabusReference,
    sourceType: 'QUESTION_BANK',
    sourceBankQuestionId: bankQ._id
  };

  const { validatedQuestions, validationReport } = validateFixedUniversityPaper({
    questions: paper.questions.map((q) => (q.toObject ? q.toObject() : q)),
    sections: paper.blueprint?.sections || [],
    targetTotalMarks: paper.blueprint?.targetTotalMarks || paper.totalMarks,
    expectedModules: paper.selectedModules || [],
    template: paper.templateSnapshot
  });

  paper.questions = validatedQuestions;
  paper.totalMarks = validationReport.computedTotalMarks || paper.totalMarks;
  paper.validationReport = { ...paper.validationReport, ...validationReport };
  paper.status = 'DRAFT';
  paper.approvedBy = null;
  paper.approvedAt = null;
  await paper.save();

  return QuestionPaper.findById(paper._id)
    .populate('subjectId', 'code name semester')
    .populate('generatedBy', 'name role')
    .lean();
}

/**
 * Regenerates one specific paper variant (A, B, C, or D) while avoiding sibling variant prompts.
 */
export async function regenerateQuestionPaperVariant({ user, paperId, instructions = '' }) {
  const existing = await QuestionPaper.findById(paperId).lean();
  if (!existing) {
    const err = new Error('Question paper not found.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }

  const subject = await Subject.findById(existing.subjectId).lean();
  if (!subject) {
    const err = new Error('Subject not found.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }

  const template = existing.templateId
    ? await QuestionPaperTemplate.findById(existing.templateId).lean().catch(() => null)
    : null;
  const templateSnapshot = existing.templateSnapshot || buildTemplateSnapshot(template);

  const sections = existing.blueprint?.sections || [
    { name: 'Section A', questionType: 'SHORT_ANSWER', count: 3, marksPerQuestion: 5, internalChoices: 0 }
  ];
  const targetTotalMarks = existing.blueprint?.targetTotalMarks || existing.totalMarks;

  const retrieval = await retrieveAcademicContext({
    user,
    query: `${subject.code} ${subject.name} ${(existing.selectedModules || []).join(', ')} ${(existing.topics || []).join(', ')}`,
    subjectId: subject._id,
    topK: 8
  });

  const existingDocs = await Question.find({ subjectId: subject._id, isActive: true })
    .select('prompt')
    .sort({ createdAt: -1 })
    .limit(40)
    .lean();
  const existingPrompts = existingDocs.map((d) => d.prompt);

  const siblingPapers = existing.paperSetId
    ? await QuestionPaper.find({ paperSetId: existing.paperSetId, _id: { $ne: existing._id } })
        .select('questions.prompt')
        .lean()
    : [];
  const peerVariantPrompts = siblingPapers
    .flatMap((sp) => (sp.questions || []).map((q) => q.prompt))
    .concat((existing.questions || []).map((q) => q.prompt));

  const variantMeta = PAPER_VARIANTS.find((v) => v.code === existing.variantCode) || null;
  const freshDraft = await generateSingleVariantPaper({
    user,
    subject,
    blueprint: {
      subjectId: String(subject._id),
      subjectCode: existing.subjectCode || subject.code,
      semester: existing.semester,
      academicYear: existing.academicYear,
      examDate: existing.examDate,
      title: existing.title.replace(/\s+—\s+(Paper|Set)\s+[A-D]\s+—\s+\S+$/i, ''),
      examType: existing.examType,
      durationMinutes: existing.durationMinutes,
      totalMarks: targetTotalMarks,
      unitTitle: existing.unitTitle,
      selectedModules: existing.selectedModules,
      topics: existing.topics,
      allowOutsideSyllabus: existing.allowOutsideSyllabus,
      useQuestionBank: false,
      instructions: existing.instructions,
      difficultyDistribution: existing.blueprint?.difficultyDistribution,
      bloomDistribution: existing.blueprint?.bloomDistribution
    },
    sections,
    targetTotalMarks,
    retrieval,
    existingPrompts,
    peerVariantPrompts,
    variant: variantMeta,
    paperSetId: existing.paperSetId || '',
    paperSetCount: existing.paperSetCount || 1,
    template,
    templateSnapshot,
    extraInstructions: instructions
  });

  await QuestionPaper.findByIdAndUpdate(existing._id, {
    $set: {
      questions: freshDraft.questions,
      totalMarks: freshDraft.totalMarks,
      validationReport: freshDraft.validationReport,
      sources: freshDraft.sources,
      status: 'DRAFT',
      approvedBy: null,
      approvedAt: null,
      model: freshDraft.model,
      searchMode: freshDraft.searchMode,
      groundingScore: freshDraft.groundingScore
    }
  });
  await QuestionPaper.findByIdAndDelete(freshDraft._id);

  return QuestionPaper.findById(existing._id)
    .populate('subjectId', 'code name semester')
    .populate('generatedBy', 'name role')
    .lean();
}

export async function approveQuestionPaper({
  user,
  paperId,
  reviewNotes = '',
  saveToQuestionBank = true,
  createExamDraft = false
}) {
  const paper = await QuestionPaper.findById(paperId).populate('subjectId', 'code name semester');
  if (!paper) {
    const err = new Error('Question paper not found.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }

  if (!Array.isArray(paper.questions) || paper.questions.length === 0) {
    const err = new Error('Cannot approve an empty question paper.');
    err.statusCode = 400;
    err.code = 'VALIDATION_ERROR';
    throw err;
  }

  let linkedQuestionIds = paper.linkedQuestionIds || [];
  if (saveToQuestionBank && linkedQuestionIds.length === 0) {
    const ids = [];
    for (const q of paper.questions) {
      if (q.sourceType === 'QUESTION_BANK' && q.sourceBankQuestionId) {
        ids.push(q.sourceBankQuestionId);
        continue;
      }
      const created = await Question.create({
        subjectId: paper.subjectId._id || paper.subjectId,
        unitTitle: q.module || paper.unitTitle || q.sectionName || '',
        topic: q.topic || '',
        type: QUESTION_TYPES.includes(q.type) ? q.type : 'DESCRIPTIVE',
        prompt: q.prompt,
        options: Array.isArray(q.options) ? q.options : [],
        correctAnswers: Array.isArray(q.correctAnswers) ? q.correctAnswers : [],
        explanation: q.explanation || q.modelAnswer || '',
        syllabusReference: q.syllabusReference || '',
        modelAnswer: q.modelAnswer || q.explanation || '',
        rubric: q.rubric || '',
        marks: Number(q.marks) || 2,
        difficulty: q.difficulty || 'MEDIUM',
        bloomLevel: q.bloomLevel || 'UNDERSTAND',
        approvalStatus: 'APPROVED',
        source: 'AI_GENERATED',
        createdBy: user._id,
        approvedBy: user._id
      });
      ids.push(created._id);
    }
    linkedQuestionIds = ids;
    paper.linkedQuestionIds = linkedQuestionIds;
  }

  paper.status = 'APPROVED';
  paper.approvedBy = user._id;
  paper.approvedAt = new Date();
  if (reviewNotes) paper.reviewNotes = String(reviewNotes).trim();

  if (createExamDraft && !paper.linkedExamId && linkedQuestionIds.length > 0) {
    const attemptableMarks = computeAttemptableMarks(paper.questions);
    const durationMinutes = Math.max(10, Number(paper.durationMinutes || 90));
    const startTime = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const endTime = new Date(startTime.getTime() + durationMinutes * 60 * 1000);
    const examTypeMap = {
      INTERNAL_ASSESSMENT: 'MIDTERM',
      SEE: 'FINAL',
      MODEL_EXAM: 'FINAL',
      MIDTERM: 'MIDTERM',
      FINAL: 'FINAL',
      QUIZ: 'QUIZ',
      ASSIGNMENT: 'HYBRID',
      PRACTICE: 'QUIZ'
    };

    const primaryIndices = [];
    const seenGroups = new Set();
    paper.questions.forEach((q, idx) => {
      if (q.internalChoiceGroup) {
        if (seenGroups.has(q.internalChoiceGroup)) return;
        seenGroups.add(q.internalChoiceGroup);
      }
      primaryIndices.push(idx);
    });

    const exam = await Examination.create({
      title: paper.title,
      description: `Created from faculty-approved AI Question Paper (${paper.variantCode ? `Set ${paper.variantCode} - ${paper.variantFocus}` : paper.examType}).`,
      subjectId: paper.subjectId._id || paper.subjectId,
      semester: `Semester ${paper.semester || paper.subjectId?.semester || 1}`,
      createdBy: user._id,
      assessmentType: examTypeMap[paper.examType] || 'HYBRID',
      startTime,
      endTime,
      durationMinutes,
      totalMarks: attemptableMarks,
      passingMarks: Math.max(1, Math.round(attemptableMarks * 0.4)),
      instructions: paper.instructions || 'Read all instructions carefully before beginning the examination.',
      questions: primaryIndices.map((qIdx, orderIdx) => ({
        questionId: linkedQuestionIds[qIdx],
        order: orderIdx + 1,
        marksOverride: Number(paper.questions[qIdx]?.marks || 2)
      })),
      sourceQuestionPaperId: paper._id,
      status: 'DRAFT'
    });
    paper.linkedExamId = exam._id;
  }

  await paper.save();

  return QuestionPaper.findById(paper._id)
    .populate('subjectId', 'code name semester')
    .populate('generatedBy', 'name role')
    .populate('approvedBy', 'name role')
    .lean();
}

export async function attachApprovedPaperToExam({ user, paperId }) {
  const paper = await QuestionPaper.findById(paperId).populate('subjectId', 'code name semester');
  if (!paper) {
    const err = new Error('Question paper not found.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }

  if (paper.status !== 'APPROVED') {
    const err = new Error(
      'Only faculty-approved question papers can be connected to the examination publishing workflow.'
    );
    err.statusCode = 400;
    err.code = 'UNAPPROVED_QUESTION_PAPER';
    throw err;
  }

  if (paper.linkedExamId) {
    const existingExam = await Examination.findById(paper.linkedExamId).lean();
    if (existingExam) {
      return { paper: paper.toObject(), exam: existingExam };
    }
  }

  const updated = await approveQuestionPaper({
    user,
    paperId,
    saveToQuestionBank: true,
    createExamDraft: true
  });
  const exam = updated.linkedExamId ? await Examination.findById(updated.linkedExamId).lean() : null;
  return { paper: updated, exam };
}

export async function exportQuestionPaperPdfBuffer(
  paper,
  { includeAnswerKey = false, answerKeyOnly = false } = {}
) {
  return exportFixedUniversityPdfBuffer(paper, { includeAnswerKey, answerKeyOnly });
}

export async function exportQuestionPaperDocxBuffer(
  paper,
  { includeAnswerKey = false, answerKeyOnly = false } = {}
) {
  return exportFixedUniversityDocxBuffer(paper, { includeAnswerKey, answerKeyOnly });
}
