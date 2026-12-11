import { Server as SocketIOServer } from 'socket.io';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import User from '../models/User.js';
import ProctoringSession from '../models/ProctoringSession.js';
import Viva from '../models/Viva.js';
import { recordAudit } from './auditLogger.js';
import {
  authorizeExamVideoRoom,
  authorizeVivaRoom,
  buildExamRoomName,
  buildVivaRoomName,
  verifyProctoringMediaToken,
  verifyVivaRoomToken
} from './mediaTokenService.js';

let ioInstance = null;

// examId -> { publishers: Map<studentId, publisherInfo>, monitors: Map<socketId, monitorInfo> }
const examRoomRegistry = new Map();

// vivaId -> { faculty: peerInfo | null, student: peerInfo | null }
const vivaRoomRegistry = new Map();

function getOrCreateVivaRoomState(vivaId) {
  const key = String(vivaId);
  if (!vivaRoomRegistry.has(key)) {
    vivaRoomRegistry.set(key, {
      faculty: null,
      student: null
    });
  }
  return vivaRoomRegistry.get(key);
}

function serializeVivaPeer(peer) {
  if (!peer) return null;
  return {
    socketId: peer.socketId,
    userId: peer.userId,
    name: peer.name,
    role: peer.role,
    slot: peer.slot,
    cameraOn: peer.cameraOn,
    micOn: peer.micOn,
    screenSharing: peer.screenSharing,
    speaking: peer.speaking,
    connectionQuality: peer.connectionQuality,
    mediaState: {
      cameraOn: peer.cameraOn,
      micOn: peer.micOn,
      screenSharing: peer.screenSharing,
      speaking: peer.speaking,
      connectionQuality: peer.connectionQuality
    },
    joinedAt: peer.joinedAt
  };
}

function getOrCreateRoomState(examId) {
  const key = String(examId);
  if (!examRoomRegistry.has(key)) {
    examRoomRegistry.set(key, {
      publishers: new Map(),
      monitors: new Map()
    });
  }
  return examRoomRegistry.get(key);
}

function serializePublisher(entry) {
  return {
    studentId: entry.studentId,
    studentName: entry.studentName,
    rollNumber: entry.rollNumber,
    sessionId: entry.sessionId,
    attemptId: entry.attemptId,
    socketId: entry.socketId,
    cameraActive: entry.cameraActive,
    microphoneStatus: entry.microphoneStatus || 'DISABLED',
    audioStatus: entry.audioStatus || 'DISABLED',
    streamPublished: entry.streamPublished,
    connectionQuality: entry.connectionQuality,
    currentTaskIndex: entry.currentTaskIndex,
    currentTaskLabel: entry.currentTaskLabel,
    publishedAt: entry.publishedAt,
    updatedAt: entry.updatedAt
  };
}

export function getSocketHub() {
  return ioInstance;
}

export function getActiveExamPublishers(examId) {
  const state = examRoomRegistry.get(String(examId));
  if (!state) return [];
  return [...state.publishers.values()].map(serializePublisher);
}

export function getPublisherByStudent(examId, studentId) {
  const state = examRoomRegistry.get(String(examId));
  if (!state) return null;
  const entry = state.publishers.get(String(studentId));
  return entry ? serializePublisher(entry) : null;
}

export function clearSocketRegistryForTest() {
  examRoomRegistry.clear();
  vivaRoomRegistry.clear();
}

export function getActiveVivaRoomParticipants(vivaId) {
  const state = vivaRoomRegistry.get(String(vivaId));
  if (!state) return { faculty: null, student: null };
  return {
    faculty: serializeVivaPeer(state.faculty),
    student: serializeVivaPeer(state.student)
  };
}

export function emitVivaRoomEvent(vivaId, eventName, payload = {}) {
  if (!ioInstance || !vivaId) return;
  ioInstance.to(buildVivaRoomName(vivaId)).emit(eventName, {
    ...payload,
    vivaId: String(vivaId)
  });
}

export function forceEndVivaRoom(vivaId, reason = 'Viva examination session ended by faculty.') {
  const key = String(vivaId);
  if (ioInstance) {
    ioInstance.to(buildVivaRoomName(key)).emit('viva:ended', {
      vivaId: key,
      reason,
      endedAt: new Date().toISOString()
    });
  }
  vivaRoomRegistry.delete(key);
}

export function emitExamProctoringEvent(examId, eventName, payload) {
  if (!ioInstance || !examId) return;
  ioInstance.to(`${buildExamRoomName(examId)}:monitors`).emit(eventName, {
    ...payload,
    examId: String(examId)
  });
}

