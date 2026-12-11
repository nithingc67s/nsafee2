import mongoose from 'mongoose';

const resourceChunkSchema = new mongoose.Schema(
  {
    resourceId: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicResource', required: true, index: true },
    documentId: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicResource', default: null, index: true },
    institutionId: { type: String, default: 'default-institution', index: true },
    departmentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', default: null, index: true },
    courseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Course', default: null, index: true },
    subjectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Subject', required: true, index: true },
    semester: { type: Number, default: 1, index: true },
    accessScope: { type: String, default: 'SUBJECT', index: true },
    documentType: { type: String, default: 'LECTURE_NOTES' },
    documentTitle: { type: String, default: '' },
    originalFilename: { type: String, default: '' },
    unitTitle: { type: String, default: '' },
    topic: { type: String, default: '' },
    sectionTitle: { type: String, default: '' },
    pageNumber: { type: Number, default: 1 },
    version: { type: Number, default: 1 },
    chunkIndex: { type: Number, required: true },
    text: { type: String, required: true },
    embedding: { type: [Number], default: [] },
    tokenCount: { type: Number, default: 0 },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} }
  },
  { timestamps: true }
);

resourceChunkSchema.index({ resourceId: 1, chunkIndex: 1 }, { unique: true });
resourceChunkSchema.index({ subjectId: 1, accessScope: 1, version: 1 });
resourceChunkSchema.index({ departmentId: 1, courseId: 1, subjectId: 1, semester: 1 });

export default mongoose.models.ResourceChunk || mongoose.model('ResourceChunk', resourceChunkSchema);
