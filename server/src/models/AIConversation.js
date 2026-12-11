import mongoose from 'mongoose';

const citationSchema = new mongoose.Schema(
  {
    index: { type: Number, default: 0 },
    sourceTag: { type: String, default: '' },
    documentId: { type: String, default: '' },
    resourceTitle: { type: String, default: '' },
    originalFilename: { type: String, default: '' },
    documentType: { type: String, default: '' },
    pageNumber: { type: Number, default: 1 },
    sectionTitle: { type: String, default: '' },
    unitTitle: { type: String, default: '' },
    chunkIndex: { type: Number, default: 0 },
    score: { type: Number, default: 0 },
    excerpt: { type: String, default: '' }
  },
  { _id: false }
);

const messageSchema = new mongoose.Schema(
  {
    role: { type: String, enum: ['user', 'assistant'], required: true },
    content: { type: String, required: true },
    mode: { type: String, default: 'ASK_SYLLABUS' },
    practiceMcqs: { type: mongoose.Schema.Types.Mixed, default: [] },
    citations: { type: [citationSchema], default: [] },
    insufficientContext: { type: Boolean, default: false },
    followUpSuggestions: { type: [String], default: [] },
    model: { type: String, default: '' },
    searchMode: { type: String, default: '' },
    groundingScore: { type: Number, default: null },
    retrievalLatencyMs: { type: Number, default: 0 },
    feedback: {
      rating: { type: String, enum: ['HELPFUL', 'NOT_HELPFUL', null], default: null },
      comment: { type: String, maxlength: 400, default: '' },
      submittedAt: { type: Date, default: null }
    },
    createdAt: { type: Date, default: Date.now }
  },
  { _id: true }
);

const aiConversationSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    userRole: { type: String, enum: ['ADMIN', 'FACULTY', 'STUDENT'], required: true },
    subjectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Subject', required: true, index: true },
    title: { type: String, trim: true, maxlength: 180, default: 'Study Session' },
    messages: { type: [messageSchema], default: [] },
    lastActivityAt: { type: Date, default: Date.now, index: true }
  },
  { timestamps: true }
);

aiConversationSchema.index({ userId: 1, subjectId: 1, lastActivityAt: -1 });

export default mongoose.models.AIConversation || mongoose.model('AIConversation', aiConversationSchema);
