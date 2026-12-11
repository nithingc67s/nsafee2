import mongoose from 'mongoose';

const aiCacheSchema = new mongoose.Schema(
  {
    cacheKey: { type: String, required: true, unique: true, index: true },
    promptHash: { type: String, required: true, index: true },
    normalizedPrompt: { type: String, required: true },
    feature: { type: String, required: true, index: true },
    taskType: { type: String, required: true, index: true },
    provider: { type: String, required: true },
    model: { type: String, required: true },
    promptVersion: { type: String, default: 'v1' },
    language: { type: String, default: 'en' },
    institutionId: { type: String, default: 'default-institution', index: true },
    accessScope: { type: String, default: 'SUBJECT', index: true },
    roleScope: { type: String, default: 'SHARED', index: true },
    subjectId: { type: String, default: '', index: true },
    contextHash: { type: String, default: '', index: true },
    embedding: { type: [Number], default: [] },
    responseMode: { type: String, enum: ['json', 'text'], default: 'json' },
    responsePayload: { type: mongoose.Schema.Types.Mixed, required: true },
    inputTokens: { type: Number, default: 0 },
    outputTokens: { type: Number, default: 0 },
    hitCount: { type: Number, default: 0 },
    lastHitAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true }
  },
  { timestamps: true }
);

aiCacheSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
aiCacheSchema.index({ institutionId: 1, subjectId: 1, feature: 1, accessScope: 1, roleScope: 1 });

export default mongoose.models.AICache || mongoose.model('AICache', aiCacheSchema);