export function forceStopStudentStream(examId, studentId, reason = 'Examination session ended.') {
  const examKey = String(examId);
  const stuKey = String(studentId);
  const state = examRoomRegistry.get(examKey);
  if (state) {
    const pub = state.publishers.get(stuKey);
    if (pub) {
      state.publishers.delete(stuKey);
      if (ioInstance && pub.socketId) {
        ioInstance.to(pub.socketId).emit('stream:force-stop', {
          examId: examKey,
          reason
        });
      }
    }
  }
  if (ioInstance) {
    ioInstance.to(`${buildExamRoomName(examKey)}:monitors`).emit('stream:publisher-stopped', {
      examId: examKey,
      studentId: stuKey,
      reason,
      stoppedAt: new Date().toISOString()
    });
  }
}

export function initSocketHub(httpServer) {
  if (ioInstance) {
    try {
      ioInstance.close();
    } catch {
      // ignore close errors during test re-init
    }
  }

  const io = new SocketIOServer(httpServer, {
    path: '/socket.io',
    cors: {
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        if (env.CORS_ORIGINS.includes(origin) || !env.isProduction) {
          return callback(null, true);
        }
        return callback(new Error('Origin not allowed by Socket.IO CORS policy'));
      },
      credentials: true
    }
  });

  // Authenticate every Socket.IO connection with JWT + tokenVersion check (Bearer/auth or httpOnly cookie)
  io.use(async (socket, next) => {
    try {
      let cookieToken = '';
      const rawCookie = socket.handshake.headers?.cookie || '';
      if (rawCookie) {
        for (const pair of rawCookie.split(';')) {
          const idx = pair.indexOf('=');
          if (idx > 0 && pair.slice(0, idx).trim() === 'nsafee_access') {
            cookieToken = decodeURIComponent(pair.slice(idx + 1).trim());
            break;
          }
        }
      }

      const authToken =
        socket.handshake.auth?.token ||
        (typeof socket.handshake.headers?.authorization === 'string' &&
        socket.handshake.headers.authorization.startsWith('Bearer ')
          ? socket.handshake.headers.authorization.slice(7).trim()
          : '') ||
        cookieToken;

      if (!authToken) {
        return next(new Error('AUTH_REQUIRED'));
      }

      const payload = jwt.verify(authToken, env.JWT_ACCESS_SECRET);
      const user = await User.findById(payload.sub)
        .select('_id name email role rollNumber status tokenVersion')
        .lean();

      if (!user || user.status !== 'ACTIVE' || user.tokenVersion !== payload.tokenVersion) {
        return next(new Error('TOKEN_REVOKED'));
      }

      socket.data.user = {
        _id: String(user._id),
        name: user.name,
        email: user.email,
        role: user.role,
        rollNumber: user.rollNumber || ''
      };
      socket.data.roomsJoined = new Map();
      socket.data.vivaRoomsJoined = new Map();
      return next();
    } catch {
      return next(new Error('AUTH_INVALID'));
    }
  });

  io.on('connection', (socket) => {
    const user = socket.data.user;

    socket.on('room:join', async (payload = {}, ack) => {
      const respond = typeof ack === 'function' ? ack : () => {};
      try {
        const examId = String(payload.examId || '').trim();
        if (!examId) {
          return respond({ ok: false, error: 'INVALID_EXAM_ID', message: 'Examination ID is required.' });
        }

        if (payload.mediaToken) {
          try {
            const decoded = verifyProctoringMediaToken(payload.mediaToken);
            if (String(decoded.sub) !== user._id || String(decoded.examId) !== examId) {
              return respond({ ok: false, error: 'INVALID_MEDIA_TOKEN', message: 'Media token mismatch.' });
            }
          } catch {
            return respond({ ok: false, error: 'MEDIA_TOKEN_EXPIRED', message: 'Media token expired or invalid.' });
          }
        }

        const authz = await authorizeExamVideoRoom({
          user,
          examId,
          attemptId: payload.attemptId || null
        });
        if (!authz.allowed) {
          return respond({
            ok: false,
            error: authz.error || 'FORBIDDEN',
            message: authz.message || 'Access denied to examination live video room.'
          });
        }

        const roomName = buildExamRoomName(examId);
        const monitorsRoom = `${roomName}:monitors`;
        const roomState = getOrCreateRoomState(examId);

        const sessionId = authz.session?._id ? String(authz.session._id) : '';
        const attemptId = authz.attempt?._id ? String(authz.attempt._id) : '';

        socket.data.roomsJoined.set(examId, {
          role: authz.role,
          canPublish: authz.canPublish,
          canSubscribe: authz.canSubscribe,
          sessionId,
          attemptId,
          maxConcurrentSubscriptions: authz.maxConcurrentSubscriptions
        });

        if (authz.canSubscribe) {
          await socket.join(monitorsRoom);
          roomState.monitors.set(socket.id, {
            socketId: socket.id,
            userId: user._id,
            name: user.name,
            role: user.role,
            joinedAt: new Date().toISOString()
          });

          await recordAudit({
            req: { user, ip: socket.handshake.address, headers: socket.handshake.headers },
            action: 'PROCTOR_LIVE_GRID_ACCESSED',
            entityType: 'Examination',
            entityId: examId,
            metadata: {
              socketId: socket.id,
              activePublishersCount: roomState.publishers.size
            }
          });

          return respond({
            ok: true,
            roomName,
            role: authz.role,
            canPublish: false,
            canSubscribe: true,
            maxConcurrentSubscriptions: authz.maxConcurrentSubscriptions,
            publishers: [...roomState.publishers.values()].map(serializePublisher)
          });
        }

        return respond({
          ok: true,
          roomName,
          role: 'STUDENT',
          canPublish: true,
          canSubscribe: false,
          sessionId,
          attemptId
        });
      } catch (err) {
        return respond({
          ok: false,
          error: 'ROOM_JOIN_FAILED',
          message: err.message || 'Unable to join examination room.'
        });
      }
    });

    socket.on('stream:publish', async (payload = {}, ack) => {
      const respond = typeof ack === 'function' ? ack : () => {};
      try {
        const examId = String(payload.examId || '').trim();
        const membership = socket.data.roomsJoined.get(examId);
        if (!membership || !membership.canPublish || user.role !== 'STUDENT') {
          return respond({
            ok: false,
            error: 'FORBIDDEN',
            message: 'Only authorized students in an active examination room may publish a camera stream.'
          });
        }

        const roomState = getOrCreateRoomState(examId);
        const nowIso = new Date().toISOString();
        const entry = {
          studentId: user._id,
          studentName: user.name,
          rollNumber: user.rollNumber || '',
          sessionId: String(payload.sessionId || membership.sessionId || ''),
          attemptId: String(payload.attemptId || membership.attemptId || ''),
          socketId: socket.id,
          cameraActive: payload.cameraActive !== false,
          microphoneStatus: String(payload.microphoneStatus || 'DISABLED').slice(0, 40),
          audioStatus: String(payload.audioStatus || 'DISABLED').slice(0, 32),
          streamPublished: true,
          connectionQuality: String(payload.connectionQuality || 'GOOD'),
          currentTaskIndex: Number(payload.currentTaskIndex || 0),
          currentTaskLabel: String(payload.currentTaskLabel || '').slice(0, 80),
          publishedAt: nowIso,
          updatedAt: nowIso
        };

        roomState.publishers.set(user._id, entry);

        if (entry.sessionId) {
          ProctoringSession.findByIdAndUpdate(entry.sessionId, {
            $set: {
              cameraActive: entry.cameraActive,
              'liveIndicators.microphoneStatus': entry.microphoneStatus,
              'liveIndicators.audioStatus': entry.audioStatus,
              'streamState.published': true,
              'streamState.qualityProfile': 'LOW',
              'streamState.connectionQuality': entry.connectionQuality,
              'streamState.currentTaskIndex': entry.currentTaskIndex,
              'streamState.currentTaskLabel': entry.currentTaskLabel,
              'streamState.updatedAt': new Date()
            }
          }).catch(() => {});
        }

        io.to(`${buildExamRoomName(examId)}:monitors`).emit('stream:publisher-ready', {
          examId,
          publisher: serializePublisher(entry)
        });

        return respond({ ok: true, publisher: serializePublisher(entry) });
      } catch (err) {
        return respond({ ok: false, error: 'PUBLISH_FAILED', message: err.message });
      }
    });

    socket.on('stream:unpublish', (payload = {}, ack) => {
      const respond = typeof ack === 'function' ? ack : () => {};
      const examId = String(payload.examId || '').trim();
      const membership = socket.data.roomsJoined.get(examId);
      if (!membership || user.role !== 'STUDENT') {
        return respond({ ok: false, error: 'FORBIDDEN' });
      }

      const roomState = examRoomRegistry.get(examId);
      if (roomState) {
        const existing = roomState.publishers.get(user._id);
        if (existing && existing.socketId === socket.id) {
          roomState.publishers.delete(user._id);
        }
      }

      if (membership.sessionId) {
        ProctoringSession.findByIdAndUpdate(membership.sessionId, {
          $set: {
            cameraActive: false,
            'streamState.published': false,
            'streamState.qualityProfile': 'OFFLINE',
            'streamState.connectionQuality': 'OFFLINE',
            'streamState.updatedAt': new Date()
          }
        }).catch(() => {});
      }

      io.to(`${buildExamRoomName(examId)}:monitors`).emit('stream:publisher-stopped', {
        examId,
        studentId: user._id,
        reason: String(payload.reason || 'Student stopped publishing.'),
        stoppedAt: new Date().toISOString()
      });
      return respond({ ok: true });
    });

    socket.on('stream:status', (payload = {}) => {
      const examId = String(payload.examId || '').trim();
      const membership = socket.data.roomsJoined.get(examId);
      if (!membership || !membership.canPublish || user.role !== 'STUDENT') return;

      const roomState = examRoomRegistry.get(examId);
      if (!roomState) return;
      const entry = roomState.publishers.get(user._id);
      if (!entry || entry.socketId !== socket.id) return;

      if (payload.cameraActive !== undefined) entry.cameraActive = Boolean(payload.cameraActive);
      if (payload.microphoneStatus !== undefined) {
        entry.microphoneStatus = String(payload.microphoneStatus || 'DISABLED').slice(0, 40);
      }
      if (payload.audioStatus !== undefined) {
        entry.audioStatus = String(payload.audioStatus || 'DISABLED').slice(0, 32);
      }
      if (payload.connectionQuality) {
        const q = String(payload.connectionQuality).toUpperCase();
        if (['GOOD', 'FAIR', 'POOR', 'RECONNECTING', 'OFFLINE'].includes(q)) {
          entry.connectionQuality = q;
        }
      }
      if (payload.currentTaskIndex !== undefined) {
        entry.currentTaskIndex = Math.max(0, Number(payload.currentTaskIndex) || 0);
      }
      if (payload.currentTaskLabel !== undefined) {
        entry.currentTaskLabel = String(payload.currentTaskLabel || '').slice(0, 80);
      }
      entry.updatedAt = new Date().toISOString();

      if (entry.sessionId) {
        ProctoringSession.findByIdAndUpdate(entry.sessionId, {
          $set: {
            cameraActive: entry.cameraActive,
            'liveIndicators.microphoneStatus': entry.microphoneStatus,
            'liveIndicators.audioStatus': entry.audioStatus,
            'streamState.connectionQuality': entry.connectionQuality,
            'streamState.currentTaskIndex': entry.currentTaskIndex,
            'streamState.currentTaskLabel': entry.currentTaskLabel,
            'streamState.updatedAt': new Date()
          }
        }).catch(() => {});
      }

      io.to(`${buildExamRoomName(examId)}:monitors`).emit('stream:status-updated', {
        examId,
        studentId: user._id,
        sessionId: entry.sessionId,
        cameraActive: entry.cameraActive,
        microphoneStatus: entry.microphoneStatus,
        audioStatus: entry.audioStatus,
        connectionQuality: entry.connectionQuality,
        currentTaskIndex: entry.currentTaskIndex,
        currentTaskLabel: entry.currentTaskLabel,
        updatedAt: entry.updatedAt
      });
    });

    socket.on('webrtc:subscribe', async (payload = {}, ack) => {
      const respond = typeof ack === 'function' ? ack : () => {};
      const examId = String(payload.examId || '').trim();
      const studentId = String(payload.studentId || '').trim();
      const quality = payload.quality === 'HIGH' ? 'HIGH' : 'LOW';

      const membership = socket.data.roomsJoined.get(examId);
      if (!membership || !membership.canSubscribe || !['ADMIN', 'FACULTY'].includes(user.role)) {
        return respond({
          ok: false,
          error: 'FORBIDDEN',
          message: 'Only authorized faculty or administrators may subscribe to student video streams.'
        });
      }

      const roomState = examRoomRegistry.get(examId);
      const publisher = roomState?.publishers.get(studentId);
      if (!publisher || !publisher.streamPublished) {
        return respond({
          ok: false,
          error: 'STREAM_OFFLINE',
          message: 'Student camera stream is not currently published.'
        });
      }

      io.to(publisher.socketId).emit('webrtc:subscriber-join', {
        examId,
        facultySocketId: socket.id,
        facultyId: user._id,
        quality
      });

      if (quality === 'HIGH') {
        await recordAudit({
          req: { user, ip: socket.handshake.address, headers: socket.handshake.headers },
          action: 'PROCTOR_VIDEO_SUBSCRIBED',
          entityType: 'ProctoringSession',
          entityId: publisher.sessionId || examId,
          metadata: {
            examId,
            studentId,
            quality: 'HIGH'
          }
        });
      }

      return respond({
        ok: true,
        publisherSocketId: publisher.socketId,
        studentId,
        quality
      });
    });

    socket.on('webrtc:unsubscribe', (payload = {}) => {
      const examId = String(payload.examId || '').trim();
      const studentId = String(payload.studentId || '').trim();
      const membership = socket.data.roomsJoined.get(examId);
      if (!membership || !membership.canSubscribe) return;

      const publisher = examRoomRegistry.get(examId)?.publishers.get(studentId);
      if (publisher) {
        io.to(publisher.socketId).emit('webrtc:subscriber-leave', {
          examId,
          facultySocketId: socket.id
        });
      }
    });

    socket.on('webrtc:quality-request', (payload = {}) => {
      const examId = String(payload.examId || '').trim();
      const studentId = String(payload.studentId || '').trim();
      const quality = payload.quality === 'HIGH' ? 'HIGH' : 'LOW';
      const membership = socket.data.roomsJoined.get(examId);
      if (!membership || !membership.canSubscribe) return;

      const publisher = examRoomRegistry.get(examId)?.publishers.get(studentId);
      if (publisher) {
        io.to(publisher.socketId).emit('webrtc:quality-request', {
          examId,
          facultySocketId: socket.id,
          quality
        });
      }
    });

    socket.on('webrtc:offer', (payload = {}) => {
      const examId = String(payload.examId || '').trim();
      const targetSocketId = String(payload.targetSocketId || '').trim();
      const membership = socket.data.roomsJoined.get(examId);
      if (!membership || !membership.canPublish || user.role !== 'STUDENT' || !targetSocketId) return;

      const roomState = examRoomRegistry.get(examId);
      if (!roomState || !roomState.monitors.has(targetSocketId)) return;

      io.to(targetSocketId).emit('webrtc:offer', {
        examId,
        studentId: user._id,
        publisherSocketId: socket.id,
        sdp: payload.sdp
      });
    });

    socket.on('webrtc:answer', (payload = {}) => {
      const examId = String(payload.examId || '').trim();
      const studentId = String(payload.studentId || '').trim();
      const membership = socket.data.roomsJoined.get(examId);
      if (!membership || !membership.canSubscribe || !studentId) return;

      const publisher = examRoomRegistry.get(examId)?.publishers.get(studentId);
      if (!publisher) return;

      io.to(publisher.socketId).emit('webrtc:answer', {
        examId,
        facultySocketId: socket.id,
        sdp: payload.sdp
      });
    });

    socket.on('webrtc:ice-candidate', (payload = {}) => {
      const examId = String(payload.examId || '').trim();
      const membership = socket.data.roomsJoined.get(examId);
      if (!membership || !payload.candidate) return;

      const roomState = examRoomRegistry.get(examId);
      if (!roomState) return;

      if (membership.canPublish && user.role === 'STUDENT') {
        const targetSocketId = String(payload.targetSocketId || '').trim();
        if (!targetSocketId || !roomState.monitors.has(targetSocketId)) return;
        io.to(targetSocketId).emit('webrtc:ice-candidate', {
          examId,
          studentId: user._id,
          candidate: payload.candidate
        });
      } else if (membership.canSubscribe) {
        const studentId = String(payload.studentId || '').trim();
        const publisher = roomState.publishers.get(studentId);
        if (!publisher) return;
        io.to(publisher.socketId).emit('webrtc:ice-candidate', {
          examId,
          facultySocketId: socket.id,
          candidate: payload.candidate
        });
      }
    });

    // =========================================================================
    // Two-Way Live Video Viva WebRTC Signaling (Authenticated & Room-Isolated)
    // =========================================================================

    socket.on('viva:join', async (payload = {}, ack) => {
      const respond = typeof ack === 'function' ? ack : () => {};
      try {
        const vivaId = String(payload.vivaId || '').trim();
        if (!vivaId) {
          return respond({ ok: false, error: 'INVALID_VIVA_ID', message: 'Viva session ID is required.' });
        }

        const roomToken = String(payload.roomToken || '').trim();
        if (!roomToken) {
          return respond({
            ok: false,
            error: 'ROOM_TOKEN_REQUIRED',
            message: 'An authenticated, expiring room access token is required to join.'
          });
        }

        try {
          const decoded = verifyVivaRoomToken(roomToken);
          if (String(decoded.sub) !== user._id || String(decoded.vivaId) !== vivaId) {
            return respond({
              ok: false,
              error: 'INVALID_ROOM_TOKEN',
              message: 'Viva room access token does not match this user or session.'
            });
          }
        } catch {
          return respond({
            ok: false,
            error: 'ROOM_TOKEN_EXPIRED',
            message: 'Viva room access token has expired or is invalid. Please refresh and rejoin.'
          });
        }

        const authz = await authorizeVivaRoom({ user, vivaId });
        if (!authz.allowed) {
          return respond({
            ok: false,
            error: authz.error || 'FORBIDDEN',
            message: authz.message || 'Access denied to this live viva room.'
          });
        }

        const slot = authz.participantSlot === 'FACULTY' ? 'faculty' : 'student';
        const otherSlot = slot === 'faculty' ? 'student' : 'faculty';
        const roomName = buildVivaRoomName(vivaId);
        const roomState = getOrCreateVivaRoomState(vivaId);

        // Handle duplicate tab / accidental page refresh cleanly by superseding previous socket
        const prevPeer = roomState[slot];
        if (prevPeer && prevPeer.socketId !== socket.id) {
          io.to(prevPeer.socketId).emit('viva:session-replaced', {
            vivaId,
            reason: 'Connected from another browser tab or refreshed session.'
          });
        }

        const mediaState = payload.mediaState || {};
        const peerInfo = {
          socketId: socket.id,
          userId: user._id,
          name: user.name,
          role: user.role,
          slot: authz.participantSlot,
          cameraOn: mediaState.cameraOn !== false,
          micOn: mediaState.micOn !== false,
          screenSharing: Boolean(mediaState.screenSharing),
          speaking: false,
          connectionQuality: 'GOOD',
          joinedAt: new Date().toISOString()
        };

        roomState[slot] = peerInfo;
        socket.data.vivaRoomsJoined.set(vivaId, {
          slot,
          role: authz.role,
          roomName
        });
        await socket.join(roomName);

        // Automatically advance SCHEDULED -> WAITING on first participant join, and WAITING -> LIVE when both are present
        let currentStatus = authz.viva.status;
        const bothPresent = Boolean(roomState.faculty && roomState.student);
        if (bothPresent && ['SCHEDULED', 'WAITING'].includes(currentStatus)) {
          currentStatus = 'LIVE';
          Viva.findByIdAndUpdate(vivaId, {
            $set: { status: 'LIVE', startedAt: authz.viva.startedAt || new Date() },
            $push: {
              participantEvents: {
                userId: user._id,
                role: user.role,
                action: 'SESSION_LIVE',
                at: new Date(),
                detail: 'Both faculty and student connected to live viva room.'
              }
            }
          }).catch(() => {});
          io.to(roomName).emit('viva:status-updated', {
            vivaId,
            status: 'LIVE',
            startedAt: authz.viva.startedAt || new Date().toISOString()
          });
        } else if (currentStatus === 'SCHEDULED') {
          currentStatus = 'WAITING';
          Viva.findByIdAndUpdate(vivaId, {
            $set: { status: 'WAITING' },
            $push: {
              participantEvents: {
                userId: user._id,
                role: user.role,
                action: 'JOINED_WAITING',
                at: new Date(),
                detail: `${user.role} entered live viva waiting room.`
              }
            }
          }).catch(() => {});
          io.to(roomName).emit('viva:status-updated', {
            vivaId,
            status: 'WAITING'
          });
        } else {
          Viva.findByIdAndUpdate(vivaId, {
            $push: {
              participantEvents: {
                userId: user._id,
                role: user.role,
                action: 'JOINED_ROOM',
                at: new Date(),
                detail: `${user.role} joined/reconnected to live viva room.`
              }
            }
          }).catch(() => {});
        }

        await recordAudit({
          req: { user, ip: socket.handshake.address, headers: socket.handshake.headers },
          action: 'LIVE_VIVA_ROOM_JOINED',
          entityType: 'Viva',
          entityId: vivaId,
          metadata: {
            slot: authz.participantSlot,
            status: currentStatus,
            bothPresent
          }
        });

        const counterpart = roomState[otherSlot];
        if (counterpart && counterpart.socketId !== socket.id) {
          io.to(counterpart.socketId).emit('viva:peer-joined', {
            vivaId,
            peer: serializeVivaPeer(peerInfo),
            shouldInitiateOffer: counterpart.slot === 'FACULTY'
          });
        }

        return respond({
          ok: true,
          vivaId,
          roomName,
          slot: authz.participantSlot,
          polite: authz.participantSlot === 'STUDENT',
          status: currentStatus,
          self: serializeVivaPeer(peerInfo),
          peer: serializeVivaPeer(counterpart),
          shouldInitiateOffer: Boolean(counterpart && authz.participantSlot === 'FACULTY'),
          meetingConfig: authz.viva.meetingConfig || {},
          activePromptQuestion: authz.viva.activePromptQuestion || ''
        });
      } catch (err) {
        return respond({
          ok: false,
          error: 'VIVA_JOIN_FAILED',
          message: err.message || 'Unable to join live viva room.'
        });
      }
    });

    socket.on('viva:leave', async (payload = {}, ack) => {
      const respond = typeof ack === 'function' ? ack : () => {};
      const vivaId = String(payload.vivaId || '').trim();
      const membership = socket.data.vivaRoomsJoined.get(vivaId);
      if (!membership) return respond({ ok: true });

      const roomState = vivaRoomRegistry.get(vivaId);
      const otherSlot = membership.slot === 'faculty' ? 'student' : 'faculty';
      if (roomState && roomState[membership.slot]?.socketId === socket.id) {
        roomState[membership.slot] = null;
        if (roomState[otherSlot]) {
          io.to(roomState[otherSlot].socketId).emit('viva:peer-left', {
            vivaId,
            userId: user._id,
            role: user.role,
            name: user.name,
            reason: String(payload.reason || 'Participant left the viva room.')
          });
        }
        if (!roomState.faculty && !roomState.student) {
          vivaRoomRegistry.delete(vivaId);
        }
      }

      socket.data.vivaRoomsJoined.delete(vivaId);
      await socket.leave(membership.roomName);

      Viva.findByIdAndUpdate(vivaId, {
        $push: {
          participantEvents: {
            userId: user._id,
            role: user.role,
            action: 'LEFT_ROOM',
            at: new Date(),
            detail: String(payload.reason || 'Participant left the room.')
          }
        }
      }).catch(() => {});

      return respond({ ok: true });
    });

    socket.on('viva:webrtc-offer', (payload = {}) => {
      const vivaId = String(payload.vivaId || '').trim();
      const membership = socket.data.vivaRoomsJoined.get(vivaId);
      if (!membership || !payload.sdp) return;

      const roomState = vivaRoomRegistry.get(vivaId);
      if (!roomState) return;
      const otherSlot = membership.slot === 'faculty' ? 'student' : 'faculty';
      const target = roomState[otherSlot];
      if (!target) return;

      io.to(target.socketId).emit('viva:webrtc-offer', {
        vivaId,
        fromUserId: user._id,
        fromRole: user.role,
        fromSocketId: socket.id,
        sdp: payload.sdp
      });
    });

    socket.on('viva:webrtc-answer', (payload = {}) => {
      const vivaId = String(payload.vivaId || '').trim();
      const membership = socket.data.vivaRoomsJoined.get(vivaId);
      if (!membership || !payload.sdp) return;

      const roomState = vivaRoomRegistry.get(vivaId);
      if (!roomState) return;
      const otherSlot = membership.slot === 'faculty' ? 'student' : 'faculty';
      const target = roomState[otherSlot];
      if (!target) return;

      io.to(target.socketId).emit('viva:webrtc-answer', {
        vivaId,
        fromUserId: user._id,
        fromRole: user.role,
        fromSocketId: socket.id,
        sdp: payload.sdp
      });
    });

    socket.on('viva:webrtc-ice', (payload = {}) => {
      const vivaId = String(payload.vivaId || '').trim();
      const membership = socket.data.vivaRoomsJoined.get(vivaId);
      if (!membership || !payload.candidate) return;

      const roomState = vivaRoomRegistry.get(vivaId);
      if (!roomState) return;
      const otherSlot = membership.slot === 'faculty' ? 'student' : 'faculty';
      const target = roomState[otherSlot];
      if (!target) return;

      io.to(target.socketId).emit('viva:webrtc-ice', {
        vivaId,
        fromUserId: user._id,
        fromRole: user.role,
        fromSocketId: socket.id,
        candidate: payload.candidate
      });
    });

    socket.on('viva:media-state', (payload = {}) => {
      const vivaId = String(payload.vivaId || '').trim();
      const membership = socket.data.vivaRoomsJoined.get(vivaId);
      if (!membership) return;

      const roomState = vivaRoomRegistry.get(vivaId);
      const selfPeer = roomState?.[membership.slot];
      if (!selfPeer || selfPeer.socketId !== socket.id) return;

      if (payload.cameraOn !== undefined) selfPeer.cameraOn = Boolean(payload.cameraOn);
      if (payload.micOn !== undefined) selfPeer.micOn = Boolean(payload.micOn);
      if (payload.screenSharing !== undefined) selfPeer.screenSharing = Boolean(payload.screenSharing);
      if (payload.speaking !== undefined) selfPeer.speaking = Boolean(payload.speaking);
      if (payload.connectionQuality) {
        const q = String(payload.connectionQuality).toUpperCase();
        if (['EXCELLENT', 'GOOD', 'FAIR', 'POOR', 'RECONNECTING', 'OFFLINE'].includes(q)) {
          selfPeer.connectionQuality = q;
        }
      }

      const otherSlot = membership.slot === 'faculty' ? 'student' : 'faculty';
      const target = roomState[otherSlot];
      if (target) {
        io.to(target.socketId).emit('viva:peer-media-state', {
          vivaId,
          peer: serializeVivaPeer(selfPeer)
        });
      }
    });

    socket.on('viva:faculty-control', async (payload = {}, ack) => {
      const respond = typeof ack === 'function' ? ack : () => {};
      const vivaId = String(payload.vivaId || '').trim();
      const membership = socket.data.vivaRoomsJoined.get(vivaId);
      if (!membership || membership.slot !== 'faculty' || !['ADMIN', 'FACULTY'].includes(user.role)) {
        return respond({ ok: false, error: 'FORBIDDEN', message: 'Faculty privileges required.' });
      }

      const action = String(payload.action || '').toUpperCase();
      const roomName = buildVivaRoomName(vivaId);

      if (action === 'ALLOW_LEAVE') {
        const allow = Boolean(payload.allow ?? payload.allowStudentLeave);
        await Viva.findByIdAndUpdate(vivaId, { $set: { 'meetingConfig.allowStudentLeave': allow } }).catch(() => {});
        io.to(roomName).emit('viva:policy-updated', { vivaId, allowStudentLeave: allow });
        return respond({ ok: true });
      }

      if (action === 'REQUEST_UNMUTE') {
        const roomState = vivaRoomRegistry.get(vivaId);
        if (roomState?.student) {
          io.to(roomState.student.socketId).emit('viva:faculty-notice', {
            vivaId,
            kind: 'REQUEST_UNMUTE',
            message: `${user.name} requested that you unmute your microphone.`
          });
        }
        return respond({ ok: true });
      }

      if (action === 'ASK_QUESTION') {
        const qText = String(payload.question || '').trim().slice(0, 1000);
        if (qText) {
          await Viva.findByIdAndUpdate(vivaId, { $set: { activePromptQuestion: qText } }).catch(() => {});
          io.to(roomName).emit('viva:question-prompt', {
            vivaId,
            question: qText,
            askedBy: user.name,
            askedAt: new Date().toISOString()
          });
        }
        return respond({ ok: true });
      }

      return respond({ ok: false, error: 'UNKNOWN_ACTION', message: 'Unsupported faculty control action.' });
    });

    socket.on('disconnect', () => {
      for (const [examId, membership] of socket.data.roomsJoined.entries()) {
        const roomState = examRoomRegistry.get(examId);
        if (!roomState) continue;

        if (membership.canSubscribe) {
          roomState.monitors.delete(socket.id);
          for (const pub of roomState.publishers.values()) {
            io.to(pub.socketId).emit('webrtc:subscriber-leave', {
              examId,
              facultySocketId: socket.id
            });
          }
        }

        if (membership.canPublish && user.role === 'STUDENT') {
          const existing = roomState.publishers.get(user._id);
          if (existing && existing.socketId === socket.id) {
            roomState.publishers.delete(user._id);
            if (existing.sessionId) {
              ProctoringSession.findByIdAndUpdate(existing.sessionId, {
                $set: {
                  cameraActive: false,
                  'streamState.published': false,
                  'streamState.qualityProfile': 'OFFLINE',
                  'streamState.connectionQuality': 'OFFLINE',
                  'streamState.updatedAt': new Date()
                }
              }).catch(() => {});
            }
            io.to(`${buildExamRoomName(examId)}:monitors`).emit('stream:publisher-stopped', {
              examId,
              studentId: user._id,
              reason: 'Student camera socket disconnected.',
              stoppedAt: new Date().toISOString()
            });
          }
        }

        if (roomState.publishers.size === 0 && roomState.monitors.size === 0) {
          examRoomRegistry.delete(examId);
        }
      }

      // Live Video Viva disconnect cleanup
      for (const [vivaId, membership] of socket.data.vivaRoomsJoined.entries()) {
        const roomState = vivaRoomRegistry.get(vivaId);
        if (!roomState) continue;
        const otherSlot = membership.slot === 'faculty' ? 'student' : 'faculty';
        if (roomState[membership.slot]?.socketId === socket.id) {
          roomState[membership.slot] = null;
          if (roomState[otherSlot]) {
            io.to(roomState[otherSlot].socketId).emit('viva:peer-disconnected', {
              vivaId,
              userId: user._id,
              role: user.role,
              name: user.name,
              disconnectedAt: new Date().toISOString()
            });
          }
          Viva.findByIdAndUpdate(vivaId, {
            $push: {
              participantEvents: {
                userId: user._id,
                role: user.role,
                action: 'DISCONNECTED',
                at: new Date(),
                detail: `${user.role} socket disconnected.`
              }
            }
          }).catch(() => {});
        }
        if (!roomState.faculty && !roomState.student) {
          vivaRoomRegistry.delete(vivaId);
        }
      }
    });
  });

  ioInstance = io;
  return io;
}
