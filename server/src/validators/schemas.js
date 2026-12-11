import { z } from 'zod';

export const loginSchema = z.object({
  email: z.string().email('Valid email address is required.'),
  password: z.string().min(6, 'Password must be at least 6 characters.')
});

export const registerSchema = z.object({
  name: z.string().min(2, 'Full name is required.').max(120),
  email: z.string().email('Valid email address is required.'),
  password: z.string().min(8, 'Password must be at least 8 characters.').max(128),
  rollNumber: z.string().max(40).optional().default('')
});

export const bootstrapAdminSchema = z.object({
  name: z.string().min(2).max(120),
  email: z.string().email(),
  password: z.string().min(8).max(128),
  institutionName: z.string().min(2).max(160).optional()
});

export const createUserSchema = z.object({
  name: z.string().min(2).max(120),
  email: z.string().email(),
  password: z.string().min(8).max(128),
  role: z.enum(['ADMIN', 'FACULTY', 'STUDENT', 'PROCTOR', 'SUPER_ADMIN']),
  status: z.enum(['ACTIVE', 'SUSPENDED', 'PENDING']).optional().default('ACTIVE'),
  departmentId: z.string().nullable().optional(),
  rollNumber: z.string().optional().default(''),
  employeeId: z.string().optional().default('')
});

export const updateUserSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  role: z.enum(['ADMIN', 'FACULTY', 'STUDENT', 'PROCTOR', 'SUPER_ADMIN']).optional(),
  status: z.enum(['ACTIVE', 'SUSPENDED', 'PENDING']).optional(),
  departmentId: z.string().nullable().optional(),
  rollNumber: z.string().optional(),
  employeeId: z.string().optional()
});

export const departmentSchema = z.object({
  code: z.string().min(2).max(20),
  name: z.string().min(2).max(140),
  description: z.string().max(500).optional().default('')
});

export const courseSchema = z.object({
  code: z.string().min(2).max(24),
  name: z.string().min(2).max(140),
  departmentId: z.string().min(10),
  durationSemesters: z.coerce.number().int().min(1).max(16).optional().default(8)
});

export const subjectSchema = z.object({
  code: z.string().min(2).max(24),
  name: z.string().min(2).max(140),
  courseId: z.string().min(10),
  departmentId: z.string().min(10),
  semester: z.coerce.number().int().min(1).max(16).optional().default(1),
  credits: z.coerce.number().min(1).max(12).optional().default(4),
  syllabusSummary: z.string().max(2000).optional().default(''),
  units: z
    .array(
      z.object({
        unitNumber: z.coerce.number().int().min(1),
        title: z.string().min(1),
        topics: z.array(z.string()).optional().default([])
      })
    )
    .optional()
    .default([])
});

export const questionSchema = z.object({
  subjectId: z.string().min(10),
  unitTitle: z.string().optional().default(''),
  topic: z.string().optional().default(''),
  type: z.enum(['MCQ', 'MULTI_SELECT', 'TRUE_FALSE', 'SHORT_ANSWER', 'DESCRIPTIVE', 'CODING']),
  prompt: z.string().min(5),
  options: z.array(z.object({ label: z.string(), text: z.string() })).optional().default([]),
  correctAnswers: z.array(z.string()).optional().default([]),
  modelAnswer: z.string().optional().default(''),
  rubric: z.string().optional().default(''),
  marks: z.coerce.number().positive(),
  negativeMarks: z.coerce.number().min(0).optional().default(0),
  difficulty: z.enum(['EASY', 'MEDIUM', 'HARD']).optional().default('MEDIUM'),
  bloomLevel: z.enum(['REMEMBER', 'UNDERSTAND', 'APPLY', 'ANALYZE', 'EVALUATE', 'CREATE']).optional().default('UNDERSTAND'),
  approvalStatus: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional().default('APPROVED')
});

