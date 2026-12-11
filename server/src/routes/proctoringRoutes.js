import { Router } from 'express';
import mongoose from 'mongoose';
import Enrollment from '../models/Enrollment.js';
import ExamAssignment from '../models/ExamAssignment.js';
import ExamAttempt from '../models/ExamAttempt.js';
import Examination from '../models/Examination.js';
import ProctoringSession from '../models/ProctoringSession.js';
import ProctoringEvent from '../models/ProctoringEvent.js';
import ProctoringReview from '../models/ProctoringReview.js';
import Result from '../models/Result.js';
import SystemSettings from '../models/SystemSettings.js';
import User from '../models/User.js';
import { authenticateUser } from '../middleware/authMiddleware.js';
import { authorizeRoles, getFacultySubjectIds } from '../middleware/rbacMiddleware.js';
import { validateBody } from '../middleware/validateMiddleware.js';
import {
  proctoringEventSchema,
  proctoringHeartbeatSchema,
  proctoringReviewSchema,
  proctoringEventReviewSchema,
  proctoringNoteSchema,
  streamTokenRequestSchema,
  visionAnalyzeSchema
} from '../validators/schemas.js';
import {
  classifyProctoringEvent,
  getEventMeta,
  recalculateSessionSummaryFromEvents,
  MATERIAL_PRESETS,
  SIGNAL_GROUP_LABELS,
  getEffectivePermittedObjects
} from '../utils/riskEngine.js';
import { broadcastToMonitors, sendToStudent } from '../utils/wsHub.js';
import {
  emitExamProctoringEvent,
  forceStopStudentStream,
  getActiveExamPublishers
} from '../utils/socketHub.js';
import {
  authorizeExamVideoRoom,
  buildExamRoomName,
  issueLiveKitAccessToken,
  MEDIA_TOKEN_TTL_SECONDS,
  resolveTransportConfig,
  signProctoringMediaToken
} from '../utils/mediaTokenService.js';
import { recordAudit } from '../utils/auditLogger.js';
import { notifyUsers } from '../utils/notificationHelper.js';
import {
  analyzeFrameWithVisionWorker,
  checkVisionWorkerHealth
} from '../services/visionWorkerClient.js';

const router = Router();
router.use(authenticateUser);

async function assertFacultyExamAccess(req, exam) {
  if (req.user.role !== 'FACULTY') return true;
  if (!exam) return false;
  if (exam.createdBy && String(exam.createdBy?._id || exam.createdBy) === String(req.user._id)) {
    return true;
  }
  const subjectIds = await getFacultySubjectIds(req.user._id);
  const examSubjectId = String(exam.subjectId?._id || exam.subjectId || '');
  return subjectIds.includes(examSubjectId);
}

function mergeLiveIndicators(existing = {}, incoming = null, eventType = null, occurredAt = null) {
  const next = {
    facePresence: existing.facePresence || 'UNKNOWN',
    faceCount: existing.faceCount ?? 0,
    additionalFacesCount: existing.additionalFacesCount ?? 0,
    multiplePersonActive: Boolean(existing.multiplePersonActive),
    headPoseStatus: existing.headPoseStatus || 'CENTERED',
    headDirection: existing.headDirection || 'CENTER',
    headYaw: existing.headYaw ?? 0,
    headPitch: existing.headPitch ?? 0,
    headRoll: existing.headRoll ?? 0,
    attentionStatus: existing.attentionStatus || 'ALIGNED',
    gazeDirection: existing.gazeDirection || 'CENTER',
    mouthStatus: existing.mouthStatus || 'CLOSED',
    mar: existing.mar ?? 0,
    ear: existing.ear ?? 0.3,
    blinkRate: existing.blinkRate ?? 0,
    motionStatus: existing.motionStatus || 'CALM',
    motionScore: existing.motionScore ?? 0,
    objectDetectedLabel: existing.objectDetectedLabel || 'NONE',
    cameraQualityStatus: existing.cameraQualityStatus || 'GOOD',
    backgroundVisibilityStatus: existing.backgroundVisibilityStatus || 'CLEAR',
    cameraQualityScore: existing.cameraQualityScore ?? 1,
    browserStatus: existing.browserStatus || 'FOCUSED',
    networkStatus: existing.networkStatus || 'ONLINE',
    audioStatus: existing.audioStatus || 'DISABLED',
    microphoneStatus: existing.microphoneStatus || existing.audioStatus || 'DISABLED',
    audioLevel: existing.audioLevel ?? 0,
    visionEngine: existing.visionEngine || 'BROWSER_LANDMARKER_PIPELINE',
    activeModels: Array.isArray(existing.activeModels) ? existing.activeModels : [],
    avgInferenceMs: existing.avgInferenceMs ?? 0,
    lastEventType: existing.lastEventType || '',
    lastEventAt: existing.lastEventAt || null
  };

  if (incoming && typeof incoming === 'object') {
    for (const key of Object.keys(next)) {
      if (key === 'lastEventType' || key === 'lastEventAt') continue;
      if (incoming[key] !== undefined) {
        next[key] = incoming[key];
      }
    }
  }

  if (eventType) {
    next.lastEventType = eventType;
    next.lastEventAt = occurredAt || new Date();
    if (['NO_FACE', 'FACE_ABSENT', 'FACE_NOT_VISIBLE', 'STUDENT_LEFT_FRAME'].includes(eventType)) {
      next.facePresence = 'ABSENT';
    } else if (eventType === 'FACE_PARTIALLY_VISIBLE') {
      next.facePresence = 'PARTIAL';
    } else if (eventType === 'FACE_OUT_OF_FRAME') {
      next.facePresence = 'OUT_OF_FRAME';
    } else if (
      [
        'MULTIPLE_FACES',
        'MULTIPLE_FACES_DETECTED',
        'MULTIPLE_PERSONS_CONFIRMED',
        'PERSON_ENTERED_FRAME',
        'ADDITIONAL_PERSON_ENTERED_FRAME'
      ].includes(eventType)
    ) {
      next.multiplePersonActive = true;
    } else if (['HEAD_ROTATION', 'HEAD_ORIENTATION_DEVIATION', 'HEAD_MOVEMENT'].includes(eventType)) {
      next.headPoseStatus = 'DEVIATED';
    } else if (['GAZE_DEVIATION', 'LOOKING_AWAY', 'PROLONGED_LOOKING_AWAY', 'ATTENTION_ANOMALY'].includes(eventType)) {
      next.attentionStatus = 'DEVIATED';
    } else if (['REPEATED_MOTION', 'SUSTAINED_MOTION'].includes(eventType)) {
      next.motionStatus = eventType === 'SUSTAINED_MOTION' ? 'SUSTAINED' : 'ELEVATED';
    } else if (eventType === 'BACKGROUND_VISIBILITY_LOW') {
      next.backgroundVisibilityStatus = 'BLURRED_OR_LOW';
    } else if (
      [
        'CAMERA_OBSTRUCTED',
        'FROZEN_FRAME',
        'LOW_LIGHT',
        'POOR_LIGHTING',
        'EXCESSIVE_DARKNESS',
        'EXCESSIVE_BRIGHTNESS',
        'CAMERA_QUALITY_LOW',
        'LOW_CAMERA_QUALITY',
        'IMAGE_QUALITY_LOW',
        'POOR_CAMERA_QUALITY',
        'AI_ANALYSIS_UNAVAILABLE',
        'MODEL_INITIALIZATION_FAILED',
        'DETECTION_SERVICE_TIMEOUT'
      ].includes(eventType)
    ) {
      next.cameraQualityStatus = eventType;
    } else if (['CAMERA_DISCONNECTED', 'CAMERA_PERMISSION_DENIED', 'CAMERA_PERMISSION_REVOKED'].includes(eventType)) {
      next.cameraQualityStatus = 'OFFLINE';
    } else if (['TAB_SWITCH', 'UNAUTHORIZED_WINDOW_ACCESS'].includes(eventType)) {
      next.browserStatus = 'TAB_AWAY';
    } else if (eventType === 'FULLSCREEN_EXIT') {
      next.browserStatus = 'FULLSCREEN_EXITED';
    } else if (['WINDOW_BLUR', 'BROWSER_FOCUS_LOST'].includes(eventType)) {
      next.browserStatus = 'BLURRED';
    } else if (eventType === 'NETWORK_INTERRUPTION') {
      next.networkStatus = 'INTERRUPTED';
    } else if (['AUDIO_ANOMALY', 'SUSTAINED_SPEECH_INDICATOR', 'MULTIPLE_VOICES_INDICATOR'].includes(eventType)) {
      next.audioStatus = 'ANOMALY';
    } else if (eventType === 'AUDIO_ANALYSIS_UNAVAILABLE') {
      next.audioStatus = 'AUDIO_ANALYSIS_UNAVAILABLE';
      next.microphoneStatus = 'AUDIO_ANALYSIS_UNAVAILABLE';
    }
  }

  return next;
}

