import mongoose from 'mongoose';

const testResultSchema = new mongoose.Schema(
  {
    caseIndex: { type: Number, required: true },
    isHidden: { type: Boolean, default: false },
    weight: { type: Number, default: 1 },
    passed: { type: Boolean, required: true },
    input: { type: String, default: '' },
    expectedOutput: { type: String, default: '' },
    actualOutput: { type: String, default: '' },
    error: { type: String, default: '' },
    executionTimeMs: { type: Number, default: 0 },
    memoryKb: { type: Number, default: 0 },
    statusDescription: { type: String, default: '' }
  },
  { _id: false }
);

const codingSubmissionSchema = new mongoose.Schema(
  {
    problemId: { type: mongoose.Schema.Types.ObjectId, ref: 'CodingProblem', required: true, index: true },
    subjectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Subject', required: true, index: true },
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    contestId: { type: mongoose.Schema.Types.ObjectId, ref: 'CodingContest', default: null, index: true },
    examId: { type: mongoose.Schema.Types.ObjectId, ref: 'Examination', default: null, index: true },
    attemptId: { type: mongoose.Schema.Types.ObjectId, ref: 'ExamAttempt', default: null, index: true },
    provider: { type: String, enum: ['ISOLATED_WORKER', 'JUDGE0'], default: 'JUDGE0' },
    language: { type: String, enum: ['javascript', 'python', 'c', 'cpp', 'java'], default: 'javascript' },
    code: { type: String, required: true },
    lifecycleStatus: {
      type: String,
      enum: ['QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED'],
      default: 'COMPLETED',
      index: true
    },
    jobId: { type: String, default: '' },
    verdict: {
      type: String,
      enum: [
        'ACCEPTED',
        'PARTIAL_ACCEPTED',
        'WRONG_ANSWER',
        'RUNTIME_ERROR',
        'TIME_LIMIT_EXCEEDED',
        'MEMORY_LIMIT_EXCEEDED',
        'COMPILATION_ERROR',
        'UNSUPPORTED_RUNTIME'
      ],
      required: true,
      index: true
    },
    passedCount: { type: Number, default: 0 },
    totalCount: { type: Number, default: 0 },
    score: { type: Number, default: 0 },
    maxScore: { type: Number, default: 0 },
    executionTimeMs: { type: Number, default: 0 },
    memoryKb: { type: Number, default: 0 },
    errorOutput: { type: String, default: '' },
    testResults: { type: [testResultSchema], default: [] }
  },
  { timestamps: true }
);

export default mongoose.models.CodingSubmission || mongoose.model('CodingSubmission', codingSubmissionSchema);
