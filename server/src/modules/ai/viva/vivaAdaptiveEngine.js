import PDFDocument from 'pdfkit';

export const BLOOM_LEVELS = ['REMEMBER', 'UNDERSTAND', 'APPLY', 'ANALYZE', 'EVALUATE', 'CREATE'];

export const QUESTION_TYPES = [
  'CONCEPTUAL',
  'TECHNICAL',
  'PROGRAMMING',
  'SCENARIO',
  'APPLICATION',
  'PROBLEM_SOLVING',
  'FOLLOW_UP'
];

export const DIFFICULTY_LEVELS = ['EASY', 'MEDIUM', 'HARD'];

export const SEVEN_CRITERIA_KEYS = [
  'technicalCorrectness',
  'conceptualUnderstanding',
  'completeness',
  'relevance',
  'problemSolving',
  'clarity',
  'technicalTerminology'
];

export const SEVEN_CRITERIA_LABELS = {
  technicalCorrectness: 'Technical Correctness',
  conceptualUnderstanding: 'Conceptual Understanding',
  completeness: 'Completeness',
  relevance: 'Relevance to Question',
  problemSolving: 'Problem-Solving Ability',
  clarity: 'Clarity of Explanation',
  technicalTerminology: 'Technical Terminology'
};

const STOP_WORDS = new Set([
  'the', 'is', 'at', 'which', 'on', 'and', 'a', 'an', 'of', 'to', 'in', 'for', 'with',
  'how', 'what', 'why', 'when', 'where', 'can', 'you', 'explain', 'describe', 'define',
  'discuss', 'compare', 'does', 'do', 'are', 'be', 'by', 'from', 'that', 'this', 'it',
  'your', 'their', 'about', 'between', 'into', 'would', 'could', 'should', 'please'
]);

function tokenizeQuestion(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
}

/**
 * Checks whether a candidate question is a duplicate or near-duplicate of any previously asked question.
 */
export function isDuplicateQuestion(candidate, priorQuestions = [], threshold = 0.65) {
  const cleanCandidate = String(candidate || '').trim().toLowerCase();
  if (!cleanCandidate) return true;

  const candTokens = new Set(tokenizeQuestion(cleanCandidate));
  for (const prev of priorQuestions) {
    const cleanPrev = String(prev || '').trim().toLowerCase();
    if (!cleanPrev) continue;
    if (cleanCandidate === cleanPrev) return true;

    const prevTokens = new Set(tokenizeQuestion(cleanPrev));
    if (candTokens.size === 0 || prevTokens.size === 0) continue;

    let intersection = 0;
    for (const t of candTokens) {
      if (prevTokens.has(t)) intersection += 1;
    }
    const union = candTokens.size + prevTokens.size - intersection;
    const jaccard = union > 0 ? intersection / union : 0;
    if (jaccard >= threshold) {
      return true;
    }
  }
  return false;
}

/**
 * Selects the next syllabus topic prioritizing configured topics that have not yet been covered.
 */
export function selectNextUncoveredTopic(configuredTopics = [], coveredTopics = [], fallbackSubject = 'Core Concepts') {
  const cleanConfigured = (configuredTopics || [])
    .map((t) => String(t || '').trim())
    .filter(Boolean);
  if (cleanConfigured.length === 0) {
    return String(fallbackSubject || 'Core Concepts');
  }
  const coveredLower = new Set((coveredTopics || []).map((t) => String(t || '').trim().toLowerCase()));
  const uncovered = cleanConfigured.find((t) => !coveredLower.has(t.toLowerCase()));
  if (uncovered) return uncovered;

  // All configured topics have been covered at least once; cycle cleanly
  return cleanConfigured[coveredTopics.length % cleanConfigured.length];
}

/**
 * Selects the next question type based on configured types and adaptive action.
 */
export function selectNextQuestionType({
  configuredTypes = [],
  adaptiveAction = 'MAINTAIN',
  turnIndex = 0
}) {
  if (adaptiveAction === 'CLARIFY' || adaptiveAction === 'ELABORATE') {
    return 'FOLLOW_UP';
  }
  const valid = (configuredTypes || []).filter((t) => QUESTION_TYPES.includes(t));
  if (valid.length === 0) {
    const defaults = ['CONCEPTUAL', 'TECHNICAL', 'APPLICATION', 'SCENARIO', 'PROBLEM_SOLVING'];
    return defaults[turnIndex % defaults.length];
  }
  return valid[turnIndex % valid.length];
}

