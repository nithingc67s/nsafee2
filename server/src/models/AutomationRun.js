import mongoose from 'mongoose';

const automationRunSchema = new mongoose.Schema(
  {
    ruleId: { type: mongoose.Schema.Types.ObjectId, ref: 'AutomationRule', required: true, index: true },
    ruleName: { type: String, required: true, trim: true },
    triggerType: { type: String, required: true, index: true },
    triggeredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    status: { type: String, enum: ['SUCCESS', 'FAILED', 'RETRIED'], required: true, index: true },
    affectedCount: { type: Number, default: 0 },
    summary: { type: String, maxlength: 600, default: '' },
    errorMessage: { type: String, maxlength: 600, default: '' },
    retryOfRunId: { type: mongoose.Schema.Types.ObjectId, ref: 'AutomationRun', default: null },
    durationMs: { type: Number, default: 0 }
  },
  { timestamps: true }
);

export default mongoose.models.AutomationRun || mongoose.model('AutomationRun', automationRunSchema);
