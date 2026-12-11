import mongoose from 'mongoose';
import { BLOOM_LEVELS, DIFFICULTIES, QUESTION_TYPES } from './Question.js';

const paperCitationSchema = new mongoose.Schema(
  {
    sourceTag: { type: String, default: '' },
    documentId: { type: String, default: '' },
    resourceTitle: { type: String, default: '' },
    pageNumber: { type: Number, default: 1 },
    sectionTitle: { type: String, default: '' },
    chunkIndex: { type: Number, default: 0 },
    excerpt: { type: String, default: '' }
  },
  { _id: false }
);

const paperSubquestionSchema = new mongoose.Schema(
  {
    label: { type: String, trim: true, default: 'a' },
    prompt: { type: String, trim: true, required: true },
    marks: { type: Number, required: true, min: 0.5 },
    modelAnswer: { type: String, default: '' },
    rubric: { type: String, default: '' }
  },
  { _id: false }
);

const paperQuestionSchema = new mongoose.Schema(
  {
    sectionName: { type: String, trim: true, default: 'Section A' },
    sectionInstructions: { type: String, trim: true, default: '' },
    order: { type: Number, default: 1 },
    questionNumber: { type: String, trim: true, default: '' },
    type: { type: String, enum: QUESTION_TYPES, required: true },
    customTypeLabel: { type: String, trim: true, default: '' },
    prompt: { type: String, required: true, trim: true },
    options: {
      type: [
        {
          label: { type: String, trim: true },
          text: { type: String, trim: true }
        }
      ],
      default: []
    },
    subquestions: { type: [paperSubquestionSchema], default: [] },
    correctAnswers: { type: [String], default: [] },
    explanation: { type: String, default: '' },
    modelAnswer: { type: String, default: '' },
    keyEvaluationPoints: { type: [String], default: [] },
    solutionSteps: { type: [String], default: [] },
    finalAnswer: { type: String, default: '' },
    expectedLogic: { type: String, default: '' },
    testCases: {
      type: [
        {
          input: { type: String, default: '' },
          output: { type: String, default: '' }
        }
      ],
      default: []
    },
    rubric: { type: String, default: '' },
    marks: { type: Number, required: true, min: 0.5 },
    difficulty: { type: String, enum: DIFFICULTIES, default: 'MEDIUM' },
    bloomLevel: { type: String, enum: BLOOM_LEVELS, default: 'UNDERSTAND' },
    module: { type: String, trim: true, default: '' },
    topic: { type: String, trim: true, default: '' },
    syllabusReference: { type: String, trim: true, default: '' },
    internalChoiceGroup: { type: String, trim: true, default: '' },
    choiceOptionLabel: { type: String, trim: true, default: '' },
    isInternalChoice: { type: Boolean, default: false },
    sourceType: {
      type: String,
      enum: ['AI_GENERATED', 'QUESTION_BANK', 'FACULTY_EDITED'],
      default: 'AI_GENERATED'
    },
    sourceBankQuestionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Question', default: null },
    citations: { type: [paperCitationSchema], default: [] },
    duplicateWarning: { type: Boolean, default: false },
    duplicateSimilarity: { type: Number, default: 0 }
  },
  { _id: true }
);

const questionPaperSchema = new mongoose.Schema(
  {
    institutionId: { type: String, default: 'default-institution', index: true },
    departmentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', default: null, index: true },
    courseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Course', default: null, index: true },
    subjectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Subject', required: true, index: true },
    subjectCode: { type: String, trim: true, default: '' },
    semester: { type: Number, default: 1 },
    academicYear: { type: String, trim: true, default: '2025-2026' },
    examDate: { type: String, trim: true, default: '' },
    templateId: { type: mongoose.Schema.Types.ObjectId, ref: 'QuestionPaperTemplate', default: null },
    templateSnapshot: { type: mongoose.Schema.Types.Mixed, default: null },
    paperSetId: { type: String, trim: true, default: '', index: true },
    paperSetCount: { type: Number, default: 1, min: 1, max: 4 },
    variantCode: { type: String, enum: ['', 'A', 'B', 'C', 'D'], default: '' },
    variantFocus: {
      type: String,
      enum: ['', 'BALANCED', 'CONCEPTUAL', 'APPLICATION', 'ANALYTICAL'],
      default: ''
    },
    templateVersion: { type: String, default: 'NSAFEE_UNIVERSITY_FIXED_V1' },
    title: { type: String, required: true, trim: true, maxlength: 220 },
    examType: {
      type: String,
      enum: [
        'INTERNAL_ASSESSMENT',
        'SEE',
        'MODEL_EXAM',
        'MIDTERM',
        'FINAL',
        'QUIZ',
        'ASSIGNMENT',
        'PRACTICE'
      ],
      default: 'MIDTERM'
    },
    durationMinutes: { type: Number, default: 90, min: 10, max: 360 },
    totalMarks: { type: Number, required: true, min: 1 },
    unitTitle: { type: String, trim: true, default: '' },
    selectedModules: { type: [String], default: [] },
    topics: { type: [String], default: [] },
    allowOutsideSyllabus: { type: Boolean, default: false },
    useQuestionBank: { type: Boolean, default: true },
    instructions: {
      type: String,
      default: 'Answer all sections carefully. Allocate time proportionally to the marks indicated.'
    },
    blueprint: { type: mongoose.Schema.Types.Mixed, default: {} },
    questions: { type: [paperQuestionSchema], default: [] },
    sources: { type: [paperCitationSchema], default: [] },
    validationReport: {
      computedTotalMarks: { type: Number, default: 0 },
      targetTotalMarks: { type: Number, default: 0 },
      marksMatch: { type: Boolean, default: true },
      duplicateCount: { type: Number, default: 0 },
      crossVariantDuplicateCount: { type: Number, default: 0 },
      internalChoiceValid: { type: Boolean, default: true },
      templateFieldsValid: { type: Boolean, default: true },
      typeCountValidation: { type: mongoose.Schema.Types.Mixed, default: [] },
      bankReusedCount: { type: Number, default: 0 },
      aiGeneratedCount: { type: Number, default: 0 },
      syllabusCoveragePercent: { type: Number, default: 100 },
      coveredModules: { type: [String], default: [] },
      missingModules: { type: [String], default: [] },
      sectionValidation: { type: mongoose.Schema.Types.Mixed, default: [] },
      ragGrounded: { type: Boolean, default: false },
      warnings: { type: [String], default: [] }
    },
    status: {
      type: String,
      enum: ['DRAFT', 'UNDER_REVIEW', 'APPROVED', 'ARCHIVED'],
      default: 'DRAFT',
      index: true
    },
    generatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    approvedAt: { type: Date, default: null },
    reviewNotes: { type: String, default: '' },
    linkedQuestionIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Question' }],
    linkedExamId: { type: mongoose.Schema.Types.ObjectId, ref: 'Examination', default: null },
    model: { type: String, default: '' },
    searchMode: { type: String, default: '' },
    groundingScore: { type: Number, default: 0 }
  },
  { timestamps: true }
);

questionPaperSchema.index({ subjectId: 1, status: 1, createdAt: -1 });
questionPaperSchema.index({ paperSetId: 1, variantCode: 1 });

export default mongoose.models.QuestionPaper || mongoose.model('QuestionPaper', questionPaperSchema);
