import Result from '../../models/Result.js';
import Viva from '../../models/Viva.js';
import Examination from '../../models/Examination.js';
import { calculateGrade } from '../../utils/gradingEngine.js';

const WRITTEN_QUESTION_TYPES = new Set(['DESCRIPTIVE', 'SHORT_ANSWER']);
const OBJECTIVE_QUESTION_TYPES = new Set(['MCQ', 'MULTI_SELECT', 'TRUE_FALSE']);
const CODING_QUESTION_TYPES = new Set(['CODING']);

/**
 * Pure calculation helper that breaks down exam evaluation items into
 * Written, Objective, and Coding mark components.
 */
export function computeExamComponentBreakdown(evaluationItems = []) {
  let writtenMarks = 0;
  let writtenMaxMarks = 0;
  let objectiveMarks = 0;
  let objectiveMaxMarks = 0;
  let codingMarks = 0;
  let codingMaxMarks = 0;

  for (const item of evaluationItems || []) {
    const qType = String(item?.questionType || item?.questionId?.type || 'MCQ').toUpperCase();
    const awarded = Number(item?.facultyMarks ?? item?.autoMarks ?? 0) || 0;
    const max = Math.max(0, Number(item?.maxMarks || 0) || 0);

    if (CODING_QUESTION_TYPES.has(qType)) {
      codingMarks += awarded;
      codingMaxMarks += max;
    } else if (WRITTEN_QUESTION_TYPES.has(qType)) {
      writtenMarks += awarded;
      writtenMaxMarks += max;
    } else if (OBJECTIVE_QUESTION_TYPES.has(qType)) {
      objectiveMarks += awarded;
      objectiveMaxMarks += max;
    } else {
      writtenMarks += awarded;
      writtenMaxMarks += max;
    }
  }

  return {
    writtenMarks: Number(writtenMarks.toFixed(2)),
    writtenMaxMarks: Number(writtenMaxMarks.toFixed(2)),
    objectiveMarks: Number(objectiveMarks.toFixed(2)),
    objectiveMaxMarks: Number(objectiveMaxMarks.toFixed(2)),
    codingMarks: Number(codingMarks.toFixed(2)),
    codingMaxMarks: Number(codingMaxMarks.toFixed(2))
  };
}

/**
 * Pure calculation helper combining written, objective, coding, and viva components
 * into total marks, maximum marks, percentage, grade, and pass/fail status.
 */
export function computeCombinedResultMetrics({
  writtenMarks = 0,
  writtenMaxMarks = 0,
  objectiveMarks = 0,
  objectiveMaxMarks = 0,
  codingMarks = 0,
  codingMaxMarks = 0,
  vivaMarks = 0,
  vivaMaxMarks = 0,
  passingMarks = null
} = {}) {
  const safe = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : 0);
  const wM = safe(writtenMarks);
  const wMax = safe(writtenMaxMarks);
  const oM = safe(objectiveMarks);
  const oMax = safe(objectiveMaxMarks);
  const cM = safe(codingMarks);
  const cMax = safe(codingMaxMarks);
  const vM = safe(vivaMarks);
  const vMax = safe(vivaMaxMarks);

  const marksObtained = Number((wM + oM + cM + vM).toFixed(2));
  const totalMarks = Number((wMax + oMax + cMax + vMax).toFixed(2));
  const percentage =
    totalMarks > 0 ? Number(Math.min(100, (marksObtained / totalMarks) * 100).toFixed(2)) : 0;
  const grade = calculateGrade(percentage);
  const passThreshold =
    passingMarks !== null && passingMarks !== undefined && Number.isFinite(Number(passingMarks))
      ? Number(passingMarks)
      : Number((totalMarks * 0.4).toFixed(2));
  const passed = totalMarks > 0 ? marksObtained >= passThreshold : false;

  return {
    componentBreakdown: {
      writtenMarks: Number(wM.toFixed(2)),
      writtenMaxMarks: Number(wMax.toFixed(2)),
      objectiveMarks: Number(oM.toFixed(2)),
      objectiveMaxMarks: Number(oMax.toFixed(2)),
      codingMarks: Number(cM.toFixed(2)),
      codingMaxMarks: Number(cMax.toFixed(2)),
      vivaMarks: Number(vM.toFixed(2)),
      vivaMaxMarks: Number(vMax.toFixed(2))
    },
    marksObtained,
    totalMarks,
    percentage,
    grade,
    passed
  };
}

/**
 * Integrates faculty-approved Viva marks into the NSAFEE Results collection.
 * - If the Viva is linked to an Examination (`viva.examId`) and a Result already exists
 *   for `(examId, studentId)`, merges Viva marks into that Result (resultType: 'COMBINED')
 *   without duplicating the row!
 * - Otherwise upserts a single idempotent `Result` keyed by `{ vivaSessionId, studentId }`
 *   so repeated approvals/updates NEVER create duplicate result rows.
 */
