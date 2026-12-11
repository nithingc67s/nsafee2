import mongoose from 'mongoose';

export const PROCTORING_EVENT_TYPES = [
  // Technical / Camera & Environment Integrity warnings (never auto-increment security violation count)
  'LOW_LIGHT',
  'POOR_LIGHTING',
  'EXCESSIVE_DARKNESS',
  'EXCESSIVE_BRIGHTNESS',
  'CAMERA_DISCONNECTED',
  'CAMERA_OBSTRUCTED',
  'BACKGROUND_VISIBILITY_LOW',
  'IMAGE_QUALITY_LOW',
  'FROZEN_FRAME',
  'FACE_NOT_VISIBLE',
  'FACE_ABSENT',
  'FACE_PARTIALLY_VISIBLE',
  'FACE_TOO_CLOSE',
  'FACE_TOO_FAR',
  'NO_FACE',
  'CAMERA_PERMISSION_DENIED',
  'CAMERA_PERMISSION_REVOKED',
  'POOR_CAMERA_QUALITY',
  'CAMERA_QUALITY_LOW',
  'LOW_CAMERA_QUALITY',
  'AI_ANALYSIS_UNAVAILABLE',
  'AUDIO_ANALYSIS_UNAVAILABLE',
  'MODEL_INITIALIZATION_FAILED',
  'DETECTION_SERVICE_TIMEOUT',
  'NETWORK_INTERRUPTION',

  // Behavioral & multi-signal indicators (evaluated using persistence, duration, repetition, and confidence)
  'LOOKING_AWAY',
  'PROLONGED_LOOKING_AWAY',
  'GAZE_DEVIATION',
  'HEAD_MOVEMENT',
  'HEAD_ROTATION',
  'HEAD_ORIENTATION_DEVIATION',
  'ATTENTION_ANOMALY',
  'MOUTH_OPEN_DETECTED',
  'SUSTAINED_SPEAKING_INDICATOR',
  'PROLONGED_EYE_CLOSURE',
  'BLINK_RATE_ANOMALY',
  'FACE_OUT_OF_FRAME',
  'STUDENT_LEFT_FRAME',
  'REPEATED_MOTION',
  'SUSTAINED_MOTION',
  'POSTURE_SHIFT',
  'HAND_ACTIVITY_INDICATOR',
  'OBJECT_DETECTED',
  'AUDIO_ANOMALY',
  'SUSTAINED_SPEECH_INDICATOR',
  'MULTIPLE_VOICES_INDICATOR',
  'PERSON_ENTERED_FRAME',
  'ADDITIONAL_PERSON_ENTERED_FRAME',
  'WINDOW_BLUR',
  'BROWSER_FOCUS_LOST',
  'RIGHT_CLICK',
  'PROCTOR_WARNING',

  // Security violations (governed by exam policy & high confidence)
  'MOBILE_PHONE_DETECTED',
  'TAB_SWITCH',
  'FULLSCREEN_EXIT',
  'COPY_ATTEMPT',
  'PASTE_ATTEMPT',
  'CUT_ATTEMPT',
  'PRINT_ATTEMPT',
  'UNAUTHORIZED_WINDOW_ACCESS',
  'MULTIPLE_PERSONS_CONFIRMED',
  'MULTIPLE_FACES_DETECTED',
  'MULTIPLE_FACES',
  'SEB_VIOLATION',
  'SECURE_BROWSER_EVENT',
  'DEVTOOLS_OPEN'
];

export const PROCTORING_EVENT_CATEGORIES = [
  'TECHNICAL_WARNING',
  'BEHAVIORAL_WARNING',
  'SECURITY_VIOLATION'
];

export const PROCTORING_SIGNAL_GROUPS = [
  'IDENTITY_PRESENCE',
  'FACE_VISIBILITY',
  'MULTIPLE_PERSON',
  'HEAD_ORIENTATION',
  'ATTENTION_GAZE',
  'MOTION_PATTERN',
  'BODY_HAND_POSE',
  'OBJECT_DETECTION',
  'CAMERA_INTEGRITY',
  'AUDIO_INDICATOR',
  'BROWSER_INTEGRITY',
  'SECURE_BROWSER',
  'NETWORK_CONDITION'
];

export const EVENT_REVIEW_STATUSES = [
  'PENDING',
  'REVIEWED',
  'DISMISSED_FALSE_POSITIVE',
  'ESCALATED'
];

const proctoringEventSchema = new mongoose.Schema(
  {
    sessionId: { type: mongoose.Schema.Types.ObjectId, ref: 'ProctoringSession', required: true, index: true },
    attemptId: { type: mongoose.Schema.Types.ObjectId, ref: 'ExamAttempt', required: true, index: true },
    examId: { type: mongoose.Schema.Types.ObjectId, ref: 'Examination', required: true, index: true },
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    eventType: { type: String, enum: PROCTORING_EVENT_TYPES, required: true, index: true },
    category: {
      type: String,
      enum: PROCTORING_EVENT_CATEGORIES,
      default: 'BEHAVIORAL_WARNING',
      index: true
    },
    signalGroup: {
      type: String,
      enum: PROCTORING_SIGNAL_GROUPS,
      default: 'BROWSER_INTEGRITY',
      index: true
    },
    severity: { type: String, enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'], default: 'MEDIUM' },
    confidence: { type: Number, default: 1, min: 0, max: 1 },
    confidenceTier: { type: String, enum: ['LOW', 'MEDIUM', 'HIGH'], default: 'HIGH' },
    uncertainDetection: { type: Boolean, default: false },
    actionTaken: {
      type: String,
      enum: ['SILENT_LOG', 'ADVISORY_WARNING', 'VIOLATION_RECORDED'],
      default: 'ADVISORY_WARNING'
    },
    durationSeconds: { type: Number, default: 0, min: 0 },
    occurrenceCount: { type: Number, default: 1, min: 1 },
    detectionSource: { type: String, default: 'browser-monitor' },
    modelName: { type: String, default: '' },
    modelVersion: { type: String, default: '' },
    evidenceRef: { type: String, default: '' },
    explanation: { type: String, default: '' },
    policyVersion: { type: String, default: 'v3.0' },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
    weightApplied: { type: Number, default: 0 },
    reviewStatus: {
      type: String,
      enum: EVENT_REVIEW_STATUSES,
      default: 'PENDING',
      index: true
    },
    reviewNotes: { type: String, default: '' },
    reviewDecision: { type: String, default: '' },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null },
    acknowledgedByStudent: { type: Boolean, default: false },
    acknowledgedAt: { type: Date, default: null },
    occurredAt: { type: Date, default: Date.now, index: true }
  },
  { timestamps: true }
);

export default mongoose.models.ProctoringEvent || mongoose.model('ProctoringEvent', proctoringEventSchema);
