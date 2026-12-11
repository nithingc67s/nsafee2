import mongoose from 'mongoose';

const answerSchema = new mongoose.Schema(
  {
    questionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Question', required: true },
    selectedOptions: { type: [String], default: [] },
    textAnswer: { type: String, default: '' },
    codeAnswer: { type: String, default: '' },
    updatedAt: { type: Date, default: Date.now }
  },
  { _id: false }
);

const codingTaskScoreSchema = new mongoose.Schema(
  {
    problemId: { type: mongoose.Schema.Types.ObjectId, ref: 'CodingProblem', required: true },
    bestSubmissionId: { type: mongoose.Schema.Types.ObjectId, ref: 'CodingSubmission', default: null },
    language: { type: String, default: 'javascript' },
    latestCode: { type: String, default: '' },
    verdict: { type: String, default: 'NOT_SUBMITTED' },
    bestScore: { type: Number, default: 0 },
    maxScore: { type: Number, default: 0 },
    marksAwarded: { type: Number, default: 0 },
    maxMarks: { type: Number, default: 0 },
    attemptsUsed: { type: Number, default: 0 },
    updatedAt: { type: Date, default: Date.now }
  },
  { _id: false }
);

const examAttemptSchema = new mongoose.Schema(
  {
    examId: { type: mongoose.Schema.Types.ObjectId, ref: 'Examination', required: true, index: true },
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    status: { type: String, enum: ['IN_PROGRESS', 'SUBMITTED', 'AUTO_SUBMITTED', 'TERMINATED'], default: 'IN_PROGRESS', index: true },
    startedAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: true },
    submittedAt: { type: Date, default: null },
    lastSavedAt: { type: Date, default: Date.now },
    answers: { type: [answerSchema], default: [] },
    markedForReview: { type: [String], default: [] },
    codingTaskScores: { type: [codingTaskScoreSchema], default: [] },
    environmentChecks: {
      cameraGranted: { type: Boolean, default: false },
      fullscreenVerified: { type: Boolean, default: false },
      safeExamBrowserDetected: { type: Boolean, default: false },
      lockdownLevel: { type: String, enum: ['SEB_KIOSK', 'BROWSER_MONITORED'], default: 'BROWSER_MONITORED' },
      consentAccepted: { type: Boolean, default: false },
      userAgent: { type: String, default: '' }
    }
  },
  { timestamps: true }
);

examAttemptSchema.index({ examId: 1, studentId: 1 }, { unique: true });

export default mongoose.models.ExamAttempt || mongoose.model('ExamAttempt', examAttemptSchema);