export async function syncVivaToResults({
  viva,
  publishedBy = null,
  publish = true
}) {
  if (!viva?._id || !viva?.studentId) return null;

  const studentId = viva.studentId?._id || viva.studentId;
  const subjectId = viva.subjectId?._id || viva.subjectId || null;
  const examId = viva.examId?._id || viva.examId || null;

  const maxVivaMarks = Math.max(1, Number(viva.maxTotalScore || 40));
  const rawVivaScore =
    viva.facultyFinalScore !== null && viva.facultyFinalScore !== undefined
      ? Number(viva.facultyFinalScore)
      : Number(viva.aiSuggestedTotalScore || 0);
  const clampedVivaMarks = Number(Math.max(0, Math.min(maxVivaMarks, rawVivaScore)).toFixed(2));

  const aiFeedbackText =
    String(viva.aiEvaluationReport?.summary || viva.aiSummary || '').trim() ||
    (viva.turns || [])
      .filter((t) => t.aiFeedback)
      .map((t) => `Q${t.questionNumber}: ${t.aiFeedback}`)
      .join(' ')
      .slice(0, 1500);

  const facultyRemarksText = String(viva.facultyRemarks || '').trim();
  const isPublished = Boolean(publish && viva.published !== false);
  const publishedAt = isPublished ? viva.publishedAt || new Date() : null;

  // Case 1: Linked to an Examination that already has a Result for this student
  if (examId) {
    const existingExamResult = await Result.findOne({ examId, studentId });
    if (existingExamResult) {
      const existingBreak = existingExamResult.componentBreakdown || {};
      const hasComponents =
        (existingBreak.writtenMaxMarks || 0) +
          (existingBreak.objectiveMaxMarks || 0) +
          (existingBreak.codingMaxMarks || 0) >
        0;

      // Preserve existing exam marks when componentBreakdown wasn't previously populated
      const writtenMarks = hasComponents
        ? existingBreak.writtenMarks || 0
        : Math.max(0, (existingExamResult.marksObtained || 0) - (existingBreak.vivaMarks || 0));
      const writtenMaxMarks = hasComponents
        ? existingBreak.writtenMaxMarks || 0
        : Math.max(0, (existingExamResult.totalMarks || 0) - (existingBreak.vivaMaxMarks || 0));

      const exam = await Examination.findById(examId).select('passingMarks').lean().catch(() => null);
      const combined = computeCombinedResultMetrics({
        writtenMarks,
        writtenMaxMarks,
        objectiveMarks: existingBreak.objectiveMarks || 0,
        objectiveMaxMarks: existingBreak.objectiveMaxMarks || 0,
        codingMarks: existingBreak.codingMarks || 0,
        codingMaxMarks: existingBreak.codingMaxMarks || 0,
        vivaMarks: clampedVivaMarks,
        vivaMaxMarks: maxVivaMarks,
        passingMarks: exam?.passingMarks ? Number(exam.passingMarks) + maxVivaMarks * 0.4 : null
      });

      existingExamResult.resultType = 'COMBINED';
      existingExamResult.subjectId = subjectId || existingExamResult.subjectId;
      existingExamResult.vivaSessionId = viva._id;
      existingExamResult.vivaTitle = viva.title || existingExamResult.vivaTitle || '';
      existingExamResult.componentBreakdown = combined.componentBreakdown;
      existingExamResult.marksObtained = combined.marksObtained;
      existingExamResult.totalMarks = combined.totalMarks;
      existingExamResult.percentage = combined.percentage;
      existingExamResult.grade = combined.grade;
      existingExamResult.passed = combined.passed;
      existingExamResult.aiFeedback = aiFeedbackText;
      existingExamResult.facultyRemarks = facultyRemarksText;
      if (isPublished) {
        existingExamResult.isPublished = true;
        existingExamResult.publishedAt = existingExamResult.publishedAt || publishedAt;
        existingExamResult.publishedBy = publishedBy || existingExamResult.publishedBy;
      }
      await existingExamResult.save();

      if (String(viva.resultId || '') !== String(existingExamResult._id)) {
        await Viva.findByIdAndUpdate(viva._id, { $set: { resultId: existingExamResult._id } }).catch(() => {});
      }
      return existingExamResult;
    }
  }

  // Case 2: Standalone Viva Result (idempotent upsert keyed by vivaSessionId + studentId)
  const metrics = computeCombinedResultMetrics({
    vivaMarks: clampedVivaMarks,
    vivaMaxMarks: maxVivaMarks
  });

  const savedResult = await Result.findOneAndUpdate(
    { vivaSessionId: viva._id, studentId },
    {
      $set: {
        resultType: 'VIVA',
        subjectId,
        vivaSessionId: viva._id,
        vivaTitle: viva.title || 'AI / Live Viva Examination',
        componentBreakdown: metrics.componentBreakdown,
        marksObtained: metrics.marksObtained,
        totalMarks: metrics.totalMarks,
        percentage: metrics.percentage,
        grade: metrics.grade,
        passed: metrics.passed,
        aiFeedback: aiFeedbackText,
        facultyRemarks: facultyRemarksText,
        integrityStatus: 'CLEAR',
        isPublished,
        publishedAt,
        publishedBy: publishedBy || viva.reviewedBy || viva.facultyId || null
      }
    },
    { upsert: true, returnDocument: 'after' }
  );

  if (savedResult?._id && String(viva.resultId || '') !== String(savedResult._id)) {
    await Viva.findByIdAndUpdate(viva._id, { $set: { resultId: savedResult._id } }).catch(() => {});
  }

  return savedResult;
}
