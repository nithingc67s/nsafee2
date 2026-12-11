import mongoose from 'mongoose';
import { AI_DEFAULTS } from '../config/aiConfig.js';

const systemSettingsSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, default: 'default' },
    institutionName: { type: String, default: 'NSAFEE University Examination Board' },
    tagline: { type: String, default: 'Proctor. Assess. Manage.' },
    defaultRiskThreshold: { type: Number, default: 50, min: 10, max: 100 },
    defaultWarningThreshold: { type: Number, default: 3, min: 1, max: 50 },
    autoTerminateOnFocusLossDefault: { type: Boolean, default: false },
    requireHumanReviewBeforeAction: { type: Boolean, default: true },
    cameraRequiredDefault: { type: Boolean, default: true },
    defaultMaterialPreset: {
      type: String,
      enum: ['STRICT_CLOSED_BOOK', 'CALCULATOR_ALLOWED', 'OPEN_BOOK', 'PROGRAMMING_LAB', 'CUSTOM'],
      default: 'STRICT_CLOSED_BOOK'
    },
    defaultPermittedObjects: { type: [String], default: [] },
    defaultProhibitedObjects: {
      type: [String],
      default: ['mobile_phone', 'tablet', 'laptop', 'smartwatch']
    },
    defaultCooldownMs: { type: Number, default: 12000, min: 2000, max: 120000 },
    defaultMinPersistenceSec: { type: Number, default: 5, min: 1, max: 60 },
    evidenceRetentionDays: { type: Number, default: 30, min: 1, max: 365 },
    defaultRiskThresholds: {
      medium: { type: Number, default: 25, min: 5, max: 90 },
      high: { type: Number, default: 50, min: 10, max: 95 },
      critical: { type: Number, default: 75, min: 20, max: 100 }
    },
    aiEnabled: { type: Boolean, default: true },
    aiProvider: { type: String, default: AI_DEFAULTS.provider },
    textModel: { type: String, default: AI_DEFAULTS.textModel },
    embeddingModel: { type: String, default: AI_DEFAULTS.embeddingModel },
    transcribeModel: { type: String, default: AI_DEFAULTS.transcribeModel },
    vectorIndexName: { type: String, default: AI_DEFAULTS.vectorIndexName },
    ragTopK: { type: Number, default: AI_DEFAULTS.ragTopK, min: 1, max: 20 },
    ragMinScore: { type: Number, default: AI_DEFAULTS.ragMinScore, min: 0, max: 1 },
    ragChunkSize: { type: Number, default: AI_DEFAULTS.ragChunkSize, min: 200, max: 2000 },
    ragChunkOverlap: { type: Number, default: AI_DEFAULTS.ragChunkOverlap, min: 20, max: 500 },
    liveVideoEnabled: { type: Boolean, default: true },
    retainRawVideo: { type: Boolean, default: false },
    maxGridSubscriptions: { type: Number, default: 20, min: 4, max: 50 },
    videoTransportMode: { type: String, enum: ['auto', 'webrtc', 'livekit'], default: 'auto' },
    liveVivaEnabled: { type: Boolean, default: true },
    aiLedVivaEnabled: { type: Boolean, default: false },
    vivaRecordingAuthorized: { type: Boolean, default: false },
    vivaRecordingRetentionDays: { type: Number, default: 30, min: 1, max: 365 },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
  },
  { timestamps: true }
);

export default mongoose.models.SystemSettings || mongoose.model('SystemSettings', systemSettingsSchema);
