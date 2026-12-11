import mongoose from 'mongoose';

const aiInteractionSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    userRole: { type: String, default: 'SYSTEM' },
    feature: {
      type: String,
      enum: [
        'QUESTION_GENERATION',
        'QUESTION_PAPER_GENERATION',
        'DESCRIPTIVE_EVALUATION',
        'VIVA_QUESTION',
        'VIVA_EVALUATION',
        'VIVA_TRANSCRIPTION',
        'RAG_CHAT',
        'RAG_RETRIEVAL',
        'DOCUMENT_INGESTION',
        'EMBEDDING',
        'CODING_COACH'
      ],
      required: true,
      index: true
    },
    model: { type: String, required: true },
    provider: { type: String, default: 'gemini' },
    latencyMs: { type: Number, default: 0 },
    tokenEstimate: { type: Number, default: 0 },
    retrievedChunkCount: { type: Number, default: 0 },
    groundingScore: { type: Number, default: null },
    status: { type: String, enum: ['SUCCESS', 'ERROR'], default: 'SUCCESS', index: true },
    errorCode: { type: String, default: '' },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} }
  },
  { timestamps: true }
);

export default mongoose.models.AIInteraction || mongoose.model('AIInteraction', aiInteractionSchema);