export const createExamSchema = z.object({
  title: z.string().min(3).max(180),
  description: z.string().max(1500).optional().default(''),
  subjectId: z.string().min(10),
  assessmentType: z.enum(['QUIZ', 'CODING', 'HYBRID', 'MIDTERM', 'FINAL', 'LAB']).optional().default('HYBRID'),
  academicYear: z.string().max(40).optional().default(''),
  semester: z.string().max(40).optional().default(''),
  batch: z.string().max(40).optional().default(''),
  section: z.string().max(40).optional().default(''),
  startTime: z.string(),
  endTime: z.string(),
  durationMinutes: z.coerce.number().int().min(5).max(360),
  passingMarks: z.coerce.number().min(0).optional().default(0),
  instructions: z.string().max(3000).optional(),
  sections: z
    .array(
      z.object({
        sectionId: z.string().min(1).max(64),
        title: z.string().min(1).max(120),
        description: z.string().max(500).optional().default(''),
        order: z.coerce.number().int().min(1).optional().default(1)
      })
    )
    .optional()
    .default([]),
  questions: z
    .array(
      z.object({
        questionId: z.string().min(10),
        sectionId: z.string().max(64).optional().default('sec-general'),
        order: z.coerce.number().int().min(1).optional(),
        marksOverride: z.coerce.number().positive().nullable().optional(),
        required: z.boolean().optional().default(true)
      })
    )
    .optional()
    .default([]),
  codingTasks: z
    .array(
      z.object({
        problemId: z.string().min(10),
        sectionId: z.string().max(64).optional().default('sec-coding'),
        order: z.coerce.number().int().min(1).optional(),
        marksOverride: z.coerce.number().positive().nullable().optional(),
        submissionLimit: z.coerce.number().int().min(1).max(50).optional().default(5),
        allowedLanguages: z.array(z.enum(['javascript', 'python', 'c', 'cpp', 'java'])).optional(),
        required: z.boolean().optional().default(true)
      })
    )
    .optional()
    .default([]),
  proctoringConfig: z
    .object({
      enabled: z.boolean().optional(),
      requireCamera: z.boolean().optional(),
      requireFullscreen: z.boolean().optional(),
      requireSafeExamBrowser: z.boolean().optional(),
      sebConfigKeyHash: z.string().max(128).optional(),
      allowCopyPaste: z.boolean().optional(),
      allowRightClick: z.boolean().optional(),
      allowPrint: z.boolean().optional(),
      maxTabSwitches: z.coerce.number().int().min(1).optional(),
      riskThreshold: z.coerce.number().min(10).max(100).optional(),
      policyVersion: z.string().max(32).optional(),
      materialPreset: z
        .enum(['STRICT_CLOSED_BOOK', 'CALCULATOR_ALLOWED', 'OPEN_BOOK', 'PROGRAMMING_LAB', 'CUSTOM'])
        .optional(),
      permittedObjects: z.array(z.string().max(40)).max(20).optional(),
      detectors: z
        .object({
          faceDetection: z.boolean().optional(),
          multiplePerson: z.boolean().optional(),
          headPose: z.boolean().optional(),
          eyeGaze: z.boolean().optional(),
          mouthTracking: z.boolean().optional(),
          blinkDetection: z.boolean().optional(),
          motionAnalysis: z.boolean().optional(),
          objectDetection: z.boolean().optional(),
          poseAndHand: z.boolean().optional(),
          audioMonitoring: z.boolean().optional()
        })
        .optional(),
      temporalConfig: z
        .object({
          sampleIntervalMs: z.coerce.number().int().min(1000).max(15000).optional(),
          minPersistenceSec: z.coerce.number().min(1).max(60).optional(),
          persistenceWindowSec: z.coerce.number().min(5).max(300).optional(),
          cooldownMs: z.coerce.number().int().min(2000).max(120000).optional(),
          motionThreshold: z.coerce.number().min(0.05).max(0.8).optional(),
          confidenceThresholds: z
            .object({
              medium: z.coerce.number().min(0.2).max(0.9).optional(),
              high: z.coerce.number().min(0.4).max(0.99).optional()
            })
            .optional()
        })
        .optional(),
      privacyConfig: z
        .object({
          retainVideo: z.boolean().optional(),
          captureEvidenceSnapshots: z.boolean().optional(),
          retentionDays: z.coerce.number().int().min(1).max(365).optional(),
          studentNoticeText: z.string().max(600).optional()
        })
        .optional(),
      riskWeights: z.record(z.string(), z.coerce.number().min(0).max(100)).optional(),
      riskThresholds: z
        .object({
          medium: z.coerce.number().min(1).max(99).optional(),
          high: z.coerce.number().min(1).max(99).optional(),
          critical: z.coerce.number().min(1).max(100).optional()
        })
        .optional(),
      escalationPolicy: z
        .object({
          autoTerminateOnFocusLoss: z.boolean().optional(),
          warningThreshold: z.coerce.number().int().min(1).max(50).optional(),
          flagForReviewThreshold: z.coerce.number().min(10).max(100).optional(),
          requireHumanReviewBeforeAction: z.boolean().optional(),
          allowStudentRecovery: z.boolean().optional()
        })
        .optional()
    })
    .optional(),
  settings: z
    .object({
      shuffleQuestions: z.boolean().optional(),
      shuffleOptions: z.boolean().optional(),
      negativeMarkingEnabled: z.boolean().optional(),
      maxAttempts: z.coerce.number().int().min(1).max(5).optional(),
      lateSubmissionPolicy: z.enum(['DISALLOW', 'ALLOW_WITH_PENALTY', 'ALLOW']).optional(),
      allowReviewBeforeSubmit: z.boolean().optional(),
      autoSubmitOnExpiry: z.boolean().optional()
    })
    .optional()
});

