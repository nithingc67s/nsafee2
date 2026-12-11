import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { io as ioClient } from 'socket.io-client';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { connectDatabase, disconnectDatabase } from '../../server/src/config/db.js';
import { createApp } from '../../server/src/app.js';
import { seedDevelopmentData } from '../../server/src/utils/seedData.js';
import { initSocketHub, clearSocketRegistryForTest } from '../../server/src/utils/socketHub.js';
import Notification from '../../server/src/models/Notification.js';
import AuditLog from '../../server/src/models/AuditLog.js';

let mongod;
let app;
let httpServer;
let ioServer;
let baseUrl;
let seeded;

async function loginAs(email, password) {
  const res = await request(app).post('/api/auth/login').send({ email, password });
  expect(res.status).toBe(200);
  return { token: res.body.accessToken, user: res.body.user };
}

function connectSocket(token) {
  return new Promise((resolve, reject) => {
    const socket = ioClient(baseUrl, {
      path: '/socket.io',
      auth: { token },
      transports: ['websocket'],
      reconnection: false
    });
    const timer = setTimeout(() => reject(new Error('Socket connection timed out')), 6000);
    socket.on('connect', () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.on('connect_error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function emitWithAck(socket, eventName, payload) {
  return new Promise((resolve) => {
    socket.emit(eventName, payload, (res) => resolve(res));
  });
}

function waitForEvent(socket, eventName, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(eventName, handler);
      reject(new Error(`Timed out waiting for socket event "${eventName}"`));
    }, timeoutMs);
    function handler(data) {
      clearTimeout(timer);
      resolve(data);
    }
    socket.once(eventName, handler);
  });
}