/**
 * Adaptive Difficulty & Bloom's Taxonomy Engine:
 * - Strong (>= 80%): Increase difficulty (EASY->MEDIUM->HARD) + step up Bloom level
 * - Partial (50-79%) + brief/missing concepts: ELABORATE or CLARIFY at same difficulty
 * - Weak (< 50%): Simplify difficulty (HARD->MEDIUM->EASY) + foundational Bloom probe
 */
export function computeAdaptiveDecision({
  score = 0,
  maxScore = 10,
  currentDifficulty = 'MEDIUM',
  currentBloom = 'UNDERSTAND',
  configuredBlooms = [],
  answerWordCount = 0,
  missingConceptsCount = 0
}) {
  const safeMax = Math.max(1, Number(maxScore) || 10);
  const ratio = Math.max(0, Math.min(1, Number(score || 0) / safeMax));
  const diffIdx = Math.max(0, DIFFICULTY_LEVELS.indexOf(String(currentDifficulty || 'MEDIUM').toUpperCase()));
  const bloomPool = (configuredBlooms || []).filter((b) => BLOOM_LEVELS.includes(b));
  const currentBloomIdx = Math.max(0, BLOOM_LEVELS.indexOf(String(currentBloom || 'UNDERSTAND').toUpperCase()));

  let action = 'MAINTAIN';
  let nextDifficulty = DIFFICULTY_LEVELS[diffIdx];
  let nextBloom = BLOOM_LEVELS[currentBloomIdx];
  let directive = '';

  if (ratio >= 0.8) {
    action = 'INCREASE_DIFFICULTY';
    nextDifficulty = DIFFICULTY_LEVELS[Math.min(DIFFICULTY_LEVELS.length - 1, diffIdx + 1)];
    const higherIdx = Math.min(BLOOM_LEVELS.length - 1, Math.max(2, currentBloomIdx + 1));
    nextBloom = bloomPool.find((b) => BLOOM_LEVELS.indexOf(b) >= higherIdx) || BLOOM_LEVELS[higherIdx];
    directive = `Student demonstrated strong mastery (${Math.round(ratio * 100)}%). Step up to ${nextDifficulty} difficulty at Bloom level ${nextBloom} with an analytical, edge-case, or applied problem-solving question.`;
  } else if (ratio >= 0.5) {
    if (answerWordCount < 18 && missingConceptsCount > 0) {
      action = 'ELABORATE';
      nextDifficulty = DIFFICULTY_LEVELS[diffIdx];
      nextBloom = BLOOM_LEVELS[Math.max(1, currentBloomIdx)];
      directive = `Student gave a brief/incomplete answer (${Math.round(ratio * 100)}%). Ask the student to elaborate with a concrete example or explain the missing mechanism at ${nextDifficulty} difficulty.`;
    } else {
      action = 'CLARIFY';
      nextDifficulty = DIFFICULTY_LEVELS[diffIdx];
      nextBloom = BLOOM_LEVELS[Math.min(BLOOM_LEVELS.length - 1, Math.max(1, currentBloomIdx))];
      directive = `Student showed partial understanding (${Math.round(ratio * 100)}%). Ask a targeted clarification follow-up at ${nextDifficulty} difficulty focusing on the missing concepts.`;
    }
  } else {
    action = 'SIMPLIFY';
    nextDifficulty = DIFFICULTY_LEVELS[Math.max(0, diffIdx - 1)];
    const lowerIdx = Math.max(0, Math.min(1, currentBloomIdx - 1));
    nextBloom = bloomPool.find((b) => BLOOM_LEVELS.indexOf(b) <= 1) || BLOOM_LEVELS[lowerIdx];
    directive = `Student struggled (${Math.round(ratio * 100)}%). Simplify to ${nextDifficulty} difficulty at foundational Bloom level ${nextBloom} to verify core conceptual understanding before advancing.`;
  }

  return {
    scoreRatio: Number(ratio.toFixed(3)),
    action,
    nextDifficulty,
    nextBloom,
    directive
  };
}

function clampCriterion(val, fallback) {
  const num = Number(val);
  if (!Number.isFinite(num)) return Math.max(0, Math.min(100, Math.round(fallback)));
  return Math.max(0, Math.min(100, Math.round(num)));
}