export const liveIndicatorsSchema = z
  .object({
    facePresence: z.string().max(32).optional(),
    faceCount: z.coerce.number().int().min(0).max(20).optional(),
    additionalFacesCount: z.coerce.number().int().min(0).max(20).optional(),
    multiplePersonActive: z.boolean().optional(),
    headPoseStatus: z.string().max(32).optional(),
    headDirection: z.string().max(32).optional(),
    headYaw: z.coerce.number().min(-180).max(180).optional(),
    headPitch: z.coerce.number().min(-180).max(180).optional(),
    headRoll: z.coerce.number().min(-180).max(180).optional(),
    attentionStatus: z.string().max(32).optional(),
    gazeDirection: z.string().max(32).optional(),
    mouthStatus: z.string().max(32).optional(),
    mar: z.coerce.number().min(0).max(3).optional(),
    ear: z.coerce.number().min(0).max(2).optional(),
    blinkRate: z.coerce.number().min(0).max(120).optional(),
    motionStatus: z.string().max(32).optional(),
    motionScore: z.coerce.number().min(0).max(1).optional(),
    objectDetectedLabel: z.string().max(64).optional(),
    cameraQualityStatus: z.string().max(32).optional(),
    backgroundVisibilityStatus: z.string().max(32).optional(),
    cameraQualityScore: z.coerce.number().min(0).max(1).optional(),
    browserStatus: z.string().max(32).optional(),
    networkStatus: z.string().max(32).optional(),
    audioStatus: z.string().max(40).optional(),
    microphoneStatus: z.string().max(40).optional(),
    audioLevel: z.coerce.number().min(0).max(100).optional(),
    visionEngine: z.string().max(64).optional(),
    activeModels: z.array(z.string().max(48)).max(12).optional(),
    avgInferenceMs: z.coerce.number().min(0).max(10000).optional()
  })
  .optional();

export const proctoringEventSchema = z.object({
  attemptId: z.string().min(10),
  eventType: z.enum([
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
  ]),
  confidence: z.coerce.number().min(0).max(1).optional().default(1),
  durationSeconds: z.coerce.number().min(0).max(7200).optional().default(0),
  occurrenceCount: z.coerce.number().int().min(1).max(1000).optional().default(1),
  detectionSource: z.string().max(80).optional().default('browser-monitor'),
  modelName: z.string().max(80).optional().default(''),
  modelVersion: z.string().max(40).optional().default(''),
  evidenceRef: z.string().max(240).optional().default(''),
  liveIndicators: liveIndicatorsSchema,
  metadata: z.record(z.string(), z.any()).optional().default({})
});

export const proctoringHeartbeatSchema = z.object({
  attemptId: z.string().min(10),
  cameraActive: z.boolean().optional().default(true),
  liveIndicators: liveIndicatorsSchema
});

export const proctoringReviewSchema = z.object({
  decision: z.enum(['CLEARED', 'WARNING_ISSUED', 'CONFIRMED_MALPRACTICE', 'REEXAM_RECOMMENDED']),
  notes: z.string().min(3).max(2000)
});

export const proctoringEventReviewSchema = z.object({
  reviewStatus: z.enum(['PENDING', 'REVIEWED', 'DISMISSED_FALSE_POSITIVE', 'ESCALATED']),
  reviewNotes: z.string().max(1000).optional().default(''),
  reviewDecision: z.string().max(80).optional().default('')
});

