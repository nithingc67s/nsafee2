import mongoose from 'mongoose';

const componentBreakdownSchema = new mongoose.Schema(
  {
    writtenMarks: { type: Number, default: 0 },
    writtenMaxMarks: { type: Number, default: 0 },
    objectiveMarks: { type: Number, default: 0 },
    objectiveMaxMarks: { type: Number, default: 0 },
    codingMarks: { type: Number, default: 0 },
    codingMaxMarks: { type: Number, default: 0 },
    vivaMarks: { type: Number, default: 0 },
    vivaMaxMarks: { type: Number, default: 0 }
  },
  { _id: false }
);

const resultSchema = new mongoose.Schema(
  {
    resultType: {
      type: String,
      enum: ['EXAM', 'VIVA', 'COMBINED'],
      default: 'EXAM',
      index: true
    },
    examId: { type: mongoose.Schema.Types.ObjectId, ref: 'Examination', default: null, index: true },
    subjectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Subject', default: null, index: true },
    vivaSessionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Viva', default: null, index: true },
    vivaTitle: { type: String, default: '' },
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    attemptId: { type: mongoose.Schema.Types.ObjectId, ref: 'ExamAttempt', default: null },
    evaluationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Evaluation', default: null },
    componentBreakdown: { type: componentBreakdownSchema, default: () => ({}) },
    marksObtained: { type: Number, required: true, default: 0 },
    totalMarks: { type: Number, required: true, default: 0 },
    percentage: { type: Number, required: true, default: 0 },
    grade: { type: String, default: 'N/A' },
    passed: { type: Boolean, default: false },
    aiFeedback: { type: String, default: '' },
    facultyRemarks: { type: String, default: '' },
    integrityStatus: {
      type: String,
      enum: ['CLEAR', 'CLEARED', 'UNDER_REVIEW', 'FLAGGED', 'INVALIDATED'],
      default: 'CLEAR'
    },
    isPublished: { type: Boolean, default: false, index: true },
    publishedAt: { type: Date, default: null },
    publishedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
  },
  { timestamps: true }
);

resultSchema.index(
  { examId: 1, studentId: 1 },
  { unique: true, partialFilterExpression: { examId: { $type: 'objectId' } } }
);
resultSchema.index(
  { vivaSessionId: 1, studentId: 1 },
  { unique: true, partialFilterExpression: { vivaSessionId: { $type: 'objectId' } } }
);

export default mongoose.models.Result || mongoose.model('Result', resultSchema);

