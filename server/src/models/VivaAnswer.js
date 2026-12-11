import mongoose from 'mongoose';

export const VIVA_ANSWER_MODES = [
  'VOICE_AUTO_TRANSCRIBE',
  'VOICE_AUDIO_RECORDING',
  'LIVE_VOICE',
  'TEXT'
];

export const VIVA_ANSWER_PROCESSING_STATUSES = [
  'UPLOADED',
  'TRANSCRIBING',
  'TRANSCRIBED',
  'EVALUATING',
  'EVALUATED',
  'PENDING_AI_EVALUATION',
  'FAILED'
];

const vivaAnswerSchema = new mongoose.Schema(
  {
    sessionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Viva', required: true, index: true },
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    questionId: { type: String, required: true, trim: true, index: true },
    questionNumber: { type: Number, default: 1, min: 1 },
    answerMode: {
      type: String,
      enum: VIVA_ANSWER_MODES,
      default: 'VOICE_AUDIO_RECORDING'
    },
    audioFilePath: { type: String, default: '' },
    audioMimeType: { type: String, default: '' },
    audioSizeBytes: { type: Number, default: 0, min: 0 },
    audioDurationSeconds: { type: Number, default: 0, min: 0 },
    language: { type: String, default: 'en-IN' },
    originalTranscript: { type: String, default: '' },
    transcribedAnswer: { type: String, default: '' },
    sttProvider: { type: String, default: '' },
    sttModel: { type: String, default: '' },
    processingStatus: {
      type: String,
      enum: VIVA_ANSWER_PROCESSING_STATUSES,
      default: 'UPLOADED',
      index: true
    },
    evaluationStatus: {
      type: String,
      enum: ['PENDING', 'EVALUATING', 'EVALUATED', 'PENDING_AI_EVALUATION', 'FAILED'],
      default: 'PENDING'
    },
    marksAwarded: { type: Number, default: null },
    maxMarks: { type: Number, default: 10 },
    errorMessage: { type: String, default: '' },
    isSubmitted: { type: Boolean, default: false, index: true },
    submittedAt: { type: Date, default: null }
  },
  { timestamps: true }
);

// Prevent duplicate finalized submissions for the exact same (sessionId, studentId, questionId)
vivaAnswerSchema.index(
  { sessionId: 1, studentId: 1, questionId: 1 },
  { unique: true, partialFilterExpression: { isSubmitted: true } }
);

export default mongoose.models.VivaAnswer || mongoose.model('VivaAnswer', vivaAnswerSchema);