// Reference endpoint for Exam Authoring & Monitoring UI
router.get('/policy/presets', authorizeRoles('ADMIN', 'FACULTY'), (_req, res) => {
  return res.json({
    materialPresets: Object.values(MATERIAL_PRESETS),
    signalGroupLabels: SIGNAL_GROUP_LABELS
  });
});

// Vision engine status (reports Python Dlib+YOLOv8 worker health or local Browser Landmarker pipeline honestly)
router.get('/vision/status', authorizeRoles('ADMIN', 'FACULTY', 'STUDENT'), async (_req, res, next) => {
  try {
    const status = await checkVisionWorkerHealth();
    return res.json(status);
  } catch (err) {
    return next(err);
  }
});

// Optional server-side Dlib + YOLOv8 frame analysis proxy (zero disk persistence; strictly in-memory)
router.post('/vision/analyze', authorizeRoles('STUDENT'), validateBody(visionAnalyzeSchema), async (req, res, next) => {
  try {
    const { attemptId, imageBase64 } = req.body;
    const attempt = await ExamAttempt.findById(attemptId).select('studentId status').lean();
    if (!attempt || String(attempt.studentId) !== String(req.user._id)) {
      return res.status(403).json({ error: 'FORBIDDEN', message: 'Attempt does not belong to current student.' });
    }
    if (attempt.status !== 'IN_PROGRESS') {
      return res.status(409).json({ error: 'ATTEMPT_CLOSED', message: 'Attempt is not active.' });
    }
    const result = await analyzeFrameWithVisionWorker(imageBase64);
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

// Student streams consented proctoring telemetry events with server-side classification & cooldown dedupe
router.post('/events', authorizeRoles('STUDENT'), validateBody(proctoringEventSchema), async (req, res, next) => {
  try {
    const {
      attemptId,
      eventType,
      confidence,
      durationSeconds = 0,
      occurrenceCount = 1,
      detectionSource = 'browser-monitor',
      modelName = '',
      modelVersion = '',
      evidenceRef = '',
      liveIndicators = null,
      metadata = {}
    } = req.body;

    const attempt = await ExamAttempt.findById(attemptId);
    if (!attempt || String(attempt.studentId) !== String(req.user._id)) {
      return res.status(403).json({ error: 'FORBIDDEN', message: 'Attempt does not belong to current student.' });
    }
    if (attempt.status !== 'IN_PROGRESS') {
      return res.status(409).json({ error: 'ATTEMPT_CLOSED', message: 'Attempt is not active.' });
    }

    const exam = await Examination.findById(attempt.examId).lean();
    if (exam?.proctoringConfig?.enabled === false) {
      return res.json({
        proctoringDisabled: true,
        counters: { technicalWarnings: 0, behavioralWarnings: 0, securityViolations: 0 },
        riskScore: 0,
        riskLevel: 'LOW',
        requiresHumanReview: false
      });
    }

    let session = await ProctoringSession.findOne({ attemptId: attempt._id });
    if (!session) {
      session = await ProctoringSession.create({
        attemptId: attempt._id,
        examId: attempt.examId,
        studentId: req.user._id,
        status: 'ACTIVE',
        policyVersion: exam?.proctoringConfig?.policyVersion || 'v3.0',
        privacySnapshot: {
          retainVideo: false,
          audioConsentAccepted: Boolean(exam?.proctoringConfig?.detectors?.audioMonitoring),
          evidenceRetentionDays: exam?.proctoringConfig?.privacyConfig?.retentionDays || 30,
          consentAcceptedAt: new Date()
        }
      });
    }

    const customWeights = exam?.proctoringConfig?.riskWeights || null;
    const policyVersion = exam?.proctoringConfig?.policyVersion || 'v3.0';
    const meta = getEventMeta(eventType, customWeights);
    const configuredCooldown = exam?.proctoringConfig?.temporalConfig?.cooldownMs;
    const effectiveCooldownMs = Math.min(
      meta.cooldownMs,
      Number.isFinite(Number(configuredCooldown)) && Number(configuredCooldown) >= 2000
        ? Math.max(meta.cooldownMs, Number(configuredCooldown) * 0.5)
        : meta.cooldownMs
    );
    const cooldownSince = new Date(Date.now() - effectiveCooldownMs);
    const recentSame = await ProctoringEvent.findOne({
      sessionId: session._id,
      eventType,
      occurredAt: { $gte: cooldownSince }
    }).lean();

    if (recentSame) {
      return res.json({
        deduplicated: true,
        counters: {
          technicalWarnings: session.technicalWarningsCount || 0,
          behavioralWarnings: session.behavioralWarningsCount || 0,
          securityViolations: session.securityViolationsCount || 0
        },
        riskScore: session.riskScore,
        riskLevel: session.riskLevel,
        requiresHumanReview: session.requiresHumanReview
      });
    }

    const priorCount = session.eventCounts.get(eventType) || 0;
    const classification = classifyProctoringEvent({
      eventType,
      confidence,
      durationSeconds,
      occurrenceCount,
      priorCount,
      customWeights,
      confidenceThresholds: exam?.proctoringConfig?.temporalConfig?.confidenceThresholds || null,
      proctoringConfig: exam?.proctoringConfig || null,
      metadata
    });

    const occurredAt = new Date();
    const event = await ProctoringEvent.create({
      sessionId: session._id,
      attemptId: attempt._id,
      examId: attempt.examId,
      studentId: req.user._id,
      eventType,
      category: classification.category,
      signalGroup: classification.signalGroup || meta.signalGroup || 'BROWSER_INTEGRITY',
      severity: classification.severity,
      confidence: classification.confidence,
      confidenceTier: classification.confidenceTier,
      uncertainDetection: Boolean(classification.uncertainDetection),
      actionTaken: classification.actionTaken,
      durationSeconds: Number(durationSeconds) || 0,
      occurrenceCount: Math.max(1, Number(occurrenceCount) || 1),
      detectionSource,
      modelName: modelName || detectionSource,
      modelVersion: modelVersion || policyVersion,
      evidenceRef,
      explanation: classification.explanation,
      policyVersion,
      metadata: {
        ...metadata,
        ...(classification.permittedObject ? { permittedObject: true } : {})
      },
      weightApplied: classification.effectiveWeight,
      reviewStatus: 'PENDING',
      occurredAt
    });

    // Recompute session summary directly from events so dismissed false positives remain excluded
    const allSessionEvents = await ProctoringEvent.find({ sessionId: session._id })
      .select('eventType category actionTaken durationSeconds reviewStatus uncertainDetection')
      .lean();
    const summary = recalculateSessionSummaryFromEvents(allSessionEvents, exam?.proctoringConfig || null);

    const mergedIndicators = mergeLiveIndicators(session.liveIndicators, liveIndicators, eventType, occurredAt);
    if (eventType === 'OBJECT_DETECTED' || eventType === 'MOBILE_PHONE_DETECTED') {
      mergedIndicators.objectDetectedLabel = classification.permittedObject
        ? `PERMITTED:${metadata?.objectCategory || 'item'}`
        : String(metadata?.objectCategory || (eventType === 'MOBILE_PHONE_DETECTED' ? 'mobile_phone' : 'object'));
    }

    const sessionUpdate = {
      eventCounts: summary.activeCounts,
      technicalWarningsCount: summary.technicalWarningsCount,
      behavioralWarningsCount: summary.behavioralWarningsCount,
      securityViolationsCount: summary.securityViolationsCount,
      dismissedEventsCount: summary.dismissedEventsCount,
      uncertainEventsCount: summary.uncertainEventsCount,
      riskScore: summary.riskScore,
      riskLevel: summary.riskLevel,
      riskBreakdown: summary.riskBreakdown,
      signalGroupScores: summary.signalGroupScores,
      correlatedSignals: summary.correlatedSignals || [],
      riskSummaryExplanation: summary.riskSummaryExplanation || '',
      monitoringGapsCount: summary.monitoringGapsCount || 0,
      requiresHumanReview: summary.requiresHumanReview,
      lastHeartbeatAt: occurredAt,
      policyVersion,
      liveIndicators: mergedIndicators
    };

    if (['CAMERA_DISCONNECTED', 'CAMERA_PERMISSION_REVOKED', 'CAMERA_PERMISSION_DENIED'].includes(eventType)) {
      sessionUpdate.cameraActive = false;
    }

    const updatedSession = await ProctoringSession.findByIdAndUpdate(
      session._id,
      { $set: sessionUpdate },
      { returnDocument: 'after' }
    );
    if (updatedSession) {
      session = updatedSession;
    }

    if (summary.requiresHumanReview) {
      await ProctoringReview.findOneAndUpdate(
        { sessionId: session._id },
        {
          $setOnInsert: {
            sessionId: session._id,
            attemptId: attempt._id,
            examId: attempt.examId,
            studentId: req.user._id,
            decision: 'PENDING'
          }
        },
        { upsert: true, returnDocument: 'after' }
      );
    }

    const counters = {
      technicalWarnings: session.technicalWarningsCount || 0,
      behavioralWarnings: session.behavioralWarningsCount || 0,
      securityViolations: session.securityViolationsCount || 0
    };

    broadcastToMonitors({
      subjectId: exam?.subjectId,
      payload: {
        type: 'PROCTORING_EVENT',
        sessionId: String(session._id),
        attemptId: String(attempt._id),
        examId: String(attempt.examId),
        examTitle: exam?.title || '',
        studentId: String(req.user._id),
        studentName: req.user.name,
        eventId: String(event._id),
        eventType,
        category: classification.category,
        signalGroup: classification.signalGroup,
        confidence: classification.confidence,
        confidenceTier: classification.confidenceTier,
        uncertainDetection: Boolean(classification.uncertainDetection),
        actionTaken: classification.actionTaken,
        severity: classification.severity,
        explanation: classification.explanation,
        modelName: event.modelName,
        modelVersion: event.modelVersion,
        policyVersion,
        counters,
        liveIndicators: session.liveIndicators,
        riskScore: session.riskScore,
        riskLevel: session.riskLevel,
        requiresHumanReview: session.requiresHumanReview,
        occurredAt: event.occurredAt
      }
    });

    emitExamProctoringEvent(attempt.examId, 'proctoring:event', {
      sessionId: String(session._id),
      attemptId: String(attempt._id),
      studentId: String(req.user._id),
      studentName: req.user.name,
      eventId: String(event._id),
      eventType,
      category: classification.category,
      signalGroup: classification.signalGroup,
      confidence: classification.confidence,
      confidenceTier: classification.confidenceTier,
      uncertainDetection: Boolean(classification.uncertainDetection),
      actionTaken: classification.actionTaken,
      severity: classification.severity,
      explanation: classification.explanation,
      counters: {
        ...counters,
        totalAlerts:
          (counters.technicalWarnings || 0) +
          (counters.behavioralWarnings || 0) +
          (counters.securityViolations || 0)
      },
      liveIndicators: session.liveIndicators,
      riskScore: session.riskScore,
      riskLevel: session.riskLevel,
      requiresHumanReview: session.requiresHumanReview,
      occurredAt: event.occurredAt
    });

    sendToStudent(req.user._id, {
      type: 'PROCTORING_EVENT_SYNC',
      attemptId: String(attempt._id),
      eventId: String(event._id),
      eventType,
      category: classification.category,
      confidenceTier: classification.confidenceTier,
      actionTaken: classification.actionTaken,
      counters,
      riskScore: session.riskScore,
      riskLevel: session.riskLevel,
      occurredAt: event.occurredAt
    });

    return res.status(201).json({
      event,
      classification,
      counters,
      riskScore: session.riskScore,
      riskLevel: session.riskLevel,
      riskBreakdown: session.riskBreakdown,
      signalGroupScores: session.signalGroupScores,
      correlatedSignals: session.correlatedSignals,
      riskSummaryExplanation: session.riskSummaryExplanation,
      monitoringGapsCount: session.monitoringGapsCount,
      policyVersion,
      requiresHumanReview: session.requiresHumanReview,
      autoTerminated: false
    });
  } catch (err) {
    return next(err);
  }
});

// Student: transparent session event history & categorized counters for active attempt
router.get('/attempts/:attemptId/history', authorizeRoles('STUDENT'), async (req, res, next) => {
  try {
    const attempt = await ExamAttempt.findById(req.params.attemptId).lean();
    if (!attempt || String(attempt.studentId) !== String(req.user._id)) {
      return res.status(403).json({ error: 'FORBIDDEN', message: 'Attempt does not belong to current student.' });
    }
    const session = await ProctoringSession.findOne({ attemptId: attempt._id }).lean();
    const events = session
      ? await ProctoringEvent.find({ sessionId: session._id })
          .sort({ occurredAt: -1 })
          .limit(80)
          .lean()
      : [];

    return res.json({
      counters: {
        technicalWarnings: session?.technicalWarningsCount || 0,
        behavioralWarnings: session?.behavioralWarningsCount || 0,
        securityViolations: session?.securityViolationsCount || 0
      },
      riskScore: session?.riskScore || 0,
      riskLevel: session?.riskLevel || 'LOW',
      signalGroupScores: session?.signalGroupScores || [],
      events
    });
  } catch (err) {
    return next(err);
  }
});

// Student: persist alert acknowledgement ("I UNDERSTAND") without deleting or dismissing the event
router.patch('/events/:eventId/acknowledge', authorizeRoles('STUDENT'), async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.eventId)) {
      return res.status(400).json({ error: 'INVALID_ID', message: 'Invalid proctoring event identifier.' });
    }
    const event = await ProctoringEvent.findById(req.params.eventId);
    if (!event) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Proctoring event not found.' });
    }
    if (String(event.studentId) !== String(req.user._id)) {
      return res.status(403).json({
        error: 'FORBIDDEN',
        message: 'You can only acknowledge proctoring alerts belonging to your own session.'
      });
    }

    if (!event.acknowledgedByStudent) {
      event.acknowledgedByStudent = true;
      event.acknowledgedAt = new Date();
      await event.save();

      const exam = await Examination.findById(event.examId).select('subjectId').lean();
      broadcastToMonitors({
        subjectId: exam?.subjectId,
        payload: {
          type: 'PROCTORING_EVENT_ACKNOWLEDGED',
          sessionId: String(event.sessionId),
          eventId: String(event._id),
          eventType: event.eventType,
          acknowledgedAt: event.acknowledgedAt
        }
      });

      emitExamProctoringEvent(event.examId, 'proctoring:event-acknowledged', {
        sessionId: String(event.sessionId),
        studentId: String(event.studentId),
        eventId: String(event._id),
        eventType: event.eventType,
        acknowledgedAt: event.acknowledgedAt
      });
    }

    return res.json({
      acknowledged: true,
      event: event.toObject()
    });
  } catch (err) {
    return next(err);
  }
});

