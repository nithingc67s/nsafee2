import mongoose from 'mongoose';

const vivaRecordingSchema = new mongoose.Schema(
  {
    sessionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Viva', required: true, index: true },
    recordingId: { type: String, required: true, unique: true, trim: true },
    source: {
      type: String,
      enum: ['LIVEKIT_EGRESS', 'MEDIA_RECORDER'],
      default: 'MEDIA_RECORDER'
    },
    egressId: { type: String, default: '' },
    fileName: { type: String, default: '' },
    storedPath: { type: String, default: '' },
    mimeType: { type: String, default: 'video/webm' },
    sizeBytes: { type: Number, default: 0, min: 0 },
    durationSeconds: { type: Number, default: 0, min: 0 },
    recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    consentedByFaculty: { type: Boolean, default: false },
    consentedByStudent: { type: Boolean, default: false },
    status: {
      type: String,
      enum: ['RECORDING', 'SAVED', 'FAILED', 'DELETED'],
      default: 'SAVED',
      index: true
    },
    retentionDays: { type: Number, default: 30, min: 1 },
    expiresAt: { type: Date, default: null, index: true },
    deletedAt: { type: Date, default: null }
  },
  { timestamps: true }
);

export default mongoose.models.VivaRecording ||
  mongoose.model('VivaRecording', vivaRecordingSchema);
