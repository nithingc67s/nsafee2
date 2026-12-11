import mongoose from 'mongoose';

export const QUESTION_TYPES = [
  'MCQ',
  'MULTI_SELECT',
  'TRUE_FALSE',
  'SHORT_ANSWER',
  'SHORT_ESSAY',
  'LONG_ANSWER',
  'DESCRIPTIVE',
  'NUMERICAL',
  'CASE_STUDY',
  'CODING',
  'CUSTOM'
];
export const DIFFICULTIES = ['EASY', 'MEDIUM', 'HARD'];
export const BLOOM_LEVELS = ['REMEMBER', 'UNDERSTAND', 'APPLY', 'ANALYZE', 'EVALUATE', 'CREATE'];

const optionSchema = new mongoose.Schema(
  {
    label: { type: String, required: true, trim: true },
    text: { type: String, required: true, trim: true }
  },
  { _id: false }
);

const questionSchema = new mongoose.Schema(
  {
    subjectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Subject', required: true, index: true },
    unitTitle: { type: String, trim: true, default: '' },
    topic: { type: String, trim: true, default: '' },
    type: { type: String, enum: QUESTION_TYPES, required: true, index: true },
    prompt: { type: String, required: true, trim: true },
    options: { type: [optionSchema], default: [] },
    correctAnswers: { type: [String], default: [] },
    explanation: { type: String, default: '' },
    syllabusReference: { type: String, trim: true, default: '' },
    modelAnswer: { type: String, default: '' },
    rubric: { type: String, default: '' },
    marks: { type: Number, required: true, min: 0.5, default: 2 },
    negativeMarks: { type: Number, default: 0, min: 0 },
    difficulty: { type: String, enum: DIFFICULTIES, default: 'MEDIUM' },
    bloomLevel: { type: String, enum: BLOOM_LEVELS, default: 'UNDERSTAND' },
    approvalStatus: { type: String, enum: ['PENDING', 'APPROVED', 'REJECTED'], default: 'APPROVED', index: true },
    source: { type: String, enum: ['MANUAL', 'AI_GENERATED'], default: 'MANUAL' },
    duplicateWarning: { type: Boolean, default: false },
    duplicateSimilarity: { type: Number, default: 0 },
    validationIssues: { type: [String], default: [] },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    isActive: { type: Boolean, default: true }
  },
  { timestamps: true }
);

export default mongoose.models.Question || mongoose.model('Question', questionSchema);
