import mongoose from 'mongoose';

const automationRuleSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 140 },
    description: { type: String, trim: true, maxlength: 500, default: '' },
    triggerType: {
      type: String,
      enum: [
        'EXAM_REMINDER',
        'RESULT_PUBLISHED_ALERT',
        'HIGH_RISK_PROCTORING_ALERT',
        'SUBMISSION_CONFIRMATION',
        'INSTITUTIONAL_DIGEST'
      ],
      required: true,
      index: true
    },
    isActive: { type: Boolean, default: true, index: true },
    targetRole: {
      type: String,
      enum: ['ALL', 'STUDENT', 'FACULTY', 'ADMIN'],
      default: 'STUDENT'
    },
    config: {
      riskThreshold: { type: Number, min: 10, max: 100, default: 50 },
      messageTemplate: { type: String, maxlength: 500, default: '' }
    },
    lastRunAt: { type: Date, default: null },
    lastRunStatus: { type: String, enum: ['NEVER', 'SUCCESS', 'FAILED'], default: 'NEVER' },
    runCount: { type: Number, default: 0 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
  },
  { timestamps: true }
);

export default mongoose.models.AutomationRule || mongoose.model('AutomationRule', automationRuleSchema);
