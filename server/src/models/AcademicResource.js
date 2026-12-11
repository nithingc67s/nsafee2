import mongoose from 'mongoose';

export const DOCUMENT_TYPES = [
  'SYLLABUS',
  'LECTURE_NOTES',
  'TEXTBOOK',
  'QUESTION_BANK',
  'LAB_MANUAL',
  'SLIDES',
  'REFERENCE'
];

export const ACCESS_SCOPES = [
  'INSTITUTION',
  'DEPARTMENT',
  'COURSE',
  'SUBJECT',
  'FACULTY_ONLY'
];

export const INDEXING_STATUSES = ['PENDING', 'PROCESSING', 'INDEXED', 'READY', 'FAILED'];

const academicResourceSchema = new mongoose.Schema(
  {
    institutionId: { type: String, default: 'default-institution', index: true },
    departmentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', default: null, index: true },
    courseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Course', default: null, index: true },
    subjectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Subject', required: true, index: true },
    semester: { type: Number, default: 1, index: true },
    academicYear: { type: String, trim: true, default: '' },
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    title: { type: String, required: true, trim: true, maxlength: 240 },
    originalFilename: { type: String, required: true, trim: true },
    mimeType: { type: String, required: true },
    sizeBytes: { type: Number, required: true },
    storagePath: { type: String, default: '' },
    fileHash: { type: String, default: '', index: true },
    documentType: { type: String, enum: DOCUMENT_TYPES, default: 'LECTURE_NOTES', index: true },
    accessScope: { type: String, enum: ACCESS_SCOPES, default: 'SUBJECT', index: true },
    unitTitle: { type: String, trim: true, default: '' },
    topic: { type: String, trim: true, default: '' },
    tags: { type: [String], default: [] },
    pageCount: { type: Number, default: 0 },
    extractedCharCount: { type: Number, default: 0 },
    chunkCount: { type: Number, default: 0 },
    version: { type: Number, default: 1, min: 1 },
    status: { type: String, enum: INDEXING_STATUSES, default: 'READY', index: true },
    indexingStatus: { type: String, enum: INDEXING_STATUSES, default: 'READY', index: true },
    indexingError: { type: String, default: '' },
    embeddingModel: { type: String, default: '' },
    embeddingDimensions: { type: Number, default: 0 },
    ocrApplied: { type: Boolean, default: false },
    lastIndexedAt: { type: Date, default: null }
  },
  { timestamps: true }
);

academicResourceSchema.index({ subjectId: 1, fileHash: 1 });
academicResourceSchema.index({ departmentId: 1, courseId: 1, subjectId: 1, accessScope: 1 });

export default mongoose.models.AcademicResource || mongoose.model('AcademicResource', academicResourceSchema);
