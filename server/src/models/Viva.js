import mongoose from 'mongoose';

export const VIVA_STATUSES = [
  'DRAFT',
  'SCHEDULED',
  'WAITING',
  'LIVE',
  'IN_PROGRESS',
  'COMPLETED',
  'REVIEWED',
  'CANCELLED',
  'MISSED'
];

export const VIVA_PUBLICATION_STATUSES = ['DRAFT', 'PUBLISHED'];

export const VIVA_EVALUATION_STATUSES = [
  'NOT_STARTED',
  'IN_PROGRESS',
  'PENDING_AI_EVALUATION',
  'EVALUATED',
  'REVIEWED'
];

export const VIVA_MODES = ['FACULTY_LED', 'AI_ASSISTED', 'AI_LED'];

export const VIVA_DELIVERY_FORMATS = ['LIVE_VIDEO', 'ASYNC_ORAL'];

export const VIVA_BLOOM_LEVELS = [
  'REMEMBER',
  'UNDERSTAND',
  'APPLY',
  'ANALYZE',
  'EVALUATE',
  'CREATE'
];

export const VIVA_QUESTION_TYPES = [
  'CONCEPTUAL',
  'TECHNICAL',
  'PROGRAMMING',
  'SCENARIO',
  'APPLICATION',
  'PROBLEM_SOLVING',
  'FOLLOW_UP'
];

export const VIVA_ADAPTIVE_ACTIONS = [
  'OPENING',
  'INCREASE_DIFFICULTY',
  'CLARIFY',
  'SIMPLIFY',
  'ELABORATE',
  'MAINTAIN'
];

const vivaCitationSchema = new mongoose.Schema(
  {
    sourceTag: { type: String, default: '' },
    documentId: { type: String, default: '' },
    resourceTitle: { type: String, default: '' },
    pageNumber: { type: Number, default: 1 },
    sectionTitle: { type: String, default: '' },
    chunkIndex: { type: Number, default: 0 },
    excerpt: { type: String, default: '' }
  },
  { _id: false }
);

const rubricBreakdownSchema = new mongoose.Schema(
  {
    conceptualAccuracy: { type: Number, min: 0, max: 100, default: null },
    depthOfUnderstanding: { type: Number, min: 0, max: 100, default: null },
    clarityAndTerminology: { type: Number, min: 0, max: 100, default: null },
    completeness: { type: Number, min: 0, max: 100, default: null }
  },
  { _id: false }
);

const evaluationBreakdownSchema = new mongoose.Schema(
  {
    technicalCorrectness: { type: Number, min: 0, max: 100, default: null },
    conceptualUnderstanding: { type: Number, min: 0, max: 100, default: null },
    completeness: { type: Number, min: 0, max: 100, default: null },
    relevance: { type: Number, min: 0, max: 100, default: null },
    problemSolving: { type: Number, min: 0, max: 100, default: null },
    clarity: { type: Number, min: 0, max: 100, default: null },
    technicalTerminology: { type: Number, min: 0, max: 100, default: null }
  },
  { _id: false }
);

const difficultyHistoryEntrySchema = new mongoose.Schema(
  {
    questionNumber: { type: Number, required: true },
    difficulty: { type: String, enum: ['EASY', 'MEDIUM', 'HARD'], default: 'MEDIUM' },
    bloomLevel: { type: String, enum: VIVA_BLOOM_LEVELS, default: 'UNDERSTAND' },
    action: { type: String, enum: VIVA_ADAPTIVE_ACTIONS, default: 'OPENING' },
    scoreRatio: { type: Number, default: null }
  },
  { _id: false }
);

const turnEvaluationResultSchema = new mongoose.Schema(
  {
    awardedMarks: { type: Number, default: null },
    maximumMarks: { type: Number, default: 10 },
    correctness: {
      type: String,
      enum: ['CORRECT', 'PARTIALLY_CORRECT', 'INCORRECT', 'PENDING'],
      default: 'PENDING'
    },
    explanation: { type: String, default: '' },
    feedback: { type: String, default: '' },
    evaluatedAt: { type: Date, default: null }
  },
  { _id: false }
);

