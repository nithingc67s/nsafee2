import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import Viva from '../../../models/Viva.js';
import Enrollment from '../../../models/Enrollment.js';
import SystemSettings from '../../../models/SystemSettings.js';
import { env } from '../../../config/env.js';
import { authenticateUser } from '../../../middleware/authMiddleware.js';
import {
  authorizeFacultyAssignment,
  authorizeRoles,
  getFacultySubjectIds
} from '../../../middleware/rbacMiddleware.js';
import { aiRateLimiter } from '../../../middleware/rateLimitMiddleware.js';
import { validateBody } from '../../../middleware/validateMiddleware.js';
import { createVivaSchema } from '../../../validators/schemas.js';
import { recordAudit } from '../../../utils/auditLogger.js';
import { notifyUsers } from '../../../utils/notificationHelper.js';
import {
  authorizeVivaRoom,
  isTurnConfigured,
  isValidVivaTransition,
  MEDIA_TOKEN_TTL_SECONDS,
  resolveIceServers,
  signVivaRoomToken
} from '../../../utils/mediaTokenService.js';
import {
  emitVivaRoomEvent,
  forceEndVivaRoom,
  getActiveVivaRoomParticipants
} from '../../../utils/socketHub.js';
import {
  canActivateVivaRecording,
  completeGroundedVivaSession,
  evaluatePendingVivaAnswers,
  generateLiveVivaFinalReport,
  generateLiveVivaSyllabusQuestions,
  generateVivaQuestionsForSession,
  publishVivaSession,
  reviewAndApproveViva,
  sanitizeVivaForRole,
  saveVivaAnswerDraft,
  startGroundedVivaSession,
  submitGroundedVivaAnswer,
  suggestLiveVivaFollowUp,
  transcribeVivaAudioResponse,
  updateVivaQuestions,
  validateVivaMarksSubmission
} from './vivaService.js';
import {
  buildFacultyVivaAnalytics,
  buildVivaReportCsv,
  buildVivaReportPayload,
  generateVivaReportPdfBuffer
} from './vivaAdaptiveEngine.js';
import {
  synthesizeSpeechWithGemini,
  transcribeAudioWithGemini
} from '../services/geminiClient.js';
import { dispatchN8nEvent } from '../automation/n8nWebhookService.js';

const router = Router();
router.use(authenticateUser);

const RECORDINGS_BASE_DIR = path.resolve(process.cwd(), env.VIVA_RECORDINGS_DIR || 'server/storage/viva-recordings');

function ensureRecordingsDir() {
  if (!fs.existsSync(RECORDINGS_BASE_DIR)) {
    fs.mkdirSync(RECORDINGS_BASE_DIR, { recursive: true });
  }
}

function resolveConfinedRecordingPath(relativeFileName) {
  const safeBaseName = path.basename(String(relativeFileName || ''));
  const resolved = path.resolve(RECORDINGS_BASE_DIR, safeBaseName);
  if (!resolved.startsWith(RECORDINGS_BASE_DIR + path.sep)) {
    const err = new Error('Invalid recording path.');
    err.statusCode = 400;
    err.code = 'INVALID_PATH';
    throw err;
  }
  return resolved;
}

const ALLOWED_AUDIO_MIMES = new Set([
  'audio/webm',
  'audio/wav',
  'audio/x-wav',
  'audio/mpeg',
  'audio/mp3',
  'audio/ogg',
  'audio/mp4',
  'audio/x-m4a',
  'video/webm'
]);

const ALLOWED_RECORDING_MIMES = new Set([
  'video/webm',
  'video/mp4',
  'audio/webm',
  'audio/ogg'
]);

const audioUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const mime = String(file.mimetype || '').toLowerCase().split(';')[0].trim();
    if (!ALLOWED_AUDIO_MIMES.has(mime)) {
      const err = new Error('Unsupported audio format. Use WebM, WAV, MP3, OGG, or M4A audio.');
      err.statusCode = 400;
      err.code = 'UNSUPPORTED_AUDIO_TYPE';
      return cb(err, false);
    }
    return cb(null, true);
  }
});

const recordingUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 80 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const mime = String(file.mimetype || '').toLowerCase().split(';')[0].trim();
    if (!ALLOWED_RECORDING_MIMES.has(mime)) {
      const err = new Error('Unsupported recording format. Upload WebM or MP4 media.');
      err.statusCode = 400;
      err.code = 'UNSUPPORTED_RECORDING_TYPE';
      return cb(err, false);
    }
    return cb(null, true);
  }
});

