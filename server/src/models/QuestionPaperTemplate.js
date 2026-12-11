import mongoose from 'mongoose';
import { QUESTION_TYPES } from './Question.js';

export const DEFAULT_TEMPLATE_QUESTION_TYPES = [
  'MCQ',
  'SHORT_ANSWER',
  'SHORT_ESSAY',
  'LONG_ANSWER',
  'DESCRIPTIVE',
  'NUMERICAL',
  'CASE_STUDY',
  'CODING',
  'MULTI_SELECT',
  'TRUE_FALSE',
  'CUSTOM'
];

const templateSectionRuleSchema = new mongoose.Schema(
  {
    key: { type: String, trim: true, default: '' },
    label: { type: String, trim: true, required: true },
    sectionInstructions: { type: String, trim: true, default: '' },
    allowedTypes: { type: [String], default: [] }
  },
  { _id: false }
);

const questionPaperTemplateSchema = new mongoose.Schema(
  {
    institutionId: { type: String, default: 'default-institution', index: true },
    code: { type: String, required: true, trim: true, uppercase: true, unique: true },
    name: { type: String, required: true, trim: true, maxlength: 160 },
    description: { type: String, trim: true, default: '', maxlength: 500 },
    institutionName: { type: String, required: true, trim: true, maxlength: 200 },
    institutionLogoUrl: { type: String, trim: true, default: '' },
    departmentName: { type: String, trim: true, default: '', maxlength: 180 },
    headerSubtitle: { type: String, trim: true, default: '', maxlength: 220 },
    defaultAcademicYear: { type: String, trim: true, default: '2025-2026', maxlength: 40 },
    defaultExamTitle: { type: String, trim: true, default: 'University Examination', maxlength: 180 },
    defaultInstructions: {
      type: String,
      trim: true,
      default:
        '1. Answer all sections carefully.\n2. Figures to the right indicate full marks.\n3. Where internal choice (OR) is provided, answer any ONE alternative from the pair.'
    },
    footerText: {
      type: String,
      trim: true,
      default: 'Confidential — Institutional Examination Cell'
    },
    showPageNumbers: { type: Boolean, default: true },
    showBloomTags: { type: Boolean, default: true },
    showModuleTags: { type: Boolean, default: true },
    numberingStyle: {
      type: String,
      enum: ['Q1', 'NUMERIC', 'ALPHA_SUB'],
      default: 'Q1'
    },
    internalChoiceLabel: { type: String, trim: true, default: 'OR', maxlength: 20 },
    supportedQuestionTypes: {
      type: [String],
      default: () => [...QUESTION_TYPES]
    },
    customQuestionTypes: {
      type: [String],
      default: []
    },
    sectionLayout: {
      type: [templateSectionRuleSchema],
      default: []
    },
    sourceFile: {
      originalFilename: { type: String, default: '' },
      mimeType: { type: String, default: '' },
      extractedPreview: { type: String, default: '' }
    },
    isDefault: { type: Boolean, default: false, index: true },
    isActive: { type: Boolean, default: true, index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
  },
  { timestamps: true }
);

questionPaperTemplateSchema.index({ institutionId: 1, isActive: 1, isDefault: -1 });

export default mongoose.models.QuestionPaperTemplate ||
  mongoose.model('QuestionPaperTemplate', questionPaperTemplateSchema);
