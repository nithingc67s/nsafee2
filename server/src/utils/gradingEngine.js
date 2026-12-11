export const OBJECTIVE_TYPES = new Set(['MCQ', 'MULTI_SELECT', 'TRUE_FALSE']);

export function gradeObjectiveQuestion(question, answer, marksOverride = null) {
  const maxMarks = marksOverride ?? question.marks ?? 1;
  const negativeMarks = question.negativeMarks || 0;
  const expected = [...(question.correctAnswers || [])].map((v) => String(v).trim().toUpperCase()).sort();
  const given = [...(answer?.selectedOptions || [])].map((v) => String(v).trim().toUpperCase()).filter(Boolean).sort();

  if (given.length === 0) {
    return { autoMarks: 0, maxMarks, isCorrect: false };
  }

  const isExact = expected.length === given.length && expected.every((val, idx) => val === given[idx]);
  if (isExact) {
    return { autoMarks: maxMarks, maxMarks, isCorrect: true };
  }

  return {
    autoMarks: negativeMarks > 0 ? Math.max(0, -negativeMarks) : 0,
    maxMarks,
    isCorrect: false
  };
}

export function calculateGrade(percentage) {
  if (percentage >= 90) return 'A+';
  if (percentage >= 80) return 'A';
  if (percentage >= 70) return 'B+';
  if (percentage >= 60) return 'B';
  if (percentage >= 50) return 'C';
  if (percentage >= 40) return 'D';
  return 'F';
}

export function buildInitialEvaluationItems(exam, questionMap, answers) {
  const answerMap = new Map((answers || []).map((a) => [String(a.questionId), a]));
  const items = [];
  let maxTotalMarks = 0;
  let totalMarksAwarded = 0;
  let hasManualItems = false;

  for (const qRef of exam.questions || []) {
    const qId = String(qRef.questionId);
    const question = questionMap.get(qId);
    if (!question) continue;
    const answer = answerMap.get(qId);
    const maxMarks = qRef.marksOverride ?? question.marks ?? 1;
    maxTotalMarks += maxMarks;

    if (OBJECTIVE_TYPES.has(question.type)) {
      const graded = gradeObjectiveQuestion(question, answer, qRef.marksOverride);
      totalMarksAwarded += graded.autoMarks;
      items.push({
        questionId: question._id,
        questionType: question.type,
        maxMarks,
        autoMarks: graded.autoMarks,
        facultyMarks: graded.autoMarks,
        requiresManualReview: false,
        reviewedByFaculty: true
      });
    } else {
      hasManualItems = true;
      items.push({
        questionId: question._id,
        questionType: question.type,
        maxMarks,
        autoMarks: 0,
        aiSuggestedMarks: null,
        aiRationale: '',
        facultyMarks: null,
        facultyFeedback: '',
        requiresManualReview: true,
        reviewedByFaculty: false
      });
    }
  }

  return {
    items,
    maxTotalMarks,
    totalMarksAwarded: Number(totalMarksAwarded.toFixed(2)),
    status: hasManualItems ? 'IN_REVIEW' : 'FINALIZED',
    finalizedAt: hasManualItems ? null : new Date()
  };
}