// Student heartbeat + live multi-signal telemetry snapshot
router.post('/heartbeat', authorizeRoles('STUDENT'), validateBody(proctoringHeartbeatSchema), async (req, res, next) => {
  try {
    const { attemptId, cameraActive = true, liveIndicators = null } = req.body;
    const attempt = await ExamAttempt.findById(attemptId).lean();
    if (!attempt || String(attempt.studentId) !== String(req.user._id)) {
      return res.status(403).json({ error: 'FORBIDDEN' });
    }
    const existingSession = await ProctoringSession.findOne({ attemptId });
    if (!existingSession) {
      return res.json({ ok: true, status: 'ACTIVE' });
    }
    existingSession.lastHeartbeatAt = new Date();
    existingSession.cameraActive = Boolean(cameraActive);
    if (liveIndicators) {
      existingSession.liveIndicators = mergeLiveIndicators(existingSession.liveIndicators, liveIndicators);
    }
    await existingSession.save();

    const exam = await Examination.findById(existingSession.examId).select('subjectId title').lean();
    broadcastToMonitors({
      subjectId: exam?.subjectId,
      payload: {
        type: 'PROCTORING_HEARTBEAT',
        sessionId: String(existingSession._id),
        cameraActive: existingSession.cameraActive,
        liveIndicators: existingSession.liveIndicators,
        lastHeartbeatAt: existingSession.lastHeartbeatAt
      }
    });

    emitExamProctoringEvent(existingSession.examId, 'proctoring:heartbeat', {
      sessionId: String(existingSession._id),
      studentId: String(existingSession.studentId),
      cameraActive: existingSession.cameraActive,
      liveIndicators: existingSession.liveIndicators,
      lastHeartbeatAt: existingSession.lastHeartbeatAt
    });

    return res.json({ ok: true, status: existingSession.status || 'ACTIVE' });
  } catch (err) {
    return next(err);
  }
});

