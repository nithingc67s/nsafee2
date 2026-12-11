import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { env } from '../config/env.js';
import Examination from '../models/Examination.js';
import ExamAttempt from '../models/ExamAttempt.js';
import FacultyAssignment from '../models/FacultyAssignment.js';
import ProctoringSession from '../models/ProctoringSession.js';
import SystemSettings from '../models/SystemSettings.js';
import Viva from '../models/Viva.js';

export const MEDIA_TOKEN_TTL_SECONDS = 600; // 10 minutes short-lived room access token

export function buildExamRoomName(examId) {
  return `exam:${String(examId)}`;
}

export function buildVivaRoomName(vivaId) {
  return `viva:${String(vivaId)}`;
}

/**
 * Generates RFC 5766 / coturn time-limited HMAC-SHA1 ephemeral TURN credentials
 * so static TURN secrets are never exposed to browsers.
 */
export function generateEphemeralTurnCredentials({
  userId = 'nsafee-user',
  sharedSecret = env.TURN_SHARED_SECRET,
  ttlSeconds = env.TURN_CREDENTIAL_TTL_SECONDS
} = {}) {
  if (!sharedSecret) return null;
  const expiresAt = Math.floor(Date.now() / 1000) + Math.max(60, Number(ttlSeconds) || 600);
  const safeId = String(userId || 'peer').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'peer';
  const username = `${expiresAt}:${safeId}`;
  const credential = crypto.createHmac('sha1', sharedSecret).update(username).digest('base64');
  return { username, credential, expiresAt };
}

export function resolveIceServers({ userId = '' } = {}) {
  const servers = [];
  const raw = env.WEBRTC_ICE_SERVERS;
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        servers.push(...parsed);
      }
    } catch {
      const urls = raw
        .split(',')
        .map((u) => u.trim())
        .filter(Boolean);
      if (urls.length > 0) {
        servers.push(...urls.map((u) => ({ urls: u })));
      }
    }
  }

  if (servers.length === 0) {
    servers.push(
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' }
    );
  }

  const turnUrls = (env.TURN_SERVER_URLS || '')
    .split(',')
    .map((u) => u.trim())
    .filter((u) => /^turns?:/i.test(u));

  if (turnUrls.length > 0) {
    if (env.TURN_SHARED_SECRET) {
      const ephemeral = generateEphemeralTurnCredentials({ userId });
      if (ephemeral) {
        servers.push({
          urls: turnUrls,
          username: ephemeral.username,
          credential: ephemeral.credential
        });
      }
    } else if (env.TURN_USERNAME && env.TURN_CREDENTIAL) {
      servers.push({
        urls: turnUrls,
        username: env.TURN_USERNAME,
        credential: env.TURN_CREDENTIAL
      });
    }
  }

  return servers;
}

export function isTurnConfigured(iceServers = null) {
  const list = Array.isArray(iceServers) ? iceServers : resolveIceServers();
  return list.some((entry) => {
    const urls = Array.isArray(entry?.urls) ? entry.urls : [entry?.urls];
    return urls.some((u) => /^turns?:/i.test(String(u || '')));
  });
}

export function isLiveKitConfigured() {
  return Boolean(env.LIVEKIT_URL && env.LIVEKIT_API_KEY && env.LIVEKIT_API_SECRET);
}

/**
 * Generates a LiveKit-compatible HS256 JWT with strict room grants when LiveKit SFU is configured.
 */
export function issueLiveKitAccessToken({
  identity,
  name,
  roomName,
  canPublish = false,
  canSubscribe = false,
  ttlSeconds = MEDIA_TOKEN_TTL_SECONDS
}) {
  if (!isLiveKitConfigured()) return null;
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = {
    iss: env.LIVEKIT_API_KEY,
    sub: String(identity),
    name: String(name || identity),
    nbf: nowSec - 5,
    exp: nowSec + ttlSeconds,
    video: {
      room: roomName,
      roomJoin: true,
      canPublish: Boolean(canPublish),
      canSubscribe: Boolean(canSubscribe),
      canPublishData: false
    }
  };
  return jwt.sign(payload, env.LIVEKIT_API_SECRET, { algorithm: 'HS256' });
}

export function signProctoringMediaToken({
  userId,
  role,
  examId,
  sessionId = '',
  attemptId = '',
  canPublish = false,
  canSubscribe = false,
  ttlSeconds = MEDIA_TOKEN_TTL_SECONDS
}) {
  return jwt.sign(
    {
      sub: String(userId),
      role: String(role),
      examId: String(examId),
      roomName: buildExamRoomName(examId),
      sessionId: sessionId ? String(sessionId) : '',
      attemptId: attemptId ? String(attemptId) : '',
      canPublish: Boolean(canPublish),
      canSubscribe: Boolean(canSubscribe),
      purpose: 'PROCTORING_LIVE_MEDIA'
    },
    env.JWT_MEDIA_SECRET,
    { expiresIn: ttlSeconds }
  );
}

