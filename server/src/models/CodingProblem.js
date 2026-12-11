import mongoose from 'mongoose';

const testCaseSchema = new mongoose.Schema(
  {
    input: { type: String, required: true },
    expectedOutput: { type: String, required: true },
    explanation: { type: String, default: '' },
    isHidden: { type: Boolean, default: false },
    weight: { type: Number, default: 1, min: 0.5, max: 100 }
  },
  { _id: false }
);

const codingProblemSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    subjectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Subject', required: true, index: true },
    unitTitle: { type: String, default: '', trim: true },
    difficulty: { type: String, enum: ['EASY', 'MEDIUM', 'HARD'], default: 'MEDIUM', index: true },
    bloomLevel: {
      type: String,
      enum: ['REMEMBER', 'UNDERSTAND', 'APPLY', 'ANALYZE', 'EVALUATE', 'CREATE'],
      default: 'APPLY'
    },
    tags: { type: [String], default: [] },
    description: { type: String, required: true },
    inputFormat: { type: String, default: '' },
    outputFormat: { type: String, default: '' },
    constraints: { type: [String], default: [] },
    expectedComplexity: { type: String, default: '' },
    editorial: { type: String, default: '' },
    starterCode: {
      javascript: { type: String, default: '' },
      python: { type: String, default: '' },
      c: { type: String, default: '' },
      cpp: { type: String, default: '' },
      java: { type: String, default: '' }
    },
    testCases: { type: [testCaseSchema], default: [] },
    timeLimitMs: { type: Number, default: 1500, min: 250, max: 5000 },
    memoryLimitMb: { type: Number, default: 128, min: 32, max: 256 },
    points: { type: Number, default: 20, min: 5, max: 200 },
    status: { type: String, enum: ['DRAFT', 'PUBLISHED', 'ARCHIVED'], default: 'PUBLISHED', index: true },
    isPublished: { type: Boolean, default: true, index: true },
    isDailyChallenge: { type: Boolean, default: false },
    bookmarks: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    version: { type: Number, default: 1 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
  },
  { timestamps: true }
);

codingProblemSchema.pre('validate', function syncPublishState() {
  if (this.status === 'PUBLISHED') {
    this.isPublished = true;
  } else if (this.status === 'DRAFT' || this.status === 'ARCHIVED') {
    this.isPublished = false;
  } else if (this.isPublished === false) {
    this.status = 'DRAFT';
  }
});

export default mongoose.models.CodingProblem || mongoose.model('CodingProblem', codingProblemSchema);
