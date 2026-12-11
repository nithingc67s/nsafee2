import http from 'http';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { io as ioClient } from 'socket.io-client';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { connectDatabase, disconnectDatabase } from '../../server/src/config/db.js';
import { createApp } from '../../server/src/app.js';
import { seedDevelopmentData } from '../../server/src/utils/seedData.js';
import { initSocketHub, clearSocketRegistryForTest } from '../../server/src/utils/socketHub.js';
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

describe('Live Multi-Student Video Proctoring — REST RBAC, Roster & Socket.IO WebRTC Signaling', () => {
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

  it('enforces strict RBAC, multi-student signaling relay, real-time alerts, notes, disconnect isolation, and exam-end force-stop', async () => {
    const faculty = await loginAs('faculty@nsafee.edu', 'Faculty@1234');
    const unassignedFaculty = await loginAs('priya.faculty@nsafee.edu', 'Faculty@1234');
    const student1 = await loginAs('student@nsafee.edu', 'Student@1234');
    const student2 = await loginAs('sofia.student@nsafee.edu', 'Student@1234');

    const qListRes = await request(app)
      .get('/api/questions')
      .set('Authorization', `Bearer ${faculty.token}`);
    expect(qListRes.status).toBe(200);
    const cs301Question = (qListRes.body.questions || []).find(
      (q) => String(q.subjectId?._id || q.subjectId) === String(seeded.cs301._id)
    );
    expect(cs301Question).toBeTruthy();

    const now = Date.now();
    const createExamRes = await request(app)
      .post('/api/exams')
      .set('Authorization', `Bearer ${faculty.token}`)
      .send({
        title: 'Live Video Proctoring Integration Exam',
        subjectId: String(seeded.cs301._id),
        assessmentType: 'QUIZ',
        startTime: new Date(now - 5 * 60 * 1000).toISOString(),
        endTime: new Date(now + 60 * 60 * 1000).toISOString(),
        durationMinutes: 45,
        passingMarks: 1,
        questions: [{ questionId: String(cs301Question._id), order: 1 }],
        proctoringConfig: { enabled: true, requireCamera: true }
      });
    expect(createExamRes.status).toBe(201);
    const examId = String(createExamRes.body.exam._id);

    const deployRes = await request(app)
      .post(`/api/exams/${examId}/deploy`)
      .set('Authorization', `Bearer ${faculty.token}`)
      .send({ assignAllEnrolled: true });
    expect(deployRes.status).toBe(200);

    const startExamRes = await request(app)
      .post(`/api/exams/${examId}/transition`)
      .set('Authorization', `Bearer ${faculty.token}`)
      .send({ nextStatus: 'IN_PROGRESS' });
    expect(startExamRes.status).toBe(200);

    const unassignedRoster = await request(app)
      .get(`/api/proctoring/exams/${examId}/roster`)
      .set('Authorization', `Bearer ${unassignedFaculty.token}`);
    expect(unassignedRoster.status).toBe(403);

    const unassignedToken = await request(app)
      .post(`/api/proctoring/exams/${examId}/stream-token`)
      .set('Authorization', `Bearer ${unassignedFaculty.token}`)
      .send({});
    expect(unassignedToken.status).toBe(403);

    const studentRoster = await request(app)
      .get(`/api/proctoring/exams/${examId}/roster`)
      .set('Authorization', `Bearer ${student1.token}`);
    expect(studentRoster.status).toBe(403);

    const preAttemptToken = await request(app)
      .post(`/api/proctoring/exams/${examId}/stream-token`)
      .set('Authorization', `Bearer ${student1.token}`)
      .send({});
    expect(preAttemptToken.status).toBe(403);

    const s1Start = await request(app)
      .post(`/api/exams/${examId}/start`)
      .set('Authorization', `Bearer ${student1.token}`)
      .send({ cameraGranted: true, fullscreenVerified: true, consentAccepted: true });
    expect(s1Start.status).toBe(200);
    const s1AttemptId = String(s1Start.body.attempt._id);
    const s1SessionId = String(s1Start.body.session._id);

    const s2Start = await request(app)
      .post(`/api/exams/${examId}/start`)
      .set('Authorization', `Bearer ${student2.token}`)
      .send({ cameraGranted: true, fullscreenVerified: true, consentAccepted: true });
    expect(s2Start.status).toBe(200);
    const s2AttemptId = String(s2Start.body.attempt._id);
    const s2SessionId = String(s2Start.body.session._id);

    const [s1TokRes, s2TokRes, facTokRes] = await Promise.all([
      request(app)
        .post(`/api/proctoring/exams/${examId}/stream-token`)
        .set('Authorization', `Bearer ${student1.token}`)
        .send({ attemptId: s1AttemptId }),
      request(app)
        .post(`/api/proctoring/exams/${examId}/stream-token`)
        .set('Authorization', `Bearer ${student2.token}`)
        .send({ attemptId: s2AttemptId }),
      request(app)
        .post(`/api/proctoring/exams/${examId}/stream-token`)
        .set('Authorization', `Bearer ${faculty.token}`)
        .send({})
    ]);

    expect(s1TokRes.status).toBe(200);
    expect(s1TokRes.body.canPublish).toBe(true);
    expect(s1TokRes.body.canSubscribe).toBe(false);
    expect(s2TokRes.status).toBe(200);
    expect(facTokRes.status).toBe(200);
    expect(facTokRes.body.canPublish).toBe(false);
    expect(facTokRes.body.canSubscribe).toBe(true);

    const [unassignedSock, s1Sock, s2Sock, facSock] = await Promise.all([
      connectSocket(unassignedFaculty.token),
      connectSocket(student1.token),
      connectSocket(student2.token),
      connectSocket(faculty.token)
    ]);

    try {
      const deniedJoin = await emitWithAck(unassignedSock, 'room:join', { examId });
      expect(deniedJoin.ok).toBe(false);
      expect(deniedJoin.error).toBe('FORBIDDEN');

      const s1Join = await emitWithAck(s1Sock, 'room:join', {
        examId,
        attemptId: s1AttemptId,
        mediaToken: s1TokRes.body.mediaToken
      });
      expect(s1Join.ok).toBe(true);

      const s2Join = await emitWithAck(s2Sock, 'room:join', {
        examId,
        attemptId: s2AttemptId,
        mediaToken: s2TokRes.body.mediaToken
      });
      expect(s2Join.ok).toBe(true);

      const s1Pub = await emitWithAck(s1Sock, 'stream:publish', {
        examId,
        sessionId: s1SessionId,
        attemptId: s1AttemptId,
        cameraActive: true,
        currentTaskIndex: 0,
        currentTaskLabel: 'Question 1 of 1'
      });
      expect(s1Pub.ok).toBe(true);

      const s2Pub = await emitWithAck(s2Sock, 'stream:publish', {
        examId,
        sessionId: s2SessionId,
        attemptId: s2AttemptId,
        cameraActive: true,
        currentTaskIndex: 0,
        currentTaskLabel: 'Question 1 of 1'
      });
      expect(s2Pub.ok).toBe(true);

      const studentSubAttempt = await emitWithAck(s1Sock, 'webrtc:subscribe', {
        examId,
        studentId: String(student2.user._id),
        quality: 'LOW'
      });
      expect(studentSubAttempt.ok).toBe(false);
      expect(studentSubAttempt.error).toBe('FORBIDDEN');

      const facJoin = await emitWithAck(facSock, 'room:join', {
        examId,
        mediaToken: facTokRes.body.mediaToken
      });
      expect(facJoin.ok).toBe(true);
      expect(facJoin.publishers.length).toBe(2);

      const gridAudit = await AuditLog.findOne({
        action: 'PROCTOR_LIVE_GRID_ACCESSED',
        entityId: examId
      }).lean();
      expect(gridAudit).toBeTruthy();

      const subJoinPromise = waitForEvent(s1Sock, 'webrtc:subscriber-join');
      const subRes = await emitWithAck(facSock, 'webrtc:subscribe', {
        examId,
        studentId: String(student1.user._id),
        quality: 'LOW'
      });
      expect(subRes.ok).toBe(true);
      const subJoinPayload = await subJoinPromise;
      expect(subJoinPayload.facultySocketId).toBe(facSock.id);
      expect(subJoinPayload.quality).toBe('LOW');

      const offerPromise = waitForEvent(facSock, 'webrtc:offer');
      s1Sock.emit('webrtc:offer', {
        examId,
        targetSocketId: subJoinPayload.facultySocketId,
        sdp: { type: 'offer', sdp: 'v=0-mock-offer' }
      });
      const offerReceived = await offerPromise;
      expect(offerReceived.studentId).toBe(String(student1.user._id));
      expect(offerReceived.sdp.type).toBe('offer');

      const answerPromise = waitForEvent(s1Sock, 'webrtc:answer');
      facSock.emit('webrtc:answer', {
        examId,
        studentId: String(student1.user._id),
        sdp: { type: 'answer', sdp: 'v=0-mock-answer' }
      });
      const answerReceived = await answerPromise;
      expect(answerReceived.facultySocketId).toBe(facSock.id);
      expect(answerReceived.sdp.type).toBe('answer');

      const qualityPromise = waitForEvent(s1Sock, 'webrtc:quality-request');
      facSock.emit('webrtc:quality-request', {
        examId,
        studentId: String(student1.user._id),
        quality: 'HIGH'
      });
      const qualityReceived = await qualityPromise;
      expect(qualityReceived.quality).toBe('HIGH');

      const eventPromise = waitForEvent(facSock, 'proctoring:event');
      const postEventRes = await request(app)
        .post('/api/proctoring/events')
        .set('Authorization', `Bearer ${student1.token}`)
        .send({
          attemptId: s1AttemptId,
          eventType: 'TAB_SWITCH',
          confidence: 0.99,
          detectionSource: 'browser-monitor'
        });
      expect(postEventRes.status).toBe(201);
      const liveEvent = await eventPromise;
      expect(liveEvent.eventType).toBe('TAB_SWITCH');
      expect(liveEvent.studentId).toBe(String(student1.user._id));

      const examsRes = await request(app)
        .get('/api/proctoring/exams')
        .set('Authorization', `Bearer ${faculty.token}`);
      expect(examsRes.status).toBe(200);
      const foundExam = examsRes.body.exams.find((e) => String(e._id) === examId);
      expect(foundExam).toBeTruthy();
      expect(foundExam.counts.activeStudents).toBe(2);
      expect(foundExam.counts.liveStreams).toBe(2);

      const rosterRes = await request(app)
        .get(`/api/proctoring/exams/${examId}/roster`)
        .set('Authorization', `Bearer ${faculty.token}`);
      expect(rosterRes.status).toBe(200);
      expect(rosterRes.body.summary.liveStreams).toBe(2);
      expect(rosterRes.body.candidates.length).toBeGreaterThanOrEqual(2);

      const notePromise = waitForEvent(facSock, 'proctoring:note-added');
      const noteRes = await request(app)
        .post(`/api/proctoring/sessions/${s1SessionId}/notes`)
        .set('Authorization', `Bearer ${faculty.token}`)
        .send({ note: 'Verified lighting and desk area during live grid review.' });
      expect(noteRes.status).toBe(201);
      expect(noteRes.body.facultyNotes.length).toBe(1);
      await notePromise;

      const noteAudit = await AuditLog.findOne({
        action: 'PROCTOR_FACULTY_NOTE_ADDED',
        entityId: s1SessionId
      }).lean();
      expect(noteAudit).toBeTruthy();

      const s2StoppedPromise = waitForEvent(facSock, 'stream:publisher-stopped');
      s2Sock.disconnect();
      const s2Stopped = await s2StoppedPromise;
      expect(s2Stopped.studentId).toBe(String(student2.user._id));

      const afterDropRoster = await request(app)
        .get(`/api/proctoring/exams/${examId}/roster`)
        .set('Authorization', `Bearer ${faculty.token}`);
      expect(afterDropRoster.body.summary.liveStreams).toBe(1);

      const forceStopPromise = waitForEvent(s1Sock, 'stream:force-stop');
      const sessionEndedPromise = waitForEvent(facSock, 'proctoring:session-ended');
      const submitRes = await request(app)
        .post(`/api/exams/${examId}/submit`)
        .set('Authorization', `Bearer ${student1.token}`)
        .send({ answers: [] });
      expect(submitRes.status).toBe(200);

      const forceStopPayload = await forceStopPromise;
      expect(forceStopPayload.examId).toBe(examId);
      const sessionEnded = await sessionEndedPromise;
      expect(sessionEnded.studentId).toBe(String(student1.user._id));
    } finally {
      unassignedSock.disconnect();
      s1Sock.disconnect();
      s2Sock.disconnect();
      facSock.disconnect();
    }
  });
});
