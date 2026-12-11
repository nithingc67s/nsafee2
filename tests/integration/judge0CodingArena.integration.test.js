import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { connectDatabase, disconnectDatabase } from '../../server/src/config/db.js';
import { createApp } from '../../server/src/app.js';
import { seedDevelopmentData } from '../../server/src/utils/seedData.js';
import CodingProblem from '../../server/src/models/CodingProblem.js';
import CodingSubmission from '../../server/src/models/CodingSubmission.js';
import Examination from '../../server/src/models/Examination.js';
import ExamAttempt from '../../server/src/models/ExamAttempt.js';
import { clearJudge0Cache } from '../../server/src/services/judge0Service.js';

function startMockJudge0ProtocolServer() {
  const submissions = new Map();
  let seq = 1;
  const languages = [
    { id: 50, name: 'C (GCC 9.2.0)' },
    { id: 54, name: 'C++ (GCC 9.2.0)' },
    { id: 91, name: 'Java (JDK 17.0.6)' },
    { id: 93, name: 'JavaScript (Node.js 18.15.0)' },
    { id: 92, name: 'Python (3.11.2)' }
  ];

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url, 'http://127.0.0.1');
    let body = '';
    for await (const chunk of req) body += chunk;

    if (req.method === 'GET' && (urlObj.pathname === '/languages/' || urlObj.pathname === '/languages')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(languages));
    }

    if (req.method === 'GET' && urlObj.pathname === '/about') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ version: '1.13.1' }));
    }

    if (req.method === 'POST' && urlObj.pathname === '/submissions') {
      const payload = JSON.parse(body || '{}');
      const token = `j0-int-${seq++}`;
      submissions.set(token, { payload, polls: 0 });
      res.writeHead(201, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ token }));
    }

    if (req.method === 'GET' && urlObj.pathname.startsWith('/submissions/')) {
      const token = decodeURIComponent(urlObj.pathname.replace('/submissions/', ''));
      const item = submissions.get(token);
      if (!item) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'Not Found' }));
      }
      item.polls += 1;
      if (item.polls === 1) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ status: { id: 1, description: 'In Queue' } }));
      }

      const code = String(item.payload.source_code || '');
      const stdin = String(item.payload.stdin || '').trim();
      const langId = Number(item.payload.language_id);

      if (code.includes('FORCE_COMPILE_ERROR')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(
          JSON.stringify({
            stdout: null,
            stderr: null,
            compile_output: 'error: expected ";" before "}" token\n',
            time: '0.000',
            memory: 0,
            status: { id: 6, description: 'Compilation Error' }
          })
        );
      }

      // Compute deterministic sum of two integers for valid programs in all 5 Judge0 languages
      const parts = stdin.split(/\s+/).map(Number).filter((n) => !Number.isNaN(n));
      const computed = parts.length >= 2 ? String(parts[0] + parts[1]) : stdin;
      const validLanguageIds = new Set([50, 54, 91, 92, 93]);
      if (!validLanguageIds.has(langId)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'Invalid language_id' }));
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(
        JSON.stringify({
          stdout: `${computed}\n`,
          stderr: null,
          compile_output: null,
          time: '0.018',
          memory: 4096,
          status: { id: 3, description: 'Accepted' }
        })
      );
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Not Found' }));
  });

  return server;
}

