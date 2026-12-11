import mongoose from 'mongoose';

const proctoringReviewSchema = new mongoose.Schema(
  {
    sessionId: { type: mongoose.Schema.Types.ObjectId, ref: 'ProctoringSession', required: true, unique: true },
    attemptId: { type: mongoose.Schema.Types.ObjectId, ref: 'ExamAttempt', required: true },
    examId: { type: mongoose.Schema.Types.ObjectId, ref: 'Examination', required: true, index: true },
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    reviewerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    decision: {
      type: String,
      enum: ['PENDING', 'CLEARED', 'WARNING_ISSUED', 'CONFIRMED_MALPRACTICE', 'REEXAM_RECOMMENDED'],
      default: 'PENDING',
      index: true
    },
    notes: { type: String, default: '' },
    reviewedAt: { type: Date, default: null }
  },
  { timestamps: true }
);

export default mongoose.models.ProctoringReview || mongoose.model('ProctoringReview', proctoringReviewSchema);
