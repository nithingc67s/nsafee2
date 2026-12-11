import mongoose from 'mongoose';

const aiUsageSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    userRole: { type: String, default: 'SYSTEM', index: true },
    institutionId: { type: String, default: 'default-institution', index: true },
    feature: {
      type: String,
      required: true,
      index: true
    },
    provider: {
      type: String,
      default: 'gemini',
      index: true
    },
    model: {
      type: String,
      required: true,
      index: true
    },
    inputTokens: { type: Number, default: 0, min: 0 },
    outputTokens: { type: Number, default: 0, min: 0 },
    totalTokens: { type: Number, default: 0, min: 0 },
    tokenCountSource: {
      type: String,
      enum: ['provider', 'estimated', 'cached'],
      default: 'estimated'
    },
    savedInputTokens: { type: Number, default: 0, min: 0 },
    savedOutputTokens: { type: Number, default: 0, min: 0 },
    durationMs: { type: Number, default: 0, min: 0 },
    estimatedCostUsd: { type: Number, default: 0, min: 0 },
    cacheStatus: {
      type: String,
      enum: ['HIT_EXACT', 'HIT_SEMANTIC', 'COALESCED', 'MISS', 'BYPASS'],
      default: 'MISS',
      index: true
    },
    status: {
      type: String,
      enum: ['SUCCESS', 'ERROR', 'RATE_LIMITED', 'FALLBACK'],
      default: 'SUCCESS',
      index: true
    },
    httpStatus: { type: Number, default: 200 },
    errorCode: { type: String, default: '' },
    fallbackUsed: { type: Boolean, default: false, index: true },
    attemptedProviders: { type: [String], default: [] },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} }
  },
  { timestamps: true }
);

aiUsageSchema.index({ createdAt: -1 });
aiUsageSchema.index({ institutionId: 1, createdAt: -1 });
aiUsageSchema.index({ userId: 1, createdAt: -1 });
aiUsageSchema.index({ provider: 1, status: 1, createdAt: -1 });
aiUsageSchema.index({ feature: 1, cacheStatus: 1, createdAt: -1 });

export default mongoose.models.AIUsage || mongoose.model('AIUsage', aiUsageSchema);