// Faculty/Admin: live proctoring dashboard feed with search, risk/event/exam filters & sorting
router.get('/live', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    const filter = {};
    if (req.user.role === 'FACULTY') {
      const subjectIds = await getFacultySubjectIds(req.user._id);
      const exams = await Examination.find({ subjectId: { $in: subjectIds } }).select('_id').lean();
      const allowedExamIds = exams.map((e) => String(e._id));
      if (req.query.examId) {
        if (!allowedExamIds.includes(String(req.query.examId))) {
          return res.status(403).json({ error: 'FORBIDDEN', message: 'Not assigned to the requested examination.' });
        }
        filter.examId = req.query.examId;
      } else {
        filter.examId = { $in: exams.map((e) => e._id) };
      }
    } else if (req.query.examId) {
      filter.examId = req.query.examId;
    }

    if (req.query.status && ['ACTIVE', 'ENDED', 'TERMINATED'].includes(String(req.query.status))) {
      filter.status = String(req.query.status);
    }
    if (req.query.riskLevel && ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(String(req.query.riskLevel))) {
      filter.riskLevel = String(req.query.riskLevel);
    }

    const rawSessions = await ProctoringSession.find(filter)
      .populate('studentId', 'name email rollNumber')
      .populate({ path: 'examId', select: 'title subjectId status proctoringConfig', populate: { path: 'subjectId', select: 'code name' } })
      .sort({ riskScore: -1, updatedAt: -1 })
      .limit(150)
      .lean();

    const sessionIds = rawSessions.map((s) => s._id);
    const latestEvents = sessionIds.length
      ? await ProctoringEvent.aggregate([
          { $match: { sessionId: { $in: sessionIds } } },
          { $sort: { occurredAt: -1 } },
          {
            $group: {
              _id: '$sessionId',
              totalEvents: { $sum: 1 },
              lastEventType: { $first: '$eventType' },
              lastEventCategory: { $first: '$category' },
              lastEventSeverity: { $first: '$severity' },
              lastEventAt: { $first: '$occurredAt' },
              eventTypes: { $addToSet: '$eventType' }
            }
          }
        ])
      : [];

    const statsBySession = new Map(latestEvents.map((row) => [String(row._id), row]));

    let enriched = rawSessions.map((s) => {
      const evStats = statsBySession.get(String(s._id));
      const integrityEventCount =
        (s.behavioralWarningsCount || 0) + (s.securityViolationsCount || 0);
      return {
        ...s,
        assessmentStatus: s.status,
        integrityEventCount,
        totalRecordedEvents: evStats?.totalEvents || 0,
        eventTypesRecorded: evStats?.eventTypes || [],
        lastEvent: evStats
          ? {
              eventType: evStats.lastEventType,
              category: evStats.lastEventCategory,
              severity: evStats.lastEventSeverity,
              occurredAt: evStats.lastEventAt
            }
          : null
      };
    });

    const searchQ = String(req.query.search || '').trim().toLowerCase();
    if (searchQ) {
      enriched = enriched.filter((s) => {
        const name = String(s.studentId?.name || '').toLowerCase();
        const email = String(s.studentId?.email || '').toLowerCase();
        const roll = String(s.studentId?.rollNumber || '').toLowerCase();
        const examTitle = String(s.examId?.title || '').toLowerCase();
        return (
          name.includes(searchQ) ||
          email.includes(searchQ) ||
          roll.includes(searchQ) ||
          examTitle.includes(searchQ)
        );
      });
    }

    const eventTypeFilter = String(req.query.eventType || '').trim();
    if (eventTypeFilter) {
      enriched = enriched.filter(
        (s) =>
          s.eventTypesRecorded.includes(eventTypeFilter) ||
          s.liveIndicators?.lastEventType === eventTypeFilter
      );
    }

    const sortBy = String(req.query.sortBy || 'risk_desc');
    if (sortBy === 'events_desc') {
      enriched.sort((a, b) => b.integrityEventCount - a.integrityEventCount || b.riskScore - a.riskScore);
    } else if (sortBy === 'recent') {
      enriched.sort(
        (a, b) =>
          new Date(b.lastEvent?.occurredAt || b.updatedAt).getTime() -
          new Date(a.lastEvent?.occurredAt || a.updatedAt).getTime()
      );
    } else if (sortBy === 'name_asc') {
      enriched.sort((a, b) => String(a.studentId?.name || '').localeCompare(String(b.studentId?.name || '')));
    } else {
      enriched.sort((a, b) => b.riskScore - a.riskScore || b.integrityEventCount - a.integrityEventCount);
    }

    return res.json({ sessions: enriched });
  } catch (err) {
    return next(err);
  }
});

// Faculty/Admin: list examinations accessible for live video proctoring with live session counts
router.get('/exams', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    const filter = {};
    if (req.user.role === 'FACULTY') {
      const subjectIds = await getFacultySubjectIds(req.user._id);
      filter.$or = [{ subjectId: { $in: subjectIds } }, { createdBy: req.user._id }];
    }

    const exams = await Examination.find(filter)
      .populate('subjectId', 'code name')
      .select('title subjectId status startTime endTime durationMinutes proctoringConfig questions codingTasks createdAt')
      .sort({ status: 1, startTime: -1, createdAt: -1 })
      .limit(100)
      .lean();

    const examIds = exams.map((e) => e._id);
    const subjectIdsAll = Array.from(
      new Set(exams.map((e) => String(e.subjectId?._id || e.subjectId || '')).filter(Boolean))
    );

    const [sessionAgg, assignmentAgg, enrollmentAgg] = await Promise.all([
      examIds.length
        ? ProctoringSession.aggregate([
            { $match: { examId: { $in: examIds } } },
            {
              $group: {
                _id: '$examId',
                totalSessions: { $sum: 1 },
                activeSessions: { $sum: { $cond: [{ $eq: ['$status', 'ACTIVE'] }, 1, 0] } },
                reviewRequired: { $sum: { $cond: ['$requiresHumanReview', 1, 0] } }
              }
            }
          ])
        : [],
      examIds.length
        ? ExamAssignment.aggregate([
            { $match: { examId: { $in: examIds }, status: 'ASSIGNED' } },
            { $group: { _id: '$examId', count: { $sum: 1 } } }
          ])
        : [],
      subjectIdsAll.length
        ? Enrollment.aggregate([
            {
              $match: {
                subjectId: { $in: subjectIdsAll.map((id) => new mongoose.Types.ObjectId(id)) },
                status: 'ACTIVE'
              }
            },
            { $group: { _id: '$subjectId', count: { $sum: 1 } } }
          ])
        : []
    ]);

    const sessMap = new Map(sessionAgg.map((r) => [String(r._id), r]));
    const assignMap = new Map(assignmentAgg.map((r) => [String(r._id), r.count]));
    const enrollMap = new Map(enrollmentAgg.map((r) => [String(r._id), r.count]));

    const enriched = exams.map((exam) => {
      const idStr = String(exam._id);
      const subIdStr = String(exam.subjectId?._id || exam.subjectId || '');
      const sess = sessMap.get(idStr);
      const livePublishers = getActiveExamPublishers(idStr).length;
      const enrolledCount = Math.max(
        assignMap.get(idStr) || 0,
        enrollMap.get(subIdStr) || 0,
        sess?.totalSessions || 0
      );
      return {
        _id: exam._id,
        title: exam.title,
        status: exam.status,
        subject: exam.subjectId
          ? { _id: exam.subjectId._id, code: exam.subjectId.code, name: exam.subjectId.name }
          : null,
        startTime: exam.startTime,
        endTime: exam.endTime,
        durationMinutes: exam.durationMinutes,
        proctoringEnabled: exam.proctoringConfig?.enabled !== false,
        totalQuestions: (exam.questions || []).length,
        totalCodingTasks: (exam.codingTasks || []).length,
        enrolledCount,
        activeCount: sess?.activeSessions || 0,
        livePublishersCount: livePublishers,
        reviewRequiredCount: sess?.reviewRequired || 0,
        counts: {
          enrolled: enrolledCount,
          activeStudents: sess?.activeSessions || 0,
          liveStreams: livePublishers,
          reviewRequired: sess?.reviewRequired || 0
        }
      };
    });

    const priority = { IN_PROGRESS: 0, PUBLISHED: 1, SCHEDULED: 2, COMPLETED: 3 };
    enriched.sort((a, b) => {
      if (b.activeCount !== a.activeCount) return b.activeCount - a.activeCount;
      if (b.livePublishersCount !== a.livePublishersCount) return b.livePublishersCount - a.livePublishersCount;
      const pa = priority[a.status] ?? 5;
      const pb = priority[b.status] ?? 5;
      if (pa !== pb) return pa - pb;
      return new Date(b.startTime || 0).getTime() - new Date(a.startTime || 0).getTime();
    });

    return res.json({ exams: enriched });
  } catch (err) {
    return next(err);
  }
});