/**
 * Validates and normalizes the 7-criterion AI evaluation server-side:
 * - Clamps score strictly to [0, maxScore]
 * - Rejects verbosity bias by cross-checking score against weighted 7-criterion average
 * - Syncs both 7-criterion evaluationBreakdown AND legacy 4-key rubricBreakdown
 */
export function validateAndNormalizeEvaluation(rawEval = {}, maxScore = 10) {
  const safeMax = Math.max(1, Number(maxScore) || 10);
  const rawScore = Number(rawEval.suggestedScore);
  const baseClamped = Number.isFinite(rawScore)
    ? Math.max(0, Math.min(safeMax, rawScore))
    : 0;
  const fallbackPct = Math.round((baseClamped / safeMax) * 100);

  const eb = rawEval.evaluationBreakdown || {};
  const rb = rawEval.rubricBreakdown || {};

  const evaluationBreakdown = {
    technicalCorrectness: clampCriterion(
      eb.technicalCorrectness ?? rb.conceptualAccuracy,
      fallbackPct
    ),
    conceptualUnderstanding: clampCriterion(
      eb.conceptualUnderstanding ?? rb.depthOfUnderstanding,
      fallbackPct
    ),
    completeness: clampCriterion(
      eb.completeness ?? rb.completeness,
      fallbackPct
    ),
    relevance: clampCriterion(
      eb.relevance ?? rb.conceptualAccuracy,
      fallbackPct
    ),
    problemSolving: clampCriterion(
      eb.problemSolving ?? rb.depthOfUnderstanding,
      fallbackPct
    ),
    clarity: clampCriterion(
      eb.clarity ?? rb.clarityAndTerminology,
      fallbackPct
    ),
    technicalTerminology: clampCriterion(
      eb.technicalTerminology ?? rb.clarityAndTerminology,
      fallbackPct
    )
  };

  // Weighted technical-first score check (correctness + conceptual understanding carry highest weight)
  const weightedPct =
    evaluationBreakdown.technicalCorrectness * 0.25 +
    evaluationBreakdown.conceptualUnderstanding * 0.2 +
    evaluationBreakdown.completeness * 0.15 +
    evaluationBreakdown.relevance * 0.15 +
    evaluationBreakdown.problemSolving * 0.1 +
    evaluationBreakdown.clarity * 0.08 +
    evaluationBreakdown.technicalTerminology * 0.07;

  // If AI suggested score diverges wildly (>25%) from its own 7-criterion rubric, reconcile softly
  const criteriaScore = (weightedPct / 100) * safeMax;
  const finalScore =
    Math.abs(baseClamped - criteriaScore) > safeMax * 0.25
      ? Number(((baseClamped * 0.4 + criteriaScore * 0.6)).toFixed(2))
      : Number(baseClamped.toFixed(2));

  const rubricBreakdown = {
    conceptualAccuracy: Math.round(
      (evaluationBreakdown.technicalCorrectness + evaluationBreakdown.relevance) / 2
    ),
    depthOfUnderstanding: Math.round(
      (evaluationBreakdown.conceptualUnderstanding + evaluationBreakdown.problemSolving) / 2
    ),
    clarityAndTerminology: Math.round(
      (evaluationBreakdown.clarity + evaluationBreakdown.technicalTerminology) / 2
    ),
    completeness: evaluationBreakdown.completeness
  };

  const cleanList = (arr, limit = 6) =>
    (Array.isArray(arr) ? arr : [])
      .map((s) => String(s || '').trim())
      .filter(Boolean)
      .slice(0, limit);

  const weaknesses = cleanList(rawEval.weaknesses?.length ? rawEval.weaknesses : rawEval.improvementAreas);
  const improvementAreas = cleanList(
    rawEval.improvementAreas?.length ? rawEval.improvementAreas : rawEval.suggestions?.length ? rawEval.suggestions : weaknesses
  );

  return {
    suggestedScore: Math.max(0, Math.min(safeMax, finalScore)),
    evaluationBreakdown,
    rubricBreakdown,
    strengths: cleanList(rawEval.strengths),
    weaknesses,
    improvementAreas,
    missingConcepts: cleanList(rawEval.missingConcepts),
    incorrectExplanations: cleanList(rawEval.incorrectExplanations),
    suggestions: cleanList(rawEval.suggestions?.length ? rawEval.suggestions : improvementAreas),
    modelAnswer: String(rawEval.modelAnswer || '').trim(),
    feedback: String(rawEval.feedback || '').trim()
  };
}

