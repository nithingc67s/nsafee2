import mongoose from 'mongoose';

const codingContestSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 160 },
    description: { type: String, default: '', maxlength: 2000 },
    subjectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Subject', required: true, index: true },
    problemIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'CodingProblem' }],
    startTime: { type: Date, required: true },
    endTime: { type: Date, required: true },
    durationMinutes: { type: Number, default: 90, min: 15, max: 360 },
    status: {
      type: String,
      enum: ['DRAFT', 'SCHEDULED', 'ACTIVE', 'ENDED'],
      default: 'ACTIVE',
      index: true
    },
    registeredStudentIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
  },
  { timestamps: true }
);

export default mongoose.models.CodingContest || mongoose.model('CodingContest', codingContestSchema);