// Faculty/Admin: complete multi-student examination roster with real-time presence, AI telemetry & summary counters
router.get('/exams/:examId/roster', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    const { examId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(examId)) {
      return res.status(400).json({ error: 'INVALID_EXAM_ID', message: 'Invalid examination ID.' });
    }

    const [exam, settings] = await Promise.all([
      Examination.findById(examId)
        .populate('subjectId', 'code name')
        .select('title subjectId createdBy status startTime endTime durationMinutes proctoringConfig questions codingTasks')
        .lean(),
      SystemSettings.findOne({ key: 'default' }).lean()
    ]);

    if (!exam) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Examination not found.' });
    }

    const allowed = await assertFacultyExamAccess(req, exam);
    if (!allowed) {
      return res.status(403).json({ error: 'FORBIDDEN', message: 'Not assigned to monitor this examination.' });
    }

    const subjectId = exam.subjectId?._id || exam.subjectId;
    const [assignments, enrollments, attempts, sessions] = await Promise.all([
      ExamAssignment.find({ examId: exam._id, status: 'ASSIGNED' }).select('studentId').lean(),
      subjectId ? Enrollment.find({ subjectId, status: 'ACTIVE' }).select('studentId').lean() : [],
      ExamAttempt.find({ examId: exam._id })
        .select('studentId status startedAt expiresAt submittedAt answers codingTaskScores markedForReview')
        .lean(),
      ProctoringSession.find({ examId: exam._id }).lean()
    ]);

    const studentIdSet = new Set();
    for (const a of assignments) studentIdSet.add(String(a.studentId));
    for (const e of enrollments) studentIdSet.add(String(e.studentId));
    for (const at of attempts) studentIdSet.add(String(at.studentId));
    for (const s of sessions) studentIdSet.add(String(s.studentId));

    const studentIds = [...studentIdSet];
    const users = studentIds.length
      ? await User.find({ _id: { $in: studentIds }, role: 'STUDENT' })
          .select('name email rollNumber status')
          .lean()
      : [];

    const sessionIds = sessions.map((s) => s._id);
    const latestEvents = sessionIds.length
      ? await ProctoringEvent.aggregate([
          { $match: { sessionId: { $in: sessionIds } } },
          { $sort: { occurredAt: -1 } },
          {
            $group: {
              _id: '$sessionId',
              totalEvents: { $sum: 1 },
              lastEventType: { $first: '$eventType' },
              lastEventCategory: { $first: '$category' },
              lastEventSeverity: { $first: '$severity' },
              lastEventExplanation: { $first: '$explanation' },
              lastEventAt: { $first: '$occurredAt' }
            }
          }
        ])
      : [];

    const attemptByStudent = new Map(attempts.map((a) => [String(a.studentId), a]));
    const sessionByStudent = new Map(sessions.map((s) => [String(s.studentId), s]));
    const eventStatsBySession = new Map(latestEvents.map((r) => [String(r._id), r]));
    const activePublishers = getActiveExamPublishers(exam._id);
    const publisherByStudent = new Map(activePublishers.map((p) => [String(p.studentId), p]));

    const totalTasks = (exam.questions?.length || 0) + (exam.codingTasks?.length || 0);
    const techQualities = new Set([
      'LOW_LIGHT',
      'POOR_LIGHTING',
      'EXCESSIVE_DARKNESS',
      'EXCESSIVE_BRIGHTNESS',
      'CAMERA_OBSTRUCTED',
      'OBSTRUCTED',
      'FROZEN',
      'FROZEN_FRAME',
      'POOR',
      'OFFLINE',
      'CAMERA_QUALITY_LOW',
      'LOW_CAMERA_QUALITY',
      'IMAGE_QUALITY_LOW',
      'AI_ANALYSIS_UNAVAILABLE',
      'MODEL_INITIALIZATION_FAILED',
      'DETECTION_SERVICE_TIMEOUT'
    ]);

    const students = users.map((student) => {
      const stuId = String(student._id);
      const attempt = attemptByStudent.get(stuId) || null;
      const session = sessionByStudent.get(stuId) || null;
      const publisher = publisherByStudent.get(stuId) || null;
      const evStats = session ? eventStatsBySession.get(String(session._id)) : null;

      const isSubmitted = attempt && ['SUBMITTED', 'AUTO_SUBMITTED'].includes(attempt.status);
      const isTerminated =
        attempt?.status === 'TERMINATED' || session?.status === 'TERMINATED';
      const isActiveAttempt = attempt?.status === 'IN_PROGRESS' && !isTerminated;
      const streamPublished = Boolean(publisher?.streamPublished && isActiveAttempt);
      const streamOffline = Boolean(
        !publisher && String(session?.streamState?.connectionQuality || '').toUpperCase() === 'OFFLINE'
      );
      const cameraActive = streamPublished
        ? Boolean(publisher.cameraActive)
        : Boolean(session?.cameraActive && isActiveAttempt && !streamOffline);

      const indicators = session?.liveIndicators || {};
      const hasTechnicalIssue = Boolean(
        isActiveAttempt &&
          (!cameraActive ||
            streamOffline ||
            techQualities.has(String(indicators.cameraQualityStatus || '').toUpperCase()) ||
            indicators.networkStatus === 'INTERRUPTED' ||
            indicators.microphoneStatus === 'AUDIO_ANALYSIS_UNAVAILABLE' ||
            indicators.microphoneStatus === 'MICROPHONE_DENIED' ||
            indicators.microphoneStatus === 'MICROPHONE_UNAVAILABLE' ||
            (session?.technicalWarningsCount || 0) > 0)
      );

      let connectionStatus = 'NOT_CONNECTED';
      if (isTerminated) {
        connectionStatus = 'TERMINATED';
      } else if (isSubmitted) {
        connectionStatus = 'SUBMITTED';
      } else if (streamPublished && cameraActive) {
        connectionStatus = 'LIVE';
      } else if (isActiveAttempt && (!cameraActive || streamOffline)) {
        connectionStatus = 'CAMERA_ISSUE';
      } else if (isActiveAttempt) {
        connectionStatus = 'CONNECTED_NO_VIDEO';
      }

      const answeredQuestions = (attempt?.answers || []).filter(
        (a) =>
          (Array.isArray(a.selectedOptions) && a.selectedOptions.length > 0) ||
          Boolean(String(a.textAnswer || '').trim()) ||
          Boolean(String(a.codeAnswer || '').trim())
      ).length;
      const submittedCoding = (attempt?.codingTaskScores || []).filter(
        (c) => Number(c.attemptsUsed || 0) > 0
      ).length;

      const technicalWarnings = session?.technicalWarningsCount || 0;
      const behavioralWarnings = session?.behavioralWarningsCount || 0;
      const securityViolations = session?.securityViolationsCount || 0;

      return {
        studentId: stuId,
        name: student.name,
        email: student.email,
        rollNumber: student.rollNumber || '',
        attemptId: attempt ? String(attempt._id) : null,
        attemptStatus: attempt?.status || 'NOT_STARTED',
        sessionId: session ? String(session._id) : null,
        sessionStatus: session?.status || 'NOT_STARTED',
        connectionState: connectionStatus,
        connectionStatus,
        streamPublished,
        cameraActive,
        hasTechnicalIssue,
        streamState: {
          published: streamPublished,
          qualityProfile: publisher ? 'LOW' : session?.streamState?.qualityProfile || 'OFFLINE',
          connectionQuality:
            publisher?.connectionQuality || session?.streamState?.connectionQuality || 'OFFLINE',
          currentTaskIndex:
            publisher?.currentTaskIndex ?? session?.streamState?.currentTaskIndex ?? 0,
          currentTaskLabel:
            publisher?.currentTaskLabel || session?.streamState?.currentTaskLabel || '',
          updatedAt: publisher?.updatedAt || session?.streamState?.updatedAt || null
        },
        riskScore: session?.riskScore || 0,
        riskLevel: session?.riskLevel || 'LOW',
        requiresHumanReview: Boolean(session?.requiresHumanReview),
        counters: {
          technicalWarnings,
          behavioralWarnings,
          securityViolations,
          totalAlerts: technicalWarnings + behavioralWarnings + securityViolations
        },
        integrityEventCount: behavioralWarnings + securityViolations,
        totalRecordedEvents: evStats?.totalEvents || 0,
        liveIndicators: session?.liveIndicators || null,
        lastHeartbeatAt: session?.lastHeartbeatAt || null,
        lastEvent: evStats
          ? {
              eventType: evStats.lastEventType,
              category: evStats.lastEventCategory,
              severity: evStats.lastEventSeverity,
              explanation: evStats.lastEventExplanation,
              occurredAt: evStats.lastEventAt
            }
          : null,
        attemptProgress: {
          answeredCount: answeredQuestions + submittedCoding,
          totalTasks,
          startedAt: attempt?.startedAt || null,
          expiresAt: attempt?.expiresAt || null,
          submittedAt: attempt?.submittedAt || null
        },
        facultyNotesCount: Array.isArray(session?.facultyNotes) ? session.facultyNotes.length : 0,
        warningsCount: Array.isArray(session?.proctorWarnings) ? session.proctorWarnings.length : 0
      };
    });

    const stats = {
      totalEnrolled: students.length,
      activeCount: students.filter((s) =>
        ['LIVE', 'CONNECTED_NO_VIDEO', 'CAMERA_ISSUE'].includes(s.connectionStatus)
      ).length,
      liveVideoCount: students.filter((s) => s.connectionStatus === 'LIVE').length,
      notConnectedCount: students.filter((s) => s.connectionStatus === 'NOT_CONNECTED').length,
      technicalIssueCount: students.filter((s) => s.hasTechnicalIssue).length,
      reviewRequiredCount: students.filter(
        (s) => s.requiresHumanReview || ['HIGH', 'CRITICAL'].includes(s.riskLevel)
      ).length,
      submittedCount: students.filter((s) => s.connectionStatus === 'SUBMITTED').length,
      terminatedCount: students.filter((s) => s.connectionStatus === 'TERMINATED').length
    };

    const transport = resolveTransportConfig(settings);
    const remainingSeconds = exam.endTime
      ? Math.max(0, Math.floor((new Date(exam.endTime).getTime() - Date.now()) / 1000))
      : 0;

    return res.json({
      exam: {
        _id: exam._id,
        title: exam.title,
        status: exam.status,
        subject: exam.subjectId
          ? { _id: exam.subjectId._id, code: exam.subjectId.code, name: exam.subjectId.name }
          : null,
        startTime: exam.startTime,
        endTime: exam.endTime,
        durationMinutes: exam.durationMinutes,
        remainingSeconds,
        roomName: buildExamRoomName(exam._id)
      },
      transport: {
        ...transport,
        maxConcurrentSubscriptions: Math.max(
          4,
          Math.min(50, Number(settings?.maxGridSubscriptions) || 20)
        ),
        liveVideoEnabled: settings?.liveVideoEnabled !== false,
        retainRawVideo: Boolean(settings?.retainRawVideo)
      },
      stats,
      summary: {
        totalEnrolled: stats.totalEnrolled,
        activeStudents: stats.activeCount,
        liveStreams: stats.liveVideoCount,
        notConnected: stats.notConnectedCount,
        technicalIssues: stats.technicalIssueCount,
        reviewRequired: stats.reviewRequiredCount,
        submitted: stats.submittedCount,
        terminated: stats.terminatedCount
      },
      students,
      candidates: students
    });
  } catch (err) {
    return next(err);
  }
});