export function computeEvaluationAverages(turns = []) {
  const answered = turns.filter((t) => t.answeredAt && t.evaluationBreakdown);
  const result = {};
  for (const key of SEVEN_CRITERIA_KEYS) {
    const vals = answered
      .map((t) => t.evaluationBreakdown?.[key])
      .filter((v) => typeof v === 'number' && !Number.isNaN(v));
    result[key] = vals.length > 0 ? Number((vals.reduce((s, v) => s + v, 0) / vals.length).toFixed(1)) : null;
  }
  return result;
}

export function computePerformanceLevel(percentage) {
  const pct = Number(percentage);
  if (!Number.isFinite(pct)) return 'PENDING';
  if (pct >= 85) return 'EXCELLENT';
  if (pct >= 70) return 'GOOD';
  if (pct >= 50) return 'SATISFACTORY';
  return 'NEEDS_IMPROVEMENT';
}

export function summarizeVivaAggregateInsights(turns = [], configuredTopics = []) {
  const answered = turns.filter((t) => t.answeredAt);
  const dedupeTop = (items, limit = 6) => {
    const seen = new Set();
    const out = [];
    for (const raw of items) {
      const clean = String(raw || '').trim();
      const key = clean.toLowerCase();
      if (!clean || seen.has(key)) continue;
      seen.add(key);
      out.push(clean);
      if (out.length >= limit) break;
    }
    return out;
  };

  const overallStrengths = dedupeTop(answered.flatMap((t) => t.strengths || []));
  const overallWeaknesses = dedupeTop(
    answered.flatMap((t) => [...(t.weaknesses || []), ...(t.incorrectExplanations || [])])
  );

  // Recommend topics where student scored < 70% or had missing concepts
  const weakTopicCandidates = [];
  for (const t of answered) {
    const score = t.facultyTurnScoreOverride ?? t.aiSuggestedScore ?? 0;
    const ratio = score / Math.max(1, t.maxScore || 10);
    if (ratio < 0.7 && t.topic) {
      weakTopicCandidates.push(t.topic);
    }
    if (Array.isArray(t.missingConcepts)) {
      weakTopicCandidates.push(...t.missingConcepts);
    }
  }
  const coveredSet = new Set(answered.map((t) => String(t.topic || '').toLowerCase()).filter(Boolean));
  for (const topic of configuredTopics || []) {
    if (topic && !coveredSet.has(String(topic).toLowerCase())) {
      weakTopicCandidates.push(topic);
    }
  }

  return {
    overallStrengths,
    overallWeaknesses,
    recommendedTopics: dedupeTop(weakTopicCandidates, 8)
  };
}

/**
 * Builds a complete, role-safe structured Viva Examination Report payload.
 */
