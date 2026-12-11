import mongoose from 'mongoose';

const warningSchema = new mongoose.Schema(
  {
    message: { type: String, required: true },
    issuedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    issuedAt: { type: Date, default: Date.now }
  },
  { _id: false }
);

const facultyNoteSchema = new mongoose.Schema(
  {
    note: { type: String, required: true, trim: true, maxlength: 1000 },
    category: {
      type: String,
      enum: ['OBSERVATION', 'TECHNICAL_ISSUE', 'WARNING_FOLLOWUP', 'REVIEW_FLAG'],
      default: 'OBSERVATION'
    },
    authorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    authorName: { type: String, default: '' },
    authorRole: { type: String, default: 'FACULTY' },
    createdAt: { type: Date, default: Date.now }
  },
  { _id: true }
);

const riskBreakdownItemSchema = new mongoose.Schema(
  {
    eventType: { type: String, required: true },
    category: { type: String, default: 'BEHAVIORAL_WARNING' },
    signalGroup: { type: String, default: 'BROWSER_INTEGRITY' },
    count: { type: Number, required: true },
    points: { type: Number, required: true },
    severity: { type: String, default: 'MEDIUM' },
    explanation: { type: String, default: '' }
  },
  { _id: false }
);

const signalGroupScoreSchema = new mongoose.Schema(
  {
    signalGroup: { type: String, required: true },
    label: { type: String, default: '' },
    eventCount: { type: Number, default: 0 },
    points: { type: Number, default: 0 },
    maxSeverity: { type: String, default: 'LOW' }
  },
  { _id: false }
);

const liveIndicatorsSchema = new mongoose.Schema(
  {
    facePresence: { type: String, default: 'UNKNOWN' }, // PRESENT | ABSENT | PARTIAL | OUT_OF_FRAME | UNKNOWN
    faceCount: { type: Number, default: 0 },
    additionalFacesCount: { type: Number, default: 0 },
    multiplePersonActive: { type: Boolean, default: false },
    headPoseStatus: { type: String, default: 'CENTERED' }, // CENTERED | DEVIATED | UNAVAILABLE
    headDirection: { type: String, default: 'CENTER' }, // CENTER | LEFT | RIGHT | UP | DOWN | TILT_LEFT | TILT_RIGHT
    headYaw: { type: Number, default: 0 },
    headPitch: { type: Number, default: 0 },
    headRoll: { type: Number, default: 0 },
    attentionStatus: { type: String, default: 'ALIGNED' }, // ALIGNED | DEVIATED | UNAVAILABLE
    gazeDirection: { type: String, default: 'CENTER' },
    mouthStatus: { type: String, default: 'CLOSED' }, // CLOSED | OPEN | SPEAKING | UNAVAILABLE
    mar: { type: Number, default: 0 },
    ear: { type: Number, default: 0.3 },
    blinkRate: { type: Number, default: 0 },
    motionStatus: { type: String, default: 'CALM' }, // CALM | ELEVATED | SUSTAINED
    motionScore: { type: Number, default: 0 },
    objectDetectedLabel: { type: String, default: 'NONE' },
    cameraQualityStatus: { type: String, default: 'GOOD' }, // GOOD | LOW_LIGHT | OBSTRUCTED | FROZEN | POOR | OFFLINE
    backgroundVisibilityStatus: { type: String, default: 'CLEAR' }, // CLEAR | BLURRED_OR_LOW | POOR_LIGHTING | LOW_IMAGE_QUALITY | OBSTRUCTED
    cameraQualityScore: { type: Number, default: 1 },
    browserStatus: { type: String, default: 'FOCUSED' }, // FOCUSED | BLURRED | TAB_AWAY | FULLSCREEN_EXITED
    networkStatus: { type: String, default: 'ONLINE' }, // ONLINE | INTERRUPTED
    audioStatus: { type: String, default: 'DISABLED' }, // DISABLED | ACTIVE_QUIET | VOICE | ANOMALY | AUDIO_MONITORING_ACTIVE | AUDIO_ANALYSIS_UNAVAILABLE | MICROPHONE_MUTED | MICROPHONE_DENIED | MICROPHONE_UNAVAILABLE
    microphoneStatus: { type: String, default: 'DISABLED' },
    audioLevel: { type: Number, default: 0 },
    visionEngine: { type: String, default: 'BROWSER_LANDMARKER_PIPELINE' },
    activeModels: { type: [String], default: [] },
    avgInferenceMs: { type: Number, default: 0 },
    lastEventType: { type: String, default: '' },
    lastEventAt: { type: Date, default: null }
  },
  { _id: false }
);

const proctoringSessionSchema = new mongoose.Schema(
  {
    attemptId: { type: mongoose.Schema.Types.ObjectId, ref: 'ExamAttempt', required: true, unique: true },
    examId: { type: mongoose.Schema.Types.ObjectId, ref: 'Examination', required: true, index: true },
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    status: { type: String, enum: ['ACTIVE', 'ENDED', 'TERMINATED'], default: 'ACTIVE', index: true },
    startedAt: { type: Date, default: Date.now },
    endedAt: { type: Date, default: null },
    lastHeartbeatAt: { type: Date, default: Date.now },
    cameraActive: { type: Boolean, default: false },
    safeExamBrowserDetected: { type: Boolean, default: false },
    lockdownLevel: { type: String, enum: ['SEB_KIOSK', 'BROWSER_MONITORED'], default: 'BROWSER_MONITORED' },
    policyVersion: { type: String, default: 'v3.0' },
    riskScore: { type: Number, default: 0, min: 0, max: 100 },
    riskLevel: { type: String, enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'], default: 'LOW' },
    technicalWarningsCount: { type: Number, default: 0, min: 0 },
    behavioralWarningsCount: { type: Number, default: 0, min: 0 },
    securityViolationsCount: { type: Number, default: 0, min: 0 },
    dismissedEventsCount: { type: Number, default: 0, min: 0 },
    uncertainEventsCount: { type: Number, default: 0, min: 0 },
    eventCounts: { type: Map, of: Number, default: {} },
    riskBreakdown: { type: [riskBreakdownItemSchema], default: [] },
    signalGroupScores: { type: [signalGroupScoreSchema], default: [] },
    correlatedSignals: { type: [mongoose.Schema.Types.Mixed], default: [] },
    riskSummaryExplanation: { type: String, default: '' },
    monitoringGapsCount: { type: Number, default: 0, min: 0 },
    liveIndicators: { type: liveIndicatorsSchema, default: () => ({}) },
    privacySnapshot: {
      retainVideo: { type: Boolean, default: false },
      audioConsentAccepted: { type: Boolean, default: false },
      evidenceRetentionDays: { type: Number, default: 30 },
      consentAcceptedAt: { type: Date, default: null }
    },
    requiresHumanReview: { type: Boolean, default: false, index: true },
    proctorWarnings: { type: [warningSchema], default: [] },
    facultyNotes: { type: [facultyNoteSchema], default: [] },
    streamState: {
      published: { type: Boolean, default: false },
      qualityProfile: { type: String, enum: ['OFFLINE', 'LOW', 'HIGH'], default: 'OFFLINE' },
      connectionQuality: {
        type: String,
        enum: ['GOOD', 'FAIR', 'POOR', 'RECONNECTING', 'OFFLINE'],
        default: 'OFFLINE'
      },
      currentTaskIndex: { type: Number, default: 0 },
      currentTaskLabel: { type: String, default: '' },
      updatedAt: { type: Date, default: null }
    }
  },
  { timestamps: true }
);

export default mongoose.models.ProctoringSession || mongoose.model('ProctoringSession', proctoringSessionSchema);
