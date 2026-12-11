import mongoose from 'mongoose';

const enrollmentSchema = new mongoose.Schema(
  {
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    subjectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Subject', required: true, index: true },
    courseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Course', default: null },
    academicYear: { type: String, default: '2026-27', trim: true },
    status: { type: String, enum: ['ACTIVE', 'DROPPED', 'COMPLETED'], default: 'ACTIVE' }
  },
  { timestamps: true }
);

enrollmentSchema.index({ studentId: 1, subjectId: 1 }, { unique: true });

export default mongoose.models.Enrollment || mongoose.model('Enrollment', enrollmentSchema);