// Student / Faculty / Admin: issue short-lived exam video room access token after strict RBAC validation
router.post(
  '/exams/:examId/stream-token',
  authorizeRoles('ADMIN', 'FACULTY', 'STUDENT'),
  validateBody(streamTokenRequestSchema),
  async (req, res, next) => {
    try {
      const { examId } = req.params;
      const authz = await authorizeExamVideoRoom({
        user: req.user,
        examId,
        attemptId: req.body?.attemptId || null
      });

      if (!authz.allowed) {
        return res.status(authz.status || 403).json({
          error: authz.error || 'FORBIDDEN',
          message: authz.message || 'Not authorized for examination live video room.'
        });
      }

      const roomName = buildExamRoomName(examId);
      const transport = resolveTransportConfig(authz.settings);
      const sessionId = authz.session?._id ? String(authz.session._id) : '';
      const attemptId = authz.attempt?._id ? String(authz.attempt._id) : '';

      const mediaToken = signProctoringMediaToken({
        userId: req.user._id,
        role: authz.role,
        examId,
        sessionId,
        attemptId,
        canPublish: authz.canPublish,
        canSubscribe: authz.canSubscribe
      });

      const livekitToken =
        transport.transportMode === 'LIVEKIT_SFU'
          ? issueLiveKitAccessToken({
              identity: `${authz.role.toLowerCase()}:${String(req.user._id)}`,
              name: req.user.name,
              roomName,
              canPublish: authz.canPublish,
              canSubscribe: authz.canSubscribe
            })
          : null;

      if (authz.canSubscribe) {
        await recordAudit({
          req,
          action: 'PROCTOR_STREAM_TOKEN_ISSUED',
          entityType: 'Examination',
          entityId: examId,
          metadata: {
            role: authz.role,
            transportMode: transport.transportMode
          }
        });
      }

      return res.json({
        examId: String(examId),
        roomName,
        role: authz.role,
        canPublish: authz.canPublish,
        canSubscribe: authz.canSubscribe,
        mediaToken,
        livekitToken,
        livekitUrl: transport.livekitUrl,
        transportMode: transport.transportMode,
        sfuConfigured: transport.sfuConfigured,
        iceServers: transport.iceServers,
        maxConcurrentSubscriptions: authz.maxConcurrentSubscriptions,
        retainRawVideo: authz.retainRawVideo,
        expiresInSeconds: MEDIA_TOKEN_TTL_SECONDS
      });
    } catch (err) {
      return next(err);
    }
  }
);

// Faculty/Admin: record an audited observation note on a student proctoring session
router.post(
  '/sessions/:sessionId/notes',
  authorizeRoles('ADMIN', 'FACULTY'),
  validateBody(proctoringNoteSchema),
  async (req, res, next) => {
    try {
      if (!mongoose.Types.ObjectId.isValid(req.params.sessionId)) {
        return res.status(400).json({ error: 'INVALID_ID', message: 'Invalid session ID.' });
      }
      const session = await ProctoringSession.findById(req.params.sessionId);
      if (!session) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Proctoring session not found.' });
      }

      const exam = await Examination.findById(session.examId).select('subjectId createdBy title').lean();
      const allowed = await assertFacultyExamAccess(req, exam);
      if (!allowed) {
        return res.status(403).json({ error: 'FORBIDDEN', message: 'Not assigned to this examination.' });
      }

      const entry = {
        note: req.body.note,
        category: req.body.category || 'OBSERVATION',
        authorId: req.user._id,
        authorName: req.user.name,
        authorRole: req.user.role,
        createdAt: new Date()
      };
      session.facultyNotes.push(entry);
      await session.save();

      const savedNote = session.facultyNotes[session.facultyNotes.length - 1];

      await recordAudit({
        req,
        action: 'PROCTOR_FACULTY_NOTE_ADDED',
        entityType: 'ProctoringSession',
        entityId: session._id,
        metadata: {
          examId: String(session.examId),
          studentId: String(session.studentId),
          category: entry.category,
          notePreview: entry.note.slice(0, 120)
        }
      });

      emitExamProctoringEvent(session.examId, 'proctoring:note-added', {
        sessionId: String(session._id),
        studentId: String(session.studentId),
        note: savedNote
      });

      return res.status(201).json({
        note: savedNote,
        facultyNotes: session.facultyNotes
      });
    } catch (err) {
      return next(err);
    }
  }
);