const vivaQuestionItemSchema = new mongoose.Schema(
  {
    questionId: { type: String, required: true },
    questionText: { type: String, required: true, trim: true },
    questionType: { type: String, enum: VIVA_QUESTION_TYPES, default: 'CONCEPTUAL' },
    difficulty: { type: String, enum: ['EASY', 'MEDIUM', 'HARD'], default: 'MEDIUM' },
    bloomLevel: { type: String, enum: VIVA_BLOOM_LEVELS, default: 'UNDERSTAND' },
    topic: { type: String, default: '', trim: true },
    maximumMarks: { type: Number, default: 10, min: 1 },
    expectedAnswer: { type: String, default: '' },
    evaluationCriteria: { type: String, default: '' },
    expectedKeyPoints: { type: [String], default: [] },
    citations: { type: [vivaCitationSchema], default: [] }
  },
  { _id: false }
);

const vivaTurnSchema = new mongoose.Schema(
  {
    questionId: { type: String, default: '' },
    questionNumber: { type: Number, required: true },
    topic: { type: String, default: '' },
    question: { type: String, required: true },
    questionType: { type: String, enum: VIVA_QUESTION_TYPES, default: 'CONCEPTUAL' },
    bloomLevel: { type: String, enum: VIVA_BLOOM_LEVELS, default: 'UNDERSTAND' },
    difficulty: { type: String, enum: ['EASY', 'MEDIUM', 'HARD'], default: 'MEDIUM' },
    adaptiveAction: { type: String, enum: VIVA_ADAPTIVE_ACTIONS, default: 'OPENING' },
    expectedKeyPoints: { type: [String], default: [] },
    focusRubric: { type: String, default: '' },
    modelAnswer: { type: String, default: '' },
    studentAnswer: { type: String, default: '' },
    draftAnswer: { type: String, default: '' },
    draftUpdatedAt: { type: Date, default: null },
    responseMode: { type: String, enum: ['TEXT', 'VOICE'], default: 'TEXT' },
    transcript: { type: String, default: '' },
    audioDurationSeconds: { type: Number, default: 0 },
    evaluationStatus: {
      type: String,
      enum: ['UNANSWERED', 'PENDING', 'PENDING_AI_EVALUATION', 'EVALUATED'],
      default: 'UNANSWERED'
    },
    evaluationError: { type: String, default: '' },
    evaluationResult: { type: turnEvaluationResultSchema, default: () => ({}) },
    aiFeedback: { type: String, default: '' },
    aiSuggestedScore: { type: Number, default: null },
    rubricBreakdown: { type: rubricBreakdownSchema, default: () => ({}) },
    evaluationBreakdown: { type: evaluationBreakdownSchema, default: () => ({}) },
    strengths: { type: [String], default: [] },
    weaknesses: { type: [String], default: [] },
    improvementAreas: { type: [String], default: [] },
    missingConcepts: { type: [String], default: [] },
    incorrectExplanations: { type: [String], default: [] },
    suggestions: { type: [String], default: [] },
    citations: { type: [vivaCitationSchema], default: [] },
    facultyTurnScoreOverride: { type: Number, default: null },
    facultyTurnComment: { type: String, default: '' },
    maxScore: { type: Number, default: 10 },
    askedAt: { type: Date, default: Date.now },
    answeredAt: { type: Date, default: null }
  },
  { _id: false }
);

const syllabusQuestionSchema = new mongoose.Schema(
  {
    questionId: { type: String, required: true },
    question: { type: String, required: true },
    topic: { type: String, default: '' },
    difficulty: { type: String, enum: ['EASY', 'MEDIUM', 'HARD'], default: 'MEDIUM' },
    bloomLevel: { type: String, enum: VIVA_BLOOM_LEVELS, default: 'UNDERSTAND' },
    questionType: { type: String, enum: VIVA_QUESTION_TYPES, default: 'CONCEPTUAL' },
    expectedKeyPoints: { type: [String], default: [] },
    asked: { type: Boolean, default: false },
    askedAt: { type: Date, default: null },
    source: { type: String, enum: ['AI_SYLLABUS', 'AI_FOLLOWUP', 'FACULTY_CUSTOM'], default: 'AI_SYLLABUS' }
  },
  { _id: false }
);