export const proctoringNoteSchema = z.object({
  note: z.string().trim().min(2, 'Note must be at least 2 characters.').max(1000),
  category: z
    .enum(['OBSERVATION', 'TECHNICAL_ISSUE', 'WARNING_FOLLOWUP', 'REVIEW_FLAG'])
    .optional()
    .default('OBSERVATION')
});

export const streamTokenRequestSchema = z.object({
  attemptId: z.string().max(64).optional().default('')
});

export const visionAnalyzeSchema = z.object({
  attemptId: z.string().min(10),
  imageBase64: z.string().min(50).max(450000)
});

export const aiGenerateQuestionsSchema = z.object({
  subjectId: z.string().min(10),
  unitTitle: z.string().optional().default(''),
  topics: z.array(z.string()).optional().default([]),
  count: z.coerce.number().int().min(1).max(15).default(4),
  types: z.array(z.enum(['MCQ', 'MULTI_SELECT', 'TRUE_FALSE', 'SHORT_ANSWER', 'DESCRIPTIVE', 'CODING'])).min(1),
  difficulty: z.enum(['EASY', 'MEDIUM', 'HARD']).default('MEDIUM'),
  bloomLevel: z.enum(['REMEMBER', 'UNDERSTAND', 'APPLY', 'ANALYZE', 'EVALUATE', 'CREATE']).default('APPLY'),
  marksPerQuestion: z.coerce.number().positive().default(2)
});

export const createVivaSchema = z
  .object({
    subjectId: z.string().min(10),
    examId: z.string().min(10).optional().or(z.literal('')),
    studentId: z.string().min(10).optional(),
    studentIds: z.array(z.string().min(10)).min(1).max(100).optional(),
    title: z.string().min(3).max(180),
    courseName: z.string().max(160).optional().default(''),
    topics: z.array(z.string()).optional().default([]),
    questionTypes: z
      .array(
        z.enum([
          'CONCEPTUAL',
          'TECHNICAL',
          'PROGRAMMING',
          'SCENARIO',
          'APPLICATION',
          'PROBLEM_SOLVING',
          'FOLLOW_UP'
        ])
      )
      .optional()
      .default(['CONCEPTUAL', 'TECHNICAL', 'APPLICATION']),
    bloomLevels: z
      .array(z.enum(['REMEMBER', 'UNDERSTAND', 'APPLY', 'ANALYZE', 'EVALUATE', 'CREATE']))
      .optional()
      .default(['UNDERSTAND', 'APPLY', 'ANALYZE']),
    evaluationCriteria: z.string().max(2000).optional().default(''),
    syllabusNotes: z.string().max(4000).optional().default(''),
    difficulty: z.enum(['EASY', 'MEDIUM', 'HARD']).optional().default('MEDIUM'),
    maxQuestions: z.coerce.number().int().min(1).max(15).optional().default(4),
    maxTotalScore: z.coerce.number().positive().max(200).optional(),
    deliveryFormat: z.enum(['LIVE_VIDEO', 'ASYNC_ORAL']).optional().default('ASYNC_ORAL'),
    vivaMode: z.enum(['FACULTY_LED', 'AI_ASSISTED', 'AI_LED']).optional().default('AI_ASSISTED'),
    scheduledAt: z.string().optional(),
    startNow: z.boolean().optional().default(false),
    durationMinutes: z.coerce.number().int().min(5).max(180).optional().default(20),
    instructions: z.string().max(2000).optional().default(''),
    allowTranscriptEdit: z.boolean().optional().default(true),
    voiceLanguage: z.string().max(16).optional().default('en-IN'),
    singleActiveSession: z.boolean().optional().default(true),
    recordingRequested: z.boolean().optional().default(false),
    transcriptionEnabled: z.boolean().optional().default(true),
    screenShareEnabled: z.boolean().optional().default(true),
    allowStudentLeave: z.boolean().optional().default(false),
    waitingRoomEnabled: z.boolean().optional().default(false),
    generateQuestionsNow: z.boolean().optional().default(false),
    saveAsDraft: z.boolean().optional().default(false)
  })
  .refine((data) => Boolean(data.studentId || (Array.isArray(data.studentIds) && data.studentIds.length > 0)), {
    message: 'Select at least one enrolled student for this viva examination.',
    path: ['studentId']
  });
