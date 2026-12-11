import mongoose from 'mongoose';

export const EXAM_STATES = [
  'DRAFT',
  'SCHEDULED',
  'PUBLISHED',
  'IN_PROGRESS',
  'COMPLETED',
  'EVALUATION_PENDING',
  'EVALUATED',
  'RESULTS_PUBLISHED',
  'CANCELLED'
];

export const VALID_EXAM_TRANSITIONS = {
  DRAFT: ['SCHEDULED', 'PUBLISHED', 'CANCELLED'],
  SCHEDULED: ['PUBLISHED', 'IN_PROGRESS', 'CANCELLED'],
  PUBLISHED: ['IN_PROGRESS', 'CANCELLED'],
  IN_PROGRESS: ['COMPLETED', 'EVALUATION_PENDING', 'CANCELLED'],
  COMPLETED: ['EVALUATION_PENDING', 'EVALUATED'],
  EVALUATION_PENDING: ['EVALUATED'],
  EVALUATED: ['RESULTS_PUBLISHED'],
  RESULTS_PUBLISHED: [],
  CANCELLED: []
};

const assessmentSectionSchema = new mongoose.Schema(
  {
    sectionId: { type: String, required: true, trim: true },
    title: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
    order: { type: Number, default: 1 }
  },
  { _id: false }
);

const examQuestionRefSchema = new mongoose.Schema(
  {
    questionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Question', required: true },
    sectionId: { type: String, default: 'sec-general' },
    order: { type: Number, default: 1 },
    marksOverride: { type: Number, default: null },
    required: { type: Boolean, default: true }
  },
  { _id: false }
);

const examCodingTaskRefSchema = new mongoose.Schema(
  {
    problemId: { type: mongoose.Schema.Types.ObjectId, ref: 'CodingProblem', required: true },
    sectionId: { type: String, default: 'sec-coding' },
    order: { type: Number, default: 1 },
    marksOverride: { type: Number, default: null },
    submissionLimit: { type: Number, default: 5, min: 1, max: 50 },
    allowedLanguages: {
      type: [String],
      default: ['javascript', 'java', 'python', 'c', 'cpp']
    },
    required: { type: Boolean, default: true }
  },
  { _id: false }
);

const examinationSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
    subjectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Subject', required: true, index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    assessmentType: {
      type: String,
      enum: ['QUIZ', 'CODING', 'HYBRID', 'MIDTERM', 'FINAL', 'LAB'],
      default: 'HYBRID'
    },
    academicYear: { type: String, default: '' },
    semester: { type: String, default: '' },
    batch: { type: String, default: '' },
    section: { type: String, default: '' },
    status: { type: String, enum: EXAM_STATES, default: 'DRAFT', index: true },
    startTime: { type: Date, required: true },
    endTime: { type: Date, required: true },
    durationMinutes: { type: Number, required: true, min: 5, max: 360 },
    totalMarks: { type: Number, default: 0 },
    passingMarks: { type: Number, default: 0 },
    instructions: { type: String, default: 'Read all instructions carefully before beginning the examination.' },
    sections: { type: [assessmentSectionSchema], default: [] },
    questions: { type: [examQuestionRefSchema], default: [] },
    codingTasks: { type: [examCodingTaskRefSchema], default: [] },
    sourceQuestionPaperId: { type: mongoose.Schema.Types.ObjectId, ref: 'QuestionPaper', default: null },
    proctoringConfig: {
      enabled: { type: Boolean, default: true },
      requireCamera: { type: Boolean, default: true },
      requireFullscreen: { type: Boolean, default: true },
      requireSafeExamBrowser: { type: Boolean, default: false },
      sebConfigKeyHash: { type: String, default: '' },
      allowCopyPaste: { type: Boolean, default: false },
      allowRightClick: { type: Boolean, default: false },
      allowPrint: { type: Boolean, default: false },
      maxTabSwitches: { type: Number, default: 5 },
      riskThreshold: { type: Number, default: 50 },
      policyVersion: { type: String, default: 'v3.0' },
      materialPreset: {
        type: String,
        enum: ['STRICT_CLOSED_BOOK', 'CALCULATOR_ALLOWED', 'OPEN_BOOK', 'PROGRAMMING_LAB', 'CUSTOM'],
        default: 'STRICT_CLOSED_BOOK'
      },
      permittedObjects: { type: [String], default: [] },
      detectors: {
        faceDetection: { type: Boolean, default: true },
        multiplePerson: { type: Boolean, default: true },
        headPose: { type: Boolean, default: true },
        eyeGaze: { type: Boolean, default: true },
        mouthTracking: { type: Boolean, default: true },
        blinkDetection: { type: Boolean, default: true },
        motionAnalysis: { type: Boolean, default: true },
        objectDetection: { type: Boolean, default: true },
        poseAndHand: { type: Boolean, default: true },
        audioMonitoring: { type: Boolean, default: true }
      },
      temporalConfig: {
        sampleIntervalMs: { type: Number, default: 2500 },
        minPersistenceSec: { type: Number, default: 5 },
        persistenceWindowSec: { type: Number, default: 30 },
        cooldownMs: { type: Number, default: 12000 },
        motionThreshold: { type: Number, default: 0.16 },
        confidenceThresholds: {
          medium: { type: Number, default: 0.55 },
          high: { type: Number, default: 0.8 }
        }
      },
      privacyConfig: {
        retainVideo: { type: Boolean, default: false },
        captureEvidenceSnapshots: { type: Boolean, default: false },
        retentionDays: { type: Number, default: 30 },
        studentNoticeText: {
          type: String,
          default:
            'Camera analysis runs locally inside your browser. Video streams are never recorded or uploaded; only structured integrity metadata is shared for human faculty review.'
        }
      },
      riskWeights: { type: mongoose.Schema.Types.Mixed, default: {} },
      riskThresholds: {
        medium: { type: Number, default: 25 },
        high: { type: Number, default: 50 },
        critical: { type: Number, default: 75 }
      },
      escalationPolicy: {
        autoTerminateOnFocusLoss: { type: Boolean, default: false },
        warningThreshold: { type: Number, default: 3, min: 1, max: 50 },
        flagForReviewThreshold: { type: Number, default: 50, min: 10, max: 100 },
        requireHumanReviewBeforeAction: { type: Boolean, default: true },
        allowStudentRecovery: { type: Boolean, default: true }
      }
    },
    settings: {
      shuffleQuestions: { type: Boolean, default: false },
      shuffleOptions: { type: Boolean, default: false },
      negativeMarkingEnabled: { type: Boolean, default: false },
      maxAttempts: { type: Number, default: 1, min: 1, max: 5 },
      lateSubmissionPolicy: {
        type: String,
        enum: ['DISALLOW', 'ALLOW_WITH_PENALTY', 'ALLOW'],
        default: 'DISALLOW'
      },
      allowReviewBeforeSubmit: { type: Boolean, default: true },
      autoSubmitOnExpiry: { type: Boolean, default: true }
    }
  },
  { timestamps: true }
);

export default mongoose.models.Examination || mongoose.model('Examination', examinationSchema);
