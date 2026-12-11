import mongoose from 'mongoose';

const examAssignmentSchema = new mongoose.Schema(
  {
    examId: { type: mongoose.Schema.Types.ObjectId, ref: 'Examination', required: true, index: true },
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    assignedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    status: { type: String, enum: ['ASSIGNED', 'EXEMPTED'], default: 'ASSIGNED' }
  },
  { timestamps: true }
);

examAssignmentSchema.index({ examId: 1, studentId: 1 }, { unique: true });

export default mongoose.models.ExamAssignment || mongoose.model('ExamAssignment', examAssignmentSchema);