// Helper to build detailed timeline payload
async function loadSessionTimelinePayload(req, sessionId) {
  const session = await ProctoringSession.findById(sessionId)
    .populate('studentId', 'name email rollNumber')
    .populate({
      path: 'examId',
      select: 'title subjectId proctoringConfig',
      populate: { path: 'subjectId', select: 'code name' }
    })
    .lean();

  if (!session) return { status: 404, error: 'NOT_FOUND', message: 'Proctoring session not found.' };

  const allowed = await assertFacultyExamAccess(req, session.examId);
  if (!allowed) return { status: 403, error: 'FORBIDDEN', message: 'Not assigned to this examination.' };

  const [events, review, attempt] = await Promise.all([
    ProctoringEvent.find({ sessionId: session._id })
      .populate('reviewedBy', 'name role')
      .sort({ occurredAt: -1 })
      .limit(200)
      .lean(),
    ProctoringReview.findOne({ sessionId: session._id }).populate('reviewerId', 'name role').lean(),
    ExamAttempt.findById(session.attemptId)
      .select('status startedAt expiresAt submittedAt answers codingTaskScores markedForReview')
      .lean()
  ]);

  const examMeta = await Examination.findById(session.examId)
    .select('questions codingTasks durationMinutes endTime')
    .lean();

  const totalTasks = (examMeta?.questions?.length || 0) + (examMeta?.codingTasks?.length || 0);
  const answeredQuestions = (attempt?.answers || []).filter(
    (a) =>
      (Array.isArray(a.selectedOptions) && a.selectedOptions.length > 0) ||
      Boolean(String(a.textAnswer || '').trim()) ||
      Boolean(String(a.codeAnswer || '').trim())
  ).length;
  const submittedCoding = (attempt?.codingTaskScores || []).filter(
    (c) => Number(c.attemptsUsed || 0) > 0
  ).length;

  const chronoEvents = [...events].reverse();
  let runningScore = 0;
  const riskHistory = chronoEvents.map((ev) => {
    const pts = ev.reviewStatus === 'DISMISSED_FALSE_POSITIVE' ? 0 : Number(ev.weightApplied || 0);
    runningScore = Math.min(100, runningScore + pts);
    return {
      eventId: String(ev._id),
      eventType: ev.eventType,
      category: ev.category,
      delta: pts,
      score: runningScore,
      occurredAt: ev.occurredAt
    };
  });

  const evidenceReferences = events
    .filter((ev) => Boolean(ev.evidenceRef))
    .map((ev) => ({
      eventId: String(ev._id),
      eventType: ev.eventType,
      evidenceRef: ev.evidenceRef,
      occurredAt: ev.occurredAt
    }));

  const policySummary = {
    policyVersion: session.policyVersion || session.examId?.proctoringConfig?.policyVersion || 'v3.0',
    materialPreset: session.examId?.proctoringConfig?.materialPreset || 'STRICT_CLOSED_BOOK',
    permittedObjects: getEffectivePermittedObjects(session.examId?.proctoringConfig),
    detectors: session.examId?.proctoringConfig?.detectors || {},
    retentionDays: session.examId?.proctoringConfig?.privacyConfig?.retentionDays || 30,
    retainVideo: false
  };

  return {
    status: 200,
    data: {
      session,
      events,
      review,
      attemptProgress: {
        status: attempt?.status || session.status,
        answeredCount: answeredQuestions + submittedCoding,
        totalTasks,
        markedForReviewCount: (attempt?.markedForReview || []).length,
        startedAt: attempt?.startedAt || session.startedAt,
        expiresAt: attempt?.expiresAt || null,
        submittedAt: attempt?.submittedAt || session.endedAt,
        currentTaskIndex: session.streamState?.currentTaskIndex ?? 0,
        currentTaskLabel: session.streamState?.currentTaskLabel || ''
      },
      riskHistory,
      facultyNotes: session.facultyNotes || [],
      evidenceReferences,
      policySummary,
      advisoryNotice:
        'All AI detections and advisory risk scores are probabilistic decision-support indicators only. Final academic integrity decisions must always be made by authorized faculty.'
    }
  };
}

// Faculty/Admin: detailed session events & review (backward-compatible)
router.get('/sessions/:sessionId', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    const result = await loadSessionTimelinePayload(req, req.params.sessionId);
    if (result.status !== 200) {
      return res.status(result.status).json({ error: result.error, message: result.message });
    }
    return res.json(result.data);
  } catch (err) {
    return next(err);
  }
});

// Faculty/Admin: full explainable timeline & signal-group breakdown
router.get('/sessions/:sessionId/timeline', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    const result = await loadSessionTimelinePayload(req, req.params.sessionId);
    if (result.status !== 200) {
      return res.status(result.status).json({ error: result.error, message: result.message });
    }
    return res.json(result.data);
  } catch (err) {
    return next(err);
  }
});

// Faculty/Admin: review, dismiss false positive, or escalate an individual proctoring event
router.patch(
  '/events/:eventId/review',
  authorizeRoles('ADMIN', 'FACULTY'),
  validateBody(proctoringEventReviewSchema),
  async (req, res, next) => {
    try {
      const event = await ProctoringEvent.findById(req.params.eventId);
      if (!event) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Proctoring event not found.' });
      }

      const exam = await Examination.findById(event.examId).lean();
      const allowed = await assertFacultyExamAccess(req, exam);
      if (!allowed) {
        return res.status(403).json({ error: 'FORBIDDEN', message: 'Not assigned to this examination.' });
      }

      const { reviewStatus, reviewNotes = '', reviewDecision = '' } = req.body;
      event.reviewStatus = reviewStatus;
      event.reviewNotes = reviewNotes;
      event.reviewDecision = reviewDecision;
      event.reviewedBy = req.user._id;
      event.reviewedAt = new Date();
      await event.save();

      // Recompute parent ProctoringSession risk and counters excluding dismissed false positives
      const session = await ProctoringSession.findById(event.sessionId);
      let updatedSession = null;
      if (session) {
        const allEvents = await ProctoringEvent.find({ sessionId: session._id })
          .select('eventType category actionTaken durationSeconds reviewStatus uncertainDetection')
          .lean();
        const summary = recalculateSessionSummaryFromEvents(allEvents, exam?.proctoringConfig || null);
        session.eventCounts = new Map(Object.entries(summary.activeCounts));
        session.technicalWarningsCount = summary.technicalWarningsCount;
        session.behavioralWarningsCount = summary.behavioralWarningsCount;
        session.securityViolationsCount = summary.securityViolationsCount;
        session.dismissedEventsCount = summary.dismissedEventsCount;
        session.uncertainEventsCount = summary.uncertainEventsCount;
        session.riskScore = summary.riskScore;
        session.riskLevel = summary.riskLevel;
        session.riskBreakdown = summary.riskBreakdown;
        session.signalGroupScores = summary.signalGroupScores;
        session.correlatedSignals = summary.correlatedSignals || [];
        session.riskSummaryExplanation = summary.riskSummaryExplanation || '';
        session.monitoringGapsCount = summary.monitoringGapsCount || 0;
        session.requiresHumanReview = summary.requiresHumanReview;
        await session.save();
        updatedSession = session.toObject();

        broadcastToMonitors({
          subjectId: exam?.subjectId,
          payload: {
            type: 'PROCTORING_EVENT_REVIEWED',
            sessionId: String(session._id),
            eventId: String(event._id),
            reviewStatus,
            riskScore: session.riskScore,
            riskLevel: session.riskLevel,
            dismissedEventsCount: session.dismissedEventsCount
          }
        });

        emitExamProctoringEvent(session.examId, 'proctoring:event-reviewed', {
          sessionId: String(session._id),
          studentId: String(session.studentId),
          eventId: String(event._id),
          reviewStatus,
          riskScore: session.riskScore,
          riskLevel: session.riskLevel,
          counters: {
            technicalWarnings: session.technicalWarningsCount || 0,
            behavioralWarnings: session.behavioralWarningsCount || 0,
            securityViolations: session.securityViolationsCount || 0,
            totalAlerts:
              (session.technicalWarningsCount || 0) +
              (session.behavioralWarningsCount || 0) +
              (session.securityViolationsCount || 0)
          },
          requiresHumanReview: session.requiresHumanReview,
          dismissedEventsCount: session.dismissedEventsCount
        });
      }

      await recordAudit({
        req,
        action:
          reviewStatus === 'DISMISSED_FALSE_POSITIVE'
            ? 'PROCTORING_EVENT_DISMISSED_FALSE_POSITIVE'
            : reviewStatus === 'ESCALATED'
              ? 'PROCTORING_EVENT_ESCALATED'
              : 'PROCTORING_EVENT_REVIEWED',
        entityType: 'ProctoringEvent',
        entityId: event._id,
        metadata: {
          sessionId: String(event.sessionId),
          eventType: event.eventType,
          reviewStatus,
          reviewNotes,
          recalculatedRiskScore: updatedSession?.riskScore ?? null
        }
      });

      const populatedEvent = await ProctoringEvent.findById(event._id)
        .populate('reviewedBy', 'name role')
        .lean();

      return res.json({
        event: populatedEvent,
        session: updatedSession
      });
    } catch (err) {
      return next(err);
    }
  }
);

