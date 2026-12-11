import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import JSZip from 'jszip';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createApp } from '../../server/src/app.js';
import { connectDatabase, disconnectDatabase } from '../../server/src/config/db.js';
import { setAIProviderOverride } from '../../server/src/modules/ai/services/geminiClient.js';
import { signWebhookPayload } from '../../server/src/modules/ai/automation/n8nWebhookService.js';
import User from '../../server/src/models/User.js';
import Department from '../../server/src/models/Department.js';
import Course from '../../server/src/models/Course.js';
import Subject from '../../server/src/models/Subject.js';
import FacultyAssignment from '../../server/src/models/FacultyAssignment.js';
import Enrollment from '../../server/src/models/Enrollment.js';
import ResourceChunk from '../../server/src/models/ResourceChunk.js';
import Question from '../../server/src/models/Question.js';
import Examination from '../../server/src/models/Examination.js';
import ExamAttempt from '../../server/src/models/ExamAttempt.js';
import Evaluation from '../../server/src/models/Evaluation.js';
import Result from '../../server/src/models/Result.js';

let mongoServer;
let app;
let adminToken;
let facultyToken;
let studentToken;
let student2Token;
let studentUser;
let subjectA;
let subjectB;

async function loginAs(email, password) {
  const res = await request(app).post('/api/auth/login').send({ email, password });
  expect(res.status).toBe(200);
  return res.body.accessToken;
}

async function buildPptxBuffer() {
  const zip = new JSZip();
  zip.file(
    'ppt/slides/slide1.xml',
    '<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Dynamic Programming Principles</a:t></a:r></a:p><a:p><a:r><a:t>Optimal substructure and overlapping subproblems define dynamic programming memoization and tabulation.</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>'
  );
  return zip.generateAsync({ type: 'nodebuffer' });
}