export function buildVivaReportPayload(vivaDoc, { role = 'FACULTY' } = {}) {
  const v = typeof vivaDoc?.toObject === 'function' ? vivaDoc.toObject() : { ...(vivaDoc || {}) };
  const isStudent = role === 'STUDENT';
  const isFinished = ['COMPLETED', 'REVIEWED'].includes(v.status);

  const effectiveScore =
    v.facultyFinalScore !== null && v.facultyFinalScore !== undefined && (!isStudent || v.published)
      ? Number(v.facultyFinalScore)
      : Number(v.aiSuggestedTotalScore || 0);
  const maxMarks = Math.max(1, Number(v.maxTotalScore || 40));
  const percentage = Number(((effectiveScore / maxMarks) * 100).toFixed(1));
  const performanceLevel = isFinished ? computePerformanceLevel(percentage) : 'PENDING';

  const durationSeconds =
    v.startedAt && v.endedAt
      ? Math.max(0, Math.round((new Date(v.endedAt).getTime() - new Date(v.startedAt).getTime()) / 1000))
      : 0;

  const turns = (v.turns || []).map((t) => {
    const canRevealModel = !isStudent || (isFinished && Boolean(t.answeredAt));
    return {
      questionNumber: t.questionNumber,
      topic: t.topic || '',
      questionType: t.questionType || 'CONCEPTUAL',
      bloomLevel: t.bloomLevel || 'UNDERSTAND',
      difficulty: t.difficulty || v.difficulty || 'MEDIUM',
      adaptiveAction: t.adaptiveAction || 'OPENING',
      question: t.question,
      studentAnswer: t.studentAnswer || '',
      responseMode: t.responseMode || 'TEXT',
      score:
        t.facultyTurnScoreOverride !== null && t.facultyTurnScoreOverride !== undefined && (!isStudent || v.published)
          ? t.facultyTurnScoreOverride
          : t.aiSuggestedScore,
      maxScore: t.maxScore || 10,
      evaluationBreakdown: t.evaluationBreakdown || {},
      rubricBreakdown: t.rubricBreakdown || {},
      aiFeedback: t.aiFeedback || '',
      strengths: t.strengths || [],
      weaknesses: t.weaknesses || [],
      missingConcepts: t.missingConcepts || [],
      incorrectExplanations: t.incorrectExplanations || [],
      suggestions: t.suggestions || [],
      ...(canRevealModel ? { modelAnswer: t.modelAnswer || '' } : {}),
      ...(!isStudent ? { expectedKeyPoints: t.expectedKeyPoints || [], focusRubric: t.focusRubric || '' } : {})
    };
  });

  return {
    reportGeneratedAt: new Date().toISOString(),
    vivaId: String(v._id || ''),
    examDetails: {
      title: v.title || '',
      courseName: v.courseName || '',
      subjectCode: v.subjectId?.code || '',
      subjectName: v.subjectId?.name || '',
      deliveryFormat: v.deliveryFormat || 'ASYNC_ORAL',
      vivaMode: v.vivaMode || 'AI_ASSISTED',
      initialDifficulty: v.difficulty || 'MEDIUM',
      finalDifficulty: v.currentDifficulty || v.difficulty || 'MEDIUM',
      configuredTopics: v.topics || [],
      coveredTopics: v.coveredTopics || [],
      scheduledAt: v.scheduledAt || null,
      startedAt: v.startedAt || null,
      endedAt: v.endedAt || null,
      configuredDurationMinutes: v.durationMinutes || 20,
      actualDurationSeconds: durationSeconds,
      status: v.status || 'SCHEDULED',
      published: Boolean(v.published)
    },
    student: {
      id: String(v.studentId?._id || v.studentId || ''),
      name: v.studentId?.name || 'Student',
      email: v.studentId?.email || '',
      rollNumber: v.studentId?.rollNumber || ''
    },
    faculty: {
      id: String(v.facultyId?._id || v.facultyId || ''),
      name: v.facultyId?.name || 'Faculty Examiner',
      email: v.facultyId?.email || ''
    },
    summary: {
      totalMarks: Number(effectiveScore.toFixed(2)),
      maxMarks,
      aiSuggestedTotalScore: Number(v.aiSuggestedTotalScore || 0),
      facultyFinalScore: !isStudent || v.published ? v.facultyFinalScore : null,
      percentage,
      performanceLevel,
      aiSummary: v.aiSummary || '',
      examinerClosing: v.examinerClosing || '',
      facultyRemarks: !isStudent || v.published ? v.facultyRemarks || '' : '',
      evaluationAverages: v.evaluationAverages || computeEvaluationAverages(v.turns || []),
      rubricAverages: v.rubricAverages || {},
      strengths: v.overallStrengths || [],
      weaknesses: v.overallWeaknesses || [],
      recommendedTopics: v.recommendedTopics || [],
      difficultyHistory: v.difficultyHistory || []
    },
    turns,
    ...(!isStudent ? { privateFacultyNotes: v.privateFacultyNotes || '' } : {})
  };
}