export function verifyProctoringMediaToken(token) {
  return jwt.verify(token, env.JWT_MEDIA_SECRET);
}

export function resolveTransportConfig(settings = null) {
  const pref = String(settings?.videoTransportMode || 'auto').toLowerCase();
  const sfuReady = isLiveKitConfigured();
  const useLiveKit = pref === 'livekit' ? sfuReady : pref === 'auto' && sfuReady;
  return {
    transportMode: useLiveKit ? 'LIVEKIT_SFU' : 'WEBRTC_SIGNALING',
    sfuConfigured: sfuReady,
    livekitUrl: useLiveKit ? env.LIVEKIT_URL : null,
    iceServers: resolveIceServers()
  };
}

/**
 * Authoritative RBAC check for examination live video room access.
 * - ADMIN: allowed to subscribe to any examination
 * - FACULTY: allowed to subscribe ONLY to assigned subjects or exams created by them
 * - STUDENT: allowed to publish ONLY their own camera during their own active (IN_PROGRESS) attempt
 */
export async function authorizeExamVideoRoom({ user, examId, attemptId = null }) {
  if (!user?._id || !examId || !mongoose.Types.ObjectId.isValid(String(examId))) {
    return { allowed: false, status: 400, error: 'INVALID_EXAM_ID', message: 'Invalid examination ID.' };
  }

  const [exam, settings] = await Promise.all([
    Examination.findById(examId).select('title subjectId createdBy status proctoringConfig').lean(),
    SystemSettings.findOne({ key: 'default' }).lean()
  ]);

  if (!exam) {
    return { allowed: false, status: 404, error: 'NOT_FOUND', message: 'Examination not found.' };
  }

  if (settings && settings.liveVideoEnabled === false) {
    return {
      allowed: false,
      status: 403,
      error: 'LIVE_VIDEO_DISABLED',
      message: 'Live video proctoring is disabled by system policy.'
    };
  }

  const maxConcurrentSubscriptions = Math.max(
    4,
    Math.min(50, Number(settings?.maxGridSubscriptions) || 20)
  );
  const retainRawVideo = Boolean(settings?.retainRawVideo);

  if (user.role === 'ADMIN') {
    return {
      allowed: true,
      role: 'ADMIN',
      canPublish: false,
      canSubscribe: true,
      exam,
      settings,
      maxConcurrentSubscriptions,
      retainRawVideo
    };
  }

  if (user.role === 'FACULTY') {
    const isCreator = String(exam.createdBy) === String(user._id);
    if (!isCreator) {
      const assigned = await FacultyAssignment.exists({
        facultyId: user._id,
        subjectId: exam.subjectId
      });
      if (!assigned) {
        return {
          allowed: false,
          status: 403,
          error: 'FORBIDDEN',
          message: 'Not assigned to monitor this examination.'
        };
      }
    }
    return {
      allowed: true,
      role: 'FACULTY',
      canPublish: false,
      canSubscribe: true,
      exam,
      settings,
      maxConcurrentSubscriptions,
      retainRawVideo
    };
  }

  if (user.role === 'STUDENT') {
    if (exam.proctoringConfig?.enabled === false) {
      return {
        allowed: false,
        status: 403,
        error: 'PROCTORING_DISABLED',
        message: 'Live proctoring is not enabled for this examination.'
      };
    }

    const attemptFilter = {
      examId: exam._id,
      studentId: user._id,
      status: 'IN_PROGRESS'
    };
    if (attemptId && mongoose.Types.ObjectId.isValid(String(attemptId))) {
      attemptFilter._id = attemptId;
    }

    const attempt = await ExamAttempt.findOne(attemptFilter).select('_id status examId studentId').lean();
    if (!attempt) {
      return {
        allowed: false,
        status: 403,
        error: 'NO_ACTIVE_ATTEMPT',
        message: 'Live camera publishing requires an active examination attempt.'
      };
    }

    const session = await ProctoringSession.findOne({
      attemptId: attempt._id,
      studentId: user._id,
      status: 'ACTIVE'
    })
      .select('_id status')
      .lean();

    if (!session) {
      return {
        allowed: false,
        status: 403,
        error: 'NO_ACTIVE_SESSION',
        message: 'Live camera publishing requires an active proctoring session.'
      };
    }

    return {
      allowed: true,
      role: 'STUDENT',
      canPublish: true,
      canSubscribe: false,
      exam,
      attempt,
      session,
      settings,
      maxConcurrentSubscriptions,
      retainRawVideo
    };
  }

  return { allowed: false, status: 403, error: 'FORBIDDEN', message: 'Unauthorized role.' };
}