function makeRoomCode() {
  return `VIVA-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

async function getInstitutionalVivaSettings() {
  const settings = await SystemSettings.findOne({ key: 'default' }).lean();
  return {
    liveVivaEnabled: settings?.liveVivaEnabled !== false,
    aiLedVivaEnabled: Boolean(settings?.aiLedVivaEnabled),
    vivaRecordingAuthorized: Boolean(settings?.vivaRecordingAuthorized),
    vivaRecordingRetentionDays: Number(settings?.vivaRecordingRetentionDays || 30)
  };
}

// Institutional Live Viva Policy (safe non-secret flags)
router.get('/config/policy', async (_req, res, next) => {
  try {
    const policy = await getInstitutionalVivaSettings();
    const iceServers = resolveIceServers();
    return res.json({
      policy: {
        ...policy,
        turnConfigured: isTurnConfigured(iceServers),
        stunCount: iceServers.length
      }
    });
  } catch (err) {
    return next(err);
  }
});

// Enrolled students for a subject (Faculty/Admin helper when scheduling Live Viva)
router.get('/subjects/:subjectId/students', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    if (req.user.role === 'FACULTY') {
      const ids = await getFacultySubjectIds(req.user._id);
      if (!ids.includes(String(req.params.subjectId))) {
        return res.status(403).json({ error: 'FORBIDDEN', message: 'Not assigned to this subject.' });
      }
    }
    const enrollments = await Enrollment.find({ subjectId: req.params.subjectId, status: 'ACTIVE' })
      .populate('studentId', 'name email rollNumber status')
      .lean();
    const students = enrollments
      .map((e) => e.studentId)
      .filter((s) => s && s.status !== 'SUSPENDED');
    return res.json({ students });
  } catch (err) {
    return next(err);
  }
});

// Faculty & Admin Viva Analytics (subject-scoped RBAC)
router.get('/analytics', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    const filter = {};
    if (req.user.role === 'FACULTY') {
      const ids = await getFacultySubjectIds(req.user._id);
      filter.$or = [{ subjectId: { $in: ids } }, { facultyId: req.user._id }];
    }
    if (req.query.subjectId) {
      filter.subjectId = req.query.subjectId;
    }

    const vivas = await Viva.find(filter)
      .populate('subjectId', 'code name')
      .populate('studentId', 'name email rollNumber')
      .lean();

    const analytics = buildFacultyVivaAnalytics(vivas);
    return res.json({ analytics });
  } catch (err) {
    return next(err);
  }
});

router.get('/', async (req, res, next) => {
  try {
    const filter = {};
    if (req.user.role === 'STUDENT') {
      filter.studentId = req.user._id;
      filter.status = { $ne: 'DRAFT' };
      filter.publicationStatus = { $ne: 'DRAFT' };
    } else if (req.user.role === 'FACULTY') {
      const ids = await getFacultySubjectIds(req.user._id);
      filter.$or = [{ subjectId: { $in: ids } }, { facultyId: req.user._id }];
    }
    if (req.query.deliveryFormat && ['LIVE_VIDEO', 'ASYNC_ORAL'].includes(String(req.query.deliveryFormat))) {
      filter.deliveryFormat = String(req.query.deliveryFormat);
    }

    const vivas = await Viva.find(filter)
      .populate('subjectId', 'code name semester syllabusSummary units')
      .populate('studentId', 'name email rollNumber')
      .populate('facultyId', 'name email')
      .sort({ createdAt: -1 })
      .lean();

    const sanitized = vivas.map((v) => ({
      ...sanitizeVivaForRole(v, req.user.role),
      liveParticipants: getActiveVivaRoomParticipants(v._id)
    }));

    return res.json({ vivas: sanitized });
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/',
  authorizeRoles('ADMIN', 'FACULTY'),
  validateBody(createVivaSchema),
  authorizeFacultyAssignment((req) => req.body.subjectId),
  async (req, res, next) => {
    try {
      const policy = await getInstitutionalVivaSettings();
      const deliveryFormat = req.body.deliveryFormat || 'ASYNC_ORAL';
      const vivaMode = req.body.vivaMode || 'AI_ASSISTED';

      if (deliveryFormat === 'LIVE_VIDEO' && !policy.liveVivaEnabled) {
        return res.status(403).json({
          error: 'LIVE_VIVA_DISABLED',
          message: 'Live video viva examinations are disabled by institutional settings.'
        });
      }

      if (vivaMode === 'AI_LED' && !policy.aiLedVivaEnabled) {
        return res.status(403).json({
          error: 'AI_LED_VIVA_DISABLED',
          message: 'AI-led viva mode must be enabled by an Administrator in System Settings.'
        });
      }

      const recordingRequested = Boolean(req.body.recordingRequested) && policy.vivaRecordingAuthorized;
      const startNow = Boolean(req.body.startNow) && deliveryFormat === 'LIVE_VIDEO';
      const scheduledDate = req.body.scheduledAt ? new Date(req.body.scheduledAt) : new Date();
      const validScheduledAt = Number.isNaN(scheduledDate.getTime()) ? new Date() : scheduledDate;

      const maxQuestions = Number(req.body.maxQuestions || 4);
      const maxTotalScore = req.body.maxTotalScore
        ? Number(req.body.maxTotalScore)
        : maxQuestions * 10;

      const targetStudentIds = Array.from(
        new Set(
          (Array.isArray(req.body.studentIds) && req.body.studentIds.length > 0
            ? req.body.studentIds
            : [req.body.studentId]
          )
            .map((id) => String(id || '').trim())
            .filter(Boolean)
        )
      );

      const saveAsDraft = Boolean(req.body.saveAsDraft) && deliveryFormat === 'ASYNC_ORAL';
      const initialStatus = startNow ? 'WAITING' : saveAsDraft ? 'DRAFT' : 'SCHEDULED';
      const initialPublicationStatus = saveAsDraft ? 'DRAFT' : 'PUBLISHED';

      const createdPopulated = [];
      let primaryLink = '/student/viva';
      let sharedGeneratedQuestions = null;
      let questionGenerationError = '';

      for (let idx = 0; idx < targetStudentIds.length; idx += 1) {
        const stuId = targetStudentIds[idx];
        const viva = await Viva.create({
          subjectId: req.body.subjectId,
          facultyId: req.user._id,
          studentId: stuId,
          title: req.body.title,
          courseName: String(req.body.courseName || '').trim(),
          topics: req.body.topics || [],
          questionTypes: req.body.questionTypes || ['CONCEPTUAL', 'TECHNICAL', 'APPLICATION'],
          bloomLevels: req.body.bloomLevels || ['UNDERSTAND', 'APPLY', 'ANALYZE'],
          evaluationCriteria: String(req.body.evaluationCriteria || '').trim(),
          syllabusNotes: String(req.body.syllabusNotes || '').trim(),
          difficulty: req.body.difficulty || 'MEDIUM',
          currentDifficulty: req.body.difficulty || 'MEDIUM',
          maxQuestions,
          maxTotalScore,
          deliveryFormat,
          vivaMode,
          roomCode: makeRoomCode(),
          scheduledAt: startNow ? new Date() : validScheduledAt,
          durationMinutes: Number(req.body.durationMinutes || 20),
          instructions: String(req.body.instructions || '').trim(),
          allowTranscriptEdit: req.body.allowTranscriptEdit !== false,
          singleActiveSession: req.body.singleActiveSession !== false,
          status: initialStatus,
          publicationStatus: initialPublicationStatus,
          evaluationStatus: 'NOT_STARTED',
          meetingConfig: {
            recordingRequested,
            recordingActive: false,
            facultyConsentRecording: false,
            studentConsentRecording: false,
            transcriptionEnabled: req.body.transcriptionEnabled !== false,
            screenShareEnabled: req.body.screenShareEnabled !== false,
            allowStudentLeave: Boolean(req.body.allowStudentLeave)
          },
          participantEvents: [
            {
              userId: req.user._id,
              role: req.user.role,
              action: 'SESSION_CREATED',
              at: new Date(),
              detail: `${deliveryFormat} (${vivaMode}) viva created (${initialStatus}).`
            }
          ]
        });

        if (req.body.generateQuestionsNow && deliveryFormat === 'LIVE_VIDEO') {
          try {
            await generateLiveVivaSyllabusQuestions({
              user: req.user,
              vivaId: viva._id,
              count: maxQuestions,
              topics: req.body.topics || []
            });
          } catch (genErr) {
            questionGenerationError = String(genErr?.message || 'Unable to generate syllabus questions right now.');
          }
        } else if (req.body.generateQuestionsNow && deliveryFormat === 'ASYNC_ORAL') {
          if (sharedGeneratedQuestions && sharedGeneratedQuestions.length > 0) {
            viva.questions = sharedGeneratedQuestions.map((q) => ({ ...q }));
            viva.maxQuestions = sharedGeneratedQuestions.length;
            viva.maxTotalScore = Number(
              sharedGeneratedQuestions.reduce((sum, q) => sum + Number(q.maximumMarks || 10), 0).toFixed(2)
            );
            await viva.save();
          } else if (idx === 0) {
            try {
              const genResult = await generateVivaQuestionsForSession({
                user: req.user,
                vivaId: viva._id,
                count: maxQuestions,
                topics: req.body.topics || []
              });
              sharedGeneratedQuestions = (genResult.questions || []).map((q) =>
                typeof q.toObject === 'function' ? q.toObject() : { ...q }
              );
            } catch (genErr) {
              questionGenerationError = String(genErr?.message || 'AI question generation failed.');
            }
          }
        }

        const studentLink = deliveryFormat === 'LIVE_VIDEO' ? `/student/viva/room/${viva._id}` : '/student/viva';
        if (createdPopulated.length === 0) {
          primaryLink = studentLink;
        }

        if (!saveAsDraft) {
          await notifyUsers({
            recipientIds: [stuId],
            senderId: req.user._id,
            type: 'VIVA',
            title:
              deliveryFormat === 'LIVE_VIDEO'
                ? startNow
                  ? `Live Video Viva Starting Now: ${viva.title}`
                  : `Live Video Viva Scheduled: ${viva.title}`
                : `AI Viva Assigned: ${viva.title}`,
            message:
              deliveryFormat === 'LIVE_VIDEO'
                ? `Your faculty examiner has ${startNow ? 'opened' : 'scheduled'} a live two-way video viva (${viva.durationMinutes} min). Room Code: ${viva.roomCode}. Test your camera & microphone and join securely.`
                : `An adaptive AI oral viva ("${viva.title}", ${maxQuestions} questions, ${viva.durationMinutes} min) has been assigned to you.`,
            link: studentLink
          });
        }

        await recordAudit({
          req,
          action: 'VIVA_SESSION_CREATED',
          entityType: 'Viva',
          entityId: viva._id,
          metadata: {
            deliveryFormat,
            vivaMode,
            status: initialStatus,
            studentId: stuId,
            subjectId: String(req.body.subjectId),
            roomCode: viva.roomCode
          }
        });

        const populated = await Viva.findById(viva._id)
          .populate('subjectId', 'code name semester syllabusSummary units')
          .populate('studentId', 'name email rollNumber')
          .populate('facultyId', 'name email')
          .lean();
        createdPopulated.push(populated);
      }

      return res.status(201).json({
        viva: createdPopulated[0],
        vivas: createdPopulated,
        count: createdPopulated.length,
        joinLink: primaryLink,
        ...(questionGenerationError ? { questionGenerationError } : {})
      });
    } catch (err) {
      return next(err);
    }
  }
);

router.get('/:id', async (req, res, next) => {
  try {
    const authz = await authorizeVivaRoom({ user: req.user, vivaId: req.params.id });
    if (!authz.allowed && authz.error !== 'VIVA_CLOSED') {
      return res.status(authz.status || 403).json({ error: authz.error || 'FORBIDDEN', message: authz.message });
    }
    const viva = authz.viva || (await Viva.findById(req.params.id)
      .populate('subjectId', 'code name semester syllabusSummary units')
      .populate('studentId', 'name email rollNumber')
      .populate('facultyId', 'name email')
      .lean());
    if (!viva) return res.status(404).json({ error: 'NOT_FOUND' });

    if (req.user.role === 'STUDENT') {
      if (String(viva.studentId?._id || viva.studentId) !== String(req.user._id)) {
        return res.status(403).json({ error: 'FORBIDDEN' });
      }
      if (viva.status === 'DRAFT' || viva.publicationStatus === 'DRAFT') {
        return res.status(403).json({
          error: 'VIVA_NOT_PUBLISHED',
          message: 'This viva session has not been published yet.'
        });
      }
    }

    return res.json({
      viva: sanitizeVivaForRole(viva, req.user.role),
      liveParticipants: getActiveVivaRoomParticipants(viva._id)
    });
  } catch (err) {
    return next(err);
  }
});

// =========================================================================
// Live Video Viva Room Token, Status, Notifications & Real-Time Controls
// =========================================================================

router.post('/:id/room-token', async (req, res, next) => {
  try {
    const authz = await authorizeVivaRoom({ user: req.user, vivaId: req.params.id });
    if (!authz.allowed) {
      return res.status(authz.status || 403).json({ error: authz.error, message: authz.message });
    }
    if (['COMPLETED', 'REVIEWED', 'CANCELLED', 'MISSED'].includes(authz.viva.status)) {
      return res.status(409).json({
        error: 'VIVA_ENDED',
        message: `This viva session has already ended (${authz.viva.status}).`
      });
    }

    const roomToken = signVivaRoomToken({
      userId: req.user._id,
      role: req.user.role,
      vivaId: authz.viva._id,
      roomCode: authz.viva.roomCode,
      ttlSeconds: MEDIA_TOKEN_TTL_SECONDS
    });

    const iceServers = resolveIceServers({ userId: String(req.user._id) });
    const turnConfigured = isTurnConfigured(iceServers);
    const policy = await getInstitutionalVivaSettings();

    await recordAudit({
      req,
      action: 'LIVE_VIVA_ROOM_TOKEN_ISSUED',
      entityType: 'Viva',
      entityId: authz.viva._id,
      metadata: {
        role: req.user.role,
        slot: authz.participantSlot,
        turnConfigured
      }
    });

    return res.json({
      roomToken,
      expiresInSeconds: MEDIA_TOKEN_TTL_SECONDS,
      vivaId: String(authz.viva._id),
      roomCode: authz.viva.roomCode,
      participantSlot: authz.participantSlot,
      polite: authz.participantSlot === 'STUDENT',
      iceServers,
      turnConfigured,
      policy,
      viva: sanitizeVivaForRole(authz.viva, req.user.role)
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/status', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    const authz = await authorizeVivaRoom({ user: req.user, vivaId: req.params.id });
    if (!authz.allowed) {
      return res.status(authz.status || 403).json({ error: authz.error, message: authz.message });
    }

    const nextStatus = String(req.body?.status || '').toUpperCase();
    if (!isValidVivaTransition(authz.viva.status, nextStatus)) {
      return res.status(400).json({
        error: 'INVALID_STATE_TRANSITION',
        message: `Cannot transition viva from ${authz.viva.status} to ${nextStatus}.`
      });
    }

    const updates = { status: nextStatus };
    if (nextStatus === 'LIVE' && !authz.viva.startedAt) updates.startedAt = new Date();
    if (['COMPLETED', 'CANCELLED', 'MISSED'].includes(nextStatus)) {
      updates.endedAt = new Date();
      updates['meetingConfig.recordingActive'] = false;
    }

    const updated = await Viva.findByIdAndUpdate(
      req.params.id,
      {
        $set: updates,
        $push: {
          participantEvents: {
            userId: req.user._id,
            role: req.user.role,
            action: `STATUS_${nextStatus}`,
            at: new Date(),
            detail: String(req.body?.reason || `Session transitioned to ${nextStatus}.`)
          }
        }
      },
      { returnDocument: 'after' }
    )
      .populate('subjectId', 'code name semester syllabusSummary units')
      .populate('studentId', 'name email rollNumber')
      .populate('facultyId', 'name email')
      .lean();

    if (['COMPLETED', 'CANCELLED'].includes(nextStatus)) {
      forceEndVivaRoom(updated._id, String(req.body?.reason || `Viva session ${nextStatus.toLowerCase()} by faculty.`));
    } else {
      emitVivaRoomEvent(updated._id, 'viva:status-updated', {
        status: nextStatus,
        startedAt: updated.startedAt
      });
    }

    if (nextStatus === 'WAITING' || nextStatus === 'LIVE') {
      await notifyUsers({
        recipientIds: [updated.studentId?._id || updated.studentId],
        senderId: req.user._id,
        type: 'VIVA',
        title: `Join Live Video Viva Now: ${updated.title}`,
        message: `Your examiner is waiting in the live viva room (${updated.roomCode}). Join now.`,
        link: `/student/viva/room/${updated._id}`
      });
    }

    await recordAudit({
      req,
      action: 'LIVE_VIVA_STATUS_CHANGED',
      entityType: 'Viva',
      entityId: updated._id,
      metadata: { from: authz.viva.status, to: nextStatus }
    });

    return res.json({ viva: updated });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/share-invite', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    const authz = await authorizeVivaRoom({ user: req.user, vivaId: req.params.id });
    if (!authz.allowed) {
      return res.status(authz.status || 403).json({ error: authz.error, message: authz.message });
    }
    const viva = authz.viva;
    const link = `/student/viva/room/${viva._id}`;

    await notifyUsers({
      recipientIds: [viva.studentId?._id || viva.studentId],
      senderId: req.user._id,
      type: 'VIVA',
      title: `Live Viva Room Invite: ${viva.title}`,
      message: `${req.user.name} invited you to join the live video viva room (${viva.roomCode}).`,
      link
    });

    await recordAudit({
      req,
      action: 'LIVE_VIVA_INVITE_SENT',
      entityType: 'Viva',
      entityId: viva._id,
      metadata: { studentId: String(viva.studentId?._id || viva.studentId), roomCode: viva.roomCode }
    });

    return res.json({ ok: true, link, roomCode: viva.roomCode });
  } catch (err) {
    return next(err);
  }
});

// =========================================================================
// Live Viva AI Examiner Endpoints (Faculty / Admin ONLY)
// =========================================================================

router.post('/:id/syllabus-questions', authorizeRoles('ADMIN', 'FACULTY'), aiRateLimiter, async (req, res, next) => {
  try {
    const authz = await authorizeVivaRoom({ user: req.user, vivaId: req.params.id });
    if (!authz.allowed) {
      return res.status(authz.status || 403).json({ error: authz.error, message: authz.message });
    }
    const result = await generateLiveVivaSyllabusQuestions({
      user: req.user,
      vivaId: req.params.id,
      count: req.body?.count,
      topics: Array.isArray(req.body?.topics) ? req.body.topics : []
    });
    return res.json({ viva: result.viva, generated: result.generated });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/questions/:questionId/ask', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    const authz = await authorizeVivaRoom({ user: req.user, vivaId: req.params.id });
    if (!authz.allowed) {
      return res.status(authz.status || 403).json({ error: authz.error, message: authz.message });
    }
    const viva = await Viva.findById(req.params.id);
    if (!viva) return res.status(404).json({ error: 'NOT_FOUND' });

    const q = viva.syllabusQuestions.find((item) => item.questionId === req.params.questionId);
    if (!q) return res.status(404).json({ error: 'QUESTION_NOT_FOUND', message: 'Viva question not found.' });

    q.asked = true;
    q.askedAt = new Date();
    viva.activePromptQuestion = q.question;
    await viva.save();

    emitVivaRoomEvent(viva._id, 'viva:question-prompt', {
      questionId: q.questionId,
      question: q.question,
      topic: q.topic,
      askedBy: req.user.name,
      askedAt: q.askedAt.toISOString()
    });

    return res.json({ viva, question: q });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/ai-suggest', authorizeRoles('ADMIN', 'FACULTY'), aiRateLimiter, async (req, res, next) => {
  try {
    const authz = await authorizeVivaRoom({ user: req.user, vivaId: req.params.id });
    if (!authz.allowed) {
      return res.status(authz.status || 403).json({ error: authz.error, message: authz.message });
    }
    const result = await suggestLiveVivaFollowUp({
      user: req.user,
      vivaId: req.params.id,
      latestAnswer: req.body?.latestAnswer || '',
      currentQuestion: req.body?.currentQuestion || ''
    });
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/ai-report', authorizeRoles('ADMIN', 'FACULTY'), aiRateLimiter, async (req, res, next) => {
  try {
    const authz = await authorizeVivaRoom({ user: req.user, vivaId: req.params.id });
    if (!authz.allowed) {
      return res.status(authz.status || 403).json({ error: authz.error, message: authz.message });
    }
    const result = await generateLiveVivaFinalReport({
      user: req.user,
      vivaId: req.params.id
    });
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

router.patch('/:id/notes', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    const authz = await authorizeVivaRoom({ user: req.user, vivaId: req.params.id });
    if (!authz.allowed) {
      return res.status(authz.status || 403).json({ error: authz.error, message: authz.message });
    }
    const notes = String(req.body?.privateFacultyNotes ?? '').slice(0, 10000);
    const updated = await Viva.findByIdAndUpdate(
      req.params.id,
      { $set: { privateFacultyNotes: notes } },
      { returnDocument: 'after' }
    ).lean();
    return res.json({ viva: updated });
  } catch (err) {
    return next(err);
  }
});

// =========================================================================
// Live Transcription (Authorized Participants)
// =========================================================================

router.post('/:id/transcript', async (req, res, next) => {
  try {
    const authz = await authorizeVivaRoom({ user: req.user, vivaId: req.params.id });
    if (!authz.allowed) {
      return res.status(authz.status || 403).json({ error: authz.error, message: authz.message });
    }
    if (authz.viva.meetingConfig?.transcriptionEnabled === false) {
      return res.status(403).json({
        error: 'TRANSCRIPTION_DISABLED',
        message: 'Live transcription is disabled for this viva session.'
      });
    }
    const text = String(req.body?.text || '').trim().slice(0, 3000);
    if (!text) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Transcript text is required.' });
    }

    const entry = {
      entryId: `TR-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      speakerRole: req.user.role === 'STUDENT' ? 'STUDENT' : 'FACULTY',
      speakerName: req.user.name,
      text,
      source: ['GEMINI_STT', 'WEB_SPEECH', 'MANUAL'].includes(req.body?.source) ? req.body.source : 'WEB_SPEECH',
      timestamp: new Date()
    };

    await Viva.findByIdAndUpdate(req.params.id, {
      $push: { liveTranscript: entry }
    });

    emitVivaRoomEvent(req.params.id, 'viva:transcript-entry', { entry });
    return res.status(201).json({ entry });
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/:id/live-transcribe',
  aiRateLimiter,
  audioUpload.single('audio'),
  async (req, res, next) => {
    try {
      const authz = await authorizeVivaRoom({ user: req.user, vivaId: req.params.id });
      if (!authz.allowed) {
        return res.status(authz.status || 403).json({ error: authz.error, message: authz.message });
      }
      if (!req.file?.buffer) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Audio clip is required.' });
      }
      const mimeType = String(req.file.mimetype || 'audio/webm').split(';')[0].trim().replace('video/webm', 'audio/webm');
      const stt = await transcribeAudioWithGemini({
        user: req.user,
        audioBuffer: req.file.buffer,
        mimeType,
        metadata: { vivaId: String(authz.viva._id), mode: 'LIVE_VIVA' }
      });

      const speakerRole =
        req.body?.speakerRole === 'STUDENT' || req.user.role === 'STUDENT' ? 'STUDENT' : 'FACULTY';
      const speakerName =
        speakerRole === 'STUDENT'
          ? authz.viva.studentId?.name || 'Student'
          : req.user.name;

      let entry = null;
      if (stt.transcript && stt.transcript.trim()) {
        entry = {
          entryId: `TR-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          speakerRole,
          speakerName,
          text: stt.transcript.trim(),
          source: 'GEMINI_STT',
          timestamp: new Date()
        };
        await Viva.findByIdAndUpdate(req.params.id, { $push: { liveTranscript: entry } });
        emitVivaRoomEvent(req.params.id, 'viva:transcript-entry', { entry });
      }

      return res.json({ transcript: stt.transcript || '', model: stt.model, entry });
    } catch (err) {
      return next(err);
    }
  }
);

// =========================================================================
// Consented, Institutional-Policy-Gated Recording Controls & Secure Access
// =========================================================================

router.post('/:id/recording-consent', async (req, res, next) => {
  try {
    const authz = await authorizeVivaRoom({ user: req.user, vivaId: req.params.id });
    if (!authz.allowed) {
      return res.status(authz.status || 403).json({ error: authz.error, message: authz.message });
    }
    const policy = await getInstitutionalVivaSettings();
    const consent = Boolean(req.body?.consent);
    const setActive = req.body?.recordingActive;

    const field = req.user.role === 'STUDENT' ? 'meetingConfig.studentConsentRecording' : 'meetingConfig.facultyConsentRecording';
    const updates = { [field]: consent };

    const nextMeetingConfig = {
      ...(authz.viva.meetingConfig || {}),
      [req.user.role === 'STUDENT' ? 'studentConsentRecording' : 'facultyConsentRecording']: consent
    };

    if (setActive !== undefined) {
      if (req.user.role === 'STUDENT') {
        return res.status(403).json({ error: 'FORBIDDEN', message: 'Only faculty can start or stop recording.' });
      }
      if (setActive === true) {
        const check = canActivateVivaRecording({ settings: policy, meetingConfig: nextMeetingConfig });
        if (!check.allowed) {
          return res.status(403).json({ error: 'RECORDING_NOT_AUTHORIZED', message: check.reason });
        }
        updates['meetingConfig.recordingActive'] = true;
      } else {
        updates['meetingConfig.recordingActive'] = false;
      }
    } else if (!consent) {
      // Withdrawing consent immediately stops active recording
      updates['meetingConfig.recordingActive'] = false;
    }

    const updated = await Viva.findByIdAndUpdate(
      req.params.id,
      { $set: updates },
      { returnDocument: 'after' }
    ).lean();

    emitVivaRoomEvent(req.params.id, 'viva:recording-state', {
      recordingActive: Boolean(updated.meetingConfig?.recordingActive),
      facultyConsentRecording: Boolean(updated.meetingConfig?.facultyConsentRecording),
      studentConsentRecording: Boolean(updated.meetingConfig?.studentConsentRecording),
      updatedByRole: req.user.role
    });

    await recordAudit({
      req,
      action: 'LIVE_VIVA_RECORDING_CONSENT_UPDATED',
      entityType: 'Viva',
      entityId: updated._id,
      metadata: updates
    });

    return res.json({ meetingConfig: updated.meetingConfig });
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/:id/recordings',
  authorizeRoles('ADMIN', 'FACULTY'),
  recordingUpload.single('recording'),
  async (req, res, next) => {
    try {
      const authz = await authorizeVivaRoom({ user: req.user, vivaId: req.params.id });
      if (!authz.allowed) {
        return res.status(authz.status || 403).json({ error: authz.error, message: authz.message });
      }
      const policy = await getInstitutionalVivaSettings();
      const check = canActivateVivaRecording({ settings: policy, meetingConfig: authz.viva.meetingConfig });
      if (!check.allowed) {
        return res.status(403).json({ error: 'RECORDING_NOT_AUTHORIZED', message: check.reason });
      }
      if (!req.file?.buffer) {
        return res.status(400).json({ error: 'FILE_REQUIRED', message: 'Recording media file is required.' });
      }

      ensureRecordingsDir();
      const recordingId = `REC-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
      const mimeType = String(req.file.mimetype || 'video/webm').split(';')[0].trim();
      const ext = mimeType.includes('mp4') ? 'mp4' : 'webm';
      const safeFileName = `${String(authz.viva._id)}-${recordingId}.${ext}`;
      const destPath = resolveConfinedRecordingPath(safeFileName);
      fs.writeFileSync(destPath, req.file.buffer);

      const expiresAt = new Date(Date.now() + policy.vivaRecordingRetentionDays * 24 * 60 * 60 * 1000);
      const recordMeta = {
        recordingId,
        fileName: safeFileName,
        storedPath: safeFileName,
        mimeType,
        sizeBytes: req.file.buffer.length,
        durationSeconds: Math.max(0, Number(req.body?.durationSeconds || 0)),
        recordedBy: req.user._id,
        consentedByFaculty: true,
        consentedByStudent: true,
        expiresAt,
        createdAt: new Date()
      };

      const updated = await Viva.findByIdAndUpdate(
        req.params.id,
        {
          $push: { recordings: recordMeta },
          $set: { 'meetingConfig.recordingActive': false }
        },
        { returnDocument: 'after' }
      ).lean();

      emitVivaRoomEvent(req.params.id, 'viva:recording-state', {
        recordingActive: false,
        facultyConsentRecording: Boolean(updated.meetingConfig?.facultyConsentRecording),
        studentConsentRecording: Boolean(updated.meetingConfig?.studentConsentRecording)
      });

      await recordAudit({
        req,
        action: 'LIVE_VIVA_RECORDING_SAVED',
        entityType: 'Viva',
        entityId: updated._id,
        metadata: { recordingId, sizeBytes: recordMeta.sizeBytes, expiresAt }
      });

      return res.status(201).json({ recording: recordMeta });
    } catch (err) {
      return next(err);
    }
  }
);