describe('Two-Way Live Video Viva — REST RBAC, Socket.IO Signaling, Recording Consent & Evaluation Integration', () => {
  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    await connectDatabase({ allowEmbedded: false, uriOverride: mongod.getUri() });
    seeded = await seedDevelopmentData();

    app = createApp();
    httpServer = http.createServer(app);
    ioServer = initSocketHub(httpServer);
    await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    const addr = httpServer.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    clearSocketRegistryForTest();
    if (ioServer) {
      await new Promise((resolve) => ioServer.close(resolve));
    }
    if (httpServer) {
      httpServer.closeAllConnections?.();
      await new Promise((resolve) => httpServer.close(resolve));
    }
    await disconnectDatabase();
    if (mongod) await mongod.stop();
  });

  it('enforces full lifecycle, RBAC, two-way WebRTC signaling relay, dual-consent recording, and student privacy isolation', async () => {
    const admin = await loginAs('admin@nsafee.edu', 'Admin@1234');
    const faculty = await loginAs('faculty@nsafee.edu', 'Faculty@1234');
    const unassignedFaculty = await loginAs('priya.faculty@nsafee.edu', 'Faculty@1234');
    const student1 = await loginAs('student@nsafee.edu', 'Student@1234');
    const student2 = await loginAs('sofia.student@nsafee.edu', 'Student@1234');

    // 1. Policy & enrolled students lookup
    const policyRes = await request(app)
      .get('/api/ai/viva/config/policy')
      .set('Authorization', `Bearer ${faculty.token}`);
    expect(policyRes.status).toBe(200);
    expect(policyRes.body.policy.liveVivaEnabled).toBe(true);
    expect(policyRes.body.policy.aiLedVivaEnabled).toBe(false);

    const enrolledRes = await request(app)
      .get(`/api/ai/viva/subjects/${seeded.cs301._id}/students`)
      .set('Authorization', `Bearer ${faculty.token}`);
    expect(enrolledRes.status).toBe(200);
    expect(enrolledRes.body.students.some((s) => s.email === 'student@nsafee.edu')).toBe(true);

    // 2. AI-led mode is blocked unless admin enables it
    const blockedAiLed = await request(app)
      .post('/api/ai/viva')
      .set('Authorization', `Bearer ${faculty.token}`)
      .send({
        subjectId: String(seeded.cs301._id),
        studentId: String(student1.user.id || student1.user._id),
        title: 'Blocked AI-Led Viva',
        deliveryFormat: 'LIVE_VIDEO',
        vivaMode: 'AI_LED'
      });
    expect(blockedAiLed.status).toBe(403);
    expect(blockedAiLed.body.error).toBe('AI_LED_VIVA_DISABLED');

    // 3. Create Live Video Viva (AI_ASSISTED) -> notifies student & writes audit log
    const createRes = await request(app)
      .post('/api/ai/viva')
      .set('Authorization', `Bearer ${faculty.token}`)
      .send({
        subjectId: String(seeded.cs301._id),
        studentId: String(student1.user.id || student1.user._id),
        title: 'CS301 Real-Time Two-Way Viva',
        topics: ['AVL Trees', 'Dijkstra Shortest Path'],
        deliveryFormat: 'LIVE_VIDEO',
        vivaMode: 'AI_ASSISTED',
        durationMinutes: 25,
        maxQuestions: 4,
        maxTotalScore: 40,
        instructions: 'Keep camera and mic on throughout the viva.',
        recordingRequested: true,
        transcriptionEnabled: true
      });
    expect(createRes.status).toBe(201);
    const vivaId = createRes.body.viva._id;
    expect(createRes.body.viva.roomCode).toMatch(/^VIVA-/);
    expect(createRes.body.joinLink).toBe(`/student/viva/room/${vivaId}`);

    const notif = await Notification.findOne({
      recipientId: student1.user.id || student1.user._id,
      link: `/student/viva/room/${vivaId}`
    }).lean();
    expect(notif).toBeTruthy();

    // 4. Unauthorized student & unassigned faculty are strictly blocked (REST 403)
    const unauthStudentTokenRes = await request(app)
      .post(`/api/ai/viva/${vivaId}/room-token`)
      .set('Authorization', `Bearer ${student2.token}`);
    expect(unauthStudentTokenRes.status).toBe(403);

    const unauthFacultyTokenRes = await request(app)
      .post(`/api/ai/viva/${vivaId}/room-token`)
      .set('Authorization', `Bearer ${unassignedFaculty.token}`);
    expect(unauthFacultyTokenRes.status).toBe(403);

    // 5. Authorized Faculty and Student get short-lived room tokens & ICE config
    const facTokenRes = await request(app)
      .post(`/api/ai/viva/${vivaId}/room-token`)
      .set('Authorization', `Bearer ${faculty.token}`);
    expect(facTokenRes.status).toBe(200);
    expect(facTokenRes.body.participantSlot).toBe('FACULTY');
    expect(facTokenRes.body.polite).toBe(false);
    expect(Array.isArray(facTokenRes.body.iceServers)).toBe(true);

    const stuTokenRes = await request(app)
      .post(`/api/ai/viva/${vivaId}/room-token`)
      .set('Authorization', `Bearer ${student1.token}`);
    expect(stuTokenRes.status).toBe(200);
    expect(stuTokenRes.body.participantSlot).toBe('STUDENT');
    expect(stuTokenRes.body.polite).toBe(true);

    // 6. Connect real Socket.IO clients — unauthorized student rejected even with stolen token
    const facSocket = await connectSocket(faculty.token);
    const stuSocket = await connectSocket(student1.token);
    const intruderSocket = await connectSocket(student2.token);

    try {
      const intruderJoin = await emitWithAck(intruderSocket, 'viva:join', {
        vivaId,
        roomToken: stuTokenRes.body.roomToken
      });
      expect(intruderJoin.ok).toBe(false);
      expect(intruderJoin.error).toBe('INVALID_ROOM_TOKEN');

      // Faculty joins -> status transitions SCHEDULED -> WAITING
      const facJoin = await emitWithAck(facSocket, 'viva:join', {
        vivaId,
        roomToken: facTokenRes.body.roomToken,
        mediaState: { cameraOn: true, micOn: true }
      });
      expect(facJoin.ok).toBe(true);
      expect(facJoin.status).toBe('WAITING');

      // Student joins -> Faculty gets peer-joined, status transitions WAITING -> LIVE
      const peerJoinedPromise = waitForEvent(facSocket, 'viva:peer-joined');
      const stuJoin = await emitWithAck(stuSocket, 'viva:join', {
        vivaId,
        roomToken: stuTokenRes.body.roomToken,
        mediaState: { cameraOn: true, micOn: true }
      });
      expect(stuJoin.ok).toBe(true);
      expect(stuJoin.status).toBe('LIVE');
      expect(stuJoin.peer?.role).toBe('FACULTY');

      const peerJoined = await peerJoinedPromise;
      expect(peerJoined.peer.role).toBe('STUDENT');
      expect(peerJoined.shouldInitiateOffer).toBe(true);

      // 7. Genuine WebRTC Signaling Relay: Offer -> Answer -> ICE -> Media State Sync
      const offerPromise = waitForEvent(stuSocket, 'viva:webrtc-offer');
      facSocket.emit('viva:webrtc-offer', { vivaId, sdp: { type: 'offer', sdp: 'v=0\r\nm=video...' } });
      const receivedOffer = await offerPromise;
      expect(receivedOffer.sdp.type).toBe('offer');

      const answerPromise = waitForEvent(facSocket, 'viva:webrtc-answer');
      stuSocket.emit('viva:webrtc-answer', { vivaId, sdp: { type: 'answer', sdp: 'v=0\r\nm=video...' } });
      const receivedAnswer = await answerPromise;
      expect(receivedAnswer.sdp.type).toBe('answer');

      const icePromise = waitForEvent(stuSocket, 'viva:webrtc-ice');
      facSocket.emit('viva:webrtc-ice', { vivaId, candidate: { candidate: 'candidate:1 1 UDP 123' } });
      const receivedIce = await icePromise;
      expect(receivedIce.candidate.candidate).toContain('candidate:1');

      const mediaStatePromise = waitForEvent(facSocket, 'viva:peer-media-state');
      stuSocket.emit('viva:media-state', { vivaId, micOn: false, cameraOn: true });
      const peerMedia = await mediaStatePromise;
      expect(peerMedia.peer.mediaState.micOn).toBe(false);

      // 8. Duplicate tab replaces previous socket cleanly
      const stuDuplicateSocket = await connectSocket(student1.token);
      const replacedPromise = waitForEvent(stuSocket, 'viva:session-replaced');
      const dupJoin = await emitWithAck(stuDuplicateSocket, 'viva:join', {
        vivaId,
        roomToken: stuTokenRes.body.roomToken
      });
      expect(dupJoin.ok).toBe(true);
      const replacedPayload = await replacedPromise;
      expect(replacedPayload.reason).toContain('another browser tab');

      // 9. Live transcript + Private faculty notes
      const transcriptEventPromise = waitForEvent(facSocket, 'viva:transcript-entry');
      const trRes = await request(app)
        .post(`/api/ai/viva/${vivaId}/transcript`)
        .set('Authorization', `Bearer ${student1.token}`)
        .send({ text: 'AVL trees stay balanced via LL, RR, LR, and RL rotations.', source: 'WEB_SPEECH' });
      expect(trRes.status).toBe(201);
      const trEvent = await transcriptEventPromise;
      expect(trEvent.entry.speakerRole).toBe('STUDENT');

      const notesRes = await request(app)
        .patch(`/api/ai/viva/${vivaId}/notes`)
        .set('Authorization', `Bearer ${faculty.token}`)
        .send({ privateFacultyNotes: 'INTERNAL_SECRET_NOTE_FOR_FACULTY_ONLY' });
      expect(notesRes.status).toBe(200);

      // 10. Recording consent & institutional authorization gate
      // Blocked initially because vivaRecordingAuthorized is false
      const blockedRecStart = await request(app)
        .post(`/api/ai/viva/${vivaId}/recording-consent`)
        .set('Authorization', `Bearer ${faculty.token}`)
        .send({ consent: true, recordingActive: true });
      expect(blockedRecStart.status).toBe(403);

      // Admin enables institutional recording authorization
      const enableRecPolicy = await request(app)
        .patch('/api/admin/settings')
        .set('Authorization', `Bearer ${admin.token}`)
        .send({ vivaRecordingAuthorized: true, vivaRecordingRetentionDays: 14 });
      expect(enableRecPolicy.status).toBe(200);

      // Still blocked until student consents
      const blockedNoStudentConsent = await request(app)
        .post(`/api/ai/viva/${vivaId}/recording-consent`)
        .set('Authorization', `Bearer ${faculty.token}`)
        .send({ consent: true, recordingActive: true });
      expect(blockedNoStudentConsent.status).toBe(403);

      // Student grants consent -> Faculty activates recording
      const stuConsentRes = await request(app)
        .post(`/api/ai/viva/${vivaId}/recording-consent`)
        .set('Authorization', `Bearer ${student1.token}`)
        .send({ consent: true });
      expect(stuConsentRes.status).toBe(200);

      const recActiveRes = await request(app)
        .post(`/api/ai/viva/${vivaId}/recording-consent`)
        .set('Authorization', `Bearer ${faculty.token}`)
        .send({ consent: true, recordingActive: true });
      expect(recActiveRes.status).toBe(200);
      expect(recActiveRes.body.meetingConfig.recordingActive).toBe(true);

      // Upload WebM recording -> Faculty can stream (200), Student is blocked (403)
      const fakeWebm = Buffer.from('1a45dfa3010000000000001f4286810142f7810142f2810442f381084282847765626d', 'hex');
      const uploadRecRes = await request(app)
        .post(`/api/ai/viva/${vivaId}/recordings`)
        .set('Authorization', `Bearer ${faculty.token}`)
        .attach('recording', fakeWebm, { filename: 'viva.webm', contentType: 'video/webm' });
      expect(uploadRecRes.status).toBe(201);
      const recordingId = uploadRecRes.body.recording.recordingId;

      const facStreamRes = await request(app)
        .get(`/api/ai/viva/${vivaId}/recordings/${recordingId}`)
        .set('Authorization', `Bearer ${faculty.token}`);
      expect(facStreamRes.status).toBe(200);

      const stuStreamRes = await request(app)
        .get(`/api/ai/viva/${vivaId}/recordings/${recordingId}`)
        .set('Authorization', `Bearer ${student1.token}`);
      expect(stuStreamRes.status).toBe(403);

      // Delete recording cleanly removes physical file
      const delRecRes = await request(app)
        .delete(`/api/ai/viva/${vivaId}/recordings/${recordingId}`)
        .set('Authorization', `Bearer ${faculty.token}`);
      expect(delRecRes.status).toBe(200);

      // 11. Complete & Evaluate Viva with Faculty override -> broadcasts viva:ended
      const endedPromise = waitForEvent(stuDuplicateSocket, 'viva:ended');
      const evalRes = await request(app)
        .post(`/api/ai/viva/${vivaId}/complete-evaluate`)
        .set('Authorization', `Bearer ${faculty.token}`)
        .send({
          facultyFinalScore: 36.5,
          facultyRemarks: 'Strong grasp of balanced search trees.',
          privateFacultyNotes: 'INTERNAL_SECRET_NOTE_FOR_FACULTY_ONLY',
          publish: true
        });
      expect(evalRes.status).toBe(200);
      expect(evalRes.body.viva.status).toBe('REVIEWED');
      expect(evalRes.body.viva.facultyFinalScore).toBe(36.5);

      const endedEvent = await endedPromise;
      expect(endedEvent.reason).toContain('completed');

      // Closed room rejects new room tokens (409)
      const closedTokenRes = await request(app)
        .post(`/api/ai/viva/${vivaId}/room-token`)
        .set('Authorization', `Bearer ${student1.token}`);
      expect(closedTokenRes.status).toBe(409);

      // 12. Student API response NEVER leaks private notes, AI report, or recordings
      const studentGetRes = await request(app)
        .get(`/api/ai/viva/${vivaId}`)
        .set('Authorization', `Bearer ${student1.token}`);
      expect(studentGetRes.status).toBe(200);
      expect(studentGetRes.body.viva.facultyFinalScore).toBe(36.5);
      expect(studentGetRes.body.viva.facultyRemarks).toBe('Strong grasp of balanced search trees.');
      expect(studentGetRes.body.viva.privateFacultyNotes).toBeUndefined();
      expect(studentGetRes.body.viva.recordings).toBeUndefined();
      expect(studentGetRes.body.viva.aiEvaluationReport).toBeUndefined();
      expect(JSON.stringify(studentGetRes.body)).not.toContain('INTERNAL_SECRET_NOTE_FOR_FACULTY_ONLY');

      // Audit logs recorded
      const audits = await AuditLog.find({ entityId: vivaId }).lean();
      const actions = audits.map((a) => a.action);
      expect(actions).toContain('VIVA_SESSION_CREATED');
      expect(actions).toContain('LIVE_VIVA_ROOM_TOKEN_ISSUED');
      expect(actions).toContain('LIVE_VIVA_COMPLETED_EVALUATED');

      stuDuplicateSocket.disconnect();
    } finally {
      facSocket.disconnect();
      stuSocket.disconnect();
      intruderSocket.disconnect();
      // Cleanup temp recordings dir if empty
      const recDir = path.resolve(process.cwd(), 'server/storage/viva-recordings');
      if (fs.existsSync(recDir) && fs.readdirSync(recDir).length === 0) {
        fs.rmdirSync(recDir);
      }
    }
  });
});