export const VIVA_ALLOWED_TRANSITIONS = {
  SCHEDULED: new Set(['WAITING', 'LIVE', 'IN_PROGRESS', 'CANCELLED', 'MISSED']),
  WAITING: new Set(['LIVE', 'COMPLETED', 'CANCELLED', 'MISSED']),
  LIVE: new Set(['COMPLETED', 'CANCELLED']),
  IN_PROGRESS: new Set(['COMPLETED', 'REVIEWED']),
  COMPLETED: new Set(['REVIEWED']),
  REVIEWED: new Set(['REVIEWED']),
  CANCELLED: new Set([]),
  MISSED: new Set(['SCHEDULED'])
};

export function isValidVivaTransition(fromStatus, toStatus) {
  const from = String(fromStatus || '').toUpperCase();
  const to = String(toStatus || '').toUpperCase();
  if (!from || !to) return false;
  if (from === to) return true;
  const allowed = VIVA_ALLOWED_TRANSITIONS[from];
  return Boolean(allowed && allowed.has(to));
}

export function signVivaRoomToken({
  userId,
  role,
  vivaId,
  roomCode = '',
  ttlSeconds = MEDIA_TOKEN_TTL_SECONDS
}) {
  return jwt.sign(
    {
      sub: String(userId),
      role: String(role),
      vivaId: String(vivaId),
      roomName: buildVivaRoomName(vivaId),
      roomCode: String(roomCode || ''),
      purpose: 'LIVE_VIVA_ROOM'
    },
    env.JWT_MEDIA_SECRET,
    { expiresIn: ttlSeconds }
  );
}

export function verifyVivaRoomToken(token) {
  const decoded = jwt.verify(token, env.JWT_MEDIA_SECRET);
  if (decoded?.purpose !== 'LIVE_VIVA_ROOM') {
    throw new Error('INVALID_VIVA_ROOM_TOKEN');
  }
  return decoded;
}

/**
 * Authoritative RBAC & lifecycle check for Two-Way Live Video Viva rooms.
 * - ADMIN: authorized to inspect or manage any viva session
 * - FACULTY: authorized ONLY if they created/own the viva OR are assigned to its subject
 * - STUDENT: authorized ONLY if they are the invited student AND session is not CANCELLED/MISSED
 */
export async function authorizeVivaRoom({ user, vivaId }) {
  if (!user?._id || !vivaId || !mongoose.Types.ObjectId.isValid(String(vivaId))) {
    return { allowed: false, status: 400, error: 'INVALID_VIVA_ID', message: 'Invalid viva session ID.' };
  }

  const [viva, settings] = await Promise.all([
    Viva.findById(vivaId)
      .populate('subjectId', 'code name semester syllabusSummary units')
      .populate('studentId', 'name email rollNumber')
      .populate('facultyId', 'name email employeeId')
      .lean(),
    SystemSettings.findOne({ key: 'default' }).lean()
  ]);

  if (!viva) {
    return { allowed: false, status: 404, error: 'NOT_FOUND', message: 'Viva session not found.' };
  }

  if (settings && settings.liveVivaEnabled === false) {
    return {
      allowed: false,
      status: 403,
      error: 'LIVE_VIVA_DISABLED',
      message: 'Live video viva examinations are disabled by institutional policy.'
    };
  }

  if (user.role === 'ADMIN') {
    return {
      allowed: true,
      role: 'ADMIN',
      participantSlot: 'FACULTY',
      viva,
      settings
    };
  }

  if (user.role === 'FACULTY') {
    const vivaFacultyId = String(viva.facultyId?._id || viva.facultyId);
    const vivaSubjectId = String(viva.subjectId?._id || viva.subjectId);
    const isOwner = vivaFacultyId === String(user._id);
    if (!isOwner) {
      const assigned = await FacultyAssignment.exists({
        facultyId: user._id,
        subjectId: vivaSubjectId
      });
      if (!assigned) {
        return {
          allowed: false,
          status: 403,
          error: 'FORBIDDEN',
          message: 'You are not assigned to conduct or monitor this viva session.'
        };
      }
    }
    return {
      allowed: true,
      role: 'FACULTY',
      participantSlot: 'FACULTY',
      viva,
      settings
    };
  }

  if (user.role === 'STUDENT') {
    const vivaStudentId = String(viva.studentId?._id || viva.studentId);
    if (vivaStudentId !== String(user._id)) {
      return {
        allowed: false,
        status: 403,
        error: 'FORBIDDEN',
        message: 'Only the invited student may join this viva examination room.'
      };
    }
    if (['CANCELLED', 'MISSED'].includes(viva.status)) {
      return {
        allowed: false,
        status: 403,
        error: 'VIVA_CLOSED',
        message: `This viva session is ${viva.status.toLowerCase()} and cannot be joined.`
      };
    }
    return {
      allowed: true,
      role: 'STUDENT',
      participantSlot: 'STUDENT',
      viva,
      settings
    };
  }

  return { allowed: false, status: 403, error: 'FORBIDDEN', message: 'Unauthorized role.' };
}

