import mongoose from 'mongoose';
import { VIVA_BLOOM_LEVELS, VIVA_QUESTION_TYPES } from './Viva.js';

const vivaQuestionSchema = new mongoose.Schema(
  {
    sessionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Viva', required: true, index: true },
    questionId: { type: String, required: true, trim: true },
    order: { type: Number, default: 1, min: 1 },
    questionText: { type: String, required: true, trim: true },
    questionType: { type: String, enum: VIVA_QUESTION_TYPES, default: 'CONCEPTUAL' },
    difficulty: { type: String, enum: ['EASY', 'MEDIUM', 'HARD'], default: 'MEDIUM' },
    bloomLevel: { type: String, enum: VIVA_BLOOM_LEVELS, default: 'UNDERSTAND' },
    topic: { type: String, default: '', trim: true },
    maximumMarks: { type: Number, default: 10, min: 1, max: 100 },
    expectedAnswer: { type: String, default: '' },
    evaluationCriteria: { type: String, default: '' },
    expectedKeyPoints: { type: [String], default: [] },
    source: {
      type: String,
      enum: ['AI_SYLLABUS', 'AI_FOLLOWUP', 'FACULTY_CUSTOM', 'PRESET'],
      default: 'AI_SYLLABUS'
    },
    asked: { type: Boolean, default: false },
    askedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    askedAt: { type: Date, default: null }
  },
  { timestamps: true }
);

vivaQuestionSchema.index({ sessionId: 1, questionId: 1 }, { unique: true });

export default mongoose.models.VivaQuestion || mongoose.model('VivaQuestion', vivaQuestionSchema);