router.get('/:id/recordings/:recordingId', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    const authz = await authorizeVivaRoom({ user: req.user, vivaId: req.params.id });
    if (!authz.allowed) {
      return res.status(authz.status || 403).json({ error: authz.error, message: authz.message });
    }
    const rec = (authz.viva.recordings || []).find((r) => r.recordingId === req.params.recordingId);
    if (!rec) return res.status(404).json({ error: 'RECORDING_NOT_FOUND' });

    const filePath = resolveConfinedRecordingPath(rec.storedPath);
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'RECORDING_FILE_MISSING' });
    }

    res.setHeader('Content-Type', rec.mimeType || 'video/webm');
    res.setHeader('Content-Disposition', `inline; filename="${path.basename(rec.fileName)}"`);
    return fs.createReadStream(filePath).pipe(res);
  } catch (err) {
    return next(err);
  }
});

router.delete('/:id/recordings/:recordingId', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    const authz = await authorizeVivaRoom({ user: req.user, vivaId: req.params.id });
    if (!authz.allowed) {
      return res.status(authz.status || 403).json({ error: authz.error, message: authz.message });
    }
    const rec = (authz.viva.recordings || []).find((r) => r.recordingId === req.params.recordingId);
    if (!rec) return res.status(404).json({ error: 'RECORDING_NOT_FOUND' });

    try {
      const filePath = resolveConfinedRecordingPath(rec.storedPath);
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch {
      // Ignore missing physical file during retention delete
    }

    await Viva.findByIdAndUpdate(req.params.id, {
      $pull: { recordings: { recordingId: req.params.recordingId } }
    });

    await recordAudit({
      req,
      action: 'LIVE_VIVA_RECORDING_DELETED',
      entityType: 'Viva',
      entityId: authz.viva._id,
      metadata: { recordingId: req.params.recordingId }
    });

    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

// =========================================================================
// End Live Viva & Submit Official Faculty Evaluation / Marks
// =========================================================================

router.post('/:id/complete-evaluate', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    const authz = await authorizeVivaRoom({ user: req.user, vivaId: req.params.id });
    if (!authz.allowed) {
      return res.status(authz.status || 403).json({ error: authz.error, message: authz.message });
    }

    const viva = await Viva.findById(req.params.id);
    if (!viva) return res.status(404).json({ error: 'NOT_FOUND' });

    const hasMarks = req.body?.facultyFinalScore !== undefined && req.body?.facultyFinalScore !== null && req.body?.facultyFinalScore !== '';
    let normalizedScore = viva.facultyFinalScore;

    if (hasMarks) {
      const check = validateVivaMarksSubmission({
        facultyFinalScore: req.body.facultyFinalScore,
        maxTotalScore: viva.maxTotalScore
      });
      if (!check.valid) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: check.error });
      }
      normalizedScore = check.normalizedScore;
    }

    const publish = Boolean(req.body?.publish);
    viva.endedAt = viva.endedAt || new Date();
    viva.meetingConfig.recordingActive = false;
    if (req.body?.privateFacultyNotes !== undefined) {
      viva.privateFacultyNotes = String(req.body.privateFacultyNotes || '').slice(0, 10000);
    }
    if (req.body?.facultyRemarks !== undefined) {
      viva.facultyRemarks = String(req.body.facultyRemarks || '').slice(0, 3000);
    }
    if (hasMarks) {
      viva.facultyFinalScore = normalizedScore;
      viva.status = 'REVIEWED';
      viva.reviewedBy = req.user._id;
      viva.reviewedAt = new Date();
      if (publish) {
        viva.published = true;
        viva.publishedAt = new Date();
      }
    } else {
      viva.status = 'COMPLETED';
    }

    viva.participantEvents.push({
      userId: req.user._id,
      role: req.user.role,
      action: hasMarks ? 'COMPLETED_AND_EVALUATED' : 'SESSION_COMPLETED',
      at: new Date(),
      detail: hasMarks ? `Final score: ${normalizedScore}/${viva.maxTotalScore}` : 'Session ended by faculty.'
    });

    await viva.save();

    forceEndVivaRoom(viva._id, 'Live viva examination completed by faculty.');

    if (publish && hasMarks) {
      await notifyUsers({
        recipientIds: [viva.studentId],
        senderId: req.user._id,
        type: 'VIVA',
        title: `Live Viva Result Published: ${viva.title}`,
        message: `Your faculty-approved viva score (${normalizedScore}/${viva.maxTotalScore}) has been published.`,
        link: '/student/viva'
      });
    }

    await recordAudit({
      req,
      action: 'LIVE_VIVA_COMPLETED_EVALUATED',
      entityType: 'Viva',
      entityId: viva._id,
      metadata: {
        status: viva.status,
        facultyFinalScore: viva.facultyFinalScore,
        published: viva.published
      }
    });

    const populated = await Viva.findById(viva._id)
      .populate('subjectId', 'code name semester syllabusSummary units')
      .populate('studentId', 'name email rollNumber')
      .populate('facultyId', 'name email')
      .lean();

    return res.json({ viva: populated });
  } catch (err) {
    return next(err);
  }
});

