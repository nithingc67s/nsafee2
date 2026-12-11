import mongoose from 'mongoose';
import PDFDocument from 'pdfkit';
import JSZip from 'jszip';
import SystemSettings from '../../../models/SystemSettings.js';
import { QUESTION_TYPES } from '../../../models/Question.js';

export const UNIVERSITY_TEMPLATE_VERSION = 'NSAFEE_UNIVERSITY_FIXED_V2';

export const QUESTION_TYPE_LABELS = {
  MCQ: 'Multiple Choice Questions (MCQ)',
  MULTI_SELECT: 'Multi-Select Questions',
  TRUE_FALSE: 'True / False',
  SHORT_ANSWER: 'Short Answer',
  SHORT_ESSAY: 'Short Essay',
  LONG_ANSWER: 'Long Answer',
  DESCRIPTIVE: 'Descriptive',
  NUMERICAL: 'Numerical / Problem Solving',
  CASE_STUDY: 'Case Study',
  CODING: 'Programming Questions',
  CUSTOM: 'Custom Question Type'
};

export const PAPER_VARIANTS = [
  {
    code: 'A',
    focus: 'BALANCED',
    label: 'Set A — Balanced',
    directive:
      'Construct a well-balanced examination paper blending foundational clarity, structured problem-solving, and analytical reasoning proportionally across the requested difficulty and Bloom taxonomy distribution.'
  },
  {
    code: 'B',
    focus: 'CONCEPTUAL',
    label: 'Set B — Conceptual',
    directive:
      'Construct a conceptually rigorous examination paper emphasizing core theoretical principles, formal definitions, architectural comparisons, edge-case distinctions, and conceptual justifications.'
  },
  {
    code: 'C',
    focus: 'APPLICATION',
    label: 'Set C — Application-focused',
    directive:
      'Construct an application-oriented examination paper emphasizing practical engineering scenarios, worked numerical/algorithmic traces, system design choices, and real-world case applications.'
  },
  {
    code: 'D',
    focus: 'ANALYTICAL',
    label: 'Set D — Analytical',
    directive:
      'Construct an analytical examination paper emphasizing multi-step reasoning, complexity/trade-off evaluation, diagnostic debugging, comparative proofs, and critical synthesis.'
  }
];

function tokenizePrompt(text = '') {
  return new Set(
    String(text || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 2)
  );
}

export function jaccardSimilarity(textA = '', textB = '') {
  const setA = tokenizePrompt(textA);
  const setB = tokenizePrompt(textB);
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : Number((intersection / union).toFixed(4));
}

/**
 * Computes attemptable marks respecting internal OR choices.
 * Questions sharing an `internalChoiceGroup` count once (max mark of the pair) toward Max Marks.
 */
export function computeAttemptableMarks(questions = []) {
  let total = 0;
  const seenGroups = new Map();

  for (const q of questions) {
    const marks = Number(q.marks) || 0;
    const grp = String(q.internalChoiceGroup || '').trim();
    if (grp) {
      const prev = seenGroups.get(grp) || 0;
      seenGroups.set(grp, Math.max(prev, marks));
    } else {
      total += marks;
    }
  }

  for (const grpMarks of seenGroups.values()) {
    total += grpMarks;
  }

  return Number(total.toFixed(2));
}

/**
 * Builds a clean, immutable institutional template snapshot stored alongside every generated paper
 * so layout, headers, numbering style, and footer remain fixed forever.
 */
export function buildTemplateSnapshot(template = null, fallbackInstitutionName = 'NSAFEE UNIVERSITY EXAMINATION BOARD') {
  if (!template) {
    return {
      templateId: null,
      code: 'SYSTEM-DEFAULT',
      name: 'Standard Institutional Template',
      institutionName: fallbackInstitutionName,
      institutionLogoUrl: '',
      departmentName: '',
      headerSubtitle: 'Official Examination Question Paper',
      defaultAcademicYear: '2025-2026',
      defaultInstructions:
        'Answer all sections carefully. Where internal choice (OR) is provided, answer any ONE alternative from the pair.',
      footerText: 'NSAFEE Examination Cell • Official Question Paper',
      showPageNumbers: true,
      showBloomTags: true,
      showModuleTags: true,
      numberingStyle: 'Q1',
      internalChoiceLabel: 'OR',
      supportedQuestionTypes: [...QUESTION_TYPES],
      customQuestionTypes: []
    };
  }

  return {
    templateId: template._id ? String(template._id) : null,
    code: template.code || 'INST-TEMPLATE',
    name: template.name || 'Institutional Question Paper Template',
    institutionName: template.institutionName || fallbackInstitutionName,
    institutionLogoUrl: template.institutionLogoUrl || '',
    departmentName: template.departmentName || '',
    headerSubtitle: template.headerSubtitle || '',
    defaultAcademicYear: template.defaultAcademicYear || '2025-2026',
    defaultInstructions:
      template.defaultInstructions ||
      'Answer all sections carefully. Figures to the right indicate full marks.',
    footerText: template.footerText || 'Confidential — Institutional Examination Cell',
    showPageNumbers: template.showPageNumbers !== false,
    showBloomTags: template.showBloomTags !== false,
    showModuleTags: template.showModuleTags !== false,
    numberingStyle: template.numberingStyle || 'Q1',
    internalChoiceLabel: template.internalChoiceLabel || 'OR',
    supportedQuestionTypes:
      Array.isArray(template.supportedQuestionTypes) && template.supportedQuestionTypes.length > 0
        ? template.supportedQuestionTypes
        : [...QUESTION_TYPES],
    customQuestionTypes: Array.isArray(template.customQuestionTypes) ? template.customQuestionTypes : []
  };
}

/**
 * Strict deterministic pre-generation validator.
 * Rejects inconsistent configurations (marks mismatch, unsupported question types, missing template,
 * invalid internal choices, or out-of-syllabus modules when disallowed) BEFORE calling AI.
 */