// Faculty/Admin: issue live warning to candidate
router.post('/sessions/:sessionId/warn', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    const message = String(req.body?.message || '').trim();
    if (message.length < 3) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Warning message is required.' });
    }
    const session = await ProctoringSession.findById(req.params.sessionId);
    if (!session) return res.status(404).json({ error: 'NOT_FOUND' });

    const exam = await Examination.findById(session.examId).lean();
    const allowed = await assertFacultyExamAccess(req, exam);
    if (!allowed) return res.status(403).json({ error: 'FORBIDDEN' });

    session.proctorWarnings.push({ message, issuedBy: req.user._id, issuedAt: new Date() });
    await session.save();

    await ProctoringEvent.create({
      sessionId: session._id,
      attemptId: session.attemptId,
      examId: session.examId,
      studentId: session.studentId,
      eventType: 'PROCTOR_WARNING',
      category: 'BEHAVIORAL_WARNING',
      signalGroup: 'BROWSER_INTEGRITY',
      severity: 'MEDIUM',
      detectionSource: 'faculty-invigilator',
      modelName: 'human-invigilator',
      explanation: message,
      metadata: { message, issuedBy: req.user.name },
      weightApplied: 0,
      reviewStatus: 'REVIEWED',
      reviewedBy: req.user._id,
      reviewedAt: new Date()
    });

    sendToStudent(session.studentId, {
      type: 'PROCTOR_WARNING',
      sessionId: String(session._id),
      message,
      issuedBy: req.user.name,
      issuedAt: new Date().toISOString()
    });

    emitExamProctoringEvent(session.examId, 'proctoring:warning-issued', {
      sessionId: String(session._id),
      studentId: String(session.studentId),
      message,
      issuedBy: req.user.name,
      issuedAt: new Date().toISOString()
    });

    await recordAudit({
      req,
      action: 'PROCTOR_WARNING_ISSUED',
      entityType: 'ProctoringSession',
      entityId: session._id,
      metadata: { message }
    });

    return res.json({ ok: true, warnings: session.proctorWarnings });
  } catch (err) {
    return next(err);
  }
});

// Faculty/Admin: terminate active attempt
router.post('/sessions/:sessionId/terminate', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    const reason = String(req.body?.reason || 'Terminated by invigilator after integrity review.').trim();
    const session = await ProctoringSession.findById(req.params.sessionId);
    if (!session) return res.status(404).json({ error: 'NOT_FOUND' });

    const exam = await Examination.findById(session.examId).lean();
    const allowed = await assertFacultyExamAccess(req, exam);
    if (!allowed) return res.status(403).json({ error: 'FORBIDDEN' });

    session.status = 'TERMINATED';
    session.endedAt = new Date();
    session.cameraActive = false;
    session.requiresHumanReview = true;
    session.streamState = {
      ...(session.streamState || {}),
      published: false,
      qualityProfile: 'OFFLINE',
      connectionQuality: 'OFFLINE',
      updatedAt: new Date()
    };
    await session.save();

    await ExamAttempt.findByIdAndUpdate(session.attemptId, {
      $set: { status: 'TERMINATED', submittedAt: new Date() }
    });

    forceStopStudentStream(session.examId, session.studentId, reason);

    sendToStudent(session.studentId, {
      type: 'SESSION_TERMINATED',
      sessionId: String(session._id),
      reason
    });

    emitExamProctoringEvent(session.examId, 'proctoring:session-ended', {
      sessionId: String(session._id),
      attemptId: String(session.attemptId),
      studentId: String(session.studentId),
      attemptStatus: 'TERMINATED',
      sessionStatus: 'TERMINATED',
      reason,
      endedAt: session.endedAt
    });

    emitExamProctoringEvent(session.examId, 'proctoring:session-terminated', {
      sessionId: String(session._id),
      attemptId: String(session.attemptId),
      studentId: String(session.studentId),
      reason,
      terminatedAt: session.endedAt
    });

    await recordAudit({
      req,
      action: 'PROCTORING_SESSION_TERMINATED',
      entityType: 'ProctoringSession',
      entityId: session._id,
      metadata: { reason }
    });

    return res.json({ ok: true, session });
  } catch (err) {
    return next(err);
  }
});

// Faculty/Admin: list human review queue
router.get('/reviews', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    const filter = {};
    if (req.user.role === 'FACULTY') {
      const subjectIds = await getFacultySubjectIds(req.user._id);
      const exams = await Examination.find({ subjectId: { $in: subjectIds } }).select('_id').lean();
      filter.examId = { $in: exams.map((e) => e._id) };
    }
    if (req.query.decision) filter.decision = req.query.decision;

    const reviews = await ProctoringReview.find(filter)
      .populate('studentId', 'name email rollNumber')
      .populate('reviewerId', 'name role')
      .populate('sessionId', 'riskScore riskLevel riskBreakdown signalGroupScores status dismissedEventsCount uncertainEventsCount')
      .populate({ path: 'examId', select: 'title subjectId', populate: { path: 'subjectId', select: 'code name' } })
      .sort({ updatedAt: -1 })
      .lean();

    return res.json({ reviews });
  } catch (err) {
    return next(err);
  }
});

// Faculty/Admin: record mandatory human-in-the-loop review decision
router.post('/sessions/:sessionId/review', authorizeRoles('ADMIN', 'FACULTY'), validateBody(proctoringReviewSchema), async (req, res, next) => {
  try {
    const session = await ProctoringSession.findById(req.params.sessionId);
    if (!session) return res.status(404).json({ error: 'NOT_FOUND', message: 'Proctoring session not found.' });

    const exam = await Examination.findById(session.examId).lean();
    const allowed = await assertFacultyExamAccess(req, exam);
    if (!allowed) return res.status(403).json({ error: 'FORBIDDEN' });

    const { decision, notes } = req.body;
    const review = await ProctoringReview.findOneAndUpdate(
      { sessionId: session._id },
      {
        $set: {
          attemptId: session.attemptId,
          examId: session.examId,
          studentId: session.studentId,
          reviewerId: req.user._id,
          decision,
          notes,
          reviewedAt: new Date()
        }
      },
      { upsert: true, returnDocument: 'after' }
    ).lean();

    const integrityMap = {
      CLEARED: 'CLEAR',
      WARNING_ISSUED: 'FLAGGED',
      CONFIRMED_MALPRACTICE: 'INVALIDATED',
      REEXAM_RECOMMENDED: 'UNDER_REVIEW'
    };

    await Result.findOneAndUpdate(
      { examId: session.examId, studentId: session.studentId },
      { $set: { integrityStatus: integrityMap[decision] || 'UNDER_REVIEW' } }
    );

    await notifyUsers({
      recipientIds: [session.studentId],
      senderId: req.user._id,
      type: 'PROCTORING',
      title: `Proctoring Review Recorded: ${exam?.title || 'Examination'}`,
      message: `Integrity review decision: ${decision.replace(/_/g, ' ')}.`,
      link: '/student/results'
    });

    await recordAudit({
      req,
      action: 'PROCTORING_REVIEW_DECIDED',
      entityType: 'ProctoringReview',
      entityId: review._id,
      metadata: { decision, sessionId: String(session._id) }
    });

    return res.json({ review });
  } catch (err) {
    return next(err);
  }
});

export default router;