// =========================================================================
// Async Grounded AI Oral Viva Routes (Question Studio, Drafts, Evaluation)
// =========================================================================

router.post('/:id/generate-questions', authorizeRoles('ADMIN', 'FACULTY'), aiRateLimiter, async (req, res, next) => {
  try {
    const authz = await authorizeVivaRoom({ user: req.user, vivaId: req.params.id });
    if (!authz.allowed && authz.error !== 'VIVA_CLOSED') {
      return res.status(authz.status || 403).json({ error: authz.error, message: authz.message });
    }

    const result = await generateVivaQuestionsForSession({
      user: req.user,
      vivaId: req.params.id,
      count: req.body?.count,
      topics: Array.isArray(req.body?.topics) ? req.body.topics : undefined,
      difficulty: req.body?.difficulty,
      questionTypes: Array.isArray(req.body?.questionTypes) ? req.body.questionTypes : undefined,
      bloomLevels: Array.isArray(req.body?.bloomLevels) ? req.body.bloomLevels : undefined,
      instructions: req.body?.instructions
    });

    await recordAudit({
      req,
      action: 'VIVA_AI_QUESTIONS_GENERATED',
      entityType: 'Viva',
      entityId: result.viva._id,
      metadata: {
        questionCount: result.questions.length,
        model: result.model || '',
        provider: result.provider || ''
      }
    });

    const populated = await Viva.findById(result.viva._id)
      .populate('subjectId', 'code name semester syllabusSummary units')
      .populate('studentId', 'name email rollNumber')
      .populate('facultyId', 'name email')
      .lean();

    return res.json({
      viva: populated,
      questions: populated.questions || [],
      model: result.model,
      provider: result.provider
    });
  } catch (err) {
    return next(err);
  }
});