export function validatePaperConfiguration({
  blueprint = {},
  template = null,
  subject = null,
  requireTemplate = false
}) {
  const errors = [];
  const warnings = [];

  if (requireTemplate && !template) {
    errors.push(
      'No institutional question paper template is configured or selected. Ask an Administrator to upload or configure a fixed template first.'
    );
  }

  if (template) {
    if (!String(template.institutionName || '').trim()) {
      errors.push('Selected institutional template is missing required field: Institution Name.');
    }
    if (!String(template.name || '').trim()) {
      errors.push('Selected institutional template is missing required field: Template Name.');
    }
  }

  const sections = Array.isArray(blueprint.sections) ? blueprint.sections : [];
  if (sections.length === 0 && !blueprint.count) {
    errors.push('Add at least one question-type section to configure the question paper.');
  }

  const supportedTypes = new Set(
    template?.supportedQuestionTypes?.length ? template.supportedQuestionTypes : QUESTION_TYPES
  );
  const supportedCustomLabels = new Set(
    (template?.customQuestionTypes || []).map((t) => String(t).trim().toLowerCase())
  );

  const sectionBreakdown = [];
  let computedAttemptableMarks = 0;
  let totalAttemptableQuestions = 0;
  let totalPrintedQuestions = 0;

  sections.forEach((sec, idx) => {
    const label = String(sec.name || `Section ${String.fromCharCode(65 + idx)}`).trim();
    const qType = String(sec.questionType || '').trim().toUpperCase();
    const count = Number(sec.count);
    const marksPerQ = Number(sec.marksPerQuestion);
    const internalChoices = Number(sec.internalChoices || 0);
    const subquestionsCount = Number(sec.subquestionsCount || 0);

    if (!QUESTION_TYPES.includes(qType) || !supportedTypes.has(qType)) {
      errors.push(
        `Section "${label}" uses unsupported question type "${qType || 'UNKNOWN'}" for the selected template.`
      );
    }

    if (qType === 'CUSTOM') {
      const customLabel = String(sec.customTypeLabel || '').trim();
      if (!customLabel) {
        errors.push(`Section "${label}" uses CUSTOM type but has no custom question type label.`);
      } else if (supportedCustomLabels.size > 0 && !supportedCustomLabels.has(customLabel.toLowerCase())) {
        warnings.push(
          `Custom type "${customLabel}" in "${label}" is not listed in the template's predefined custom types.`
        );
      }
    }

    if (!Number.isInteger(count) || count < 1 || count > 50) {
      errors.push(`Section "${label}" must request between 1 and 50 questions.`);
    }

    if (!Number.isFinite(marksPerQ) || marksPerQ <= 0 || marksPerQ > 200) {
      errors.push(`Section "${label}" must specify valid positive marks per question.`);
    }

    if (!Number.isInteger(internalChoices) || internalChoices < 0 || internalChoices > count) {
      errors.push(
        `Section "${label}" has invalid internal choices (${internalChoices}); must be between 0 and ${count}.`
      );
    }

    if (!Number.isInteger(subquestionsCount) || subquestionsCount < 0 || subquestionsCount > 6) {
      errors.push(`Section "${label}" has invalid subquestion count (${subquestionsCount}); max 6.`);
    }

    if (Number.isInteger(count) && count >= 1 && Number.isFinite(marksPerQ) && marksPerQ > 0) {
      const sectionMarks = Number((count * marksPerQ).toFixed(2));
      const printedItems = count + Math.max(0, Math.min(count, Number.isInteger(internalChoices) ? internalChoices : 0));
      computedAttemptableMarks = Number((computedAttemptableMarks + sectionMarks).toFixed(2));
      totalAttemptableQuestions += count;
      totalPrintedQuestions += printedItems;
      sectionBreakdown.push({
        name: label,
        questionType: qType,
        customTypeLabel: sec.customTypeLabel || '',
        attemptableCount: count,
        internalChoices: Math.max(0, Number(internalChoices) || 0),
        printedCount: printedItems,
        marksPerQuestion: marksPerQ,
        sectionMarks
      });
    }
  });

  if (sections.length === 0 && blueprint.count) {
    const c = Math.max(1, Number(blueprint.count));
    const m = Math.max(0.5, Number(blueprint.marksPerQuestion || 2));
    computedAttemptableMarks = Number((c * m).toFixed(2));
    totalAttemptableQuestions = c;
    totalPrintedQuestions = c;
  }

  const enteredMaxMarks = blueprint.totalMarks !== undefined && blueprint.totalMarks !== null && blueprint.totalMarks !== ''
    ? Number(blueprint.totalMarks)
    : computedAttemptableMarks;

  if (!Number.isFinite(enteredMaxMarks) || enteredMaxMarks <= 0) {
    errors.push('Maximum marks must be a positive number.');
  } else if (sections.length > 0 && Math.abs(computedAttemptableMarks - enteredMaxMarks) > 0.01) {
    errors.push(
      `Total marks mismatch: configured question structure adds up to ${computedAttemptableMarks} attemptable marks (counting internal OR choices once), but Maximum Marks is set to ${enteredMaxMarks}. Please adjust section counts/marks or update Maximum Marks.`
    );
  }

  const setCount = blueprint.paperSetCount !== undefined ? Number(blueprint.paperSetCount) : 1;
  if (!Number.isInteger(setCount) || setCount < 1 || setCount > 4) {
    errors.push('Number of paper sets must be between 1 and 4.');
  }

  // Syllabus module verification (when outside syllabus is disallowed)
  if (subject && !blueprint.allowOutsideSyllabus) {
    const officialModules = (subject.units || []).map((u) => String(u.title || '').trim().toLowerCase());
    const requestedModules = Array.isArray(blueprint.selectedModules)
      ? blueprint.selectedModules.map((m) => String(m || '').trim()).filter(Boolean)
      : [];
    if (officialModules.length > 0 && requestedModules.length > 0) {
      const unknown = requestedModules.filter((m) => !officialModules.includes(m.toLowerCase()));
      if (unknown.length > 0) {
        errors.push(
          `Selected module(s) outside official subject syllabus: ${unknown.join(', ')}. Enable "Allow Outside Syllabus" if intentional.`
        );
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    computedAttemptableMarks,
    enteredMaxMarks,
    totalAttemptableQuestions,
    totalPrintedQuestions,
    sectionBreakdown
  };
}

function formatQuestionNumber({ baseNum, choiceLetter = '', numberingStyle = 'Q1' }) {
  if (numberingStyle === 'NUMERIC') {
    return choiceLetter ? `${baseNum}(${choiceLetter})` : `${baseNum}`;
  }
  if (numberingStyle === 'ALPHA_SUB') {
    return choiceLetter ? `${baseNum}(${choiceLetter.toLowerCase()})` : `${baseNum}`;
  }
  return choiceLetter ? `Q${baseNum}(${choiceLetter})` : `Q${baseNum}`;
}

/**
 * Deterministic Fixed Institutional Template Validator.
 * AI ONLY generates question content; this backend engine owns numbering,
 * section accounting, exact question-type counts, internal choice validation,
 * subquestion marks validation, attemptable marks, syllabus coverage,
 * and duplicate detection (against Question Bank and across paper sets).
 */
export function validateFixedUniversityPaper({
  questions = [],
  sections = [],
  targetTotalMarks = 0,
  expectedModules = [],
  existingPrompts = [],
  peerVariantPrompts = [],
  template = null
}) {
  const warnings = [];
  let duplicateCount = 0;
  let crossVariantDuplicateCount = 0;
  const numberingStyle = template?.numberingStyle || 'Q1';
  const supportedTypes = new Set(
    template?.supportedQuestionTypes?.length ? template.supportedQuestionTypes : QUESTION_TYPES
  );

  // Deterministic question numbering & duplicate checking
  const groupNumberMap = new Map();
  let runningQNumber = 0;

  const validatedQuestions = questions.map((q, idx) => {
    const marks = Math.max(0.5, Number(q.marks) || 2);
    const grp = String(q.internalChoiceGroup || '').trim();

    let questionNumber = '';
    if (grp) {
      if (!groupNumberMap.has(grp)) {
        runningQNumber += 1;
        groupNumberMap.set(grp, { baseNum: runningQNumber, count: 0 });
      }
      const meta = groupNumberMap.get(grp);
      meta.count += 1;
      const optLetter = q.choiceOptionLabel || (meta.count === 1 ? 'A' : 'B');
      questionNumber = formatQuestionNumber({ baseNum: meta.baseNum, choiceLetter: optLetter, numberingStyle });
    } else {
      runningQNumber += 1;
      questionNumber = formatQuestionNumber({ baseNum: runningQNumber, numberingStyle });
    }

    if (!supportedTypes.has(q.type)) {
      warnings.push(`${questionNumber} uses unsupported question type "${q.type}" for the selected template.`);
    }

    // Validate subquestions if present (e.g., 1(a), 1(b))
    let normalizedSubquestions = [];
    if (Array.isArray(q.subquestions) && q.subquestions.length > 0) {
      normalizedSubquestions = q.subquestions.map((sub, sIdx) => ({
        label: String(sub.label || String.fromCharCode(97 + sIdx)).trim(),
        prompt: String(sub.prompt || '').trim(),
        marks: Math.max(0.5, Number(sub.marks) || Number((marks / q.subquestions.length).toFixed(2))),
        modelAnswer: String(sub.modelAnswer || '').trim(),
        rubric: String(sub.rubric || '').trim()
      }));
      const subSum = Number(normalizedSubquestions.reduce((acc, s) => acc + s.marks, 0).toFixed(2));
      if (Math.abs(subSum - marks) > 0.05) {
        // Deterministically rebalance last subquestion so subquestions always sum exactly to question marks
        const evenPart = Number((marks / normalizedSubquestions.length).toFixed(2));
        let runningSub = 0;
        normalizedSubquestions = normalizedSubquestions.map((s, sIdx) => {
          const m =
            sIdx === normalizedSubquestions.length - 1
              ? Number((marks - runningSub).toFixed(2))
              : evenPart;
          runningSub += m;
          return { ...s, marks: Math.max(0.5, m) };
        });
      }
    }

    let maxBankOrIntraSim = 0;
    for (const prev of existingPrompts) {
      const sim = jaccardSimilarity(q.prompt, prev);
      if (sim > maxBankOrIntraSim) maxBankOrIntraSim = sim;
    }
    for (let j = 0; j < idx; j += 1) {
      const sim = jaccardSimilarity(q.prompt, questions[j].prompt);
      if (sim > maxBankOrIntraSim) maxBankOrIntraSim = sim;
    }

    let maxPeerSim = 0;
    for (const peer of peerVariantPrompts) {
      const sim = jaccardSimilarity(q.prompt, peer);
      if (sim > maxPeerSim) maxPeerSim = sim;
    }

    const maxSim = Math.max(maxBankOrIntraSim, maxPeerSim);
    const duplicateWarning = maxSim >= 0.72;
    if (maxBankOrIntraSim >= 0.72) {
      duplicateCount += 1;
      warnings.push(
        `${questionNumber} closely overlaps an existing Question Bank or intra-paper item (${Math.round(
          maxBankOrIntraSim * 100
        )}%).`
      );
    } else if (maxPeerSim >= 0.72) {
      duplicateCount += 1;
      crossVariantDuplicateCount += 1;
      warnings.push(
        `${questionNumber} overlaps a sibling paper set (${Math.round(maxPeerSim * 100)}%).`
      );
    }

    if (q.type === 'MCQ' && (!Array.isArray(q.options) || q.options.length !== 4)) {
      warnings.push(`${questionNumber} (MCQ) should contain 4 distinct options.`);
    }

    return {
      ...q,
      order: idx + 1,
      questionNumber,
      marks,
      subquestions: normalizedSubquestions,
      isInternalChoice: Boolean(grp),
      choiceOptionLabel: grp ? q.choiceOptionLabel || (questionNumber.toUpperCase().endsWith('(A)') ? 'A' : 'B') : '',
      duplicateWarning,
      duplicateSimilarity: maxSim
    };
  });

  // Internal choice integrity check
  const groupEntries = new Map();
  for (const q of validatedQuestions) {
    if (!q.internalChoiceGroup) continue;
    if (!groupEntries.has(q.internalChoiceGroup)) groupEntries.set(q.internalChoiceGroup, []);
    groupEntries.get(q.internalChoiceGroup).push(q);
  }

  let internalChoiceValid = true;
  for (const [grpId, items] of groupEntries.entries()) {
    if (items.length !== 2) {
      internalChoiceValid = false;
      warnings.push(`Internal choice group "${grpId}" has ${items.length} question(s); expected 2 (OR pair).`);
    } else if (Math.abs(items[0].marks - items[1].marks) > 0.01) {
      internalChoiceValid = false;
      warnings.push(
        `Internal choice pair "${grpId}" has unequal marks (${items[0].marks} vs ${items[1].marks}).`
      );
    }
  }

  // Section-wise AND exact question-type count validation
  const sectionValidation = [];
  const expectedTypeCounts = new Map();
  const actualTypeCounts = new Map();

  for (const q of validatedQuestions) {
    const key = q.type === 'CUSTOM' && q.customTypeLabel ? `CUSTOM:${q.customTypeLabel}` : q.type;
    actualTypeCounts.set(key, (actualTypeCounts.get(key) || 0) + 1);
  }

  if (Array.isArray(sections) && sections.length > 0) {
    for (const sec of sections) {
      const secItems = validatedQuestions.filter(
        (q) => String(q.sectionName || '').trim().toLowerCase() === String(sec.name || '').trim().toLowerCase()
      );
      const expectedAttemptable = Math.max(1, Number(sec.count || 1));
      const expectedChoicePairs = Math.min(expectedAttemptable, Math.max(0, Number(sec.internalChoices || 0)));
      const expectedTotalItems = expectedAttemptable + expectedChoicePairs;
      const expectedSecMarks = Number((expectedAttemptable * Number(sec.marksPerQuestion || 2)).toFixed(2));
      const actualSecMarks = computeAttemptableMarks(secItems);
      const actualChoiceGroups = new Set(secItems.map((q) => q.internalChoiceGroup).filter(Boolean)).size;
      const typeKey =
        sec.questionType === 'CUSTOM' && sec.customTypeLabel
          ? `CUSTOM:${sec.customTypeLabel}`
          : sec.questionType;
      expectedTypeCounts.set(typeKey, (expectedTypeCounts.get(typeKey) || 0) + expectedTotalItems);

      const valid =
        secItems.length === expectedTotalItems &&
        Math.abs(actualSecMarks - expectedSecMarks) < 0.01 &&
        actualChoiceGroups === expectedChoicePairs;

      if (!valid) {
        warnings.push(
          `Section "${sec.name}": expected ${expectedTotalItems} item(s) (${expectedChoicePairs} OR pair(s), ${expectedSecMarks} marks) — found ${secItems.length} item(s), ${actualChoiceGroups} OR pair(s), ${actualSecMarks} marks.`
        );
      }

      sectionValidation.push({
        sectionName: sec.name,
        questionType: sec.questionType,
        expectedAttemptable,
        expectedChoicePairs,
        expectedTotalItems,
        actualItems: secItems.length,
        actualChoiceGroups,
        expectedMarks: expectedSecMarks,
        actualMarks: actualSecMarks,
        valid
      });
    }
  }

  const typeCountValidation = Array.from(expectedTypeCounts.entries()).map(([typeKey, expected]) => {
    const actual = actualTypeCounts.get(typeKey) || 0;
    const valid = actual === expected;
    if (!valid) {
      warnings.push(`Question type "${typeKey}" count mismatch: expected ${expected}, found ${actual}.`);
    }
    return { questionType: typeKey, expected, actual, valid };
  });

  // Syllabus module coverage
  const cleanExpectedModules = (Array.isArray(expectedModules) ? expectedModules : [])
    .map((m) => String(m || '').trim())
    .filter(Boolean);
  const coveredModules = [];
  const missingModules = [];

  if (cleanExpectedModules.length > 0) {
    const combinedText = validatedQuestions
      .map((q) => `${q.module || ''} ${q.topic || ''} ${q.syllabusReference || ''} ${q.prompt || ''}`.toLowerCase())
      .join(' ');
    for (const mod of cleanExpectedModules) {
      const modTokens = Array.from(tokenizePrompt(mod));
      const matched =
        combinedText.includes(mod.toLowerCase()) ||
        (modTokens.length > 0 &&
          modTokens.filter((t) => combinedText.includes(t)).length >= Math.ceil(modTokens.length * 0.5));
      if (matched) coveredModules.push(mod);
      else missingModules.push(mod);
    }
  }

  const syllabusCoveragePercent =
    cleanExpectedModules.length > 0
      ? Math.round((coveredModules.length / cleanExpectedModules.length) * 100)
      : 100;

  if (missingModules.length > 0) {
    warnings.push(`Selected syllabus module(s) not explicitly covered: ${missingModules.join(', ')}.`);
  }

  const computedTotalMarks = computeAttemptableMarks(validatedQuestions);
  const target = Number(targetTotalMarks) || computedTotalMarks;
  const marksMatch = Math.abs(computedTotalMarks - target) < 0.01;
  if (!marksMatch) {
    warnings.push(`Computed attemptable marks (${computedTotalMarks}) differ from target max marks (${target}).`);
  }

  const templateFieldsValid = template
    ? Boolean(String(template.institutionName || '').trim() && String(template.name || '').trim())
    : true;

  const bankReusedCount = validatedQuestions.filter((q) => q.sourceType === 'QUESTION_BANK').length;
  const aiGeneratedCount = validatedQuestions.filter((q) => q.sourceType !== 'QUESTION_BANK').length;

  return {
    validatedQuestions,
    validationReport: {
      computedTotalMarks,
      targetTotalMarks: target,
      marksMatch,
      duplicateCount,
      crossVariantDuplicateCount,
      internalChoiceValid,
      templateFieldsValid,
      typeCountValidation,
      bankReusedCount,
      aiGeneratedCount,
      syllabusCoveragePercent,
      coveredModules,
      missingModules,
      sectionValidation,
      warnings
    }
  };
}

/**
 * Builds a structured separate Answer Key grouped by question, tailored per question type:
 * - MCQ / Multi-Select / True-False: correct option(s) + explanation
 * - Short/Long Answer / Essay / Descriptive / Case Study: suggested answer + key evaluation points + rubric
 * - Numerical: step-by-step solution + final answer
 * - Programming: expected logic + solution + test cases
 */
export function buildPaperAnswerKey(paper = {}) {
  const entries = (paper.questions || []).map((q, idx) => {
    const questionNumber = q.questionNumber || `Q${idx + 1}`;
    const typeLabel =
      q.type === 'CUSTOM' && q.customTypeLabel
        ? q.customTypeLabel
        : QUESTION_TYPE_LABELS[q.type] || q.type;

    return {
      questionId: q._id ? String(q._id) : `idx-${idx}`,
      questionNumber,
      sectionName: q.sectionName || 'Section A',
      type: q.type,
      typeLabel,
      marks: q.marks,
      difficulty: q.difficulty,
      bloomLevel: q.bloomLevel,
      module: q.module || '',
      topic: q.topic || '',
      prompt: q.prompt,
      correctAnswers: q.correctAnswers || [],
      explanation: q.explanation || '',
      modelAnswer: q.modelAnswer || q.explanation || '',
      keyEvaluationPoints: Array.isArray(q.keyEvaluationPoints) ? q.keyEvaluationPoints : [],
      solutionSteps: Array.isArray(q.solutionSteps) ? q.solutionSteps : [],
      finalAnswer: q.finalAnswer || '',
      expectedLogic: q.expectedLogic || '',
      testCases: Array.isArray(q.testCases) ? q.testCases : [],
      subquestions: Array.isArray(q.subquestions)
        ? q.subquestions.map((s) => ({
            label: s.label,
            marks: s.marks,
            modelAnswer: s.modelAnswer || '',
            rubric: s.rubric || ''
          }))
        : [],
      rubric: q.rubric || ''
    };
  });

  return {
    paperId: paper._id ? String(paper._id) : '',
    title: paper.title || 'Question Paper Answer Key',
    subjectCode: paper.subjectCode || paper.subjectId?.code || '',
    subjectName: paper.subjectId?.name || '',
    variantCode: paper.variantCode || '',
    totalMarks: computeAttemptableMarks(paper.questions || []) || Number(paper.totalMarks || 0),
    confidentialityNotice: 'CONFIDENTIAL — RESTRICTED TO AUTHORIZED FACULTY AND ADMINISTRATORS',
    entries
  };
}

/**
 * Groups questions by section and pairs internal choices deterministically for rendering
 * strictly inside the selected institutional template.
 */
export function buildFixedTemplateRenderModel(paper, templateOverride = null) {
  const tpl = buildTemplateSnapshot(templateOverride || paper.templateSnapshot || null);
  const blueprintSections = Array.isArray(paper.blueprint?.sections) ? paper.blueprint.sections : [];
  const sectionOrder = [];
  const sectionMap = new Map();

  for (const q of paper.questions || []) {
    const secName = q.sectionName || 'Section A';
    if (!sectionMap.has(secName)) {
      sectionMap.set(secName, []);
      sectionOrder.push(secName);
    }
    sectionMap.get(secName).push(q);
  }

  const sections = sectionOrder.map((secName) => {
    const items = sectionMap.get(secName) || [];
    const bpSec = blueprintSections.find(
      (s) => String(s.name || '').trim().toLowerCase() === String(secName || '').trim().toLowerCase()
    );
    const sectionInstructions =
      items.find((i) => i.sectionInstructions)?.sectionInstructions || bpSec?.sectionInstructions || '';
    const secMarks = computeAttemptableMarks(items);
    const renderedBlocks = [];
    const consumedGroups = new Set();

    for (const q of items) {
      if (q.internalChoiceGroup) {
        if (consumedGroups.has(q.internalChoiceGroup)) continue;
        consumedGroups.add(q.internalChoiceGroup);
        const pair = items.filter((item) => item.internalChoiceGroup === q.internalChoiceGroup);
        renderedBlocks.push({
          kind: 'INTERNAL_CHOICE',
          groupId: q.internalChoiceGroup,
          marks: Math.max(...pair.map((p) => Number(p.marks || 0))),
          items: pair
        });
      } else {
        renderedBlocks.push({
          kind: 'SINGLE',
          marks: Number(q.marks || 0),
          items: [q]
        });
      }
    }

    return {
      sectionName: secName,
      sectionInstructions,
      attemptableMarks: secMarks,
      itemCount: items.length,
      blocks: renderedBlocks
    };
  });

  const subjectCode = paper.subjectCode || paper.subjectId?.code || 'SUB';
  const subjectName = paper.subjectId?.name || 'Academic Subject';
  const variantMeta = PAPER_VARIANTS.find((v) => v.code === paper.variantCode);

  return {
    templateVersion: paper.templateVersion || UNIVERSITY_TEMPLATE_VERSION,
    template: tpl,
    institutionName: tpl.institutionName,
    departmentName: tpl.departmentName,
    headerSubtitle: tpl.headerSubtitle,
    institutionLogoUrl: tpl.institutionLogoUrl,
    footerText: tpl.footerText,
    showPageNumbers: tpl.showPageNumbers !== false,
    showBloomTags: tpl.showBloomTags !== false,
    showModuleTags: tpl.showModuleTags !== false,
    internalChoiceLabel: tpl.internalChoiceLabel || 'OR',
    title: paper.title || `${subjectCode} Examination Question Paper`,
    subjectCode,
    subjectName,
    semester: paper.semester || paper.subjectId?.semester || 1,
    academicYear: paper.academicYear || tpl.defaultAcademicYear || '2025-2026',
    examDate: paper.examDate || '',
    examType: paper.examType || 'MIDTERM',
    variantLabel: variantMeta ? variantMeta.label : paper.variantCode ? `Set ${paper.variantCode}` : 'Standard Set',
    durationMinutes: Number(paper.durationMinutes || 90),
    maxMarks: computeAttemptableMarks(paper.questions || []) || Number(paper.totalMarks || 0),
    instructions: paper.instructions || tpl.defaultInstructions,
    sections
  };
}

/**
 * Exports the Institutional Fixed Question Paper Template (and/or Confidential Answer Key)
 * to a print-ready A4 PDF Buffer with institutional header, section instructions, subquestions,
 * internal choice dividers, page numbering, and institutional footer.
 */
export async function exportFixedUniversityPdfBuffer(
  paper,
  { includeAnswerKey = false, answerKeyOnly = false } = {}
) {
  const settings =
    mongoose.connection.readyState === 1
      ? await SystemSettings.findOne({ key: 'default' }).lean().catch(() => null)
      : null;
  const fallbackInstitution = settings?.institutionName || 'NSAFEE UNIVERSITY EXAMINATION BOARD';
  const model = buildFixedTemplateRenderModel(
    paper,
    paper.templateSnapshot || { institutionName: fallbackInstitution }
  );
  const answerKey = buildPaperAnswerKey(paper);

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 46, bufferPages: true });
    const buffers = [];
    doc.on('data', (chunk) => buffers.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(buffers)));
    doc.on('error', reject);

    if (!answerKeyOnly) {
      // Institutional Header Banner
      const topY = doc.y;
      const boxHeight = model.departmentName ? 92 : 78;
      doc.rect(46, topY, 503, boxHeight).lineWidth(1).strokeColor('#1E293B').stroke();
      let cursorY = topY + 7;
      doc
        .fontSize(12.5)
        .font('Helvetica-Bold')
        .fillColor('#0F172A')
        .text(model.institutionName.toUpperCase(), 54, cursorY, { width: 487, align: 'center' });
      cursorY += 16;
      if (model.departmentName) {
        doc
          .fontSize(9)
          .font('Helvetica-Bold')
          .fillColor('#334155')
          .text(model.departmentName, 54, cursorY, { width: 487, align: 'center' });
        cursorY += 13;
      }
      doc
        .fontSize(10.5)
        .font('Helvetica-Bold')
        .fillColor('#1E293B')
        .text(`${model.title}  (${model.variantLabel})`, 54, cursorY, { width: 487, align: 'center' });
      cursorY += 15;
      doc
        .fontSize(8.5)
        .font('Helvetica')
        .fillColor('#334155')
        .text(
          `Course Code: ${model.subjectCode}  |  Subject: ${model.subjectName}  |  Sem: ${model.semester}  |  AY: ${model.academicYear}`,
          54,
          cursorY,
          { width: 487, align: 'center' }
        );
      cursorY += 13;
      doc
        .fontSize(8.5)
        .font('Helvetica-Bold')
        .fillColor('#0F172A')
        .text(
          `Exam: ${model.examType}${model.examDate ? `  |  Date: ${model.examDate}` : ''}  |  Duration: ${model.durationMinutes} Mins  |  Max Marks: ${model.maxMarks}`,
          54,
          cursorY,
          { width: 487, align: 'center' }
        );

      doc.y = topY + boxHeight + 10;

      // Instructions Box
      doc
        .fontSize(8.5)
        .font('Helvetica-Bold')
        .fillColor('#0F172A')
        .text('INSTRUCTIONS TO CANDIDATES:', 46, doc.y);
      doc
        .fontSize(8.5)
        .font('Helvetica-Oblique')
        .fillColor('#334155')
        .text(model.instructions, 46, doc.y + 2, { width: 503 });
      doc.moveDown(0.7);
      doc.moveTo(46, doc.y).lineTo(549, doc.y).lineWidth(0.75).strokeColor('#CBD5E1').stroke();
      doc.moveDown(0.6);

      let fallbackCounter = 1;
      for (const sec of model.sections) {
        if (doc.y > 700) doc.addPage();
        const barY = doc.y;
        doc.rect(46, barY, 503, 20).fillAndStroke('#F1F5F9', '#CBD5E1');
        doc
          .fontSize(10)
          .font('Helvetica-Bold')
          .fillColor('#0F172A')
          .text(`${sec.sectionName}  —  [${sec.attemptableMarks} Marks]`, 54, barY + 5, { width: 487 });
        doc.y = barY + 24;

        if (sec.sectionInstructions) {
          doc
            .fontSize(8)
            .font('Helvetica-Oblique')
            .fillColor('#475569')
            .text(sec.sectionInstructions, 50, doc.y, { width: 495 });
          doc.moveDown(0.35);
        }

        for (const block of sec.blocks) {
          if (doc.y > 710) doc.addPage();
          block.items.forEach((q, pairIdx) => {
            const qNum = q.questionNumber || `Q${fallbackCounter++}`;
            const typeDisplay = q.type === 'CUSTOM' && q.customTypeLabel ? q.customTypeLabel : q.type;
            doc
              .fontSize(9.5)
              .font('Helvetica-Bold')
              .fillColor('#0F172A')
              .text(`${qNum}. ${q.prompt}   [${q.marks} Marks]`, 46, doc.y, { width: 503 });

            const metaParts = [`Type: ${typeDisplay}`, `Difficulty: ${q.difficulty}`];
            if (model.showBloomTags && q.bloomLevel) metaParts.push(`Bloom: ${q.bloomLevel}`);
            if (model.showModuleTags && q.module) metaParts.push(`Module: ${q.module}`);
            if (q.topic) metaParts.push(`Topic: ${q.topic}`);

            doc
              .fontSize(7.5)
              .font('Helvetica')
              .fillColor('#64748B')
              .text(metaParts.join('  |  '), 54, doc.y + 1, { width: 495 });

            if (Array.isArray(q.options) && q.options.length > 0) {
              doc.moveDown(0.2);
              for (const opt of q.options) {
                doc
                  .fontSize(9)
                  .font('Helvetica')
                  .fillColor('#1E293B')
                  .text(`    (${opt.label}) ${opt.text}`, 54, doc.y, { width: 495 });
              }
            }

            if (Array.isArray(q.subquestions) && q.subquestions.length > 0) {
              doc.moveDown(0.2);
              for (const sub of q.subquestions) {
                doc
                  .fontSize(9)
                  .font('Helvetica')
                  .fillColor('#1E293B')
                  .text(`    (${sub.label}) ${sub.prompt}   [${sub.marks} Marks]`, 54, doc.y, { width: 495 });
              }
            }

            if (block.kind === 'INTERNAL_CHOICE' && pairIdx === 0 && block.items.length > 1) {
              doc.moveDown(0.25);
              doc
                .fontSize(9)
                .font('Helvetica-Bold')
                .fillColor('#4F46E5')
                .text(`————————————  ${model.internalChoiceLabel}  ————————————`, 46, doc.y, {
                  width: 503,
                  align: 'center'
                });
              doc.moveDown(0.25);
            } else {
              doc.moveDown(0.45);
            }
          });
        }
        doc.moveDown(0.3);
      }

      doc
        .fontSize(7.5)
        .font('Helvetica')
        .fillColor('#64748B')
        .text(
          `Template: ${model.template.code} (${model.template.name})  |  Status: ${paper.status || 'DRAFT'}  |  *** END OF QUESTION PAPER ***`,
          46,
          doc.y + 6,
          { width: 503, align: 'center' }
        );
    }

    if (includeAnswerKey || answerKeyOnly) {
      if (!answerKeyOnly) doc.addPage();
      doc
        .fontSize(12)
        .font('Helvetica-Bold')
        .fillColor('#0F172A')
        .text('CONFIDENTIAL — FACULTY ANSWER KEY & EVALUATION SCHEME', { align: 'center' });
      doc
        .fontSize(8.5)
        .font('Helvetica')
        .fillColor('#475569')
        .text(
          `${model.title} (${model.variantLabel})  |  ${model.subjectCode}  |  Max Marks: ${model.maxMarks}`,
          { align: 'center' }
        );
      doc.moveDown(0.6);

      answerKey.entries.forEach((entry) => {
        if (doc.y > 700) doc.addPage();
        doc
          .fontSize(9.5)
          .font('Helvetica-Bold')
          .fillColor('#0F172A')
          .text(`${entry.questionNumber} (${entry.marks} Marks — ${entry.typeLabel} — ${entry.bloomLevel})`);

        if (entry.correctAnswers?.length) {
          doc
            .fontSize(9)
            .font('Helvetica-Bold')
            .fillColor('#15803D')
            .text(`Correct Answer: ${entry.correctAnswers.join(', ')}`);
        }
        if (entry.explanation) {
          doc.fontSize(8.5).font('Helvetica').fillColor('#1E293B').text(`Explanation: ${entry.explanation}`);
        }
        if (entry.modelAnswer && entry.modelAnswer !== entry.explanation) {
          doc.fontSize(8.5).font('Helvetica').fillColor('#1E293B').text(`Suggested Answer: ${entry.modelAnswer}`);
        }
        if (entry.keyEvaluationPoints?.length) {
          doc
            .fontSize(8.5)
            .font('Helvetica')
            .fillColor('#334155')
            .text(`Key Evaluation Points: ${entry.keyEvaluationPoints.join(' • ')}`);
        }
        if (entry.solutionSteps?.length) {
          doc
            .fontSize(8.5)
            .font('Helvetica')
            .fillColor('#1E293B')
            .text(`Solution Steps:\n${entry.solutionSteps.map((s, i) => `  ${i + 1}. ${s}`).join('\n')}`);
        }
        if (entry.finalAnswer) {
          doc
            .fontSize(8.5)
            .font('Helvetica-Bold')
            .fillColor('#15803D')
            .text(`Final Answer: ${entry.finalAnswer}`);
        }
        if (entry.expectedLogic) {
          doc
            .fontSize(8.5)
            .font('Helvetica')
            .fillColor('#1E293B')
            .text(`Expected Logic / Algorithm: ${entry.expectedLogic}`);
        }
        if (entry.testCases?.length) {
          doc
            .fontSize(8)
            .font('Helvetica')
            .fillColor('#334155')
            .text(
              `Test Cases: ${entry.testCases.map((tc) => `Input: ${tc.input} => Output: ${tc.output}`).join(' | ')}`
            );
        }
        if (entry.subquestions?.length) {
          entry.subquestions.forEach((sub) => {
            doc
              .fontSize(8)
              .font('Helvetica')
              .fillColor('#334155')
              .text(`  (${sub.label}) [${sub.marks}M]: ${sub.modelAnswer || sub.rubric || 'Evaluate per syllabus.'}`);
          });
        }
        if (entry.rubric) {
          doc.fontSize(8.5).font('Helvetica').fillColor('#475569').text(`Marking Rubric: ${entry.rubric}`);
        }
        doc.moveDown(0.45);
      });
    }

    // Institutional Footer + Page Numbering across all pages
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i += 1) {
      doc.switchToPage(i);
      const footerY = doc.page.height - 32;
      doc
        .fontSize(7.5)
        .font('Helvetica')
        .fillColor('#64748B')
        .text(model.footerText, 46, footerY, { width: 380, lineBreak: false });
      if (model.showPageNumbers) {
        doc.text(`Page ${i + 1} of ${range.count}`, 430, footerY, {
          width: 119,
          align: 'right',
          lineBreak: false
        });
      }
    }

    doc.end();
  });
}