describe('NSAFEE 8-Phase AI Ecosystem Integration Suite', () => {
  beforeAll(async () => {
    mongoServer = await MongoMemoryServer.create();
    await connectDatabase({ allowEmbedded: false, uriOverride: mongoServer.getUri() });
    app = createApp();

    const hash = await bcrypt.hash('Password@123', 10);
    await User.create({ name: 'Admin', email: 'admin.ai@nsafee.edu', passwordHash: hash, role: 'ADMIN' });
    const faculty = await User.create({
      name: 'Prof AI',
      email: 'faculty.ai@nsafee.edu',
      passwordHash: hash,
      role: 'FACULTY'
    });
    studentUser = await User.create({
      name: 'Student One',
      email: 'student1.ai@nsafee.edu',
      passwordHash: hash,
      role: 'STUDENT',
      rollNumber: 'AI-001'
    });
    await User.create({
      name: 'Student Two',
      email: 'student2.ai@nsafee.edu',
      passwordHash: hash,
      role: 'STUDENT',
      rollNumber: 'AI-002'
    });

    const dept = await Department.create({ code: 'CSE-AI', name: 'Computer Science & AI' });
    const course = await Course.create({ code: 'BTECH-AI', name: 'B.Tech AI', departmentId: dept._id });
    subjectA = await Subject.create({
      code: 'CS401',
      name: 'Algorithm Design',
      courseId: course._id,
      departmentId: dept._id,
      semester: 4,
      syllabusSummary: 'Graph algorithms, dynamic programming, greedy optimization.',
      units: [
        { unitNumber: 1, title: 'Graph Algorithms', topics: ['BFS', 'DFS', 'Dijkstra Shortest Path'] },
        { unitNumber: 2, title: 'Dynamic Programming', topics: ['Memoization', 'Tabulation', '0/1 Knapsack'] }
      ]
    });
    subjectB = await Subject.create({
      code: 'CS402',
      name: 'Compiler Design',
      courseId: course._id,
      departmentId: dept._id,
      semester: 4
    });

    await FacultyAssignment.create({ facultyId: faculty._id, subjectId: subjectA._id, isActive: true });
    await Enrollment.create({ studentId: studentUser._id, subjectId: subjectA._id, status: 'ACTIVE' });

    adminToken = await loginAs('admin.ai@nsafee.edu', 'Password@123');
    facultyToken = await loginAs('faculty.ai@nsafee.edu', 'Password@123');
    studentToken = await loginAs('student1.ai@nsafee.edu', 'Password@123');
    student2Token = await loginAs('student2.ai@nsafee.edu', 'Password@123');
  });

  beforeEach(() => {
    setAIProviderOverride(null);
  });

  afterAll(async () => {
    setAIProviderOverride(null);
    await disconnectDatabase();
    if (mongoServer) await mongoServer.stop();
  });

  it('exposes AI health & Atlas index definition with strict RBAC and returns 503 when unconfigured', async () => {
    const adminHealth = await request(app)
      .get('/api/ai/health')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminHealth.status).toBe(200);
    expect(adminHealth.body.langchain.enabled).toBe(true);
    expect(adminHealth.body.models.text).toBe('gemini-4-hydrogen');
    expect(adminHealth.body.models.transcribe).toBe('gemini-3.5-transcribe');

    const studentHealth = await request(app)
      .get('/api/ai/health')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(studentHealth.status).toBe(403);

    const atlasDef = await request(app)
      .get('/api/rag/atlas-index-definition')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(atlasDef.status).toBe(200);
    expect(atlasDef.body.indexDefinition.collection).toBe('resourcechunks');

    // Negative test: missing API key must return 503 AI_SERVICE_UNAVAILABLE, never mock output
    const prevKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    const unconfiguredPaper = await request(app)
      .post('/api/ai/question-papers/generate')
      .set('Authorization', `Bearer ${facultyToken}`)
      .send({ subjectId: String(subjectA._id), title: 'Midterm' });
    expect(unconfiguredPaper.status).toBe(503);
    expect(unconfiguredPaper.body.error).toBe('AI_SERVICE_UNAVAILABLE');
    if (prevKey) process.env.GEMINI_API_KEY = prevKey;
  });

  it('executes full Document Ingestion (MD + PPTX), RBAC Scope Isolation, Re-index, Multi-Turn RAG Chat & Feedback', async () => {
    setAIProviderOverride(async ({ feature, texts }) => {
      if (feature === 'EMBEDDING') {
        return texts.map((t) => [t.includes('Dijkstra') ? 0.95 : 0.4, t.includes('Dynamic') ? 0.95 : 0.3, 0.2]);
      }
      if (feature === 'RAG_CHAT') {
        return {
          answer: 'According to [S1], dynamic programming relies on optimal substructure and overlapping subproblems.',
          citedChunkIndices: [0],
          insufficientContext: false,
          followUpSuggestions: ['Explain memoization vs tabulation']
        };
      }
      return {};
    });

    // 1. Faculty uploads PPTX (SUBJECT scope) and MD (FACULTY_ONLY scope)
    const pptxBuf = await buildPptxBuffer();
    const uploadPptx = await request(app)
      .post('/api/rag/documents/upload')
      .set('Authorization', `Bearer ${facultyToken}`)
      .field('subjectId', String(subjectA._id))
      .field('title', 'DP Lecture Slides')
      .field('documentType', 'SLIDES')
      .field('accessScope', 'SUBJECT')
      .attach('file', pptxBuf, {
        filename: 'dp-slides.pptx',
        contentType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
      });
    expect(uploadPptx.status).toBe(201);
    expect(uploadPptx.body.document.chunkCount).toBeGreaterThanOrEqual(1);
    const pptxDocId = uploadPptx.body.document._id;

    // Duplicate upload without replaceExisting returns 409
    const dupUpload = await request(app)
      .post('/api/rag/documents/upload')
      .set('Authorization', `Bearer ${facultyToken}`)
      .field('subjectId', String(subjectA._id))
      .attach('file', pptxBuf, {
        filename: 'dp-slides.pptx',
        contentType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
      });
    expect(dupUpload.status).toBe(409);
    expect(dupUpload.body.error).toBe('DUPLICATE_DOCUMENT');

    // Upload FACULTY_ONLY confidential solution key
    const uploadFacultyOnly = await request(app)
      .post('/api/rag/documents/upload')
      .set('Authorization', `Bearer ${facultyToken}`)
      .field('subjectId', String(subjectA._id))
      .field('title', 'Confidential Exam Key')
      .field('accessScope', 'FACULTY_ONLY')
      .attach('file', Buffer.from('# Confidential Key\nSecret faculty grading guidelines for final exam.'), {
        filename: 'faculty-key.md',
        contentType: 'text/markdown'
      });
    expect(uploadFacultyOnly.status).toBe(201);
    const secretDocId = uploadFacultyOnly.body.document._id;

    // Re-index document bumps version
    const reindexRes = await request(app)
      .post(`/api/rag/documents/${pptxDocId}/reindex`)
      .set('Authorization', `Bearer ${facultyToken}`);
    expect(reindexRes.status).toBe(200);
    expect(reindexRes.body.document.version).toBe(2);

    // 2. RBAC verification: Student 1 sees SUBJECT doc ONLY (never FACULTY_ONLY)
    const studentDocs = await request(app)
      .get('/api/rag/documents')
      .query({ subjectId: String(subjectA._id) })
      .set('Authorization', `Bearer ${studentToken}`);
    expect(studentDocs.status).toBe(200);
    expect(studentDocs.body.documents.some((d) => String(d._id) === String(pptxDocId))).toBe(true);
    expect(studentDocs.body.documents.some((d) => String(d._id) === String(secretDocId))).toBe(false);

    // Student 1 cannot access unenrolled Subject B
    const forbiddenSub = await request(app)
      .post('/api/rag/query')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ subjectId: String(subjectB._id), query: 'Explain lexical analysis' });
    expect(forbiddenSub.status).toBe(403);

    // Student 1 cannot upload documents
    const studentUpload = await request(app)
      .post('/api/rag/documents/upload')
      .set('Authorization', `Bearer ${studentToken}`)
      .field('subjectId', String(subjectA._id))
      .attach('file', Buffer.from('Student attempt'), { filename: 'notes.txt', contentType: 'text/plain' });
    expect(studentUpload.status).toBe(403);

    // 3. Student 1 runs multi-turn RAG query + feedback + conversation isolation
    const ask1 = await request(app)
      .post('/api/rag/query')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ subjectId: String(subjectA._id), query: 'What defines dynamic programming?' });
    expect(ask1.status).toBe(200);
    expect(ask1.body.conversationId).toBeTruthy();
    expect(ask1.body.citations.length).toBeGreaterThanOrEqual(1);
    expect(ask1.body.citations[0].resourceTitle).toBe('DP Lecture Slides');

    // Other student cannot read Student 1's conversation
    const otherConv = await request(app)
      .get(`/api/rag/conversations/${ask1.body.conversationId}`)
      .set('Authorization', `Bearer ${student2Token}`);
    expect(otherConv.status).toBe(404);

    // Student 1 submits message feedback
    const fbRes = await request(app)
      .post(`/api/rag/conversations/${ask1.body.conversationId}/messages/${ask1.body.messageId}/feedback`)
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ rating: 'HELPFUL', comment: 'Clear citation!' });
    expect(fbRes.status).toBe(200);
    expect(fbRes.body.feedback.rating).toBe('HELPFUL');

    // 4. Delete faculty-only document removes its vector chunks too
    const delRes = await request(app)
      .delete(`/api/rag/documents/${secretDocId}`)
      .set('Authorization', `Bearer ${facultyToken}`);
    expect(delRes.status).toBe(200);
    const remainingChunks = await ResourceChunk.countDocuments({ resourceId: secretDocId });
    expect(remainingChunks).toBe(0);
  });

  it('executes RAG-Grounded AI Question Paper Generator -> Edit -> Mandatory Approval -> Exam Draft & PDF Export', async () => {
    setAIProviderOverride(async ({ feature, texts }) => {
      if (feature === 'EMBEDDING') {
        return texts.map(() => [0.8, 0.6, 0.2]);
      }
      if (feature === 'QUESTION_PAPER_GENERATION') {
        return {
          questions: [
            {
              sectionName: 'Section A — Objective',
              type: 'MCQ',
              prompt: 'Which two properties characterize dynamic programming problems?',
              options: [
                { label: 'A', text: 'Optimal substructure and overlapping subproblems' },
                { label: 'B', text: 'Randomness and recursion only' },
                { label: 'C', text: 'Greedy choice and sorting' },
                { label: 'D', text: 'Hashing and chaining' }
              ],
              correctAnswers: ['A'],
              modelAnswer: 'Optimal substructure and overlapping subproblems.',
              rubric: 'Exact match on option A.',
              marks: 2,
              difficulty: 'EASY',
              bloomLevel: 'REMEMBER',
              topic: 'Dynamic Programming',
              sourceChunkIndices: [0]
            },
            {
              sectionName: 'Section B — Descriptive',
              type: 'DESCRIPTIVE',
              prompt: 'Contrast memoization and tabulation in dynamic programming with an example.',
              options: [],
              correctAnswers: [],
              modelAnswer: 'Memoization is top-down caching; tabulation is bottom-up iterative filling.',
              rubric: '2 marks contrast, 3 marks valid worked example.',
              marks: 5,
              difficulty: 'MEDIUM',
              bloomLevel: 'ANALYZE',
              topic: 'Dynamic Programming',
              sourceChunkIndices: [0]
            }
          ]
        };
      }
      return {};
    });

    const genRes = await request(app)
      .post('/api/ai/question-papers/generate')
      .set('Authorization', `Bearer ${facultyToken}`)
      .send({
        subjectId: String(subjectA._id),
        title: 'CS401 Midterm Examination',
        examType: 'MIDTERM',
        durationMinutes: 90,
        topics: ['Dynamic Programming'],
        sections: [
          { name: 'Section A — Objective', questionType: 'MCQ', count: 1, marksPerQuestion: 2 },
          { name: 'Section B — Descriptive', questionType: 'DESCRIPTIVE', count: 1, marksPerQuestion: 5 }
        ]
      });

    expect(genRes.status).toBe(201);
    expect(genRes.body.requiresFacultyApproval).toBe(true);
    expect(genRes.body.paper.status).toBe('DRAFT');
    expect(genRes.body.paper.validationReport.ragGrounded).toBe(true);
    expect(genRes.body.paper.validationReport.marksMatch).toBe(true);

    const paperId = genRes.body.paper._id;

    // Faculty edits title before approval
    const editRes = await request(app)
      .patch(`/api/ai/question-papers/${paperId}`)
      .set('Authorization', `Bearer ${facultyToken}`)
      .send({ title: 'CS401 Approved Midterm Examination', reviewNotes: 'Verified against slides' });
    expect(editRes.status).toBe(200);
    expect(editRes.body.paper.title).toBe('CS401 Approved Midterm Examination');

    // Mandatory approval persists to Question Bank AND creates linked Draft Exam
    const approveRes = await request(app)
      .post(`/api/ai/question-papers/${paperId}/approve`)
      .set('Authorization', `Bearer ${facultyToken}`)
      .send({ saveToQuestionBank: true, createExamDraft: true, reviewNotes: 'Approved for schedule' });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.paper.status).toBe('APPROVED');
    expect(approveRes.body.paper.linkedQuestionIds).toHaveLength(2);
    expect(approveRes.body.paper.linkedExamId).toBeTruthy();

    const savedQuestions = await Question.countDocuments({ _id: { $in: approveRes.body.paper.linkedQuestionIds } });
    expect(savedQuestions).toBe(2);
    const linkedExam = await Examination.findById(approveRes.body.paper.linkedExamId).lean();
    expect(linkedExam.status).toBe('DRAFT');

    // PDF Export returns valid binary PDF starting with %PDF-
    const pdfRes = await request(app)
      .get(`/api/ai/question-papers/${paperId}/export/pdf?includeAnswerKey=true`)
      .set('Authorization', `Bearer ${facultyToken}`);
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');
    expect(pdfRes.body.subarray(0, 5).toString('utf8')).toBe('%PDF-');
  });

  it('executes RAG-Grounded AI Viva with Gemini STT transcription, 4-dimension rubric evaluation, Faculty publish, and HMAC n8n webhooks', async () => {
    setAIProviderOverride(async ({ feature, texts }) => {
      if (feature === 'EMBEDDING') return texts.map(() => [0.9, 0.5, 0.1]);
      if (feature === 'VIVA_QUESTION') {
        return {
          question: 'Explain why overlapping subproblems make dynamic programming more efficient than naive recursion.',
          topic: 'Dynamic Programming',
          focusRubric: 'Look for memoization/caching and exponential-to-polynomial speedup.',
          expectedKeyPoints: ['Caching subproblem solutions', 'Avoids redundant recomputation'],
          citedChunkIndices: [0]
        };
      }
      if (feature === 'VIVA_TRANSCRIPTION') {
        return { transcript: 'Dynamic programming caches overlapping subproblems to avoid exponential redundant calls.' };
      }
      if (feature === 'VIVA_EVALUATION') {
        return {
          suggestedScore: 9,
          feedback: 'Strong explanation of overlapping subproblems and memoization efficiency.',
          rubricBreakdown: {
            conceptualAccuracy: 92,
            depthOfUnderstanding: 88,
            clarityAndTerminology: 90,
            completeness: 86
          },
          strengths: ['Clear memoization explanation'],
          improvementAreas: ['Add space complexity trade-off'],
          overallSummary: 'Strong oral mastery of dynamic programming principles.',
          citedChunkIndices: [0]
        };
      }
      return {};
    });

    // 1. Faculty schedules Viva
    const createViva = await request(app)
      .post('/api/ai/viva')
      .set('Authorization', `Bearer ${facultyToken}`)
      .send({
        subjectId: String(subjectA._id),
        studentId: String(studentUser._id),
        title: 'CS401 Oral Viva',
        topics: ['Dynamic Programming'],
        difficulty: 'MEDIUM',
        maxQuestions: 1
      });
    expect(createViva.status).toBe(201);
    const vivaId = createViva.body.viva._id;

    // 2. Student starts Viva (RAG-grounded)
    const startRes = await request(app)
      .post(`/api/ai/viva/${vivaId}/start`)
      .set('Authorization', `Bearer ${studentToken}`);
    expect(startRes.status).toBe(200);
    expect(startRes.body.viva.ragGrounded).toBe(true);
    expect(startRes.body.viva.turns[0].expectedKeyPoints.length).toBeGreaterThanOrEqual(1);

    // 3. Student uploads voice recording -> transcribed via gemini-3.5-transcribe
    const transcribeRes = await request(app)
      .post(`/api/ai/viva/${vivaId}/transcribe`)
      .set('Authorization', `Bearer ${studentToken}`)
      .attach('audio', Buffer.from('fake-webm-audio-bytes-for-stt-test'), {
        filename: 'answer.webm',
        contentType: 'audio/webm'
      });
    expect(transcribeRes.status).toBe(200);
    expect(transcribeRes.body.transcript).toContain('overlapping subproblems');

    // 4. Student submits transcribed answer -> rubric evaluation & COMPLETED (not auto-published!)
    const answerRes = await request(app)
      .post(`/api/ai/viva/${vivaId}/answer`)
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        answer: transcribeRes.body.transcript,
        responseMode: 'VOICE',
        transcript: transcribeRes.body.transcript
      });
    expect(answerRes.status).toBe(200);
    expect(answerRes.body.viva.status).toBe('COMPLETED');
    expect(answerRes.body.viva.published).toBe(false);
    expect(answerRes.body.viva.turns[0].responseMode).toBe('VOICE');
    expect(answerRes.body.viva.rubricAverages.conceptualAccuracy).toBe(92);

    // 5. Faculty overrides & publishes official score
    const reviewRes = await request(app)
      .post(`/api/ai/viva/${vivaId}/review`)
      .set('Authorization', `Bearer ${facultyToken}`)
      .send({ facultyFinalScore: 9.5, facultyRemarks: 'Excellent clarity', publish: true });
    expect(reviewRes.status).toBe(200);
    expect(reviewRes.body.viva.status).toBe('REVIEWED');
    expect(reviewRes.body.viva.published).toBe(true);
    expect(reviewRes.body.viva.facultyFinalScore).toBe(9.5);

    // 6. Phase 8 n8n Webhook Authentication Verification
    const prevSecret = process.env.N8N_WEBHOOK_SECRET;
    process.env.N8N_WEBHOOK_SECRET = 'nsafee-test-n8n-hmac-secret';

    const payload = {
      action: 'SEND_ACADEMIC_NOTIFICATION',
      recipientIds: [String(studentUser._id)],
      title: 'Automated Study Reminder',
      message: 'New DP slides are ready in the RAG assistant.'
    };

    // Unsigned request rejected with 401
    const badWebhook = await request(app).post('/api/webhooks/n8n/events').send(payload);
    expect(badWebhook.status).toBe(401);

    // Properly HMAC-SHA256 signed request accepted
    const ts = String(Date.now());
    const sig = signWebhookPayload(JSON.stringify(payload), ts, process.env.N8N_WEBHOOK_SECRET);
    const goodWebhook = await request(app)
      .post('/api/webhooks/n8n/events')
      .set('X-NSAFEE-Timestamp', ts)
      .set('X-NSAFEE-Signature', `sha256=${sig}`)
      .send(payload);
    expect(goodWebhook.status).toBe(200);
    expect(goodWebhook.body.ok).toBe(true);
    expect(goodWebhook.body.outcome.notifiedCount).toBe(1);

    if (prevSecret) process.env.N8N_WEBHOOK_SECRET = prevSecret;
    else delete process.env.N8N_WEBHOOK_SECRET;
  });

  it('Module 1: Question Bank AI MCQ Generator extracts syllabus, saves drafts until faculty approval, edits, regenerates, rejects, and approves into bank', async () => {
    setAIProviderOverride(async ({ feature, texts }) => {
      if (feature === 'EMBEDDING') return texts.map(() => [0.85, 0.55, 0.25]);
      if (feature === 'QUESTION_BANK_MCQ_GENERATION') {
        return {
          questions: [
            {
              prompt: 'Which data structure is primarily used to implement Breadth-First Search traversal?',
              options: [
                { label: 'A', text: 'Queue' },
                { label: 'B', text: 'Stack' },
                { label: 'C', text: 'Disjoint Set' },
                { label: 'D', text: 'Red-Black Tree' }
              ],
              correctAnswer: 'A',
              explanation: 'BFS visits vertices level by level using a FIFO queue.',
              difficulty: 'EASY',
              bloomLevel: 'REMEMBER',
              module: 'Graph Algorithms',
              topic: 'BFS',
              marks: 1,
              syllabusReference: 'Module 1: Graph Algorithms — BFS'
            },
            {
              prompt: 'Which property distinguishes Dynamic Programming from Divide and Conquer?',
              options: [
                { label: 'A', text: 'Overlapping subproblems' },
                { label: 'B', text: 'Randomized pivoting' },
                { label: 'C', text: 'Sorting input first' },
                { label: 'D', text: 'Linear probing' }
              ],
              correctAnswer: 'A',
              explanation: 'DP caches solutions to overlapping subproblems to avoid exponential recomputation.',
              difficulty: 'MEDIUM',
              bloomLevel: 'UNDERSTAND',
              module: 'Dynamic Programming',
              topic: 'Memoization',
              marks: 1,
              syllabusReference: 'Module 2: Dynamic Programming — Memoization'
            }
          ]
        };
      }
      if (feature === 'QUESTION_BANK_MCQ_REGENERATE') {
        return {
          questions: [
            {
              prompt: 'What is the time complexity of BFS on a graph with V vertices and E edges using adjacency lists?',
              options: [
                { label: 'A', text: 'O(V + E)' },
                { label: 'B', text: 'O(V^2 log V)' },
                { label: 'C', text: 'O(E^2)' },
                { label: 'D', text: 'O(log V)' }
              ],
              correctAnswer: 'A',
              explanation: 'Each vertex and edge is explored at most once in adjacency list representation.',
              difficulty: 'EASY',
              bloomLevel: 'APPLY',
              module: 'Graph Algorithms',
              topic: 'BFS',
              marks: 1,
              syllabusReference: 'Module 1: Graph Algorithms — BFS'
            }
          ]
        };
      }
      return {};
    });

    // Student blocked from faculty syllabus/MCQ generator endpoints
    const stuBlock = await request(app)
      .get(`/api/ai/questions/syllabus/${subjectA._id}`)
      .set('Authorization', `Bearer ${studentToken}`);
    expect(stuBlock.status).toBe(403);

    // 1. Faculty retrieves MongoDB syllabus modules & topics
    const sylRes = await request(app)
      .get(`/api/ai/questions/syllabus/${subjectA._id}`)
      .set('Authorization', `Bearer ${facultyToken}`);
    expect(sylRes.status).toBe(200);
    expect(sylRes.body.modules).toHaveLength(2);
    expect(sylRes.body.topics).toContain('BFS');

    // 2. Generate 2 draft MCQs
    const genRes = await request(app)
      .post('/api/ai/questions/generate-mcqs')
      .set('Authorization', `Bearer ${facultyToken}`)
      .send({
        subjectId: String(subjectA._id),
        selectedModules: ['Graph Algorithms', 'Dynamic Programming'],
        count: 2,
        difficultyDistribution: { EASY: 1, MEDIUM: 1, HARD: 0 },
        bloomLevels: ['REMEMBER', 'UNDERSTAND'],
        marksPerQuestion: 1
      });
    expect(genRes.status).toBe(201);
    expect(genRes.body.requiresFacultyApproval).toBe(true);
    expect(genRes.body.drafts).toHaveLength(2);
    expect(genRes.body.drafts[0].approvalStatus).toBe('PENDING');

    const draft1Id = genRes.body.drafts[0]._id;
    const draft2Id = genRes.body.drafts[1]._id;

    // 3. Drafts MUST NOT appear in approved active Question Bank before approval
    const activeBefore = await request(app)
      .get('/api/questions')
      .query({ subjectId: String(subjectA._id) })
      .set('Authorization', `Bearer ${facultyToken}`);
    expect(activeBefore.status).toBe(200);
    expect(activeBefore.body.questions.some((q) => String(q._id) === String(draft1Id))).toBe(false);

    // 4. Edit draft 1, regenerate draft 1, approve draft 1, reject draft 2
    const editRes = await request(app)
      .patch(`/api/ai/questions/drafts/${draft1Id}`)
      .set('Authorization', `Bearer ${facultyToken}`)
      .send({ marks: 2 });
    expect(editRes.status).toBe(200);
    expect(editRes.body.question.marks).toBe(2);

    const regenRes = await request(app)
      .post(`/api/ai/questions/drafts/${draft1Id}/regenerate`)
      .set('Authorization', `Bearer ${facultyToken}`)
      .send({ instructions: 'Ask about BFS complexity' });
    expect(regenRes.status).toBe(200);
    expect(regenRes.body.question.prompt).toContain('time complexity');
    expect(regenRes.body.question.options[0].text).toBe('O(V + E)');

    const approveRes = await request(app)
      .post(`/api/ai/questions/drafts/${draft1Id}/approve`)
      .set('Authorization', `Bearer ${facultyToken}`)
      .send({});
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.question.approvalStatus).toBe('APPROVED');

    const rejectRes = await request(app)
      .post(`/api/ai/questions/drafts/${draft2Id}/reject`)
      .set('Authorization', `Bearer ${facultyToken}`)
      .send({});
    expect(rejectRes.status).toBe(200);

    // 5. Verify approved MCQ is now in active Question Bank with explanation & syllabusReference
    const activeAfter = await request(app)
      .get('/api/questions')
      .query({ subjectId: String(subjectA._id) })
      .set('Authorization', `Bearer ${facultyToken}`);
    const saved = activeAfter.body.questions.find((q) => String(q._id) === String(draft1Id));
    expect(saved).toBeTruthy();
    expect(saved.options).toHaveLength(4);
    expect(saved.explanation).toBeTruthy();
    expect(saved.syllabusReference).toContain('Module 1');
  });

  it('Module 2: 4-Paper Fixed-Template Generator creates A/B/C/D variants, validates OR choices, exports PDF & DOCX, and blocks unapproved exam attachment', async () => {
    let callCounter = 0;
    setAIProviderOverride(async ({ feature, texts, metadata }) => {
      if (feature === 'EMBEDDING') return texts.map(() => [0.8, 0.6, 0.3]);
      if (String(feature).startsWith('QUESTION_PAPER_VARIANT_')) {
        callCounter += 1;
        const vCode = metadata?.variantCode || 'X';
        return {
          questions: [
            {
              sectionName: 'Section A — Objective',
              type: 'MCQ',
              prompt: `Variant ${vCode}-${callCounter}: Identify the primary invariant maintained by Dijkstra algorithm.`,
              options: [
                { label: 'A', text: 'Finalized vertices have shortest distance' },
                { label: 'B', text: 'Negative cycles are ignored' },
                { label: 'C', text: 'Edges are sorted alphabetically' },
                { label: 'D', text: 'Graph must be a tree' }
              ],
              correctAnswers: ['A'],
              explanation: 'Greedy choice invariant guarantees shortest paths for non-negative edge weights.',
              marks: 2,
              difficulty: 'EASY',
              bloomLevel: 'UNDERSTAND',
              module: 'Graph Algorithms',
              topic: 'Dijkstra Shortest Path',
              syllabusReference: 'Module 1: Graph Algorithms'
            },
            {
              sectionName: 'Section B — Long Analytical',
              type: 'DESCRIPTIVE',
              prompt: `Variant ${vCode}-${callCounter} Option A: Formulate and trace 0/1 Knapsack dynamic programming table.`,
              modelAnswer: 'Define dp[i][w] recurrence and trace items.',
              rubric: '4 marks recurrence, 4 marks table trace.',
              marks: 8,
              difficulty: 'MEDIUM',
              bloomLevel: 'APPLY',
              module: 'Dynamic Programming',
              topic: '0/1 Knapsack',
              syllabusReference: 'Module 2: Dynamic Programming'
            },
            {
              sectionName: 'Section B — Long Analytical',
              type: 'DESCRIPTIVE',
              prompt: `Variant ${vCode}-${callCounter} Option B: Compare top-down memoization versus bottom-up tabulation space trade-offs.`,
              modelAnswer: 'Compare recursion stack overhead vs iterative table allocation.',
              rubric: '4 marks complexity comparison, 4 marks example.',
              marks: 8,
              difficulty: 'HARD',
              bloomLevel: 'ANALYZE',
              module: 'Dynamic Programming',
              topic: 'Memoization',
              syllabusReference: 'Module 2: Dynamic Programming'
            }
          ]
        };
      }
      return {};
    });

    // 1. Generate 4 alternative fixed-template papers
    const setRes = await request(app)
      .post('/api/ai/question-papers/generate-set')
      .set('Authorization', `Bearer ${facultyToken}`)
      .send({
        subjectId: String(subjectA._id),
        title: 'CS401 University Final Exam',
        examType: 'FINAL',
        durationMinutes: 120,
        selectedModules: ['Graph Algorithms', 'Dynamic Programming'],
        sections: [
          { name: 'Section A — Objective', questionType: 'MCQ', count: 1, marksPerQuestion: 2, internalChoices: 0 },
          { name: 'Section B — Long Analytical', questionType: 'DESCRIPTIVE', count: 1, marksPerQuestion: 8, internalChoices: 1 }
        ]
      });

    expect(setRes.status).toBe(201);
    expect(setRes.body.papers).toHaveLength(4);
    expect(setRes.body.papers.map((p) => `${p.variantCode}:${p.variantFocus}`)).toEqual([
      'A:BALANCED',
      'B:CONCEPTUAL',
      'C:APPLICATION',
      'D:ANALYTICAL'
    ]);

    const paperA = setRes.body.papers[0];
    expect(paperA.totalMarks).toBe(10); // 2 + 8 (OR pair NOT double-counted)
    expect(paperA.validationReport.marksMatch).toBe(true);
    expect(paperA.validationReport.internalChoiceValid).toBe(true);
    expect(paperA.validationReport.syllabusCoveragePercent).toBe(100);

    // 2. Unapproved Draft paper MUST BE BLOCKED from connecting to Examination publishing workflow
    const blockedAttach = await request(app)
      .post(`/api/ai/question-papers/${paperA._id}/attach-exam`)
      .set('Authorization', `Bearer ${facultyToken}`);
    expect(blockedAttach.status).toBe(400);
    expect(blockedAttach.body.error).toBe('UNAPPROVED_QUESTION_PAPER');

    // 3. Regenerate Paper B independently
    const paperB = setRes.body.papers[1];
    const regenB = await request(app)
      .post(`/api/ai/question-papers/${paperB._id}/regenerate`)
      .set('Authorization', `Bearer ${facultyToken}`)
      .send({ instructions: 'Focus on asymptotic derivations' });
    expect(regenB.status).toBe(200);
    expect(regenB.body.paper.variantCode).toBe('B');

    // 4. Approve Paper A and attach to Examination publishing workflow
    const appA = await request(app)
      .post(`/api/ai/question-papers/${paperA._id}/approve`)
      .set('Authorization', `Bearer ${facultyToken}`)
      .send({ saveToQuestionBank: true, createExamDraft: false });
    expect(appA.status).toBe(200);
    expect(appA.body.paper.status).toBe('APPROVED');

    const attachRes = await request(app)
      .post(`/api/ai/question-papers/${paperA._id}/attach-exam`)
      .set('Authorization', `Bearer ${facultyToken}`);
    expect(attachRes.status).toBe(201);
    expect(attachRes.body.exam._id).toBeTruthy();
    expect(attachRes.body.exam.totalMarks).toBe(10);
    expect(String(attachRes.body.exam.sourceQuestionPaperId)).toBe(String(paperA._id));

    // 5. Export both PDF & DOCX binaries
    const pdfRes = await request(app)
      .get(`/api/ai/question-papers/${paperA._id}/export/pdf?includeAnswerKey=true`)
      .set('Authorization', `Bearer ${facultyToken}`);
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.body.subarray(0, 5).toString('utf8')).toBe('%PDF-');

    const docxRes = await request(app)
      .get(`/api/ai/question-papers/${paperA._id}/export/docx?includeAnswerKey=true`)
      .set('Authorization', `Bearer ${facultyToken}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(docxRes.status).toBe(200);
    expect(docxRes.headers['content-type']).toContain('wordprocessingml.document');
    expect(docxRes.body.subarray(0, 2).toString('utf8')).toBe('PK');
    const docxZip = await JSZip.loadAsync(docxRes.body);
    const xml = await docxZip.file('word/document.xml').async('string');
    expect(xml).toContain('CS401');
    expect(xml).toContain('OR');
  });

  it('Module 3: Student Dashboard AI Academic Assistant provides RAG Q&A, practice MCQs, revision plans, performance recommendations, citations, history, and active-exam security lock', async () => {
    setAIProviderOverride(async ({ feature, texts }) => {
      if (feature === 'EMBEDDING') return texts.map(() => [0.9, 0.5, 0.2]);
      if (String(feature).startsWith('STUDENT_ASSISTANT_PRACTICE_MCQ')) {
        return {
          answer: 'Here are syllabus-aligned practice MCQs on Dynamic Programming [SOURCE 1].',
          citedSourceIndices: [0],
          practiceMcqs: [
            {
              prompt: 'Which strategy fills a DP table iteratively from smallest subproblems?',
              options: [
                { label: 'A', text: 'Tabulation' },
                { label: 'B', text: 'Backtracking' },
                { label: 'C', text: 'DFS' },
                { label: 'D', text: 'Random Walk' }
              ],
              correctAnswer: 'A',
              explanation: 'Tabulation is bottom-up iterative dynamic programming.',
              topic: 'Dynamic Programming',
              difficulty: 'EASY'
            }
          ],
          followUpSuggestions: ['Explain memoization vs tabulation']
        };
      }
      if (String(feature).startsWith('STUDENT_ASSISTANT_')) {
        return {
          answer: 'Based on your syllabus and DP Lecture Slides [SOURCE 1], prioritize Dynamic Programming and Graph Algorithms.',
          citedSourceIndices: [0],
          practiceMcqs: [],
          followUpSuggestions: ['Generate practice MCQs on graphs']
        };
      }
      return {};
    });

    // Seed a published Result for Student 1 to verify personalized performance context
    const dummyExam = await Examination.create({
      title: 'CS401 Quiz 1',
      subjectId: subjectA._id,
      createdBy: studentUser._id,
      startTime: new Date(Date.now() - 3600000),
      endTime: new Date(Date.now() + 3600000),
      durationMinutes: 30,
      totalMarks: 20,
      status: 'RESULTS_PUBLISHED'
    });
    const dummyAttempt = await ExamAttempt.create({
      examId: dummyExam._id,
      studentId: studentUser._id,
      status: 'SUBMITTED',
      expiresAt: new Date(Date.now() + 3600000)
    });
    const dummyEval = await Evaluation.create({
      attemptId: dummyAttempt._id,
      examId: dummyExam._id,
      studentId: studentUser._id,
      items: [],
      maxTotalMarks: 20,
      totalMarksAwarded: 11,
      status: 'FINALIZED'
    });
    await Result.create({
      examId: dummyExam._id,
      studentId: studentUser._id,
      attemptId: dummyAttempt._id,
      evaluationId: dummyEval._id,
      marksObtained: 11,
      totalMarks: 20,
      percentage: 55,
      grade: 'C',
      passed: true,
      isPublished: true
    });

    // 1. Load Student Assistant Context
    const ctxRes = await request(app)
      .get('/api/rag/student-assistant/context')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(ctxRes.status).toBe(200);
    expect(ctxRes.body.activeExamRestricted).toBe(false);
    expect(ctxRes.body.subjects.some((s) => String(s._id) === String(subjectA._id))).toBe(true);
    expect(ctxRes.body.performance.publishedResultCount).toBeGreaterThanOrEqual(1);

    // 2. Practice MCQs mode returns structured interactive MCQs + citations + persists AIConversation
    const mcqRes = await request(app)
      .post('/api/rag/student-assistant')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        subjectId: String(subjectA._id),
        mode: 'PRACTICE_MCQ',
        query: 'Give me practice MCQs on dynamic programming'
      });
    expect(mcqRes.status).toBe(200);
    expect(mcqRes.body.practiceMcqs).toHaveLength(1);
    expect(mcqRes.body.citations.length).toBeGreaterThanOrEqual(1);
    expect(mcqRes.body.conversationId).toBeTruthy();

    // 3. Revision Plan & Weak-Topic Recommendations continue same conversation history
    const recRes = await request(app)
      .post('/api/rag/student-assistant')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        subjectId: String(subjectA._id),
        mode: 'RECOMMEND_TOPICS',
        query: 'Recommend topics based on my published exam score',
        conversationId: mcqRes.body.conversationId
      });
    expect(recRes.status).toBe(200);
    expect(recRes.body.conversationId).toBe(mcqRes.body.conversationId);

    // 4. Verify persistent history isolated from Student 2
    const ownConv = await request(app)
      .get(`/api/rag/conversations/${mcqRes.body.conversationId}`)
      .set('Authorization', `Bearer ${studentToken}`);
    expect(ownConv.status).toBe(200);
    expect(ownConv.body.conversation.messages).toHaveLength(4);

    const otherConv = await request(app)
      .get(`/api/rag/conversations/${mcqRes.body.conversationId}`)
      .set('Authorization', `Bearer ${student2Token}`);
    expect(otherConv.status).toBe(404);

    // 5. Unenrolled Subject B blocked with 403
    const unenrolledRes = await request(app)
      .post('/api/rag/student-assistant')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        subjectId: String(subjectB._id),
        mode: 'ASK_SYLLABUS',
        query: 'Explain compiler parsing'
      });
    expect(unenrolledRes.status).toBe(403);

    // 6. Active IN_PROGRESS ExamAttempt triggers strict EXAM_SECURITY_RESTRICTED (403)
    const liveExam = await Examination.create({
      title: 'CS401 Live Proctored Exam',
      subjectId: subjectA._id,
      createdBy: studentUser._id,
      startTime: new Date(Date.now() - 600000),
      endTime: new Date(Date.now() + 3600000),
      durationMinutes: 60,
      totalMarks: 20,
      status: 'IN_PROGRESS'
    });
    const liveAttempt = await ExamAttempt.create({
      examId: liveExam._id,
      studentId: studentUser._id,
      status: 'IN_PROGRESS',
      expiresAt: new Date(Date.now() + 3600000)
    });

    const restrictedRes = await request(app)
      .post('/api/rag/student-assistant')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({
        subjectId: String(subjectA._id),
        mode: 'ASK_SYLLABUS',
        query: 'Help me solve an exam question'
      });
    expect(restrictedRes.status).toBe(403);
    expect(restrictedRes.body.error).toBe('EXAM_SECURITY_RESTRICTED');

    // Cleanup active attempt
    await ExamAttempt.findByIdAndDelete(liveAttempt._id);
  });

  it('Dynamic Institutional Question Paper Generator: Admin template CRUD/upload, strict config validation, multi-type hybrid Bank+AI sets, single-question regenerate/replace, confidential answer key, exports, and RBAC isolation', async () => {
    // 1. RBAC: Student & Faculty CANNOT create/upload institutional templates; Student CANNOT list templates
    const studentListTpl = await request(app)
      .get('/api/ai/question-papers/templates')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(studentListTpl.status).toBe(403);

    const facultyCreateTpl = await request(app)
      .post('/api/ai/question-papers/templates')
      .set('Authorization', `Bearer ${facultyToken}`)
      .send({
        code: 'FAC-BLOCK',
        name: 'Unauthorized Template',
        institutionName: 'Test Institute'
      });
    expect(facultyCreateTpl.status).toBe(403);

    // 2. Admin creates an institutional fixed template via JSON API
    const createTplRes = await request(app)
      .post('/api/ai/question-papers/templates')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: 'BIT-SEE-2026',
        name: 'BIT Semester End Official Template',
        institutionName: 'Bangalore Institute of Technology',
        departmentName: 'Department of MCA',
        headerSubtitle: 'Autonomous Examination Cell',
        defaultAcademicYear: '2025-2026',
        defaultInstructions: 'Answer all sections. Attempt ONE option where OR is provided.',
        footerText: 'BIT Official Fixed Template Footer',
        numberingStyle: 'NUMERIC',
        internalChoiceLabel: 'OR',
        showPageNumbers: true,
        supportedQuestionTypes: ['MCQ', 'SHORT_ANSWER', 'NUMERICAL', 'CASE_STUDY', 'CODING'],
        isDefault: true
      });
    expect(createTplRes.status).toBe(201);
    const createdTemplate = createTplRes.body.template;
    expect(createdTemplate.code).toBe('BIT-SEE-2026');

    // 3. Admin uploads a second template file (.json) via multipart upload
    const uploadedTplJson = JSON.stringify({
      code: 'BIT-IA-UPLOAD',
      name: 'BIT Internal Assessment Uploaded Template',
      institutionName: 'Bangalore Institute of Technology',
      departmentName: 'Department of MCA',
      footerText: 'Uploaded IA Footer',
      supportedQuestionTypes: ['MCQ', 'SHORT_ANSWER', 'LONG_ANSWER']
    });
    const uploadTplRes = await request(app)
      .post('/api/ai/question-papers/templates/upload')
      .set('Authorization', `Bearer ${adminToken}`)
      .attach('file', Buffer.from(uploadedTplJson, 'utf8'), 'bit-ia-template.json');
    expect(uploadTplRes.status).toBe(201);
    expect(uploadTplRes.body.template.code).toBe('BIT-IA-UPLOAD');
    expect(uploadTplRes.body.template.sourceFile.originalFilename).toBe('bit-ia-template.json');

    // 4. Faculty lists templates and sees both configured institutional templates
    const facListTpl = await request(app)
      .get('/api/ai/question-papers/templates')
      .set('Authorization', `Bearer ${facultyToken}`);
    expect(facListTpl.status).toBe(200);
    expect(facListTpl.body.templates.length).toBeGreaterThanOrEqual(2);

    // 5. Seed two APPROVED Question Bank items for Subject A to verify hybrid reuse + single-question replacement
    const bankMcq1 = await Question.create({
      subjectId: subjectA._id,
      type: 'MCQ',
      prompt: 'Approved Bank MCQ: Which traversal uses a stack or recursion for graph exploration?',
      options: [
        { label: 'A', text: 'Depth-First Search' },
        { label: 'B', text: 'Breadth-First Search' },
        { label: 'C', text: 'Level-Order Search' },
        { label: 'D', text: 'Priority Queue Search' }
      ],
      correctAnswers: ['A'],
      explanation: 'DFS uses a LIFO stack or call stack.',
      marks: 2,
      difficulty: 'EASY',
      bloomLevel: 'REMEMBER',
      topic: 'Graph Algorithms',
      syllabusReference: 'Graph Algorithms',
      approvalStatus: 'APPROVED',
      createdBy: studentUser._id
    });

    const bankMcq2 = await Question.create({
      subjectId: subjectA._id,
      type: 'MCQ',
      prompt: 'Approved Replacement MCQ: Which MST algorithm sorts all edges by ascending weight first?',
      options: [
        { label: 'A', text: 'Kruskal Algorithm' },
        { label: 'B', text: 'Bellman-Ford' },
        { label: 'C', text: 'Floyd-Warshall' },
        { label: 'D', text: 'Topological Sort' }
      ],
      correctAnswers: ['A'],
      explanation: 'Kruskal sorts edges and merges components with Disjoint Set Union.',
      marks: 2,
      difficulty: 'MEDIUM',
      bloomLevel: 'UNDERSTAND',
      topic: 'Minimum Spanning Tree',
      syllabusReference: 'Graph Algorithms',
      approvalStatus: 'APPROVED',
      createdBy: studentUser._id
    });

    // 6. Strict pre-generation validation: mismatched total marks (20 configured vs 30 entered) rejected BEFORE AI call
    const badValidate = await request(app)
      .post('/api/ai/question-papers/validate-config')
      .set('Authorization', `Bearer ${facultyToken}`)
      .send({
        subjectId: String(subjectA._id),
        templateId: String(createdTemplate._id),
        requireTemplate: true,
        totalMarks: 30,
        paperSetCount: 2,
        selectedModules: ['Graph Algorithms', 'Dynamic Programming'],
        sections: [
          { name: 'Section A', questionType: 'MCQ', count: 2, marksPerQuestion: 2, internalChoices: 0 },
          { name: 'Section B', questionType: 'NUMERICAL', count: 1, marksPerQuestion: 6, internalChoices: 0 },
          { name: 'Section C', questionType: 'CODING', count: 1, marksPerQuestion: 10, internalChoices: 1 }
        ]
      });
    expect(badValidate.status).toBe(400);
    expect(badValidate.body.valid).toBe(false);
    expect(badValidate.body.computedAttemptableMarks).toBe(20);
    expect(badValidate.body.errors.join(' ')).toMatch(/Total marks mismatch/i);

    const badGenerate = await request(app)
      .post('/api/ai/question-papers/generate-set')
      .set('Authorization', `Bearer ${facultyToken}`)
      .send({
        subjectId: String(subjectA._id),
        templateId: String(createdTemplate._id),
        requireTemplate: true,
        totalMarks: 30,
        paperSetCount: 2,
        selectedModules: ['Graph Algorithms', 'Dynamic Programming'],
        sections: [
          { name: 'Section A', questionType: 'MCQ', count: 2, marksPerQuestion: 2, internalChoices: 0 },
          { name: 'Section B', questionType: 'NUMERICAL', count: 1, marksPerQuestion: 6, internalChoices: 0 },
          { name: 'Section C', questionType: 'CODING', count: 1, marksPerQuestion: 10, internalChoices: 1 }
        ]
      });
    expect(badGenerate.status).toBe(400);
    expect(badGenerate.body.error).toBe('CONFIG_VALIDATION_FAILED');

    // 7. Configure deterministic AI provider override for dynamic multi-type set + single-question regeneration
    let dynamicCall = 0;
    setAIProviderOverride(async ({ feature, prompt }) => {
      if (feature === 'EMBEDDING') return [[0.8, 0.4, 0.1]];
      if (feature === 'QUESTION_PAPER_SINGLE_QUESTION_REGEN') {
        return {
          question: {
            sectionName: 'Section B',
            type: 'NUMERICAL',
            prompt: 'Regenerated Numerical Problem: Compute the shortest path distances from node S using Bellman-Ford.',
            solutionSteps: ['Initialize dist[S]=0', 'Relax all edges V-1 times', 'Verify no negative cycle'],
            finalAnswer: 'dist = [0, 2, 5, 7]',
            keyEvaluationPoints: ['Correct initialization', 'All V-1 relaxation passes shown'],
            modelAnswer: 'Apply V-1 iterations of edge relaxation.',
            rubric: '3 marks iterations, 3 marks final distances.',
            marks: 6,
            difficulty: 'MEDIUM',
            bloomLevel: 'APPLY',
            module: 'Graph Algorithms',
            topic: 'Bellman-Ford',
            syllabusReference: 'Graph Algorithms'
          }
        };
      }
      if (String(feature).startsWith('QUESTION_PAPER_')) {
        dynamicCall += 1;
        const setTag = String(feature).slice(-1);
        const needMcq = /"Section A"/.test(prompt);
        const questions = [];
        if (needMcq) {
          questions.push({
            sectionName: 'Section A',
            type: 'MCQ',
            prompt: `AI Set ${setTag}-${dynamicCall}: What is the time complexity of merging two sorted halves in Merge Sort?`,
            options: [
              { label: 'A', text: 'O(n)' },
              { label: 'B', text: 'O(log n)' },
              { label: 'C', text: 'O(n^2)' },
              { label: 'D', text: 'O(1)' }
            ],
            correctAnswers: ['A'],
            explanation: 'Linear scan merges two sorted subarrays in O(n) time.',
            marks: 2,
            difficulty: 'EASY',
            bloomLevel: 'REMEMBER',
            module: 'Graph Algorithms',
            topic: 'Asymptotics',
            syllabusReference: 'Graph Algorithms'
          });
        }
        questions.push(
          {
            sectionName: 'Section B',
            type: 'NUMERICAL',
            prompt: `AI Set ${setTag}-${dynamicCall}: Solve the 0/1 Knapsack instance with capacity 7 and items [(w=3,v=4),(w=4,v=5),(w=5,v=7)].`,
            solutionSteps: ['Construct 4x8 DP table', 'Evaluate optimal inclusion/exclusion', 'Read dp[3][7]'],
            finalAnswer: 'Maximum value = 9 (items 1 and 2)',
            keyEvaluationPoints: ['Recurrence formula', 'Filled DP table', 'Optimal subset'],
            subquestions: [
              { label: 'a', prompt: 'State the recurrence.', marks: 2, modelAnswer: 'dp[i][w]=max(dp[i-1][w], v_i+dp[i-1][w-w_i])' },
              { label: 'b', prompt: 'Compute the final optimal value.', marks: 4, modelAnswer: '9' }
            ],
            marks: 6,
            difficulty: 'MEDIUM',
            bloomLevel: 'APPLY',
            module: 'Dynamic Programming',
            topic: '0/1 Knapsack',
            syllabusReference: 'Dynamic Programming'
          },
          {
            sectionName: 'Section C',
            type: 'CODING',
            prompt: `AI Set ${setTag}-${dynamicCall} Option A: Write a function to detect a cycle in a directed graph using DFS coloring.`,
            expectedLogic: 'Track UNVISITED, VISITING, VISITED states; back-edge to VISITING indicates cycle.',
            testCases: [{ input: '0->1->2->0', output: 'true' }],
            keyEvaluationPoints: ['3-color tracking', 'O(V+E) time complexity'],
            marks: 10,
            difficulty: 'HARD',
            bloomLevel: 'CREATE',
            module: 'Graph Algorithms',
            topic: 'Cycle Detection',
            syllabusReference: 'Graph Algorithms'
          },
          {
            sectionName: 'Section C',
            type: 'CODING',
            prompt: `AI Set ${setTag}-${dynamicCall} Option B: Implement bottom-up Longest Common Subsequence returning both length and string.`,
            expectedLogic: 'Build (m+1)x(n+1) DP table and backtrack from (m,n) to reconstruct LCS.',
            testCases: [{ input: 'AGGTAB, GXTXAYB', output: '4, GTAB' }],
            keyEvaluationPoints: ['DP table transition', 'Backtracking path'],
            marks: 10,
            difficulty: 'HARD',
            bloomLevel: 'ANALYZE',
            module: 'Dynamic Programming',
            topic: 'LCS',
            syllabusReference: 'Dynamic Programming'
          }
        );
        return { questions };
      }
      return {};
    });

    // 8. Generate 2 dynamic sets using selected institutional template + hybrid Question Bank reuse
    const genRes = await request(app)
      .post('/api/ai/question-papers/generate-set')
      .set('Authorization', `Bearer ${facultyToken}`)
      .send({
        subjectId: String(subjectA._id),
        templateId: String(createdTemplate._id),
        requireTemplate: true,
        title: 'CS401 BIT Semester End Examination',
        examType: 'SEE',
        academicYear: '2025-2026',
        examDate: '2026-05-20',
        durationMinutes: 180,
        totalMarks: 20,
        paperSetCount: 2,
        useQuestionBank: true,
        allowOutsideSyllabus: false,
        selectedModules: ['Graph Algorithms', 'Dynamic Programming'],
        sections: [
          { name: 'Section A', questionType: 'MCQ', count: 2, marksPerQuestion: 2, internalChoices: 0, difficulty: 'EASY', bloomLevel: 'REMEMBER' },
          { name: 'Section B', questionType: 'NUMERICAL', count: 1, marksPerQuestion: 6, internalChoices: 0, subquestionsCount: 2, difficulty: 'MEDIUM', bloomLevel: 'APPLY' },
          { name: 'Section C', questionType: 'CODING', count: 1, marksPerQuestion: 10, internalChoices: 1, difficulty: 'HARD', bloomLevel: 'CREATE' }
        ]
      });

    expect(genRes.status).toBe(201);
    expect(genRes.body.papers).toHaveLength(2);
    const setA = genRes.body.papers[0];
    expect(setA.variantCode).toBe('A');
    expect(setA.totalMarks).toBe(20);
    expect(setA.templateSnapshot.institutionName).toBe('Bangalore Institute of Technology');
    expect(setA.templateSnapshot.numberingStyle).toBe('NUMERIC');
    expect(setA.validationReport.marksMatch).toBe(true);
    expect(setA.validationReport.internalChoiceValid).toBe(true);
    expect(setA.validationReport.bankReusedCount).toBeGreaterThanOrEqual(1);
    expect(setA.validationReport.aiGeneratedCount).toBeGreaterThanOrEqual(1);

    // 9. Regenerate a single Numerical question with AI
    const numQ = setA.questions.find((q) => q.type === 'NUMERICAL');
    expect(numQ).toBeTruthy();
    const regenQRes = await request(app)
      .post(`/api/ai/question-papers/${setA._id}/questions/${numQ._id}/regenerate`)
      .set('Authorization', `Bearer ${facultyToken}`)
      .send({ instructions: 'Focus on Bellman-Ford numerical trace' });
    expect(regenQRes.status).toBe(200);
    const updatedNumQ = regenQRes.body.paper.questions.find((q) => String(q._id) === String(numQ._id));
    expect(updatedNumQ.prompt).toContain('Bellman-Ford');
    expect(updatedNumQ.finalAnswer).toBe('dist = [0, 2, 5, 7]');

    // 10. Replace an MCQ with an approved Question Bank item
    const firstMcq = regenQRes.body.paper.questions.find((q) => q.type === 'MCQ');
    const replaceRes = await request(app)
      .post(`/api/ai/question-papers/${setA._id}/questions/${firstMcq._id}/replace-from-bank`)
      .set('Authorization', `Bearer ${facultyToken}`)
      .send({ bankQuestionId: String(bankMcq2._id) });
    expect(replaceRes.status).toBe(200);
    const replacedQ = replaceRes.body.paper.questions.find((q) => String(q._id) === String(firstMcq._id));
    expect(replacedQ.prompt).toContain('Approved Replacement MCQ');
    expect(replacedQ.sourceType).toBe('QUESTION_BANK');

    // 11. Fetch Separate Confidential Answer Key (Faculty allowed, Student strictly 403)
    const facKeyRes = await request(app)
      .get(`/api/ai/question-papers/${setA._id}/answer-key`)
      .set('Authorization', `Bearer ${facultyToken}`);
    expect(facKeyRes.status).toBe(200);
    expect(facKeyRes.body.answerKey.confidentialityNotice).toMatch(/CONFIDENTIAL/i);
    expect(facKeyRes.body.answerKey.entries.length).toBe(setA.questions.length);

    const stuKeyRes = await request(app)
      .get(`/api/ai/question-papers/${setA._id}/answer-key`)
      .set('Authorization', `Bearer ${studentToken}`);
    expect(stuKeyRes.status).toBe(403);

    const stuPdfRes = await request(app)
      .get(`/api/ai/question-papers/${setA._id}/export/pdf`)
      .set('Authorization', `Bearer ${studentToken}`);
    expect(stuPdfRes.status).toBe(403);

    const stuPaperRes = await request(app)
      .get(`/api/ai/question-papers/${setA._id}`)
      .set('Authorization', `Bearer ${studentToken}`);
    expect(stuPaperRes.status).toBe(403);

    // 12. Approve Set A and export Question Paper PDF, Answer-Key-Only PDF, and DOCX
    const approveRes = await request(app)
      .post(`/api/ai/question-papers/${setA._id}/approve`)
      .set('Authorization', `Bearer ${facultyToken}`)
      .send({ saveToQuestionBank: false, createExamDraft: false });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.paper.status).toBe('APPROVED');

    const keyOnlyPdfRes = await request(app)
      .get(`/api/ai/question-papers/${setA._id}/export/pdf?answerKeyOnly=true`)
      .set('Authorization', `Bearer ${facultyToken}`);
    expect(keyOnlyPdfRes.status).toBe(200);
    expect(keyOnlyPdfRes.body.subarray(0, 5).toString('utf8')).toBe('%PDF-');

    const docxExport = await request(app)
      .get(`/api/ai/question-papers/${setA._id}/export/docx?includeAnswerKey=true`)
      .set('Authorization', `Bearer ${facultyToken}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(docxExport.status).toBe(200);
    const zip = await JSZip.loadAsync(docxExport.body);
    const xml = await zip.file('word/document.xml').async('string');
    expect(xml).toContain('Bangalore Institute of Technology');
    expect(xml).toContain('Department of MCA');
    expect(xml).toContain('BIT Official Fixed Template Footer');

    // Verify cleanup reference so bankMcq1 is used
    expect(bankMcq1._id).toBeTruthy();
  });
});