function escapeCsvCell(val) {
  let str = String(val ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildVivaReportCsv(report) {
  const headers = [
    'Question #',
    'Topic',
    'Type',
    'Bloom Level',
    'Difficulty',
    'Question',
    'Student Answer',
    'Score',
    'Max Score',
    'Technical Correctness',
    'Conceptual Understanding',
    'Completeness',
    'Relevance',
    'Problem Solving',
    'Clarity',
    'Technical Terminology',
    'Strengths',
    'Weaknesses',
    'Missing Concepts',
    'Feedback',
    'Model Answer'
  ];

  const rows = (report.turns || []).map((t) => {
    const eb = t.evaluationBreakdown || {};
    return [
      t.questionNumber,
      t.topic,
      t.questionType,
      t.bloomLevel,
      t.difficulty,
      t.question,
      t.studentAnswer,
      t.score ?? '',
      t.maxScore,
      eb.technicalCorrectness ?? '',
      eb.conceptualUnderstanding ?? '',
      eb.completeness ?? '',
      eb.relevance ?? '',
      eb.problemSolving ?? '',
      eb.clarity ?? '',
      eb.technicalTerminology ?? '',
      (t.strengths || []).join('; '),
      (t.weaknesses || []).join('; '),
      (t.missingConcepts || []).join('; '),
      t.aiFeedback,
      t.modelAnswer || ''
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  const metaLines = [
    `# NSAFEE Viva Examination Report`,
    `# Title,${escapeCsvCell(report.examDetails.title)}`,
    `# Subject,${escapeCsvCell(`${report.examDetails.subjectCode} ${report.examDetails.subjectName}`.trim())}`,
    `# Student,${escapeCsvCell(`${report.student.name} (${report.student.rollNumber || report.student.email})`)}`,
    `# Total Marks,${report.summary.totalMarks}/${report.summary.maxMarks} (${report.summary.percentage}% - ${report.summary.performanceLevel})`
  ];

  return [...metaLines, headers.join(','), ...rows].join('\n');
}

export function generateVivaReportPdfBuffer(report) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 45, size: 'A4' });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // Header
    doc.fontSize(18).fillColor('#172033').text('NSAFEE — AI Viva Examination Report', { align: 'left' });
    doc.moveDown(0.3);
    doc
      .fontSize(11)
      .fillColor('#4F46E5')
      .text(`${report.examDetails.title}  |  ${report.examDetails.subjectCode} ${report.examDetails.subjectName}`);
    doc.moveDown(0.6);

    // Student & Exam Metadata
    doc.fontSize(10).fillColor('#334155');
    doc.text(`Student: ${report.student.name} (${report.student.rollNumber || report.student.email || 'N/A'})`);
    doc.text(`Examiner: ${report.faculty.name}`);
    doc.text(`Status: ${report.examDetails.status}   |   Format: ${report.examDetails.deliveryFormat}`);
    doc.text(
      `Total Score: ${report.summary.totalMarks} / ${report.summary.maxMarks} (${report.summary.percentage}%) — ${report.summary.performanceLevel}`
    );
    if (report.examDetails.startedAt) {
      doc.text(`Date: ${new Date(report.examDetails.startedAt).toLocaleString()}`);
    }
    doc.moveDown(0.7);

    // 7-Criterion Averages
    doc.fontSize(12).fillColor('#172033').text('7-Criterion Evaluation Breakdown');
    doc.moveDown(0.2);
    doc.fontSize(9.5).fillColor('#334155');
    const avgs = report.summary.evaluationAverages || {};
    for (const key of SEVEN_CRITERIA_KEYS) {
      const val = avgs[key];
      doc.text(`• ${SEVEN_CRITERIA_LABELS[key]}: ${val !== null && val !== undefined ? `${val}%` : 'N/A'}`);
    }
    doc.moveDown(0.6);

    // Overall Summary, Strengths, Weaknesses, Recommended Topics
    if (report.summary.aiSummary) {
      doc.fontSize(11).fillColor('#172033').text('Overall Summary');
      doc.fontSize(9.5).fillColor('#334155').text(report.summary.aiSummary);
      doc.moveDown(0.5);
    }
    if (report.summary.facultyRemarks) {
      doc.fontSize(11).fillColor('#172033').text('Faculty Examiner Remarks');
      doc.fontSize(9.5).fillColor('#334155').text(report.summary.facultyRemarks);
      doc.moveDown(0.5);
    }
    if (report.summary.strengths?.length > 0) {
      doc.fontSize(10.5).fillColor('#0D9488').text('Strengths:');
      doc.fontSize(9.5).fillColor('#334155').text(report.summary.strengths.map((s) => `• ${s}`).join('\n'));
      doc.moveDown(0.4);
    }
    if (report.summary.weaknesses?.length > 0) {
      doc.fontSize(10.5).fillColor('#DC2626').text('Weaknesses & Gaps:');
      doc.fontSize(9.5).fillColor('#334155').text(report.summary.weaknesses.map((s) => `• ${s}`).join('\n'));
      doc.moveDown(0.4);
    }
    if (report.summary.recommendedTopics?.length > 0) {
      doc.fontSize(10.5).fillColor('#4F46E5').text('Recommended Revision Topics:');
      doc.fontSize(9.5).fillColor('#334155').text(report.summary.recommendedTopics.join(', '));
      doc.moveDown(0.7);
    }

    // Per-Question Transcript & Evaluation
    doc.fontSize(12).fillColor('#172033').text('Question-by-Question Transcript & Evaluation');
    doc.moveDown(0.4);

    for (const turn of report.turns || []) {
      doc
        .fontSize(10.5)
        .fillColor('#1E293B')
        .text(
          `Q${turn.questionNumber} [${turn.topic || 'General'} | ${turn.difficulty} | ${turn.bloomLevel} | ${turn.questionType}] — Score: ${turn.score ?? 'N/A'}/${turn.maxScore}`
        );
      doc.fontSize(9.5).fillColor('#0F172A').text(`Question: ${turn.question}`);
      doc.fontSize(9.5).fillColor('#334155').text(`Student Answer: ${turn.studentAnswer || '(No response)'}`);
      if (turn.aiFeedback) {
        doc.fontSize(9.5).fillColor('#475569').text(`Feedback: ${turn.aiFeedback}`);
      }
      if (turn.missingConcepts?.length > 0) {
        doc.fontSize(9).fillColor('#B45309').text(`Missing Concepts: ${turn.missingConcepts.join(', ')}`);
      }
      if (turn.modelAnswer) {
        doc.fontSize(9).fillColor('#0D9488').text(`Reference Answer: ${turn.modelAnswer}`);
      }
      doc.moveDown(0.5);
    }

    doc.end();
  });
}