function escapeXml(str = '') {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function makeDocxParagraph(
  text,
  { bold = false, italic = false, sizeHalfPt = 20, align = 'left', color = '0F172A', spaceAfter = 80, spaceBefore = 0, shading = '' } = {}
) {
  const alignXml = align !== 'left' ? `<w:jc w:val="${align}"/>` : '';
  const shdXml = shading ? `<w:shd w:val="clear" w:color="auto" w:fill="${shading}"/>` : '';
  const rPr = [
    bold ? '<w:b/>' : '',
    italic ? '<w:i/>' : '',
    `<w:color w:val="${color}"/>`,
    `<w:sz w:val="${sizeHalfPt}"/>`,
    `<w:szCs w:val="${sizeHalfPt}"/>`
  ].join('');
  return `<w:p><w:pPr>${alignXml}${shdXml}<w:spacing w:before="${spaceBefore}" w:after="${spaceAfter}"/></w:pPr><w:r><w:rPr>${rPr}</w:rPr><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`;
}

/**
 * Exports the Institutional Fixed Question Paper Template (and/or Confidential Answer Key)
 * to a standards-compliant Word (.docx) OOXML archive using JSZip.
 */
export async function exportFixedUniversityDocxBuffer(
  paper,
  { includeAnswerKey = false, answerKeyOnly = false } = {}
) {
  const settings =
    mongoose.connection.readyState === 1
      ? await SystemSettings.findOne({ key: 'default' }).lean().catch(() => null)
      : null;
  const fallbackInstitution = settings?.institutionName || 'NSAFEE UNIVERSITY EXAMINATION BOARD';
  const model = buildFixedTemplateRenderModel(
    paper,
    paper.templateSnapshot || { institutionName: fallbackInstitution }
  );
  const answerKey = buildPaperAnswerKey(paper);

  const paragraphs = [];

  // Always render institutional header block (both full papers and standalone Confidential Answer Keys)
  paragraphs.push(
    makeDocxParagraph(model.institutionName, {
      bold: true,
      sizeHalfPt: 28,
      align: 'center',
      spaceAfter: 35
    })
  );
  if (model.departmentName) {
    paragraphs.push(
      makeDocxParagraph(model.departmentName, {
        bold: true,
        sizeHalfPt: 20,
        align: 'center',
        color: '334155',
        spaceAfter: 35
      })
    );
  }
  paragraphs.push(
    makeDocxParagraph(`${model.title} (${model.variantLabel})`, {
      bold: true,
      sizeHalfPt: 24,
      align: 'center',
      color: '1E293B',
      spaceAfter: 50
    })
  );
  paragraphs.push(
    makeDocxParagraph(
      `Course Code: ${model.subjectCode}  |  Subject: ${model.subjectName}  |  Semester: ${model.semester}  |  AY: ${model.academicYear}`,
      { sizeHalfPt: 19, align: 'center', color: '334155', spaceAfter: 35 }
    )
  );
  paragraphs.push(
    makeDocxParagraph(
      `Exam: ${model.examType}${model.examDate ? `  |  Date: ${model.examDate}` : ''}  |  Duration: ${model.durationMinutes} Minutes  |  Maximum Marks: ${model.maxMarks}`,
      { bold: true, sizeHalfPt: 19, align: 'center', color: '0F172A', spaceAfter: 130, shading: 'F1F5F9' }
    )
  );

  if (!answerKeyOnly) {
    paragraphs.push(makeDocxParagraph('INSTRUCTIONS TO CANDIDATES:', { bold: true, sizeHalfPt: 18, spaceAfter: 30 }));
    paragraphs.push(
      makeDocxParagraph(model.instructions, { italic: true, sizeHalfPt: 18, color: '334155', spaceAfter: 150 })
    );

    let fallbackCounter = 1;
    for (const sec of model.sections) {
      paragraphs.push(
        makeDocxParagraph(`${sec.sectionName}  —  [${sec.attemptableMarks} Marks]`, {
          bold: true,
          sizeHalfPt: 22,
          color: '0F172A',
          spaceBefore: 120,
          spaceAfter: 70,
          shading: 'EEF2FF'
        })
      );
      if (sec.sectionInstructions) {
        paragraphs.push(
          makeDocxParagraph(sec.sectionInstructions, {
            italic: true,
            sizeHalfPt: 17,
            color: '475569',
            spaceAfter: 70
          })
        );
      }

      for (const block of sec.blocks) {
        block.items.forEach((q, pairIdx) => {
          const qNum = q.questionNumber || `Q${fallbackCounter++}`;
          const typeDisplay = q.type === 'CUSTOM' && q.customTypeLabel ? q.customTypeLabel : q.type;
          paragraphs.push(
            makeDocxParagraph(`${qNum}. ${q.prompt}  [${q.marks} Marks]`, {
              bold: true,
              sizeHalfPt: 20,
              spaceAfter: 30
            })
          );
          const metaParts = [`Type: ${typeDisplay}`, `Difficulty: ${q.difficulty}`];
          if (model.showBloomTags && q.bloomLevel) metaParts.push(`Bloom: ${q.bloomLevel}`);
          if (model.showModuleTags && q.module) metaParts.push(`Module: ${q.module}`);
          if (q.topic) metaParts.push(`Topic: ${q.topic}`);
          paragraphs.push(
            makeDocxParagraph(metaParts.join(' | '), { sizeHalfPt: 16, color: '64748B', spaceAfter: 35 })
          );

          if (Array.isArray(q.options) && q.options.length > 0) {
            for (const opt of q.options) {
              paragraphs.push(
                makeDocxParagraph(`    (${opt.label}) ${opt.text}`, {
                  sizeHalfPt: 19,
                  color: '1E293B',
                  spaceAfter: 25
                })
              );
            }
          }

          if (Array.isArray(q.subquestions) && q.subquestions.length > 0) {
            for (const sub of q.subquestions) {
              paragraphs.push(
                makeDocxParagraph(`    (${sub.label}) ${sub.prompt}  [${sub.marks} Marks]`, {
                  sizeHalfPt: 19,
                  color: '1E293B',
                  spaceAfter: 25
                })
              );
            }
          }

          if (block.kind === 'INTERNAL_CHOICE' && pairIdx === 0 && block.items.length > 1) {
            paragraphs.push(
              makeDocxParagraph(`——————  ${model.internalChoiceLabel}  ——————`, {
                bold: true,
                sizeHalfPt: 18,
                align: 'center',
                color: '4F46E5',
                spaceBefore: 40,
                spaceAfter: 60
              })
            );
          } else {
            paragraphs.push(makeDocxParagraph('', { sizeHalfPt: 8, spaceAfter: 40 }));
          }
        });
      }
    }

    paragraphs.push(
      makeDocxParagraph(
        `${model.footerText}  |  Template: ${model.template.code}  |  Status: ${paper.status || 'DRAFT'}`,
        { sizeHalfPt: 16, align: 'center', color: '64748B', spaceBefore: 150, spaceAfter: 80 }
      )
    );
  }

  if (includeAnswerKey || answerKeyOnly) {
    if (!answerKeyOnly) paragraphs.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
    paragraphs.push(
      makeDocxParagraph('CONFIDENTIAL — FACULTY ANSWER KEY & EVALUATION SCHEME', {
        bold: true,
        sizeHalfPt: 24,
        align: 'center',
        spaceAfter: 120
      })
    );
    answerKey.entries.forEach((entry) => {
      paragraphs.push(
        makeDocxParagraph(`${entry.questionNumber} (${entry.marks} Marks — ${entry.typeLabel} — ${entry.bloomLevel})`, {
          bold: true,
          sizeHalfPt: 20,
          spaceAfter: 30
        })
      );
      if (entry.correctAnswers?.length) {
        paragraphs.push(
          makeDocxParagraph(`Correct Answer: ${entry.correctAnswers.join(', ')}`, {
            bold: true,
            sizeHalfPt: 18,
            color: '15803D',
            spaceAfter: 25
          })
        );
      }
      if (entry.explanation) {
        paragraphs.push(
          makeDocxParagraph(`Explanation: ${entry.explanation}`, {
            sizeHalfPt: 18,
            color: '1E293B',
            spaceAfter: 25
          })
        );
      }
      if (entry.modelAnswer && entry.modelAnswer !== entry.explanation) {
        paragraphs.push(
          makeDocxParagraph(`Suggested Answer: ${entry.modelAnswer}`, {
            sizeHalfPt: 18,
            color: '1E293B',
            spaceAfter: 25
          })
        );
      }
      if (entry.keyEvaluationPoints?.length) {
        paragraphs.push(
          makeDocxParagraph(`Key Evaluation Points: ${entry.keyEvaluationPoints.join(' • ')}`, {
            sizeHalfPt: 18,
            color: '334155',
            spaceAfter: 25
          })
        );
      }
      if (entry.solutionSteps?.length) {
        paragraphs.push(
          makeDocxParagraph(
            `Solution Steps: ${entry.solutionSteps.map((s, i) => `(${i + 1}) ${s}`).join('  ')}`,
            { sizeHalfPt: 18, color: '1E293B', spaceAfter: 25 }
          )
        );
      }
      if (entry.finalAnswer) {
        paragraphs.push(
          makeDocxParagraph(`Final Answer: ${entry.finalAnswer}`, {
            bold: true,
            sizeHalfPt: 18,
            color: '15803D',
            spaceAfter: 25
          })
        );
      }
      if (entry.expectedLogic) {
        paragraphs.push(
          makeDocxParagraph(`Expected Logic: ${entry.expectedLogic}`, {
            sizeHalfPt: 18,
            color: '1E293B',
            spaceAfter: 25
          })
        );
      }
      if (entry.testCases?.length) {
        paragraphs.push(
          makeDocxParagraph(
            `Test Cases: ${entry.testCases.map((tc) => `In: ${tc.input} => Out: ${tc.output}`).join(' | ')}`,
            { sizeHalfPt: 17, color: '334155', spaceAfter: 25 }
          )
        );
      }
      if (entry.rubric) {
        paragraphs.push(
          makeDocxParagraph(`Marking Rubric: ${entry.rubric}`, {
            sizeHalfPt: 18,
            color: '475569',
            spaceAfter: 80
          })
        );
      }
    });
  }

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${paragraphs.join('\n    ')}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080"/>
    </w:sectPr>
  </w:body>
</w:document>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const wordRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>`;

  const zip = new JSZip();
  zip.file('[Content_Types].xml', contentTypesXml);
  zip.folder('_rels').file('.rels', relsXml);
  zip.folder('word').file('document.xml', documentXml);
  zip.folder('word').folder('_rels').file('document.xml.rels', wordRelsXml);

  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