const aiSuggestionSchema = new mongoose.Schema(
  {
    suggestionId: { type: String, required: true },
    kind: { type: String, enum: ['FOLLOW_UP', 'SYLLABUS', 'CONCEPT_PROBE'], default: 'FOLLOW_UP' },
    question: { type: String, required: true },
    topic: { type: String, default: '' },
    detectedConcepts: { type: [String], default: [] },
    answerSummary: { type: String, default: '' },
    rationale: { type: String, default: '' },
    used: { type: Boolean, default: false },
    createdAt: { type: Date, default: Date.now }
  },
  { _id: false }
);

const liveTranscriptEntrySchema = new mongoose.Schema(
  {
    entryId: { type: String, required: true },
    speakerRole: { type: String, enum: ['FACULTY', 'STUDENT', 'AI', 'SYSTEM'], required: true },
    speakerName: { type: String, default: '' },
    text: { type: String, required: true },
    source: { type: String, enum: ['GEMINI_STT', 'WEB_SPEECH', 'MANUAL', 'SYSTEM'], default: 'WEB_SPEECH' },
    timestamp: { type: Date, default: Date.now }
  },
  { _id: false }
);

const vivaRecordingSchema = new mongoose.Schema(
  {
    recordingId: { type: String, required: true },
    fileName: { type: String, required: true },
    storedPath: { type: String, required: true },
    mimeType: { type: String, default: 'video/webm' },
    sizeBytes: { type: Number, default: 0 },
    durationSeconds: { type: Number, default: 0 },
    recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    consentedByFaculty: { type: Boolean, default: false },
    consentedByStudent: { type: Boolean, default: false },
    expiresAt: { type: Date, default: null },
    createdAt: { type: Date, default: Date.now }
  },
  { _id: false }
);

const aiEvaluationReportSchema = new mongoose.Schema(
  {
    summary: { type: String, default: '' },
    detectedConcepts: { type: [String], default: [] },
    strengths: { type: [String], default: [] },
    improvementAreas: { type: [String], default: [] },
    rubricBreakdown: { type: rubricBreakdownSchema, default: () => ({}) },
    evaluationBreakdown: { type: evaluationBreakdownSchema, default: () => ({}) },
    suggestedMarks: { type: Number, default: null },
    maxMarks: { type: Number, default: 40 },
    generatedAt: { type: Date, default: null }
  },
  { _id: false }
);

const participantEventSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    role: { type: String, default: '' },
    action: { type: String, required: true },
    at: { type: Date, default: Date.now },
    detail: { type: String, default: '' }
  },
  { _id: false }
);

