import mongoose from 'mongoose';

const evaluationItemSchema = new mongoose.Schema(
  {
    questionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Question', required: true },
    questionType: { type: String, required: true },
    maxMarks: { type: Number, required: true },
    autoMarks: { type: Number, default: 0 },
    aiSuggestedMarks: { type: Number, default: null },
    aiRationale: { type: String, default: '' },
    facultyMarks: { type: Number, default: null },
    facultyFeedback: { type: String, default: '' },
    requiresManualReview: { type: Boolean, default: false },
    reviewedByFaculty: { type: Boolean, default: false }
  },
  { _id: false }
);

const evaluationSchema = new mongoose.Schema(
  {
    attemptId: { type: mongoose.Schema.Types.ObjectId, ref: 'ExamAttempt', required: true, unique: true },
    examId: { type: mongoose.Schema.Types.ObjectId, ref: 'Examination', required: true, index: true },
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    evaluatorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    status: { type: String, enum: ['AUTO_GRADED', 'IN_REVIEW', 'FINALIZED'], default: 'AUTO_GRADED', index: true },
    items: { type: [evaluationItemSchema], default: [] },
    totalMarksAwarded: { type: Number, default: 0 },
    maxTotalMarks: { type: Number, default: 0 },
    overallFeedback: { type: String, default: '' },
    finalizedAt: { type: Date, default: null }
  },
  { timestamps: true }
);

export default mongoose.models.Evaluation || mongoose.model('Evaluation', evaluationSchema);