router.patch('/:id/questions', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    const authz = await authorizeVivaRoom({ user: req.user, vivaId: req.params.id });
    if (!authz.allowed && authz.error !== 'VIVA_CLOSED') {
      return res.status(authz.status || 403).json({ error: authz.error, message: authz.message });
    }

    const updated = await updateVivaQuestions({
      user: req.user,
      vivaId: req.params.id,
      questions: req.body?.questions
    });

    await recordAudit({
      req,
      action: 'VIVA_QUESTIONS_UPDATED',
      entityType: 'Viva',
      entityId: updated._id,
      metadata: {
        questionCount: (updated.questions || []).length,
        maxTotalScore: updated.maxTotalScore
      }
    });

    const populated = await Viva.findById(updated._id)
      .populate('subjectId', 'code name semester syllabusSummary units')
      .populate('studentId', 'name email rollNumber')
      .populate('facultyId', 'name email')
      .lean();

    return res.json({ viva: populated, questions: populated.questions || [] });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/publish', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    const authz = await authorizeVivaRoom({ user: req.user, vivaId: req.params.id });
    if (!authz.allowed && authz.error !== 'VIVA_CLOSED') {
      return res.status(authz.status || 403).json({ error: authz.error, message: authz.message });
    }

    const published = await publishVivaSession({
      user: req.user,
      vivaId: req.params.id,
      allowAdaptiveWithoutPreset: Boolean(req.body?.allowAdaptiveWithoutPreset)
    });

    await recordAudit({
      req,
      action: 'VIVA_SESSION_PUBLISHED',
      entityType: 'Viva',
      entityId: published._id,
      metadata: {
        status: published.status,
        publicationStatus: published.publicationStatus,
        questionCount: (published.questions || []).length
      }
    });

    return res.json({ viva: published });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/evaluate-pending', authorizeRoles('ADMIN', 'FACULTY'), aiRateLimiter, async (req, res, next) => {
  try {
    const authz = await authorizeVivaRoom({ user: req.user, vivaId: req.params.id });
    if (!authz.allowed && authz.error !== 'VIVA_CLOSED') {
      return res.status(authz.status || 403).json({ error: authz.error, message: authz.message });
    }

    const result = await evaluatePendingVivaAnswers({
      user: req.user,
      vivaId: req.params.id
    });

    await recordAudit({
      req,
      action: 'VIVA_PENDING_ANSWERS_EVALUATED',
      entityType: 'Viva',
      entityId: result.viva._id,
      metadata: {
        evaluatedCount: result.evaluatedCount,
        remainingPending: result.remainingPending
      }
    });

    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

router.patch('/:id/draft', authorizeRoles('STUDENT'), async (req, res, next) => {
  try {
    const draft = await saveVivaAnswerDraft({
      user: req.user,
      vivaId: req.params.id,
      answerText: req.body?.answer ?? req.body?.draftAnswer ?? '',
      questionId: String(req.body?.questionId || '').trim(),
      questionNumber: req.body?.questionNumber ?? null
    });
    return res.json({ draft });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/start', authorizeRoles('STUDENT'), aiRateLimiter, async (req, res, next) => {
  try {
    const viva = await startGroundedVivaSession({ user: req.user, vivaId: req.params.id });
    return res.json({ viva: sanitizeVivaForRole(viva, 'STUDENT') });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/tts', aiRateLimiter, async (req, res, next) => {
  try {
    const authz = await authorizeVivaRoom({ user: req.user, vivaId: req.params.id });
    if (!authz.allowed && authz.error !== 'VIVA_CLOSED') {
      return res.status(authz.status || 403).json({ error: authz.error || 'FORBIDDEN', message: authz.message });
    }
    const text = String(req.body?.text || '').trim();
    if (!text) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Text is required for examiner speech.' });
    }
    const voiceName = String(req.body?.voiceName || 'Kore').trim();
    const tts = await synthesizeSpeechWithGemini({
      text,
      voiceName,
      metadata: { vivaId: String(req.params.id) }
    });
    return res.json(tts);
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/complete', authorizeRoles('STUDENT'), async (req, res, next) => {
  try {
    const reason = String(req.body?.reason || 'Completed by student.').slice(0, 300);
    const viva = await completeGroundedVivaSession({
      user: req.user,
      vivaId: req.params.id,
      reason
    });
    return res.json({ viva: sanitizeVivaForRole(viva, 'STUDENT') });
  } catch (err) {
    return next(err);
  }
});

router.get('/:id/report', async (req, res, next) => {
  try {
    const viva = await Viva.findById(req.params.id)
      .populate('subjectId', 'code name semester syllabusSummary units')
      .populate('studentId', 'name email rollNumber')
      .populate('facultyId', 'name email')
      .lean();
    if (!viva) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Viva session not found.' });
    }

    if (req.user.role === 'STUDENT') {
      if (String(viva.studentId?._id || viva.studentId) !== String(req.user._id)) {
        return res.status(403).json({ error: 'FORBIDDEN', message: 'You cannot view another student\'s viva report.' });
      }
      if (!['COMPLETED', 'REVIEWED'].includes(viva.status)) {
        return res.status(409).json({
          error: 'REPORT_NOT_READY',
          message: 'Complete the viva examination before viewing or downloading the report.'
        });
      }
    } else if (req.user.role === 'FACULTY') {
      const ids = await getFacultySubjectIds(req.user._id);
      const subjId = String(viva.subjectId?._id || viva.subjectId);
      if (!ids.includes(subjId) && String(viva.facultyId?._id || viva.facultyId) !== String(req.user._id)) {
        return res.status(403).json({ error: 'FORBIDDEN', message: 'You are not assigned to this subject.' });
      }
    }

    const report = buildVivaReportPayload(viva, { role: req.user.role });
    const format = String(req.query.format || 'json').toLowerCase();
    const safeSlug = String(viva.title || 'viva-report')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48) || 'viva-report';

    if (format === 'csv') {
      const csv = buildVivaReportCsv(report);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${safeSlug}-report.csv"`);
      return res.send(csv);
    }

    if (format === 'pdf') {
      const pdfBuf = await generateVivaReportPdfBuffer(report);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${safeSlug}-report.pdf"`);
      return res.send(pdfBuf);
    }

    return res.json({ report });
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/:id/transcribe',
  authorizeRoles('STUDENT'),
  aiRateLimiter,
  audioUpload.single('audio'),
  async (req, res, next) => {
    try {
      if (!req.file?.buffer || req.file.buffer.length < 100) {
        return res.status(400).json({
          error: 'EMPTY_AUDIO',
          message: 'Recorded audio is empty or too short. Please speak clearly for at least 1 second or type your response.'
        });
      }
      const mimeType = String(req.file.mimetype || 'audio/webm').split(';')[0].trim().replace('video/webm', 'audio/webm');
      const result = await transcribeVivaAudioResponse({
        user: req.user,
        vivaId: req.params.id,
        audioBuffer: req.file.buffer,
        mimeType
      });
      return res.json({
        transcript: result.transcript,
        model: result.model
      });
    } catch (err) {
      return next(err);
    }
  }
);

router.post('/:id/answer', authorizeRoles('STUDENT'), aiRateLimiter, async (req, res, next) => {
  try {
    const answerText = String(req.body?.answer || '').trim();
    const responseMode = req.body?.responseMode === 'VOICE' ? 'VOICE' : 'TEXT';
    const transcript = String(req.body?.transcript || '');
    const audioDurationSeconds = Number(req.body?.audioDurationSeconds || 0);
    const questionId = String(req.body?.questionId || '').trim();
    const questionNumber = req.body?.questionNumber ?? null;

    const viva = await submitGroundedVivaAnswer({
      user: req.user,
      vivaId: req.params.id,
      answerText,
      responseMode,
      transcript,
      audioDurationSeconds,
      questionId,
      questionNumber
    });

    const evaluationPending = (viva.turns || []).some(
      (t) => Boolean(t.answeredAt) && ['PENDING', 'PENDING_AI_EVALUATION'].includes(t.evaluationStatus)
    );

    if (viva.status === 'COMPLETED') {
      dispatchN8nEvent({
        eventType: 'VIVA_COMPLETED',
        payload: {
          vivaId: String(viva._id),
          studentId: String(viva.studentId),
          aiSuggestedTotalScore: viva.aiSuggestedTotalScore,
          maxTotalScore: viva.maxTotalScore,
          evaluationStatus: viva.evaluationStatus
        }
      }).catch(() => {});
    }
    return res.json({ viva: sanitizeVivaForRole(viva, 'STUDENT'), evaluationPending });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/review', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    const existing = await Viva.findById(req.params.id).lean();
    if (!existing) return res.status(404).json({ error: 'NOT_FOUND' });

    if (req.user.role === 'FACULTY') {
      const ids = await getFacultySubjectIds(req.user._id);
      if (!ids.includes(String(existing.subjectId)) && String(existing.facultyId) !== String(req.user._id)) {
        return res.status(403).json({ error: 'FORBIDDEN' });
      }
    }

    const viva = await reviewAndApproveViva({
      user: req.user,
      vivaId: req.params.id,
      facultyFinalScore: req.body?.facultyFinalScore,
      facultyRemarks: req.body?.facultyRemarks || '',
      turnOverrides: req.body?.turnOverrides || [],
      publish: req.body?.publish !== false
    });

    await recordAudit({
      req,
      action: 'VIVA_FACULTY_REVIEWED',
      entityType: 'Viva',
      entityId: viva._id,
      metadata: {
        facultyFinalScore: viva.facultyFinalScore,
        published: viva.published
      }
    });

    dispatchN8nEvent({
      eventType: 'VIVA_REVIEWED',
      payload: {
        vivaId: String(viva._id),
        facultyFinalScore: viva.facultyFinalScore,
        published: viva.published
      }
    }).catch(() => {});

    return res.json({ viva });
  } catch (err) {
    return next(err);
  }
});

export default router;
