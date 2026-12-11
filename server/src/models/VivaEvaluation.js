import mongoose from 'mongoose';

const vivaEvaluationSchema = new mongoose.Schema(
  {
    sessionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Viva', required: true, index: true },
    answerId: { type: mongoose.Schema.Types.ObjectId, ref: 'VivaAnswer', default: null, index: true },
    questionId: { type: String, required: true, trim: true, index: true },
    questionText: { type: String, default: '' },
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    studentResponse: { type: String, default: '' },
    rubricScores: {
      technicalCorrectness: { type: Number, min: 0, max: 100, default: null },
      conceptualUnderstanding: { type: Number, min: 0, max: 100, default: null },
      examples: { type: Number, min: 0, max: 100, default: null },
      completeness: { type: Number, min: 0, max: 100, default: null },
      relevance: { type: Number, min: 0, max: 100, default: null },
      clarity: { type: Number, min: 0, max: 100, default: null }
    },
    aiSuggestedMarks: { type: Number, default: null, min: 0 },
    maxMarks: { type: Number, default: 10, min: 1 },
    facultyApprovedMarks: { type: Number, default: null, min: 0 },
    facultyOverrideReason: { type: String, default: '' },
    aiFeedback: { type: String, default: '' },
    strengths: { type: [String], default: [] },
    improvementAreas: { type: [String], default: [] },
    missingConcepts: { type: [String], default: [] },
    status: {
      type: String,
      enum: ['PENDING', 'AI_SUGGESTED', 'FACULTY_APPROVED'],
      default: 'AI_SUGGESTED',
      index: true
    },
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    approvedAt: { type: Date, default: null }
  },
  { timestamps: true }
);

vivaEvaluationSchema.index({ sessionId: 1, studentId: 1, questionId: 1 });

export default mongoose.models.VivaEvaluation ||
  mongoose.model('VivaEvaluation', vivaEvaluationSchema);