describe('Judge0 CE Coding Arena & Exam Integration + System Tests', () => {
  let app;
  let mongod;
  let judge0Server;
  let judge0Url;
  let facultyToken;
  let studentToken;
  let subject;
  let problem;
  const savedEnv = {};

  beforeAll(async () => {
    app = createApp();
    savedEnv.CODE_JUDGE_URL = process.env.CODE_JUDGE_URL;
    savedEnv.CODE_EXECUTION_PROVIDER = process.env.CODE_EXECUTION_PROVIDER;
    savedEnv.CODE_JUDGE_POLL_INTERVAL_MS = process.env.CODE_JUDGE_POLL_INTERVAL_MS;

    judge0Server = startMockJudge0ProtocolServer();
    await new Promise((resolve) => judge0Server.listen(0, '127.0.0.1', resolve));
    judge0Url = `http://127.0.0.1:${judge0Server.address().port}`;

    process.env.CODE_JUDGE_URL = judge0Url;
    process.env.CODE_EXECUTION_PROVIDER = 'judge0';
    process.env.CODE_JUDGE_POLL_INTERVAL_MS = '25';
    clearJudge0Cache();

    mongod = await MongoMemoryServer.create();
    await connectDatabase({ allowEmbedded: false, uriOverride: mongod.getUri() });
    const seeded = await seedDevelopmentData();
    subject = seeded.cs301;

    const facLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'faculty@nsafee.edu', password: 'Faculty@1234' });
    facultyToken = facLogin.body.accessToken;
    const facultyId = facLogin.body.user.id || facLogin.body.user._id;

    const stuLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'student@nsafee.edu', password: 'Student@1234' });
    studentToken = stuLogin.body.accessToken;

    problem = await CodingProblem.create({
      title: 'Sum Two Numbers via Judge0',
      slug: 'sum-two-numbers-judge0',
      subjectId: subject._id,
      difficulty: 'EASY',
      points: 25,
      status: 'PUBLISHED',
      isPublished: true,
      description: 'Read two integers from stdin and print their sum.',
      testCases: [
        { input: '2 3', expectedOutput: '5', isHidden: false, weight: 1 },
        { input: '100 250', expectedOutput: '350', isHidden: true, weight: 2 },
        { input: '9999 1', expectedOutput: '10000', isHidden: true, weight: 2 }
      ],
      createdBy: facultyId
    });
  });

  afterAll(async () => {
    await disconnectDatabase();
    if (mongod) await mongod.stop();
    if (judge0Server && judge0Server.listening) {
      await new Promise((resolve) => judge0Server.close(resolve));
    }
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    clearJudge0Cache();
  });

  it('connects backend to Judge0 CE, discovers all 5 languages dynamically, and reports healthy status', async () => {
    const [runtimesRes, healthRes] = await Promise.all([
      request(app).get('/api/coding/runtimes').set('Authorization', `Bearer ${studentToken}`),
      request(app).get('/api/coding/health').set('Authorization', `Bearer ${studentToken}`)
    ]);

    expect(runtimesRes.status).toBe(200);
    expect(runtimesRes.body.provider).toBe('JUDGE0');
    expect(runtimesRes.body.healthy).toBe(true);
    expect(runtimesRes.body.availableLanguages).toEqual(['javascript', 'java', 'python', 'c', 'cpp']);
    expect(runtimesRes.body.languages.java.judge0LanguageId).toBe(91);
    expect(runtimesRes.body.CODE_JUDGE_API_KEY).toBeUndefined();

    expect(healthRes.status).toBe(200);
    expect(healthRes.body.healthy).toBe(true);
    expect(healthRes.body.version).toBe('1.13.1');
  });

  it('executes and evaluates solutions across JavaScript, Java, Python, C, and C++ through Judge0 CE', async () => {
    const samples = [
      { language: 'javascript', code: "const fs = require('fs'); console.log(fs.readFileSync(0,'utf8'));" },
      { language: 'java', code: 'import java.util.*; public class Main { public static void main(String[] a) {} }' },
      { language: 'python', code: 'a, b = map(int, input().split()); print(a + b)' },
      { language: 'c', code: '#include <stdio.h>\nint main(){ int a,b; scanf("%d %d",&a,&b); printf("%d",a+b); return 0; }' },
      { language: 'cpp', code: '#include <iostream>\nint main(){ int a,b; std::cin>>a>>b; std::cout<<a+b; return 0; }' }
    ];

    for (const sample of samples) {
      const runRes = await request(app)
        .post(`/api/coding/problems/${problem._id}/run`)
        .set('Authorization', `Bearer ${studentToken}`)
        .send(sample);

      expect(runRes.status).toBe(200);
      expect(runRes.body.provider).toBe('JUDGE0');
      expect(runRes.body.verdict).toBe('ACCEPTED');
      expect(runRes.body.passedCount).toBe(1); // Only public sample case runs on /run
      expect(runRes.body.executionTimeMs).toBeGreaterThan(0);
      expect(runRes.body.memoryKb).toBe(4096);
    }
  });

  it('runs end-to-end Coding Arena submission workflow: hidden tests masked, DB saved, and Faculty views submission', async () => {
    // 1. Student opens problem -> hidden test cases are NOT exposed
    const detailRes = await request(app)
      .get(`/api/coding/problems/${problem._id}`)
      .set('Authorization', `Bearer ${studentToken}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.problem.testCases).toHaveLength(1);
    expect(detailRes.body.problem.totalTestCases).toBe(3);

    // 2. Student runs with custom input
    const customRun = await request(app)
      .post(`/api/coding/problems/${problem._id}/run`)
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ language: 'java', code: 'public class Main {}', customInput: '40 2' });
    expect(customRun.status).toBe(200);
    expect(customRun.body.mode).toBe('CUSTOM_INPUT');
    expect(customRun.body.testResults[0].actualOutput).toBe('42');

    // 3. Student submits solution -> evaluates all 3 test cases (1 public + 2 hidden)
    const submitRes = await request(app)
      .post(`/api/coding/problems/${problem._id}/submit`)
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ language: 'java', code: 'import java.util.*; public class Main {}' });

    expect(submitRes.status).toBe(201);
    const sub = submitRes.body.submission;
    expect(sub.provider).toBe('JUDGE0');
    expect(sub.language).toBe('java');
    expect(sub.verdict).toBe('ACCEPTED');
    expect(sub.passedCount).toBe(3);
    expect(sub.totalCount).toBe(3);
    expect(sub.score).toBe(5);
    expect(sub.maxScore).toBe(5);

    // Verify hidden test inputs & expected outputs are strictly masked for student
    const hiddenResults = sub.testResults.filter((tr) => tr.isHidden);
    expect(hiddenResults).toHaveLength(2);
    for (const h of hiddenResults) {
      expect(h.input).toBe('[Hidden Test Case]');
      expect(h.expectedOutput).toBe('[Hidden]');
      expect(h.actualOutput).toBe('[Passed]');
    }

    // 4. Verify MongoDB persistence
    const saved = await CodingSubmission.findById(sub._id).lean();
    expect(saved).toBeTruthy();
    expect(saved.provider).toBe('JUDGE0');
    expect(saved.verdict).toBe('ACCEPTED');
    expect(saved.score).toBe(5);

    // 5. Faculty views student submission result
    const facultyView = await request(app)
      .get(`/api/coding/submissions/${sub._id}`)
      .set('Authorization', `Bearer ${facultyToken}`);
    expect(facultyView.status).toBe(200);
    expect(facultyView.body.submission.verdict).toBe('ACCEPTED');
    expect(facultyView.body.submission.provider).toBe('JUDGE0');
    expect(facultyView.body.submission.score).toBe(5);
  });

  it('executes Unified Exam coding run & submit strictly via Judge0 CE and updates ExamAttempt marks', async () => {
    const now = new Date();
    const exam = await Examination.create({
      title: 'CS401 Judge0 Practical Exam',
      subjectId: subject._id,
      createdBy: problem.createdBy,
      status: 'PUBLISHED',
      startTime: new Date(now.getTime() - 10 * 60000),
      endTime: new Date(now.getTime() + 90 * 60000),
      durationMinutes: 60,
      codingTasks: [
        {
          problemId: problem._id,
          sectionId: 'sec-coding',
          marksOverride: 20,
          allowedLanguages: ['javascript', 'java', 'python', 'c', 'cpp'],
          submissionLimit: 3
        }
      ],
      totalMarks: 20
    });

    const startRes = await request(app)
      .post(`/api/exams/${exam._id}/start`)
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ consentAccepted: true, fullscreenVerified: true });
    expect(startRes.status).toBe(200);

    const examRun = await request(app)
      .post(`/api/exams/${exam._id}/coding/${problem._id}/run`)
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ language: 'cpp', code: 'int main(){return 0;}' });
    expect(examRun.status).toBe(200);
    expect(examRun.body.provider).toBe('JUDGE0');
    expect(examRun.body.verdict).toBe('ACCEPTED');

    const examSubmit = await request(app)
      .post(`/api/exams/${exam._id}/coding/${problem._id}/submit`)
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ language: 'cpp', code: 'int main(){return 0;}' });
    expect(examSubmit.status).toBe(201);
    expect(examSubmit.body.submission.provider).toBe('JUDGE0');
    expect(examSubmit.body.taskScore.marksAwarded).toBe(20);

    const attempt = await ExamAttempt.findOne({ examId: exam._id }).lean();
    expect(attempt.codingTaskScores[0].marksAwarded).toBe(20);
  });

  it('returns clean 503 error when Judge0 CE stops and NEVER falls back to backend host execution', async () => {
    await new Promise((resolve) => judge0Server.close(resolve));
    clearJudge0Cache();

    const runtimesRes = await request(app)
      .get('/api/coding/runtimes?refresh=true')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(runtimesRes.status).toBe(200);
    expect(runtimesRes.body.healthy).toBe(false);
    expect(runtimesRes.body.status).toBe('OFFLINE');
    expect(runtimesRes.body.availableLanguages).toEqual([]);

    const healthRes = await request(app)
      .get('/api/coding/health?refresh=true')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(healthRes.status).toBe(503);
    expect(healthRes.body.healthy).toBe(false);

    const runRes = await request(app)
      .post(`/api/coding/problems/${problem._id}/run`)
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ language: 'javascript', code: 'console.log(5)' });
    expect(runRes.status).toBe(503);
  });
});
