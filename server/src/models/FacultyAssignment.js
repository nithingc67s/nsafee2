import mongoose from 'mongoose';

const facultyAssignmentSchema = new mongoose.Schema(
  {
    facultyId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    subjectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Subject', required: true, index: true },
    academicYear: { type: String, default: '2026-27', trim: true },
    section: { type: String, default: 'A', trim: true },
    assignedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    isActive: { type: Boolean, default: true }
  },
  { timestamps: true }
);

facultyAssignmentSchema.index({ facultyId: 1, subjectId: 1 }, { unique: true });

export default mongoose.models.FacultyAssignment || mongoose.model('FacultyAssignment', facultyAssignmentSchema);