/**
 * Aggregates Faculty Viva Analytics across all scoped viva examinations.
 */
export function buildFacultyVivaAnalytics(vivas = []) {
  const totalVivas = vivas.length;
  const completedVivas = vivas.filter((v) => ['COMPLETED', 'REVIEWED'].includes(v.status));
  const reviewedVivas = vivas.filter((v) => v.status === 'REVIEWED');
  const inProgressVivas = vivas.filter((v) => ['IN_PROGRESS', 'LIVE', 'WAITING'].includes(v.status));

  const getPct = (v) => {
    const score =
      v.facultyFinalScore !== null && v.facultyFinalScore !== undefined
        ? Number(v.facultyFinalScore)
        : Number(v.aiSuggestedTotalScore || 0);
    const max = Math.max(1, Number(v.maxTotalScore || 40));
    return Number(((score / max) * 100).toFixed(1));
  };

  const averageVivaScorePct =
    completedVivas.length > 0
      ? Number(
          (completedVivas.reduce((sum, v) => sum + getPct(v), 0) / completedVivas.length).toFixed(1)
        )
      : 0;

  const subjectMap = new Map();
  const topicMap = new Map();
  const difficultyMap = new Map([
    ['EASY', { difficulty: 'EASY', totalPct: 0, count: 0 }],
    ['MEDIUM', { difficulty: 'MEDIUM', totalPct: 0, count: 0 }],
    ['HARD', { difficulty: 'HARD', totalPct: 0, count: 0 }]
  ]);
  const studentMap = new Map();
  const gapCounts = new Map();
  const performanceDistribution = {
    EXCELLENT: 0,
    GOOD: 0,
    SATISFACTORY: 0,
    NEEDS_IMPROVEMENT: 0
  };

  for (const v of completedVivas) {
    const pct = getPct(v);
    const level = computePerformanceLevel(pct);
    if (performanceDistribution[level] !== undefined) {
      performanceDistribution[level] += 1;
    }

    // Subject-wise
    const subjKey = String(v.subjectId?._id || v.subjectId || 'unknown');
    const subjLabel = v.subjectId?.code
      ? `${v.subjectId.code} — ${v.subjectId.name}`
      : v.subjectId?.name || 'Subject';
    const subjEntry = subjectMap.get(subjKey) || { subjectId: subjKey, subjectName: subjLabel, totalPct: 0, count: 0 };
    subjEntry.totalPct += pct;
    subjEntry.count += 1;
    subjectMap.set(subjKey, subjEntry);

    // Student comparison
    const stuKey = String(v.studentId?._id || v.studentId || 'unknown');
    const stuEntry = studentMap.get(stuKey) || {
      studentId: stuKey,
      studentName: v.studentId?.name || 'Student',
      rollNumber: v.studentId?.rollNumber || '',
      vivaCount: 0,
      totalPct: 0,
      highestPct: 0,
      lowestPct: 100
    };
    stuEntry.vivaCount += 1;
    stuEntry.totalPct += pct;
    stuEntry.highestPct = Math.max(stuEntry.highestPct, pct);
    stuEntry.lowestPct = Math.min(stuEntry.lowestPct, pct);
    studentMap.set(stuKey, stuEntry);

    // Per-turn Topic, Difficulty & Knowledge Gaps
    const turns = Array.isArray(v.turns) ? v.turns.filter((t) => t.answeredAt) : [];
    if (turns.length === 0) {
      const diffKey = ['EASY', 'MEDIUM', 'HARD'].includes(v.difficulty) ? v.difficulty : 'MEDIUM';
      const dEntry = difficultyMap.get(diffKey);
      dEntry.totalPct += pct;
      dEntry.count += 1;
    } else {
      for (const t of turns) {
        const turnScore = t.facultyTurnScoreOverride ?? t.aiSuggestedScore ?? 0;
        const turnPct = (Number(turnScore) / Math.max(1, Number(t.maxScore || 10))) * 100;

        const diffKey = ['EASY', 'MEDIUM', 'HARD'].includes(t.difficulty || v.difficulty)
          ? t.difficulty || v.difficulty
          : 'MEDIUM';
        const dEntry = difficultyMap.get(diffKey);
        dEntry.totalPct += turnPct;
        dEntry.count += 1;

        const topicName = String(t.topic || v.topics?.[0] || 'General').trim();
        const tEntry = topicMap.get(topicName.toLowerCase()) || {
          topic: topicName,
          totalPct: 0,
          questionCount: 0,
          lowScoreCount: 0
        };
        tEntry.totalPct += turnPct;
        tEntry.questionCount += 1;
        if (turnPct < 60) tEntry.lowScoreCount += 1;
        topicMap.set(topicName.toLowerCase(), tEntry);

        for (const gap of [...(t.missingConcepts || []), ...(t.incorrectExplanations || [])]) {
          const cleanGap = String(gap || '').trim();
          if (!cleanGap) continue;
          const gKey = cleanGap.toLowerCase();
          const cur = gapCounts.get(gKey) || { concept: cleanGap, count: 0, topic: topicName };
          cur.count += 1;
          gapCounts.set(gKey, cur);
        }
      }
    }
  }

  return {
    overview: {
      totalVivas,
      completedCount: completedVivas.length,
      reviewedCount: reviewedVivas.length,
      inProgressCount: inProgressVivas.length,
      completionRatePct: totalVivas > 0 ? Number(((completedVivas.length / totalVivas) * 100).toFixed(1)) : 0,
      averageVivaScorePct
    },
    performanceDistribution,
    subjectWise: Array.from(subjectMap.values()).map((s) => ({
      subjectId: s.subjectId,
      subjectName: s.subjectName,
      vivaCount: s.count,
      averageScorePct: Number((s.totalPct / Math.max(1, s.count)).toFixed(1))
    })),
    topicWise: Array.from(topicMap.values())
      .map((t) => ({
        topic: t.topic,
        questionCount: t.questionCount,
        averageScorePct: Number((t.totalPct / Math.max(1, t.questionCount)).toFixed(1)),
        struggleRatePct: Number(((t.lowScoreCount / Math.max(1, t.questionCount)) * 100).toFixed(1))
      }))
      .sort((a, b) => a.averageScorePct - b.averageScorePct),
    difficultyWise: Array.from(difficultyMap.values()).map((d) => ({
      difficulty: d.difficulty,
      questionCount: d.count,
      averageScorePct: d.count > 0 ? Number((d.totalPct / d.count).toFixed(1)) : 0
    })),
    studentComparison: Array.from(studentMap.values())
      .map((s) => ({
        studentId: s.studentId,
        studentName: s.studentName,
        rollNumber: s.rollNumber,
        vivaCount: s.vivaCount,
        averageScorePct: Number((s.totalPct / Math.max(1, s.vivaCount)).toFixed(1)),
        highestPct: Number(s.highestPct.toFixed(1)),
        lowestPct: Number(s.lowestPct.toFixed(1)),
        performanceLevel: computePerformanceLevel(s.totalPct / Math.max(1, s.vivaCount))
      }))
      .sort((a, b) => b.averageScorePct - a.averageScorePct),
    commonKnowledgeGaps: Array.from(gapCounts.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 12)
  };
}
