import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { connectDatabase, disconnectDatabase } from '../../server/src/config/db.js';
import { createApp } from '../../server/src/app.js';
import { seedDevelopmentData } from '../../server/src/utils/seedData.js';
import { setAIProviderOverride } from '../../server/src/ai/aiProvider.js';

let mongod;
let app;
let seeded;

async function loginAs(email, password) {
  const res = await request(app).post('/api/auth/login').send({ email, password });
  expect(res.status).toBe(200);
  return { token: res.body.accessToken, user: res.body.user, cookies: res.headers['set-cookie'] };
}

describe('NSAFEE Full-Stack REST API & RBAC Integration Suite', () => {
  beforeAll(async () => {
    app = createApp();
    // Verify fail-closed 503 when MongoDB is disconnected before boot
    const unreadyRes = await request(app).get('/api/users');
    expect(unreadyRes.status).toBe(503);
    expect(unreadyRes.body.error).toBe('DB_UNAVAILABLE');

    mongod = await MongoMemoryServer.create();
    await connectDatabase({ allowEmbedded: false, uriOverride: mongod.getUri() });
    seeded = await seedDevelopmentData();
  });

  afterAll(async () => {
    setAIProviderOverride(null);
    await disconnectDatabase();
    if (mongod) await mongod.stop();
  });

  it('enforces authentication, tokenVersion revocation on logout, and strict RBAC boundaries', async () => {
    const admin = await loginAs('admin@nsafee.edu', 'Admin@1234');
    const faculty = await loginAs('faculty@nsafee.edu', 'Faculty@1234');
    const student = await loginAs('student@nsafee.edu', 'Student@1234');

    // Student blocked from Admin user list
    const studentUsersRes = await request(app)
      .get('/api/users')
      .set('Authorization', `Bearer ${student.token}`);
    expect(studentUsersRes.status).toBe(403);

    // Faculty blocked from creating question for unassigned subject DS502
    const crossSubjectRes = await request(app)
      .post('/api/questions')
      .set('Authorization', `Bearer ${faculty.token}`)
      .send({
        subjectId: String(seeded.ds502._id),
        type: 'MCQ',
        prompt: 'Unauthorized cross-subject question test?',
        options: [{ label: 'A', text: 'Yes' }, { label: 'B', text: 'No' }],
        correctAnswers: ['A'],
        marks: 2
      });
    expect(crossSubjectRes.status).toBe(403);

    // Admin can access analytics and audit logs
    const adminAnalytics = await request(app)
      .get('/api/analytics/admin')
      .set('Authorization', `Bearer ${admin.token}`);
    expect(adminAnalytics.status).toBe(200);
    expect(adminAnalytics.body.kpis.totalUsers).toBeGreaterThanOrEqual(5);

    // Logout increments tokenVersion and immediately revokes the prior access JWT
    const logoutRes = await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${student.token}`);
    expect(logoutRes.status).toBe(200);

    const revokedRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${student.token}`);
    expect(revokedRes.status).toBe(401);
  });

  it('strips answer keys for students and blocks unpublished result access', async () => {
    const student = await loginAs('student@nsafee.edu', 'Student@1234');

    const examRes = await request(app)
      .get(`/api/exams/${seeded.exam._id}`)
      .set('Authorization', `Bearer ${student.token}`);
    expect(examRes.status).toBe(200);
    const firstQ = examRes.body.exam.questions[0].questionId;
    expect(firstQ.correctAnswers).toBeUndefined();
    expect(firstQ.modelAnswer).toBeUndefined();

    const prePublishResults = await request(app)
      .get('/api/evaluations/results/mine')
      .set('Authorization', `Bearer ${student.token}`);
    expect(prePublishResults.status).toBe(200);
    expect(prePublishResults.body.results).toHaveLength(0);
  });

  it('executes complete Exam Attempt -> Autosave -> Proctoring Event & Review -> Evaluation -> Result Publish workflow', async () => {
    const student = await loginAs('student@nsafee.edu', 'Student@1234');
    const faculty = await loginAs('faculty@nsafee.edu', 'Faculty@1234');

    // Start exam attempt with consent
    const startRes = await request(app)
      .post(`/api/exams/${seeded.exam._id}/start`)
      .set('Authorization', `Bearer ${student.token}`)
      .send({ cameraGranted: true, fullscreenVerified: true, consentAccepted: true });
    expect(startRes.status).toBe(200);
    const attemptId = startRes.body.attempt._id;
    const sessionId = startRes.body.session._id;
    const examQuestions = startRes.body.exam.questions.map((q) => q.questionId);

    // Autosave answers
    const answers = [
      { questionId: examQuestions[0]._id, selectedOptions: ['B'] },
      { questionId: examQuestions[1]._id, selectedOptions: ['B'] },
      { questionId: examQuestions[2]._id, selectedOptions: ['A', 'B'] },
      { questionId: examQuestions[3]._id, textAnswer: 'Memoization caches recursive subproblems; tabulation builds iteratively.' }
    ];
    const saveRes = await request(app)
      .put(`/api/exams/${seeded.exam._id}/attempt/save`)
      .set('Authorization', `Bearer ${student.token}`)
      .send({ answers });
    expect(saveRes.status).toBe(200);
    expect(saveRes.body.answerCount).toBe(4);

    // Trigger high-risk proctoring events -> triggers human review queue
    const ev1 = await request(app)
      .post('/api/proctoring/events')
      .set('Authorization', `Bearer ${student.token}`)
      .send({ attemptId, eventType: 'MULTIPLE_FACES' });
    expect(ev1.status).toBe(201);
    const ev2 = await request(app)
      .post('/api/proctoring/events')
      .set('Authorization', `Bearer ${student.token}`)
      .send({ attemptId, eventType: 'FULLSCREEN_EXIT' });
    expect(ev2.status).toBe(201);
    expect(ev2.body.requiresHumanReview).toBe(true);

    // Submit attempt + verify duplicate submission blocked
    const submitRes = await request(app)
      .post(`/api/exams/${seeded.exam._id}/submit`)
      .set('Authorization', `Bearer ${student.token}`)
      .send({ answers });
    expect(submitRes.status).toBe(200);

    const dupSubmit = await request(app)
      .post(`/api/exams/${seeded.exam._id}/submit`)
      .set('Authorization', `Bearer ${student.token}`)
      .send({ answers });
    expect(dupSubmit.status).toBe(409);

    // Faculty records human-in-the-loop ProctoringReview decision
    const reviewRes = await request(app)
      .post(`/api/proctoring/sessions/${sessionId}/review`)
      .set('Authorization', `Bearer ${faculty.token}`)
      .send({ decision: 'CLEARED', notes: 'Verified background movement was non-malicious.' });
    expect(reviewRes.status).toBe(200);
    expect(reviewRes.body.review.decision).toBe('CLEARED');

    // Faculty evaluates descriptive item and finalizes
    const queueRes = await request(app)
      .get('/api/evaluations')
      .set('Authorization', `Bearer ${faculty.token}`);
    expect(queueRes.status).toBe(200);
    const evalDoc = queueRes.body.evaluations[0];

    const finalizeRes = await request(app)
      .patch(`/api/evaluations/${evalDoc._id}`)
      .set('Authorization', `Bearer ${faculty.token}`)
      .send({
        items: [{ questionId: examQuestions[3]._id, facultyMarks: 4.5, facultyFeedback: 'Clear comparison.' }],
        overallFeedback: 'Strong performance.',
        finalize: true
      });
    expect(finalizeRes.status).toBe(200);
    expect(finalizeRes.body.evaluation.status).toBe('FINALIZED');
    expect(finalizeRes.body.evaluation.totalMarksAwarded).toBe(11.5);

    // Publish results -> now visible to student
    const pubRes = await request(app)
      .post(`/api/evaluations/exams/${seeded.exam._id}/publish-results`)
      .set('Authorization', `Bearer ${faculty.token}`);
    expect(pubRes.status).toBe(200);

    const studentResults = await request(app)
      .get('/api/evaluations/results/mine')
      .set('Authorization', `Bearer ${student.token}`);
    expect(studentResults.status).toBe(200);
    expect(studentResults.body.results).toHaveLength(1);
    expect(studentResults.body.results[0].marksObtained).toBe(11.5);
    expect(studentResults.body.results[0].integrityStatus).toBe('CLEAR');
  });

  it('returns explicit 503 AI_SERVICE_UNAVAILABLE when GEMINI_API_KEY is unset and succeeds with modular provider', async () => {
    const faculty = await loginAs('faculty@nsafee.edu', 'Faculty@1234');
    const student = await loginAs('student@nsafee.edu', 'Student@1234');
    const savedKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    setAIProviderOverride(null);

    const unavailableRes = await request(app)
      .post('/api/ai/questions/generate')
      .set('Authorization', `Bearer ${faculty.token}`)
      .send({
        subjectId: String(seeded.cs301._id),
        count: 2,
        types: ['MCQ'],
        difficulty: 'MEDIUM',
        bloomLevel: 'APPLY',
        marksPerQuestion: 2
      });
    expect(unavailableRes.status).toBe(503);
    expect(unavailableRes.body.error).toBe('AI_SERVICE_UNAVAILABLE');

    // Verify modular AI provider flow for Question Generation, RAG Q&A, and Viva
    setAIProviderOverride(async ({ feature }) => {
      if (feature === 'QUESTION_GENERATION') {
        return {
          questions: [
            {
              type: 'MCQ',
              prompt: 'Which rotation resolves a Left-Right imbalance in an AVL tree?',
              options: [
                { label: 'A', text: 'Single Left' },
                { label: 'B', text: 'Left then Right (LR)' },
                { label: 'C', text: 'Single Right' },
                { label: 'D', text: 'No rotation' }
              ],
              correctAnswers: ['B'],
              marks: 2,
              difficulty: 'MEDIUM',
              bloomLevel: 'APPLY',
              topic: 'AVL Trees'
            }
          ]
        };
      }
      if (feature === 'EMBEDDING') return [[0.1, 0.2, 0.3]];
      if (feature === 'RAG_CHAT') {
        return {
          answer: 'AVL trees maintain a balance factor of at most 1 via LL, RR, LR, and RL rotations.',
          citedChunkIndices: [0],
          insufficientContext: false
        };
      }
      if (feature === 'VIVA_QUESTION') {
        return { question: 'Why does Dijkstra fail with negative edge weights?' };
      }
      if (feature === 'VIVA_EVALUATION') {
        return {
          suggestedScore: 9,
          feedback: 'Accurate explanation of greedy relaxation assumption.',
          overallSummary: 'Strong mastery of graph algorithms.'
        };
      }
      return {};
    });

    const genRes = await request(app)
      .post('/api/ai/questions/generate')
      .set('Authorization', `Bearer ${faculty.token}`)
      .send({
        subjectId: String(seeded.cs301._id),
        count: 1,
        types: ['MCQ'],
        difficulty: 'MEDIUM',
        bloomLevel: 'APPLY',
        marksPerQuestion: 2
      });
    expect(genRes.status).toBe(200);
    expect(genRes.body.requiresFacultyApproval).toBe(true);

    const approveRes = await request(app)
      .post('/api/ai/questions/approve-save')
      .set('Authorization', `Bearer ${faculty.token}`)
      .send({ subjectId: String(seeded.cs301._id), questions: genRes.body.draftQuestions });
    expect(approveRes.status).toBe(201);
    expect(approveRes.body.savedCount).toBe(1);

    const ragRes = await request(app)
      .post('/api/ai/rag/ask')
      .set('Authorization', `Bearer ${student.token}`)
      .send({ subjectId: String(seeded.cs301._id), query: 'How do AVL trees maintain balance?' });
    expect(ragRes.status).toBe(200);
    expect(ragRes.body.citations).toHaveLength(1);

    // Persisted AI Viva end-to-end
    const createViva = await request(app)
      .post('/api/ai/vivas')
      .set('Authorization', `Bearer ${faculty.token}`)
      .send({
        subjectId: String(seeded.cs301._id),
        studentId: String(seeded.student1._id),
        title: 'CS301 Graph Viva',
        topics: ['Dijkstra'],
        maxQuestions: 1
      });
    expect(createViva.status).toBe(201);
    const vivaId = createViva.body.viva._id;

    const startViva = await request(app)
      .post(`/api/ai/vivas/${vivaId}/start`)
      .set('Authorization', `Bearer ${student.token}`);
    expect(startViva.status).toBe(200);
    expect(startViva.body.viva.turns).toHaveLength(1);

    const answerViva = await request(app)
      .post(`/api/ai/vivas/${vivaId}/answer`)
      .set('Authorization', `Bearer ${student.token}`)
      .send({ answer: 'Because once a vertex is finalized, a negative edge later could produce a shorter path.' });
    expect(answerViva.status).toBe(200);
    expect(answerViva.body.viva.status).toBe('COMPLETED');

    const reviewViva = await request(app)
      .post(`/api/ai/vivas/${vivaId}/review`)
      .set('Authorization', `Bearer ${faculty.token}`)
      .send({ facultyFinalScore: 9.5, facultyRemarks: 'Excellent conceptual clarity.' });
    expect(reviewViva.status).toBe(200);
    expect(reviewViva.body.viva.status).toBe('REVIEWED');

    if (savedKey) process.env.GEMINI_API_KEY = savedKey;
    setAIProviderOverride(null);
  });

  it('rejects NoSQL injection login payloads safely via sanitizer and Zod validation', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: { $gt: '' }, password: { $ne: null } });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('VALIDATION_ERROR');
  });

  it('executes Coding Arena problem listing, sandboxed Run/Submit evaluation, AI Coach, and student progress tracking', async () => {
    const student = await loginAs('student@nsafee.edu', 'Student@1234');
    const faculty = await loginAs('faculty@nsafee.edu', 'Faculty@1234');

    const listRes = await request(app)
      .get('/api/coding/problems')
      .set('Authorization', `Bearer ${student.token}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.problems.length).toBeGreaterThanOrEqual(3);

    const twoSum = listRes.body.problems.find((p) => p.title.includes('Two Sum'));
    expect(twoSum).toBeTruthy();
    expect(twoSum.testCases).toBeUndefined(); // Hidden test cases stripped for students

    const solutionCode = `
      function solve(input) {
        const [numsLine, targetLine] = input.trim().split(/\\r?\\n/);
        const nums = numsLine.trim().split(/\\s+/).map(Number);
        const target = Number(targetLine.trim());
        const map = new Map();
        for (let i = 0; i < nums.length; i++) {
          const need = target - nums[i];
          if (map.has(need)) return map.get(need) + ' ' + i;
          map.set(nums[i], i);
        }
        return '-1 -1';
      }
    `;

    const runRes = await request(app)
      .post(`/api/coding/problems/${twoSum._id}/run`)
      .set('Authorization', `Bearer ${student.token}`)
      .send({ language: 'javascript', code: solutionCode });
    expect(runRes.status).toBe(200);
    expect(runRes.body.run.verdict).toBe('ACCEPTED');

    const submitRes = await request(app)
      .post(`/api/coding/problems/${twoSum._id}/submit`)
      .set('Authorization', `Bearer ${student.token}`)
      .send({ language: 'javascript', code: solutionCode });
    expect(submitRes.status).toBe(201);
    expect(submitRes.body.submission.verdict).toBe('ACCEPTED');
    expect(submitRes.body.submission.passedCount).toBe(submitRes.body.submission.totalCount);

    // Verify student analytics reflects solved coding challenge
    const analyticsRes = await request(app)
      .get('/api/analytics/student')
      .set('Authorization', `Bearer ${student.token}`);
    expect(analyticsRes.status).toBe(200);
    expect(analyticsRes.body.kpis.codingSolved).toBeGreaterThanOrEqual(1);

    // Verify Faculty can author a new coding assessment
    const createRes = await request(app)
      .post('/api/coding/problems')
      .set('Authorization', `Bearer ${faculty.token}`)
      .send({
        title: 'Reverse Words',
        subjectId: String(seeded.cs301._id),
        difficulty: 'EASY',
        description: 'Reverse space-separated words.',
        testCases: [{ input: 'hello world', expectedOutput: 'world hello', isHidden: false }]
      });
    expect(createRes.status).toBe(201);

    // Verify AI Coding Coach returns structured hint with override
    setAIProviderOverride(async ({ feature }) => {
      if (feature === 'CODING_COACH') {
        return {
          guidance: 'Your hash-map approach runs in linear time.',
          complexityAnalysis: 'O(n) time, O(n) space',
          edgeCases: ['Duplicate elements summing to target'],
          nextStepHint: 'Verify negative integers and single-pass map lookups.'
        };
      }
      return {};
    });

    const coachRes = await request(app)
      .post(`/api/coding/problems/${twoSum._id}/ai-coach`)
      .set('Authorization', `Bearer ${student.token}`)
      .send({ language: 'javascript', code: solutionCode, verdict: 'ACCEPTED' });
    expect(coachRes.status).toBe(200);
    expect(coachRes.body.aiGenerated).toBe(true);
    expect(coachRes.body.guidance).toContain('linear time');
    expect(coachRes.body.edgeCases.length).toBeGreaterThan(0);
    setAIProviderOverride(null);
  });

  it('PoC Security Regression Suite: blocks Coding Arena IDOR, Proctoring/Evaluation examId IDOR, CSRF origin spoofing, unsafe file upload, and enforces brute-force lockout + password reset', async () => {
    const admin = await loginAs('admin@nsafee.edu', 'Admin@1234');
    const faculty1 = await loginAs('faculty@nsafee.edu', 'Faculty@1234');
    const faculty2 = await loginAs('priya.faculty@nsafee.edu', 'Faculty@1234');
    const student1 = await loginAs('student@nsafee.edu', 'Student@1234');

    // 1. Coding Arena IDOR PoC: student1 is NOT enrolled in ds502 -> ?subjectId=ds502 MUST return 403
    const codingIdorQuery = await request(app)
      .get(`/api/coding/problems?subjectId=${seeded.ds502._id}`)
      .set('Authorization', `Bearer ${student1.token}`);
    expect(codingIdorQuery.status).toBe(403);

    // Draft problem created by Admin in ds502 MUST NOT be runnable or viewable by student1
    const draftProb = await request(app)
      .post('/api/coding/problems')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        title: 'Secret DS502 Draft',
        subjectId: String(seeded.ds502._id),
        difficulty: 'HARD',
        status: 'DRAFT',
        description: 'Unpublished DS502 problem that students must never execute.',
        testCases: [{ input: '1', expectedOutput: '1', isHidden: false }]
      });
    expect(draftProb.status).toBe(201);

    const draftRunAttempt = await request(app)
      .post(`/api/coding/problems/${draftProb.body.problem._id}/run`)
      .set('Authorization', `Bearer ${student1.token}`)
      .send({ language: 'javascript', code: 'function solve(x){ return x; }' });
    expect(draftRunAttempt.status).toBe(403);

    // 2. Proctoring & Evaluation Faculty examId IDOR PoC: faculty2 (assigned to DS502 only) requests CS301 examId -> MUST return 403
    const procIdor = await request(app)
      .get(`/api/proctoring/live?examId=${seeded.exam._id}`)
      .set('Authorization', `Bearer ${faculty2.token}`);
    expect(procIdor.status).toBe(403);

    const evalIdor = await request(app)
      .get(`/api/evaluations?examId=${seeded.exam._id}`)
      .set('Authorization', `Bearer ${faculty2.token}`);
    expect(evalIdor.status).toBe(403);

    // 3. CSRF Origin Prefix Spoofing PoC: http://localhost:3000.evil.com MUST be rejected on cookie-authenticated refresh
    const csrfRes = await request(app)
      .post('/api/auth/refresh')
      .set('Origin', 'http://localhost:3000.evil.com')
      .set('Cookie', student1.cookies || []);
    expect(csrfRes.status).toBe(403);
    expect(csrfRes.body.error).toBe('CSRF_REJECTED');

    // 4. Malicious file upload PoC: .sh / executable upload to RAG MUST be rejected with 400
    const badUpload = await request(app)
      .post('/api/ai/resources/upload')
      .set('Authorization', `Bearer ${faculty1.token}`)
      .field('subjectId', String(seeded.cs301._id))
      .field('title', 'Malicious Script')
      .attach('file', Buffer.from('#!/bin/sh\necho pwned'), { filename: 'payload.sh', contentType: 'application/x-sh' });
    expect(badUpload.status).toBe(400);

    // 5. Brute-force Account Lockout & Password Reset PoC
    const regUser = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Lockout Test Student', email: 'lockout.test@nsafee.edu', password: 'InitialPassword@1' });
    expect(regUser.status).toBe(201);

    for (let i = 0; i < 4; i += 1) {
      const badLogin = await request(app)
        .post('/api/auth/login')
        .send({ email: 'lockout.test@nsafee.edu', password: 'WrongPassword@99' });
      expect(badLogin.status).toBe(401);
    }
    const fifthBadLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'lockout.test@nsafee.edu', password: 'WrongPassword@99' });
    expect(fifthBadLogin.status).toBe(423);
    expect(fifthBadLogin.body.error).toBe('ACCOUNT_LOCKED');

    // Reset password clears lockout and invalidates old tokens
    const forgotRes = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'lockout.test@nsafee.edu' });
    expect(forgotRes.status).toBe(200);
    expect(forgotRes.body.devResetToken).toBeTruthy();

    const resetRes = await request(app)
      .post('/api/auth/reset-password')
      .send({ token: forgotRes.body.devResetToken, newPassword: 'RecoveredPassword@2' });
    expect(resetRes.status).toBe(200);

    // Prior token issued before password reset is now revoked (401)
    const oldTokenCheck = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${regUser.body.accessToken}`);
    expect(oldTokenCheck.status).toBe(401);

    // New password logs in cleanly
    const recoveredLogin = await loginAs('lockout.test@nsafee.edu', 'RecoveredPassword@2');
    expect(recoveredLogin.user.email).toBe('lockout.test@nsafee.edu');
  });

  it('supports Coding Contests, Leaderboard, Personal Coding Analytics, Bulk Enrollment, and CSV User Import/Export', async () => {
    const admin = await loginAs('admin@nsafee.edu', 'Admin@1234');
    const faculty = await loginAs('faculty@nsafee.edu', 'Faculty@1234');
    const student = await loginAs('student@nsafee.edu', 'Student@1234');

    // Dynamic runtimes endpoint reports real installed tools truthfully
    const runtimesRes = await request(app)
      .get('/api/coding/runtimes')
      .set('Authorization', `Bearer ${student.token}`);
    expect(runtimesRes.status).toBe(200);
    expect(runtimesRes.body.languages.javascript.available).toBe(true);
    expect(runtimesRes.body.languages.python.available).toBe(true);
    expect(runtimesRes.body.languages.cpp.available).toBe(true);

    // Create contest, register student, fetch leaderboard & personal analytics
    const probsRes = await request(app)
      .get('/api/coding/problems')
      .set('Authorization', `Bearer ${faculty.token}`);
    const cs301Prob = probsRes.body.problems.find((p) => String(p.subjectId?._id || p.subjectId) === String(seeded.cs301._id));

    const contestRes = await request(app)
      .post('/api/coding/contests')
      .set('Authorization', `Bearer ${faculty.token}`)
      .send({
        title: 'CS301 Weekly Algorithmic Sprint',
        subjectId: String(seeded.cs301._id),
        problemIds: [String(cs301Prob._id)],
        startTime: new Date().toISOString(),
        endTime: new Date(Date.now() + 3600000).toISOString(),
        durationMinutes: 60
      });
    expect(contestRes.status).toBe(201);

    const regContest = await request(app)
      .post(`/api/coding/contests/${contestRes.body.contest._id}/register`)
      .set('Authorization', `Bearer ${student.token}`);
    expect(regContest.status).toBe(200);
    expect(regContest.body.registered).toBe(true);

    const [lbRes, myStatsRes] = await Promise.all([
      request(app).get('/api/coding/leaderboard').set('Authorization', `Bearer ${student.token}`),
      request(app).get('/api/coding/analytics/me').set('Authorization', `Bearer ${student.token}`)
    ]);
    expect(lbRes.status).toBe(200);
    expect(Array.isArray(lbRes.body.leaderboard)).toBe(true);
    expect(myStatsRes.status).toBe(200);
    expect(myStatsRes.body.summary.totalSubmissions).toBeGreaterThanOrEqual(1);

    // CSV Import + Export + Bulk Enrollment
    const csvImport = await request(app)
      .post('/api/users/import-csv')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        csv: 'name,email,role,rollNumber,academicYear,batch,section\nCSV Learner,csv.learner@nsafee.edu,STUDENT,CSE-2026-901,2026-27,2026,A'
      });
    expect(csvImport.status).toBe(201);
    expect(csvImport.body.createdCount).toBe(1);

    const csvExport = await request(app)
      .get('/api/users/export-csv?role=STUDENT')
      .set('Authorization', `Bearer ${admin.token}`);
    expect(csvExport.status).toBe(200);
    expect(csvExport.text).toContain('csv.learner@nsafee.edu');

    const bulkEnroll = await request(app)
      .post('/api/academics/enrollments/bulk')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ subjectId: String(seeded.cs301._id), studentIds: [String(seeded.student1._id), String(seeded.student2._id)] });
    expect(bulkEnroll.status).toBe(201);
    expect(bulkEnroll.body.createdCount + bulkEnroll.body.skippedCount).toBe(2);
  });

  it('executes Unified Hybrid Assessment lifecycle: Quiz + Coding sections, Preview, Deploy Lock, SEB policy, Hidden Test Protection, Run vs Submit limits, and Combined Scoring', async () => {
    const faculty = await loginAs('faculty@nsafee.edu', 'Faculty@1234');
    const student = await loginAs('student@nsafee.edu', 'Student@1234');

    const [qRes, pRes] = await Promise.all([
      request(app).get('/api/questions').query({ subjectId: String(seeded.cs301._id) }).set('Authorization', `Bearer ${faculty.token}`),
      request(app).get('/api/coding/problems').query({ subjectId: String(seeded.cs301._id) }).set('Authorization', `Bearer ${faculty.token}`)
    ]);
    const mcq = qRes.body.questions.find((q) => q.type === 'MCQ');
    const codingProb = pRes.body.problems[0];
    expect(mcq).toBeTruthy();
    expect(codingProb).toBeTruthy();

    // 1. Faculty creates a Hybrid Assessment in DRAFT with Quiz + Coding sections & SEB policy
    const createRes = await request(app)
      .post('/api/exams')
      .set('Authorization', `Bearer ${faculty.token}`)
      .send({
        title: 'CS301 Unified Hybrid Theory & Coding Exam',
        subjectId: String(seeded.cs301._id),
        assessmentType: 'HYBRID',
        startTime: new Date(Date.now() - 60000).toISOString(),
        endTime: new Date(Date.now() + 7200000).toISOString(),
        durationMinutes: 60,
        passingMarks: 5,
        sections: [
          { sectionId: 'sec-quiz', title: 'Section A · Theory', order: 1 },
          { sectionId: 'sec-coding', title: 'Section B · Coding', order: 2 }
        ],
        questions: [{ questionId: String(mcq._id), sectionId: 'sec-quiz', order: 1, marksOverride: 5 }],
        codingTasks: [
          {
            problemId: String(codingProb._id),
            sectionId: 'sec-coding',
            order: 2,
            marksOverride: 15,
            submissionLimit: 2,
            allowedLanguages: ['javascript', 'python']
          }
        ],
        proctoringConfig: {
          enabled: true,
          requireCamera: false,
          requireFullscreen: true,
          requireSafeExamBrowser: true,
          sebConfigKeyHash: 'seb-test-key-2026',
          riskThreshold: 40,
          riskThresholds: { medium: 20, high: 40, critical: 70 }
        }
      });
    expect(createRes.status).toBe(201);
    expect(createRes.body.exam.totalMarks).toBe(20);
    const hybridExamId = createRes.body.exam._id;

    // 2. Preview strips MCQ correctAnswers AND hidden coding test cases
    const previewRes = await request(app)
      .post(`/api/exams/${hybridExamId}/preview`)
      .set('Authorization', `Bearer ${faculty.token}`);
    expect(previewRes.status).toBe(200);
    expect(previewRes.body.preview.questions[0].questionId.correctAnswers).toBeUndefined();
    const previewCases = previewRes.body.preview.codingTasks[0].problemId.testCases;
    expect(previewCases.every((tc) => !tc.isHidden)).toBe(true);
    expect(previewRes.body.summary.hiddenTestCasesProtected).toBe(true);

    // 3. Deploy validates, publishes, assigns enrolled students, and locks edits
    const deployRes = await request(app)
      .post(`/api/exams/${hybridExamId}/deploy`)
      .set('Authorization', `Bearer ${faculty.token}`)
      .send({ assignAllEnrolled: true });
    expect(deployRes.status).toBe(200);
    expect(deployRes.body.exam.status).toBe('PUBLISHED');
    expect(deployRes.body.assignedCount).toBeGreaterThanOrEqual(1);

    const lockedEdit = await request(app)
      .patch(`/api/exams/${hybridExamId}`)
      .set('Authorization', `Bearer ${faculty.token}`)
      .send({ title: 'Attempted Unsafe Active Edit' });
    expect(lockedEdit.status).toBe(400);
    expect(lockedEdit.body.error).toBe('EXAM_LOCKED');

    // 4. SEB enforcement blocks standard browser start and permits verified SEB header
    const blockedStart = await request(app)
      .post(`/api/exams/${hybridExamId}/start`)
      .set('Authorization', `Bearer ${student.token}`)
      .send({ consentAccepted: true });
    expect(blockedStart.status).toBe(403);
    expect(blockedStart.body.error).toBe('SAFE_EXAM_BROWSER_REQUIRED');

    const startRes = await request(app)
      .post(`/api/exams/${hybridExamId}/start`)
      .set('Authorization', `Bearer ${student.token}`)
      .set('X-SafeExamBrowser-ConfigKeyHash', 'seb-test-key-2026')
      .send({ consentAccepted: true, fullscreenVerified: true });
    expect(startRes.status).toBe(200);
    expect(startRes.body.attempt.environmentChecks.lockdownLevel).toBe('SEB_KIOSK');
    // Hidden test cases must never be sent to the student browser
    const studentCases = startRes.body.exam.codingTasks[0].problemId.testCases;
    expect(studentCases.every((tc) => !tc.isHidden)).toBe(true);

    // 5. Disallowed language rejected; RUN does not consume submission limit
    const disallowedLang = await request(app)
      .post(`/api/exams/${hybridExamId}/coding/${codingProb._id}/run`)
      .set('Authorization', `Bearer ${student.token}`)
      .send({ language: 'cpp', code: 'int main(){return 0;}' });
    expect(disallowedLang.status).toBe(400);
    expect(disallowedLang.body.error).toBe('LANGUAGE_NOT_ALLOWED');

    const runRes = await request(app)
      .post(`/api/exams/${hybridExamId}/coding/${codingProb._id}/run`)
      .set('Authorization', `Bearer ${student.token}`)
      .send({ language: 'javascript', code: 'function solve(input){ return input.trim(); }', customInput: 'hello' });
    expect(runRes.status).toBe(200);
    expect(runRes.body.officialMarksCalculated).toBe(false);

    // 6. SUBMIT evaluates public + hidden tests server-side, masks hidden outputs, and enforces submissionLimit=2
    const sub1 = await request(app)
      .post(`/api/exams/${hybridExamId}/coding/${codingProb._id}/submit`)
      .set('Authorization', `Bearer ${student.token}`)
      .send({ language: 'javascript', code: 'function solve(){ return "0 1"; }' });
    expect(sub1.status).toBe(201);
    expect(sub1.body.remainingSubmissions).toBe(1);
    const hiddenRes = sub1.body.submission.testResults.find((t) => t.isHidden);
    if (hiddenRes) {
      expect(hiddenRes.input).toBe('[Hidden Test Case]');
      expect(hiddenRes.expectedOutput).toBe('[Hidden]');
    }

    const sub2 = await request(app)
      .post(`/api/exams/${hybridExamId}/coding/${codingProb._id}/submit`)
      .set('Authorization', `Bearer ${student.token}`)
      .send({
        language: 'javascript',
        code: `function solve(input) {
          const lines = input.trim().split(/\\r?\\n/);
          const nums = lines[0].trim().split(/\\s+/).map(Number);
          const target = Number(lines[1].trim());
          const map = new Map();
          for (let i = 0; i < nums.length; i++) {
            const need = target - nums[i];
            if (map.has(need)) return map.get(need) + ' ' + i;
            map.set(nums[i], i);
          }
          return '';
        }`
      });
    expect(sub2.status).toBe(201);
    expect(sub2.body.submission.verdict).toBe('ACCEPTED');
    expect(sub2.body.taskScore.marksAwarded).toBe(15);
    expect(sub2.body.remainingSubmissions).toBe(0);

    // 3rd submission blocked by submissionLimit=2
    const sub3 = await request(app)
      .post(`/api/exams/${hybridExamId}/coding/${codingProb._id}/submit`)
      .set('Authorization', `Bearer ${student.token}`)
      .send({ language: 'javascript', code: 'function solve(){ return ""; }' });
    expect(sub3.status).toBe(429);
    expect(sub3.body.error).toBe('SUBMISSION_LIMIT_REACHED');

    // 7. Save markedForReview + submit exam -> combined MCQ + Coding marks calculated server-side
    const saveRes = await request(app)
      .put(`/api/exams/${hybridExamId}/attempt/save`)
      .set('Authorization', `Bearer ${student.token}`)
      .send({
        answers: [{ questionId: String(mcq._id), selectedOptions: mcq.correctAnswers }],
        markedForReview: [String(mcq._id)]
      });
    expect(saveRes.status).toBe(200);

    const finalSubmit = await request(app)
      .post(`/api/exams/${hybridExamId}/submit`)
      .set('Authorization', `Bearer ${student.token}`)
      .send({ autoSubmitted: false });
    expect(finalSubmit.status).toBe(200);
    expect(finalSubmit.body.attempt.status).toBe('SUBMITTED');
  });

  it('separates technical warnings, behavioral warnings, and security violations with confidence thresholds, RBAC history, and attempt recovery', async () => {
    const faculty = await loginAs('faculty@nsafee.edu', 'Faculty@1234');
    const student1 = await loginAs('student@nsafee.edu', 'Student@1234');
    const student2 = await loginAs('sofia.student@nsafee.edu', 'Student@1234');

    const qRes = await request(app)
      .get('/api/questions')
      .query({ subjectId: String(seeded.cs301._id) })
      .set('Authorization', `Bearer ${faculty.token}`);
    const mcq = qRes.body.questions.find((q) => q.type === 'MCQ');

    const createRes = await request(app)
      .post('/api/exams')
      .set('Authorization', `Bearer ${faculty.token}`)
      .send({
        title: 'CS301 Proctoring Classification Verification Exam',
        subjectId: String(seeded.cs301._id),
        startTime: new Date(Date.now() - 60000).toISOString(),
        endTime: new Date(Date.now() + 7200000).toISOString(),
        durationMinutes: 45,
        passingMarks: 1,
        questions: [{ questionId: String(mcq._id), order: 1, marksOverride: 5 }],
        proctoringConfig: {
          enabled: true,
          requireCamera: false,
          requireFullscreen: true,
          riskThreshold: 50
        }
      });
    expect(createRes.status).toBe(201);
    const examId = createRes.body.exam._id;

    const deployRes = await request(app)
      .post(`/api/exams/${examId}/deploy`)
      .set('Authorization', `Bearer ${faculty.token}`)
      .send({ assignAllEnrolled: true });
    expect(deployRes.status).toBe(200);

    const startRes = await request(app)
      .post(`/api/exams/${examId}/start`)
      .set('Authorization', `Bearer ${student1.token}`)
      .send({ consentAccepted: true, fullscreenVerified: true });
    expect(startRes.status).toBe(200);
    const attemptId = startRes.body.attempt._id;

    // 1. Technical warning (LOW_LIGHT) must NOT increment securityViolations
    const techRes = await request(app)
      .post('/api/proctoring/events')
      .set('Authorization', `Bearer ${student1.token}`)
      .send({
        attemptId,
        eventType: 'LOW_LIGHT',
        confidence: 0.9,
        detectionSource: 'luminance-analyzer'
      });
    expect(techRes.status).toBe(201);
    expect(techRes.body.classification.category).toBe('TECHNICAL_WARNING');
    expect(techRes.body.classification.headerTitle).toBe('CAMERA ENVIRONMENT WARNING');
    expect(techRes.body.counters.technicalWarnings).toBe(1);
    expect(techRes.body.counters.securityViolations).toBe(0);

    // 2. Low-confidence security signal logs silently without popup or violation count increment
    const lowConfRes = await request(app)
      .post('/api/proctoring/events')
      .set('Authorization', `Bearer ${student1.token}`)
      .send({
        attemptId,
        eventType: 'MOBILE_PHONE_DETECTED',
        confidence: 0.32,
        detectionSource: 'vision-classifier'
      });
    expect(lowConfRes.status).toBe(201);
    expect(lowConfRes.body.classification.actionTaken).toBe('SILENT_LOG');
    expect(lowConfRes.body.classification.shouldShowModal).toBe(false);
    expect(lowConfRes.body.counters.securityViolations).toBe(0);

    // 3. Sustained behavioral event increments behavioralWarnings only
    const behRes = await request(app)
      .post('/api/proctoring/events')
      .set('Authorization', `Bearer ${student1.token}`)
      .send({
        attemptId,
        eventType: 'LOOKING_AWAY',
        confidence: 0.78,
        durationSeconds: 8,
        detectionSource: 'mediapipe-blazeface'
      });
    expect(behRes.status).toBe(201);
    expect(behRes.body.classification.category).toBe('BEHAVIORAL_WARNING');
    expect(behRes.body.counters.behavioralWarnings).toBe(1);
    expect(behRes.body.counters.securityViolations).toBe(0);

    // 4. High-confidence TAB_SWITCH records SECURITY_VIOLATION and increments securityViolations
    const secRes = await request(app)
      .post('/api/proctoring/events')
      .set('Authorization', `Bearer ${student1.token}`)
      .send({
        attemptId,
        eventType: 'TAB_SWITCH',
        confidence: 0.99,
        detectionSource: 'visibility-api'
      });
    expect(secRes.status).toBe(201);
    expect(secRes.body.classification.category).toBe('SECURITY_VIOLATION');
    expect(secRes.body.classification.headerTitle).toBe('VIOLATION DETECTED');
    expect(secRes.body.counters.securityViolations).toBe(1);

    // 5. Session recovery via GET /api/exams/:id/attempt restores exact categorized counters
    const recoverRes = await request(app)
      .get(`/api/exams/${examId}/attempt`)
      .set('Authorization', `Bearer ${student1.token}`);
    expect(recoverRes.status).toBe(200);
    expect(recoverRes.body.proctoringCounters).toEqual({
      technicalWarnings: 1,
      behavioralWarnings: 1,
      securityViolations: 1
    });

    // 6. Student can inspect own event history; another student receives 403
    const ownHistory = await request(app)
      .get(`/api/proctoring/attempts/${attemptId}/history`)
      .set('Authorization', `Bearer ${student1.token}`);
    expect(ownHistory.status).toBe(200);
    expect(ownHistory.body.events.length).toBe(4);

    const otherStudentHistory = await request(app)
      .get(`/api/proctoring/attempts/${attemptId}/history`)
      .set('Authorization', `Bearer ${student2.token}`);
    expect(otherStudentHistory.status).toBe(403);
  });

  it('handles multi-signal CV/motion/object/audio proctoring policies, permitted-object filtering, live search/filter, timeline inspection, and faculty false-positive dismissal with risk recalculation', async () => {
    const faculty1 = await loginAs('faculty@nsafee.edu', 'Faculty@1234');
    const faculty2 = await loginAs('priya.faculty@nsafee.edu', 'Faculty@1234');
    const student = await loginAs('student@nsafee.edu', 'Student@1234');

    const qRes = await request(app)
      .get('/api/questions')
      .query({ subjectId: String(seeded.cs301._id) })
      .set('Authorization', `Bearer ${faculty1.token}`);
    const mcq = qRes.body.questions.find((q) => q.type === 'MCQ');

    // 1. Create exam with CALCULATOR_ALLOWED preset and full multi-signal detectors
    const createRes = await request(app)
      .post('/api/exams')
      .set('Authorization', `Bearer ${faculty1.token}`)
      .send({
        title: 'CS301 Multi-Signal AI Proctoring Verification Exam',
        subjectId: String(seeded.cs301._id),
        startTime: new Date(Date.now() - 60000).toISOString(),
        endTime: new Date(Date.now() + 7200000).toISOString(),
        durationMinutes: 45,
        passingMarks: 1,
        questions: [{ questionId: String(mcq._id), order: 1, marksOverride: 5 }],
        proctoringConfig: {
          enabled: true,
          requireCamera: false,
          requireFullscreen: true,
          riskThreshold: 30,
          materialPreset: 'CALCULATOR_ALLOWED',
          permittedObjects: ['calculator', 'paper'],
          detectors: {
            faceDetection: true,
            multiplePerson: true,
            headPose: true,
            eyeGaze: true,
            motionAnalysis: true,
            objectDetection: true,
            poseAndHand: true,
            audioMonitoring: true
          }
        }
      });
    expect(createRes.status).toBe(201);
    const examId = createRes.body.exam._id;

    await request(app)
      .post(`/api/exams/${examId}/deploy`)
      .set('Authorization', `Bearer ${faculty1.token}`)
      .send({ assignAllEnrolled: true });

    const startRes = await request(app)
      .post(`/api/exams/${examId}/start`)
      .set('Authorization', `Bearer ${student.token}`)
      .send({ consentAccepted: true, fullscreenVerified: true });
    expect(startRes.status).toBe(200);
    const attemptId = startRes.body.attempt._id;
    const sessionId = startRes.body.session._id;

    // 2. Permitted object (calculator) logs silently with zero risk weight
    const calcRes = await request(app)
      .post('/api/proctoring/events')
      .set('Authorization', `Bearer ${student.token}`)
      .send({
        attemptId,
        eventType: 'OBJECT_DETECTED',
        confidence: 0.91,
        durationSeconds: 6,
        detectionSource: 'mediapipe-object-detector',
        modelName: 'efficientdet_lite0',
        modelVersion: '1.0',
        metadata: { objectCategory: 'calculator' }
      });
    expect(calcRes.status).toBe(201);
    expect(calcRes.body.classification.permittedObject).toBe(true);
    expect(calcRes.body.classification.actionTaken).toBe('SILENT_LOG');
    expect(calcRes.body.riskScore).toBe(0);

    // 3. Emit multi-signal events: HEAD_ORIENTATION_DEVIATION, REPEATED_MOTION, MULTIPLE_PERSONS_CONFIRMED, CAMERA_OBSTRUCTED
    const headRes = await request(app)
      .post('/api/proctoring/events')
      .set('Authorization', `Bearer ${student.token}`)
      .send({
        attemptId,
        eventType: 'HEAD_ORIENTATION_DEVIATION',
        confidence: 0.82,
        durationSeconds: 7,
        occurrenceCount: 2,
        modelName: 'face_landmarker_pose',
        modelVersion: '1.0',
        metadata: { yaw: 32, pitch: 4 }
      });
    expect(headRes.status).toBe(201);
    expect(headRes.body.event.signalGroup).toBe('HEAD_ORIENTATION');

    const motionRes = await request(app)
      .post('/api/proctoring/events')
      .set('Authorization', `Bearer ${student.token}`)
      .send({
        attemptId,
        eventType: 'REPEATED_MOTION',
        confidence: 0.78,
        durationSeconds: 4,
        occurrenceCount: 3,
        modelName: 'grid-optical-flow-v1',
        metadata: { motionScore: 0.31 }
      });
    expect(motionRes.status).toBe(201);
    expect(motionRes.body.event.signalGroup).toBe('MOTION_PATTERN');

    const multiRes = await request(app)
      .post('/api/proctoring/events')
      .set('Authorization', `Bearer ${student.token}`)
      .send({
        attemptId,
        eventType: 'MULTIPLE_PERSONS_CONFIRMED',
        confidence: 0.92,
        durationSeconds: 8,
        modelName: 'blaze_face_short_range',
        metadata: { peopleCount: 2 }
      });
    expect(multiRes.status).toBe(201);
    const multiEventId = multiRes.body.event._id;
    const preDismissRisk = multiRes.body.riskScore;
    expect(preDismissRisk).toBeGreaterThanOrEqual(30);

    // 4. Send heartbeat with live multi-signal indicators
    const hbRes = await request(app)
      .post('/api/proctoring/heartbeat')
      .set('Authorization', `Bearer ${student.token}`)
      .send({
        attemptId,
        cameraActive: true,
        liveIndicators: {
          facePresence: 'PRESENT',
          faceCount: 1,
          motionStatus: 'ELEVATED',
          attentionStatus: 'DEVIATED',
          cameraQualityStatus: 'GOOD',
          browserStatus: 'FOCUSED',
          networkStatus: 'ONLINE'
        }
      });
    expect(hbRes.status).toBe(200);

    // 5. Faculty queries live feed with search & eventType filters
    const liveRes = await request(app)
      .get('/api/proctoring/live')
      .query({ examId, eventType: 'MULTIPLE_PERSONS_CONFIRMED', sortBy: 'risk_desc' })
      .set('Authorization', `Bearer ${faculty1.token}`);
    expect(liveRes.status).toBe(200);
    expect(liveRes.body.sessions.length).toBe(1);
    expect(liveRes.body.sessions[0].liveIndicators.motionStatus).toBe('ELEVATED');

    // 6. RBAC: Unassigned faculty2 and student cannot inspect timeline or dismiss events
    const badTimeline = await request(app)
      .get(`/api/proctoring/sessions/${sessionId}/timeline`)
      .set('Authorization', `Bearer ${faculty2.token}`);
    expect(badTimeline.status).toBe(403);

    const studentDismissAttempt = await request(app)
      .patch(`/api/proctoring/events/${multiEventId}/review`)
      .set('Authorization', `Bearer ${student.token}`)
      .send({ reviewStatus: 'DISMISSED_FALSE_POSITIVE', reviewNotes: 'Self dismiss attempt' });
    expect(studentDismissAttempt.status).toBe(403);

    // 7. Assigned faculty1 inspects timeline and dismisses MULTIPLE_PERSONS_CONFIRMED as false positive -> risk drops!
    const timelineRes = await request(app)
      .get(`/api/proctoring/sessions/${sessionId}/timeline`)
      .set('Authorization', `Bearer ${faculty1.token}`);
    expect(timelineRes.status).toBe(200);
    expect(timelineRes.body.policySummary.permittedObjects).toContain('calculator');
    expect(timelineRes.body.session.signalGroupScores.length).toBeGreaterThanOrEqual(2);

    const dismissRes = await request(app)
      .patch(`/api/proctoring/events/${multiEventId}/review`)
      .set('Authorization', `Bearer ${faculty1.token}`)
      .send({
        reviewStatus: 'DISMISSED_FALSE_POSITIVE',
        reviewNotes: 'Poster on background wall caused false secondary face detection.'
      });
    expect(dismissRes.status).toBe(200);
    expect(dismissRes.body.event.reviewStatus).toBe('DISMISSED_FALSE_POSITIVE');
    expect(dismissRes.body.session.dismissedEventsCount).toBe(1);
    expect(dismissRes.body.session.riskScore).toBeLessThan(preDismissRisk);

    // 8. Dual-Engine Vision Worker Status & Analyze RBAC + Biometrics/Audio Events
    const student2 = await loginAs(seeded.student2.email, 'Student@1234');
    const statusRes = await request(app)
      .get('/api/proctoring/vision/status')
      .set('Authorization', `Bearer ${student.token}`);
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.activeEngine).toBe('BROWSER_LANDMARKER_PIPELINE');
    expect(statusRes.body.capabilities.faceDetection).toBeTruthy();
    expect(statusRes.body.capabilities.audioDetection).toBeTruthy();

    // Non-owning student must receive 403 on /vision/analyze
    const tinyFrame = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==';
    const wrongStudentAnalyze = await request(app)
      .post('/api/proctoring/vision/analyze')
      .set('Authorization', `Bearer ${student2.token}`)
      .send({ attemptId, imageBase64: tinyFrame });
    expect(wrongStudentAnalyze.status).toBe(403);

    // Owning student gets clean fallback status when Python Dlib/YOLO worker is not running
    const ownAnalyze = await request(app)
      .post('/api/proctoring/vision/analyze')
      .set('Authorization', `Bearer ${student.token}`)
      .send({ attemptId, imageBase64: tinyFrame });
    expect(ownAnalyze.status).toBe(200);
    expect(ownAnalyze.body.workerAvailable).toBe(false);
    expect(ownAnalyze.body.engine).toBe('BROWSER_LANDMARKER_PIPELINE');

    // Emit Mouth Tracking, Prolonged Eye Closure, and Calibrated Audio Speech events with biometric liveIndicators
    for (const evtType of [
      'MOUTH_OPEN_DETECTED',
      'SUSTAINED_SPEAKING_INDICATOR',
      'PROLONGED_EYE_CLOSURE',
      'SUSTAINED_SPEECH_INDICATOR'
    ]) {
      const evRes = await request(app)
        .post('/api/proctoring/events')
        .set('Authorization', `Bearer ${student.token}`)
        .send({
          attemptId,
          eventType: evtType,
          confidence: 0.78,
          durationSeconds: 4.5,
          liveIndicators: {
            facePresence: 'PRESENT',
            faceCount: 1,
            headYaw: 8,
            headPitch: -4,
            headRoll: 1,
            gazeDirection: 'CENTER',
            mouthStatus: 'SPEAKING',
            mar: 0.41,
            ear: 0.27,
            blinkRate: 16,
            audioStatus: 'VOICE_DETECTED',
            audioLevel: 62,
            visionEngine: 'BROWSER_LANDMARKER_PIPELINE'
          }
        });
      expect(evRes.status).toBe(201);
      expect(evRes.body.event.eventType).toBe(evtType);
    }

    const updatedTimeline = await request(app)
      .get(`/api/proctoring/sessions/${sessionId}/timeline`)
      .set('Authorization', `Bearer ${faculty1.token}`);
    expect(updatedTimeline.status).toBe(200);
    expect(updatedTimeline.body.session.liveIndicators.mouthStatus).toBe('SPEAKING');
    expect(updatedTimeline.body.session.liveIndicators.audioLevel).toBe(62);
    expect(updatedTimeline.body.session.liveIndicators.blinkRate).toBe(16);

    // 9. Head Rotation, Background Clarity, Lighting, Obstruction & Multi-Person Canonical Events
    const baselineRiskBeforeTech = updatedTimeline.body.session.riskScore;
    const baselineViolationsBeforeTech = updatedTimeline.body.session.securityViolations;

    // Technical warnings MUST NOT increase misconduct risk or securityViolations
    for (const techType of [
      'POOR_LIGHTING',
      'BACKGROUND_VISIBILITY_LOW',
      'IMAGE_QUALITY_LOW',
      'CAMERA_OBSTRUCTED'
    ]) {
      const techRes = await request(app)
        .post('/api/proctoring/events')
        .set('Authorization', `Bearer ${student.token}`)
        .send({
          attemptId,
          eventType: techType,
          confidence: 0.86,
          durationSeconds: 4.5,
          detectionSource: 'camera-quality-analyzer',
          evidenceRef: `ev:${techType.toLowerCase()}:1001`,
          liveIndicators: {
            backgroundVisibilityStatus:
              techType === 'BACKGROUND_VISIBILITY_LOW' ? 'BLURRED_OR_LOW' : 'POOR_LIGHTING'
          }
        });
      expect(techRes.status).toBe(201);
      expect(techRes.body.event.category).toBe('TECHNICAL_WARNING');
      expect(techRes.body.event.evidenceRef).toBe(`ev:${techType.toLowerCase()}:1001`);
      expect(techRes.body.riskScore).toBe(baselineRiskBeforeTech);
      expect(techRes.body.securityViolations).toBe(baselineViolationsBeforeTech);
    }

    // Behavioral warnings: HEAD_ROTATION, PROLONGED_LOOKING_AWAY, ADDITIONAL_PERSON_ENTERED_FRAME
    const headRotRes = await request(app)
      .post('/api/proctoring/events')
      .set('Authorization', `Bearer ${student.token}`)
      .send({
        attemptId,
        eventType: 'HEAD_ROTATION',
        confidence: 0.87,
        durationSeconds: 5.5,
        detectionSource: 'mediapipe-face-landmarker',
        evidenceRef: 'ev:head_rotation:2001',
        metadata: { direction: 'LEFT', yaw: -31, pitch: 2, roll: 1 },
        liveIndicators: { headDirection: 'LEFT', headYaw: -31, headPitch: 2, headRoll: 1 }
      });
    expect(headRotRes.status).toBe(201);
    expect(headRotRes.body.event.category).toBe('BEHAVIORAL_WARNING');

    const awayRes = await request(app)
      .post('/api/proctoring/events')
      .set('Authorization', `Bearer ${student.token}`)
      .send({
        attemptId,
        eventType: 'PROLONGED_LOOKING_AWAY',
        confidence: 0.85,
        durationSeconds: 8.5,
        detectionSource: 'mediapipe-face-landmarker',
        evidenceRef: 'ev:prolonged_looking_away:2002',
        metadata: { direction: 'LEFT', yaw: -31 }
      });
    expect(awayRes.status).toBe(201);
    expect(awayRes.body.event.category).toBe('BEHAVIORAL_WARNING');

    const enteredRes = await request(app)
      .post('/api/proctoring/events')
      .set('Authorization', `Bearer ${student.token}`)
      .send({
        attemptId,
        eventType: 'ADDITIONAL_PERSON_ENTERED_FRAME',
        confidence: 0.82,
        durationSeconds: 1.5,
        detectionSource: 'vision-pipeline',
        evidenceRef: 'ev:additional_person_entered_frame:2003',
        metadata: { faceCount: 2, trackingTransition: 'ENTERED_AND_LEFT_FRAME' }
      });
    expect(enteredRes.status).toBe(201);
    expect(enteredRes.body.event.category).toBe('BEHAVIORAL_WARNING');

    // Security violation: MULTIPLE_FACES_DETECTED -> faculty can filter, inspect evidenceRef, and dismiss as false positive
    const multiFaceRes = await request(app)
      .post('/api/proctoring/events')
      .set('Authorization', `Bearer ${student.token}`)
      .send({
        attemptId,
        eventType: 'MULTIPLE_FACES_DETECTED',
        confidence: 0.93,
        durationSeconds: 6.0,
        detectionSource: 'vision-pipeline',
        evidenceRef: 'ev:multiple_faces_detected:2004',
        metadata: { faceCount: 2, additionalFacesCount: 1 },
        liveIndicators: { faceCount: 2, additionalFacesCount: 1, multiplePersonActive: true }
      });
    expect(multiFaceRes.status).toBe(201);
    expect(multiFaceRes.body.event.category).toBe('SECURITY_VIOLATION');
    expect(multiFaceRes.body.event.evidenceRef).toBe('ev:multiple_faces_detected:2004');
    const multiFaceEventId = multiFaceRes.body.event._id;
    const riskWithMultiFace = multiFaceRes.body.riskScore;

    const filterLive = await request(app)
      .get('/api/proctoring/live')
      .query({ examId, eventType: 'MULTIPLE_FACES_DETECTED' })
      .set('Authorization', `Bearer ${faculty1.token}`);
    expect(filterLive.status).toBe(200);
    expect(filterLive.body.sessions.length).toBe(1);
    expect(filterLive.body.sessions[0].liveIndicators.headDirection).toBe('LEFT');
    expect(filterLive.body.sessions[0].liveIndicators.additionalFacesCount).toBe(1);

    const dismissMultiFace = await request(app)
      .patch(`/api/proctoring/events/${multiFaceEventId}/review`)
      .set('Authorization', `Bearer ${faculty1.token}`)
      .send({
        reviewStatus: 'DISMISSED_FALSE_POSITIVE',
        reviewNotes: 'Family member briefly walked past doorway in shared study space.'
      });
    expect(dismissMultiFace.status).toBe(200);
    expect(dismissMultiFace.body.session.riskScore).toBeLessThan(riskWithMultiFace);
  });

  it('supports Admin Automations with execution & retry, Role-Scoped Reports & CSV exports, Faculty My Students, Admin Password Reset, and Protected Student Profile', async () => {
    const admin = await loginAs('admin@nsafee.edu', 'Admin@1234');
    const faculty1 = await loginAs('faculty@nsafee.edu', 'Faculty@1234');
    const faculty2 = await loginAs('priya.faculty@nsafee.edu', 'Faculty@1234');
    const student = await loginAs('student@nsafee.edu', 'Student@1234');

    // 1. Automations RBAC: Faculty & Student blocked (403); Admin creates, runs, and retries a rule
    const stuAuto = await request(app).get('/api/automations').set('Authorization', `Bearer ${student.token}`);
    expect(stuAuto.status).toBe(403);
    const facAuto = await request(app).get('/api/automations').set('Authorization', `Bearer ${faculty1.token}`);
    expect(facAuto.status).toBe(403);

    const listAuto = await request(app).get('/api/automations').set('Authorization', `Bearer ${admin.token}`);
    expect(listAuto.status).toBe(200);
    expect(listAuto.body.rules.length).toBeGreaterThanOrEqual(3);

    const createRule = await request(app)
      .post('/api/automations')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        name: 'Exam Reminder Verification Rule',
        description: 'Dispatches active exam alerts',
        triggerType: 'EXAM_REMINDER',
        targetRole: 'STUDENT',
        config: { riskThreshold: 50, messageTemplate: 'Please review your active NSAFEE exams.' }
      });
    expect(createRule.status).toBe(201);
    const ruleId = createRule.body.rule._id;

    const runRule = await request(app)
      .post(`/api/automations/${ruleId}/run`)
      .set('Authorization', `Bearer ${admin.token}`);
    expect(runRule.status).toBe(201);
    expect(runRule.body.run.status).toBe('SUCCESS');

    const retryRun = await request(app)
      .post(`/api/automations/runs/${runRule.body.run._id}/retry`)
      .set('Authorization', `Bearer ${admin.token}`);
    expect(retryRun.status).toBe(201);
    expect(retryRun.body.run.status).toBe('RETRIED');

    // 2. Role-Scoped Reports & Safe CSV Export
    const stuRep = await request(app).get('/api/reports/overview').set('Authorization', `Bearer ${student.token}`);
    expect(stuRep.status).toBe(403);

    const facRep = await request(app).get('/api/reports/overview').set('Authorization', `Bearer ${faculty1.token}`);
    expect(facRep.status).toBe(200);
    expect(Array.isArray(facRep.body.examReports)).toBe(true);
    expect(Array.isArray(facRep.body.studentReports)).toBe(true);

    const csvRep = await request(app)
      .get('/api/reports/export?type=exams')
      .set('Authorization', `Bearer ${admin.token}`);
    expect(csvRep.status).toBe(200);
    expect(csvRep.headers['content-type']).toContain('text/csv');
    expect(csvRep.text).toContain('Exam Title');

    // 3. Faculty Scoped My Students (faculty2 cannot query CS301)
    const fac1Students = await request(app)
      .get('/api/academics/my-students')
      .set('Authorization', `Bearer ${faculty1.token}`);
    expect(fac1Students.status).toBe(200);
    expect(fac1Students.body.students.length).toBeGreaterThanOrEqual(1);

    const fac2Idor = await request(app)
      .get(`/api/academics/my-students?subjectId=${seeded.cs301._id}`)
      .set('Authorization', `Bearer ${faculty2.token}`);
    expect(fac2Idor.status).toBe(403);

    // 4. Student Profile Portfolio Update + Institutional Roll Number Lock + XSS URL Filtering
    const originalRoll = student.user.rollNumber;
    const profilePatch = await request(app)
      .patch('/api/auth/profile')
      .set('Authorization', `Bearer ${student.token}`)
      .send({
        phone: '+1-555-0199',
        bio: 'Computer science undergraduate',
        skills: ['Algorithms', 'Python', 'MongoDB'],
        resumeUrl: 'javascript:alert(1)',
        githubUrl: 'https://github.com/nsafee-student',
        rollNumber: 'TAMPERED-999'
      });
    expect(profilePatch.status).toBe(200);
    expect(profilePatch.body.user.skills).toEqual(['Algorithms', 'Python', 'MongoDB']);
    expect(profilePatch.body.user.resumeUrl).toBe(''); // unsafe javascript: scheme stripped!
    expect(profilePatch.body.user.githubUrl).toContain('https://github.com/nsafee-student');
    expect(profilePatch.body.user.rollNumber).toBe(originalRoll); // institutional ID protected!

    // 5. Admin Password Reset revokes prior tokens
    const tempReg = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Reset Target', email: 'admin.reset.target@nsafee.edu', password: 'OldPassword@1' });
    expect(tempReg.status).toBe(201);

    const adminReset = await request(app)
      .post(`/api/users/${tempReg.body.user._id}/reset-password`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ newPassword: 'NewAdminReset@2' });
    expect(adminReset.status).toBe(200);

    const revokedCheck = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${tempReg.body.accessToken}`);
    expect(revokedCheck.status).toBe(401);

    const newLogin = await loginAs('admin.reset.target@nsafee.edu', 'NewAdminReset@2');
    expect(newLogin.user.email).toBe('admin.reset.target@nsafee.edu');
  });

  it('enforces AI proctoring failure transparency, server-side cooldown deduplication, multi-signal risk correlation, and non-termination after 3+ focus losses', async () => {
    const admin = await loginAs('admin@nsafee.edu', 'Admin@1234');
    const faculty = await loginAs('faculty@nsafee.edu', 'Faculty@1234');
    const student = await loginAs('student@nsafee.edu', 'Student@1234');

    // 1. Admin configures institutional escalation defaults (no auto-termination on focus loss)
    const settingsPatch = await request(app)
      .patch('/api/admin/settings')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        defaultWarningThreshold: 4,
        autoTerminateOnFocusLossDefault: false,
        requireHumanReviewBeforeAction: true
      });
    expect(settingsPatch.status).toBe(200);
    expect(settingsPatch.body.settings.autoTerminateOnFocusLossDefault).toBe(false);
    expect(settingsPatch.body.settings.defaultWarningThreshold).toBe(4);
    expect(settingsPatch.body.settings.requireHumanReviewBeforeAction).toBe(true);

    // 2. Faculty creates and publishes an exam with explicit escalationPolicy & custom permitted objects
    const qRes = await request(app)
      .get('/api/questions')
      .query({ subjectId: String(seeded.cs301._id) })
      .set('Authorization', `Bearer ${faculty.token}`);
    const mcq = qRes.body.questions.find((q) => q.type === 'MCQ');

    const examRes = await request(app)
      .post('/api/exams')
      .set('Authorization', `Bearer ${faculty.token}`)
      .send({
        title: 'CS301 Proctoring Policy & Failure Audit Exam',
        subjectId: String(seeded.cs301._id),
        assessmentType: 'QUIZ',
        startTime: new Date(Date.now() - 60000).toISOString(),
        endTime: new Date(Date.now() + 7200000).toISOString(),
        durationMinutes: 45,
        passingMarks: 1,
        questions: [{ questionId: String(mcq._id), order: 1 }],
        proctoringConfig: {
          enabled: true,
          requireCamera: true,
          requireFullscreen: true,
          materialPreset: 'CALCULATOR_ALLOWED',
          escalationPolicy: {
            autoTerminateOnFocusLoss: false,
            warningThreshold: 3,
            flagForReviewThreshold: 45,
            requireHumanReviewBeforeAction: true,
            allowStudentRecovery: true
          }
        }
      });
    expect(examRes.status).toBe(201);
    const examId = examRes.body.exam._id;

    const deployRes = await request(app)
      .post(`/api/exams/${examId}/deploy`)
      .set('Authorization', `Bearer ${faculty.token}`)
      .send({ assignAllEnrolled: true });
    expect(deployRes.status).toBe(200);

    const startRes = await request(app)
      .post(`/api/exams/${examId}/start`)
      .set('Authorization', `Bearer ${student.token}`)
      .send({ cameraGranted: true, fullscreenVerified: true, consentAccepted: true });
    expect(startRes.status).toBe(200);
    const attemptId = startRes.body.attempt._id;

    // 3. Emit AI failure technical event -> recorded as TECHNICAL_WARNING with monitoringGapsCount >= 1, NOT clean & NOT cheating violation
    const aiFailRes = await request(app)
      .post('/api/proctoring/events')
      .set('Authorization', `Bearer ${student.token}`)
      .send({
        attemptId,
        eventType: 'AI_ANALYSIS_UNAVAILABLE',
        confidence: 0.95,
        detectionSource: 'vision-pipeline',
        metadata: { reason: 'Inference failure test' }
      });
    expect(aiFailRes.status).toBe(201);
    expect(aiFailRes.body.classification.category).toBe('TECHNICAL_WARNING');
    expect(aiFailRes.body.counters.securityViolations).toBe(0);
    expect(aiFailRes.body.monitoringGapsCount).toBe(1);
    expect(aiFailRes.body.riskSummaryExplanation).toMatch(/incomplete/i);

    // 4. Server-side cooldown deduplication rejects immediate duplicate event spam
    const dupFailRes = await request(app)
      .post('/api/proctoring/events')
      .set('Authorization', `Bearer ${student.token}`)
      .send({
        attemptId,
        eventType: 'AI_ANALYSIS_UNAVAILABLE',
        confidence: 0.95,
        detectionSource: 'vision-pipeline'
      });
    expect(dupFailRes.status).toBe(200);
    expect(dupFailRes.body.deduplicated).toBe(true);

    // 5. Correlated multi-signal events (HEAD_ORIENTATION_DEVIATION + GAZE_DEVIATION) produce correlatedSignals + explanation
    const headRes = await request(app)
      .post('/api/proctoring/events')
      .set('Authorization', `Bearer ${student.token}`)
      .send({
        attemptId,
        eventType: 'HEAD_ORIENTATION_DEVIATION',
        confidence: 0.88,
        durationSeconds: 7,
        detectionSource: 'mediapipe-face-landmarker'
      });
    expect(headRes.status).toBe(201);

    const gazeRes = await request(app)
      .post('/api/proctoring/events')
      .set('Authorization', `Bearer ${student.token}`)
      .send({
        attemptId,
        eventType: 'GAZE_DEVIATION',
        confidence: 0.86,
        durationSeconds: 7,
        detectionSource: 'iris-and-blendshapes'
      });
    expect(gazeRes.status).toBe(201);
    expect(gazeRes.body.correlatedSignals.some((c) => c.id === 'HEAD_AND_GAZE_ALIGNMENT')).toBe(true);
    expect(gazeRes.body.riskSummaryExplanation).toContain('Correlated multi-signal patterns');

    // 6. Focus-loss events (WINDOW_BLUR, BROWSER_FOCUS_LOST, TAB_SWITCH) must NOT auto-terminate the examination attempt
    for (const focusType of ['WINDOW_BLUR', 'BROWSER_FOCUS_LOST', 'TAB_SWITCH']) {
      const fRes = await request(app)
        .post('/api/proctoring/events')
        .set('Authorization', `Bearer ${student.token}`)
        .send({ attemptId, eventType: focusType, confidence: 0.92, detectionSource: 'window-focus' });
      expect(fRes.status).toBe(201);
      expect(fRes.body.autoTerminated).toBe(false);
    }

    // Attempt remains IN_PROGRESS (never auto-terminated on 3 focus events)
    const attCheck = await request(app)
      .get(`/api/exams/${examId}/attempt`)
      .set('Authorization', `Bearer ${student.token}`);
    expect(attCheck.status).toBe(200);
    expect(attCheck.body.attempt.status).toBe('IN_PROGRESS');

    // 7. Student alert acknowledgement persists acknowledgedByStudent without removing the event; IDOR blocked
    const copyRes = await request(app)
      .post('/api/proctoring/events')
      .set('Authorization', `Bearer ${student.token}`)
      .send({
        attemptId,
        eventType: 'COPY_ATTEMPT',
        confidence: 0.99,
        detectionSource: 'clipboard-monitor'
      });
    expect(copyRes.status).toBe(201);
    const eventId = copyRes.body.event._id;
    const sessionId = copyRes.body.event.sessionId;

    // Invalid ID returns 400
    const badIdAck = await request(app)
      .patch('/api/proctoring/events/not-a-valid-id/acknowledge')
      .set('Authorization', `Bearer ${student.token}`);
    expect(badIdAck.status).toBe(400);

    // Another student cannot acknowledge this event (403 IDOR block)
    const student2 = await loginAs(seeded.student2.email, 'Student@1234');
    const idorAck = await request(app)
      .patch(`/api/proctoring/events/${eventId}/acknowledge`)
      .set('Authorization', `Bearer ${student2.token}`);
    expect(idorAck.status).toBe(403);

    // Owning student acknowledges -> persists acknowledgedByStudent & acknowledgedAt while preserving event
    const ackRes = await request(app)
      .patch(`/api/proctoring/events/${eventId}/acknowledge`)
      .set('Authorization', `Bearer ${student.token}`);
    expect(ackRes.status).toBe(200);
    expect(ackRes.body.acknowledged).toBe(true);
    expect(ackRes.body.event.acknowledgedByStudent).toBe(true);
    expect(ackRes.body.event.acknowledgedAt).toBeTruthy();

    // Event still exists in student history AND faculty timeline with acknowledgement preserved
    const historyRes = await request(app)
      .get(`/api/proctoring/attempts/${attemptId}/history`)
      .set('Authorization', `Bearer ${student.token}`);
    expect(historyRes.status).toBe(200);
    const persistedInHistory = historyRes.body.events.find((e) => String(e._id) === String(eventId));
    expect(persistedInHistory).toBeTruthy();
    expect(persistedInHistory.acknowledgedByStudent).toBe(true);

    const timelineRes = await request(app)
      .get(`/api/proctoring/sessions/${sessionId}/timeline`)
      .set('Authorization', `Bearer ${faculty.token}`);
    expect(timelineRes.status).toBe(200);
    const persistedInTimeline = timelineRes.body.events.find((e) => String(e._id) === String(eventId));
    expect(persistedInTimeline).toBeTruthy();
    expect(persistedInTimeline.acknowledgedByStudent).toBe(true);
    expect(timelineRes.body.session.riskSummaryExplanation).toBeTruthy();

    // 8. Admin institutional proctoring policy & retention configuration persists (Faculty rejected with 403)
    const facultySettingsAttempt = await request(app)
      .patch('/api/admin/settings')
      .set('Authorization', `Bearer ${faculty.token}`)
      .send({ evidenceRetentionDays: 90 });
    expect(facultySettingsAttempt.status).toBe(403);

    const policyPatch = await request(app)
      .patch('/api/admin/settings')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        defaultMaterialPreset: 'CALCULATOR_ALLOWED',
        defaultPermittedObjects: 'calculator, water bottle',
        defaultProhibitedObjects: ['mobile_phone', 'smartwatch', 'tablet'],
        defaultCooldownMs: 15000,
        defaultMinPersistenceSec: 6,
        evidenceRetentionDays: 45,
        defaultRiskThresholds: { medium: 20, high: 45, critical: 75 }
      });
    expect(policyPatch.status).toBe(200);
    expect(policyPatch.body.settings.defaultMaterialPreset).toBe('CALCULATOR_ALLOWED');
    expect(policyPatch.body.settings.defaultPermittedObjects).toEqual(['calculator', 'water_bottle']);
    expect(policyPatch.body.settings.defaultProhibitedObjects).toEqual([
      'mobile_phone',
      'smartwatch',
      'tablet'
    ]);
    expect(policyPatch.body.settings.defaultCooldownMs).toBe(15000);
    expect(policyPatch.body.settings.defaultMinPersistenceSec).toBe(6);
    expect(policyPatch.body.settings.evidenceRetentionDays).toBe(45);
    expect(policyPatch.body.settings.defaultRiskThresholds).toEqual({
      medium: 20,
      high: 45,
      critical: 75
    });
  });
});