const vivaSchema = new mongoose.Schema(
  {
    subjectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Subject', required: true, index: true },
    examId: { type: mongoose.Schema.Types.ObjectId, ref: 'Examination', default: null, index: true },
    resultId: { type: mongoose.Schema.Types.ObjectId, ref: 'Result', default: null },
    facultyId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    title: { type: String, required: true, trim: true },
    courseName: { type: String, default: '', trim: true },
    topics: { type: [String], default: [] },
    questionTypes: { type: [String], default: ['CONCEPTUAL', 'TECHNICAL', 'APPLICATION'] },
    bloomLevels: { type: [String], default: ['UNDERSTAND', 'APPLY', 'ANALYZE'] },
    evaluationCriteria: { type: String, default: '' },
    syllabusNotes: { type: String, default: '' },
    difficulty: { type: String, enum: ['EASY', 'MEDIUM', 'HARD'], default: 'MEDIUM' },
    currentDifficulty: { type: String, enum: ['EASY', 'MEDIUM', 'HARD'], default: 'MEDIUM' },
    difficultyHistory: { type: [difficultyHistoryEntrySchema], default: [] },
    coveredTopics: { type: [String], default: [] },
    maxQuestions: { type: Number, default: 4, min: 1, max: 15 },
    deliveryFormat: {
      type: String,
      enum: VIVA_DELIVERY_FORMATS,
      default: 'ASYNC_ORAL',
      index: true
    },
    vivaMode: {
      type: String,
      enum: VIVA_MODES,
      default: 'AI_ASSISTED'
    },
    roomCode: { type: String, default: '', index: true },
    scheduledAt: { type: Date, default: Date.now, index: true },
    durationMinutes: { type: Number, default: 20, min: 5, max: 180 },
    instructions: { type: String, default: '' },
    allowTranscriptEdit: { type: Boolean, default: true },
    voiceLanguage: { type: String, default: 'en-IN' },
    singleActiveSession: { type: Boolean, default: true },
    startedAt: { type: Date, default: null },
    expiresAt: { type: Date, default: null },
    endedAt: { type: Date, default: null },
    processingTurnNumber: { type: Number, default: null },
    examinerGreeting: { type: String, default: '' },
    examinerClosing: { type: String, default: '' },
    meetingConfig: {
      recordingRequested: { type: Boolean, default: false },
      recordingActive: { type: Boolean, default: false },
      facultyConsentRecording: { type: Boolean, default: false },
      studentConsentRecording: { type: Boolean, default: false },
      transcriptionEnabled: { type: Boolean, default: true },
      screenShareEnabled: { type: Boolean, default: true },
      allowStudentLeave: { type: Boolean, default: false },
      waitingRoomEnabled: { type: Boolean, default: false }
    },
    publicationStatus: {
      type: String,
      enum: VIVA_PUBLICATION_STATUSES,
      default: 'PUBLISHED',
      index: true
    },
    status: {
      type: String,
      enum: VIVA_STATUSES,
      default: 'SCHEDULED',
      index: true
    },
    evaluationStatus: {
      type: String,
      enum: VIVA_EVALUATION_STATUSES,
      default: 'NOT_STARTED',
      index: true
    },
    questions: { type: [vivaQuestionItemSchema], default: [] },
    turns: { type: [vivaTurnSchema], default: [] },
    syllabusQuestions: { type: [syllabusQuestionSchema], default: [] },
    aiSuggestions: { type: [aiSuggestionSchema], default: [] },
    liveTranscript: { type: [liveTranscriptEntrySchema], default: [] },
    recordings: { type: [vivaRecordingSchema], default: [] },
    participantEvents: { type: [participantEventSchema], default: [] },
    activePromptQuestion: { type: String, default: '' },
    aiSummary: { type: String, default: '' },
    aiEvaluationReport: { type: aiEvaluationReportSchema, default: () => ({}) },
    aiSuggestedTotalScore: { type: Number, default: 0 },
    maxTotalScore: { type: Number, default: 40 },
    percentage: { type: Number, default: 0 },
    performanceLevel: {
      type: String,
      enum: ['PENDING', 'EXCELLENT', 'GOOD', 'SATISFACTORY', 'NEEDS_IMPROVEMENT'],
      default: 'PENDING'
    },
    rubricAverages: { type: rubricBreakdownSchema, default: () => ({}) },
    evaluationAverages: { type: evaluationBreakdownSchema, default: () => ({}) },
    overallStrengths: { type: [String], default: [] },
    overallWeaknesses: { type: [String], default: [] },
    recommendedTopics: { type: [String], default: [] },
    ragGrounded: { type: Boolean, default: false },
    groundingScore: { type: Number, default: 0 },
    privateFacultyNotes: { type: String, default: '' },
    facultyFinalScore: { type: Number, default: null },
    facultyRemarks: { type: String, default: '' },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null },
    published: { type: Boolean, default: false, index: true },
    publishedAt: { type: Date, default: null }
  },
  { timestamps: true }
);

export default mongoose.models.Viva || mongoose.model('Viva', vivaSchema);
