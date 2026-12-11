import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { connectDatabase, disconnectDatabase } from '../../server/src/config/db.js';
import { createApp } from '../../server/src/app.js';
import { seedDevelopmentData } from '../../server/src/utils/seedData.js';
import { setAIProviderOverride } from '../../server/src/modules/ai/services/geminiClient.js';
import Viva from '../../server/src/models/Viva.js';
import AcademicResource from '../../server/src/models/AcademicResource.js';
import ResourceChunk from '../../server/src/models/ResourceChunk.js';

let mongod;
let app;
let seeded;
let faculty;
let student1;
let student2;
let subjectId;
let student1Id;
let student2Id;

async function loginAs(email, password) {
  const res = await request(app).post('/api/auth/login').send({ email, password });
  expect(res.status).toBe(200);
  return { token: res.body.accessToken, user: res.body.user };
}

async function createOralViva(overrides = {}) {
  const res = await request(app)
    .post('/api/ai/viva')
    .set('Authorization', `Bearer ${faculty.token}`)
    .send({
      subjectId,
      studentId: student1Id,
      title: 'CS301 Adaptive Oral Viva',
      courseName: 'B.Tech CSE',
      topics: ['Graphs', 'Dynamic Programming', 'Greedy Algorithms'],
      questionTypes: ['CONCEPTUAL', 'APPLICATION', 'PROBLEM_SOLVING'],
      bloomLevels: ['REMEMBER', 'UNDERSTAND', 'APPLY', 'ANALYZE', 'EVALUATE', 'CREATE'],
      difficulty: 'MEDIUM',
      maxQuestions: 3,
      maxTotalScore: 30,
      durationMinutes: 15,
      allowTranscriptEdit: true,
      singleActiveSession: true,
      ...overrides
    });
  expect(res.status).toBe(201);
  return res.body.viva || res.body.vivas?.[0];
}

describe('AI Viva Examiner — Speech Recognition, Question Generation & Bloom Evaluation Integration Suite', () => {
  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    await connectDatabase({ allowEmbedded: false, uriOverride: mongod.getUri() });
    seeded = await seedDevelopmentData();
    app = createApp();

    faculty = await loginAs('faculty@nsafee.edu', 'Faculty@1234');
    student1 = await loginAs('student@nsafee.edu', 'Student@1234');
    student2 = await loginAs('sofia.student@nsafee.edu', 'Student@1234');
    subjectId = String(seeded.cs301._id);
    student1Id = String(student1.user.id || student1.user._id);
    student2Id = String(student2.user.id || student2.user._id);
  });

  beforeEach(async () => {
    setAIProviderOverride(null);
    await Viva.deleteMany({});
  });

  afterAll(async () => {
    setAIProviderOverride(null);
    await disconnectDatabase();
    if (mongod) await mongod.stop();
  });

  // =========================================================================
  // 1. SPEECH RECOGNITION (STT) & EXAMINER TTS PIPELINE
  // =========================================================================
  it('validates speech recognition MIME filtering, audio size guards, session state, RBAC, and examiner TTS', async () => {
    const viva = await createOralViva({ title: 'Speech Pipeline Viva', maxQuestions: 2, maxTotalScore: 20 });

    const seenMimeTypes = [];
    setAIProviderOverride(async ({ feature, mimeType, text }) => {
      if (feature === 'VIVA_QUESTION') {
        return {
          examinerGreeting: 'Hello, let us begin your oral viva.',
          question: 'Explain why Dijkstra fails with negative edge weights.',
          topic: 'Graphs',
          questionType: 'CONCEPTUAL',
          bloomLevel: 'UNDERSTAND',
          expectedKeyPoints: ['Greedy settled vertex assumption'],
          focusRubric: 'Conceptual accuracy',
          modelAnswer: 'Negative edges invalidate already finalized minimum distances.',
          citedChunkIndices: []
        };
      }
      if (feature === 'VIVA_TRANSCRIPTION') {
        seenMimeTypes.push(mimeType);
        return {
          transcript: `Transcribed (${mimeType}): Dijkstra assumes non-negative edge weights.`
        };
      }
      if (feature === 'VIVA_TTS') {
        return {
          audioBase64: Buffer.from(`RIFFwav:${text.slice(0, 16)}`).toString('base64'),
          mimeType: 'audio/wav',
          model: 'gemini-3.8-flash-lite-tts'
        };
      }
      return {};
    });

    const validAudio = Buffer.alloc(1024, 5);

    // Rejects transcription before viva is started (status === SCHEDULED)
    const preStartStt = await request(app)
      .post(`/api/ai/viva/${viva._id}/transcribe`)
      .set('Authorization', `Bearer ${student1.token}`)
      .attach('audio', validAudio, { filename: 'pre.webm', contentType: 'audio/webm' });
    expect(preStartStt.status).toBe(400);
    expect(preStartStt.body.error).toBe('VIVA_NOT_IN_PROGRESS');

    // Start viva
    const startRes = await request(app)
      .post(`/api/ai/viva/${viva._id}/start`)
      .set('Authorization', `Bearer ${student1.token}`);
    expect(startRes.status).toBe(200);

    // Rejects unsupported MIME type (e.g., application/pdf)
    const badMime = await request(app)
      .post(`/api/ai/viva/${viva._id}/transcribe`)
      .set('Authorization', `Bearer ${student1.token}`)
      .attach('audio', validAudio, { filename: 'notes.pdf', contentType: 'application/pdf' });
    expect(badMime.status).toBe(400);
    expect(badMime.body.error).toBe('UNSUPPORTED_AUDIO_TYPE');

    // Rejects too-short / empty audio (< 100 bytes)
    const tinyAudio = await request(app)
      .post(`/api/ai/viva/${viva._id}/transcribe`)
      .set('Authorization', `Bearer ${student1.token}`)
      .attach('audio', Buffer.alloc(32, 1), { filename: 'tiny.webm', contentType: 'audio/webm' });
    expect(tinyAudio.status).toBe(400);
    expect(tinyAudio.body.error).toBe('EMPTY_AUDIO');

    // Blocks another student and faculty from transcribing student1's viva
    const otherStudentStt = await request(app)
      .post(`/api/ai/viva/${viva._id}/transcribe`)
      .set('Authorization', `Bearer ${student2.token}`)
      .attach('audio', validAudio, { filename: 'spoof.webm', contentType: 'audio/webm' });
    expect(otherStudentStt.status).toBe(403);

    const facultyStt = await request(app)
      .post(`/api/ai/viva/${viva._id}/transcribe`)
      .set('Authorization', `Bearer ${faculty.token}`)
      .attach('audio', validAudio, { filename: 'fac.webm', contentType: 'audio/webm' });
    expect(facultyStt.status).toBe(403);

    // Succeeds for WebM (normalized from video/webm), WAV, and MP3
    const webmRes = await request(app)
      .post(`/api/ai/viva/${viva._id}/transcribe`)
      .set('Authorization', `Bearer ${student1.token}`)
      .attach('audio', validAudio, { filename: 'ans.webm', contentType: 'video/webm' });
    expect(webmRes.status).toBe(200);
    expect(webmRes.body.transcript).toContain('audio/webm');

    const wavRes = await request(app)
      .post(`/api/ai/viva/${viva._id}/transcribe`)
      .set('Authorization', `Bearer ${student1.token}`)
      .attach('audio', validAudio, { filename: 'ans.wav', contentType: 'audio/wav' });
    expect(wavRes.status).toBe(200);
    expect(wavRes.body.transcript).toContain('audio/wav');

    const mp3Res = await request(app)
      .post(`/api/ai/viva/${viva._id}/transcribe`)
      .set('Authorization', `Bearer ${student1.token}`)
      .attach('audio', validAudio, { filename: 'ans.mp3', contentType: 'audio/mpeg' });
    expect(mp3Res.status).toBe(200);
    expect(mp3Res.body.transcript).toContain('audio/mpeg');
    expect(seenMimeTypes).toEqual(['audio/webm', 'audio/wav', 'audio/mpeg']);

    // TTS validation & RBAC
    const emptyTts = await request(app)
      .post(`/api/ai/viva/${viva._id}/tts`)
      .set('Authorization', `Bearer ${student1.token}`)
      .send({ text: '   ' });
    expect(emptyTts.status).toBe(400);

    const forbiddenTts = await request(app)
      .post(`/api/ai/viva/${viva._id}/tts`)
      .set('Authorization', `Bearer ${student2.token}`)
      .send({ text: 'Hello' });
    expect(forbiddenTts.status).toBe(403);

    const validTts = await request(app)
      .post(`/api/ai/viva/${viva._id}/tts`)
      .set('Authorization', `Bearer ${student1.token}`)
      .send({ text: startRes.body.viva.turns[0].question, voiceName: 'Kore' });
    expect(validTts.status).toBe(200);
    expect(validTts.body.audioBase64).toBeTruthy();
    expect(validTts.body.mimeType).toBe('audio/wav');
  });

  // =========================================================================
  // 2. QUESTION GENERATION: RAG, DEDUPLICATION RETRY, SESSION LOCK & RECOVERY
  // =========================================================================
  it('enforces RAG grounding, single-active-session lock, idempotent recovery, duplicate regeneration, and lock release on AI error', async () => {
    // Seed an AcademicResource + ResourceChunk so RAG retrieval grounds the viva with citations
    const resource = await AcademicResource.create({
      subjectId,
      uploadedBy: faculty.user.id || faculty.user._id,
      title: 'CS301 Graph Algorithms Lecture Notes',
      documentType: 'LECTURE_NOTES',
      accessScope: 'SUBJECT',
      originalFilename: 'cs301-graphs.pdf',
      mimeType: 'application/pdf',
      storagePath: 'memory/cs301-graphs.pdf',
      sizeBytes: 2048,
      chunkCount: 1,
      status: 'READY'
    });
    await ResourceChunk.create({
      resourceId: resource._id,
      documentId: resource._id,
      subjectId,
      documentTitle: resource.title,
      originalFilename: resource.originalFilename,
      accessScope: 'SUBJECT',
      chunkIndex: 0,
      pageNumber: 4,
      sectionTitle: 'Shortest Paths',
      text:
        'Dijkstra shortest path algorithm maintains a min-priority queue of vertices and relaxes outgoing edges in O((V+E) log V) time, requiring non-negative edge weights. Bellman-Ford handles negative edge weights in O(VE) time.',
      embedding: [0.6, 0.8, 0.1, 0.2]
    });

    const vivaA = await createOralViva({ title: 'Primary RAG Viva', maxQuestions: 3, maxTotalScore: 30 });
    const vivaB = await createOralViva({ title: 'Secondary Blocked Viva', maxQuestions: 2, maxTotalScore: 20 });

    let questionCallCount = 0;
    let evalCallCount = 0;
    const q1Text = 'How does Dijkstra shortest path algorithm relax edges using a min-priority queue?';

    setAIProviderOverride(async ({ feature, metadata }) => {
      if (feature === 'EMBEDDING') {
        return [[0.6, 0.8, 0.1, 0.2]];
      }
      if (feature === 'VIVA_QUESTION') {
        questionCallCount += 1;
        if (metadata?.dedupeRetry) {
          return {
            question: 'How does Bellman-Ford detect negative weight cycles after V minus 1 edge relaxation passes?',
            topic: 'Graphs',
            questionType: 'APPLICATION',
            bloomLevel: 'ANALYZE',
            expectedKeyPoints: ['V-1 iterations', 'Extra pass detecting further relaxation'],
            focusRubric: 'Cycle detection accuracy',
            modelAnswer: 'If any edge can still be relaxed on the V-th pass, a negative cycle exists.',
            citedChunkIndices: [0]
          };
        }
        return {
          examinerGreeting: 'Welcome! Today we focus on Graph Algorithms.',
          question: q1Text,
          topic: 'Graphs',
          questionType: 'CONCEPTUAL',
          bloomLevel: 'UNDERSTAND',
          expectedKeyPoints: ['Min-priority queue', 'Edge relaxation', 'Non-negative weights'],
          focusRubric: 'Verify core mechanics',
          modelAnswer: 'Dijkstra extracts the minimum-distance vertex and relaxes outgoing edges.',
          citedChunkIndices: [0]
        };
      }
      if (feature === 'VIVA_EVALUATION') {
        evalCallCount += 1;
        // First evaluation attempt simulates malformed JSON -> must release atomic turn lock cleanly!
        if (evalCallCount === 1) {
          return '{ malformed-json-payload';
        }
        // Second evaluation succeeds, BUT proposes a DUPLICATE followUpQuestion matching Q1 -> triggers dedupeRetry!
        return {
          suggestedScore: 8.5,
          feedback: 'Accurate explanation of min-priority queue edge relaxation.',
          evaluationBreakdown: {
            technicalCorrectness: 88,
            conceptualUnderstanding: 86,
            completeness: 84,
            relevance: 90,
            problemSolving: 82,
            clarity: 85,
            technicalTerminology: 88
          },
          strengths: ['Explained edge relaxation clearly'],
          weaknesses: [],
          missingConcepts: [],
          incorrectExplanations: [],
          suggestions: ['State exact binary-heap complexity O((V+E) log V)'],
          modelAnswer: 'Dijkstra uses a min-priority queue for greedy edge relaxation.',
          followUpQuestion: 'Explain how Dijkstra shortest path algorithm relaxes edges using a min-priority queue?', // DUPLICATE!
          nextTopic: 'Graphs',
          nextQuestionType: 'APPLICATION',
          nextBloomLevel: 'ANALYZE',
          citedChunkIndices: [0]
        };
      }
      return {};
    });

    // 1. Start vivaA -> RAG grounded with citations, hides expectedKeyPoints & modelAnswer
    const startA = await request(app)
      .post(`/api/ai/viva/${vivaA._id}/start`)
      .set('Authorization', `Bearer ${student1.token}`);
    expect(startA.status).toBe(200);
    expect(startA.body.viva.ragGrounded).toBe(true);
    expect(startA.body.viva.turns[0].citations.length).toBeGreaterThanOrEqual(1);
    expect(startA.body.viva.turns[0].expectedKeyPoints).toEqual([]);
    expect(startA.body.viva.turns[0].modelAnswer).toBe('');
    expect(questionCallCount).toBe(1);

    // 2. Idempotent session recovery: calling /start again returns existing turn without re-calling AI
    const resumeA = await request(app)
      .post(`/api/ai/viva/${vivaA._id}/start`)
      .set('Authorization', `Bearer ${student1.token}`);
    expect(resumeA.status).toBe(200);
    expect(resumeA.body.viva.turns).toHaveLength(1);
    expect(questionCallCount).toBe(1);

    // 3. Single active session lock blocks starting vivaB while vivaA is IN_PROGRESS
    const blockedB = await request(app)
      .post(`/api/ai/viva/${vivaB._id}/start`)
      .set('Authorization', `Bearer ${student1.token}`);
    expect(blockedB.status).toBe(409);
    expect(blockedB.body.error).toBe('ACTIVE_SESSION_EXISTS');

    // 4. First answer triggers malformed JSON (502 AI_MALFORMED_RESPONSE) and MUST release processingTurnNumber lock
    const badEvalRes = await request(app)
      .post(`/api/ai/viva/${vivaA._id}/answer`)
      .set('Authorization', `Bearer ${student1.token}`)
      .send({ answer: 'Dijkstra uses a min-heap priority queue to pop the closest vertex and relax neighbors.' });
    expect(badEvalRes.status).toBe(502);

    const unlockedDoc = await Viva.findById(vivaA._id).lean();
    expect(unlockedDoc.processingTurnNumber).toBeNull();

    // 5. Retry succeeds AND duplicate follow-up triggers automatic dedupeRetry regeneration!
    const retryRes = await request(app)
      .post(`/api/ai/viva/${vivaA._id}/answer`)
      .set('Authorization', `Bearer ${student1.token}`)
      .send({ answer: 'Dijkstra uses a min-heap priority queue to pop the closest vertex and relax neighbors.' });
    expect(retryRes.status).toBe(200);
    expect(questionCallCount).toBe(2); // 1 opening + 1 dedupeRetry regeneration
    expect(retryRes.body.viva.turns).toHaveLength(2);
    expect(retryRes.body.viva.turns[1].question).toContain('Bellman-Ford');
    expect(retryRes.body.viva.turns[1].question).not.toBe(q1Text);

    await ResourceChunk.deleteMany({ resourceId: resource._id });
    await AcademicResource.deleteOne({ _id: resource._id });
  });

  // =========================================================================
  // 3. FULL BLOOM'S TAXONOMY ADAPTIVE LADDER, CONCURRENCY LOCK, ANTI-VERBOSITY & FACULTY OVERRIDES
  // =========================================================================
  it("executes full 4-turn Bloom's Taxonomy adaptive progression (UP -> DOWN -> ELABORATE -> COMPLETE), concurrent lock, timer expiry, overrides & analytics", async () => {
    const createRes = await request(app)
      .post('/api/ai/viva')
      .set('Authorization', `Bearer ${faculty.token}`)
      .send({
        subjectId,
        studentIds: [student1Id, student2Id],
        title: 'CS301 Bloom Adaptive Evaluation Viva',
        courseName: 'B.Tech CSE',
        topics: ['Graphs', 'Dynamic Programming', 'Greedy Algorithms', 'NP-Completeness'],
        questionTypes: ['CONCEPTUAL', 'APPLICATION', 'PROBLEM_SOLVING'],
        bloomLevels: ['REMEMBER', 'UNDERSTAND', 'APPLY', 'ANALYZE', 'EVALUATE', 'CREATE'],
        difficulty: 'MEDIUM',
        maxQuestions: 4,
        maxTotalScore: 40,
        durationMinutes: 20,
        singleActiveSession: true
      });
    expect(createRes.status).toBe(201);
    expect(createRes.body.count).toBe(2);

    const viva1 = createRes.body.vivas.find((v) => String(v.studentId?._id || v.studentId) === student1Id);
    const viva2 = createRes.body.vivas.find((v) => String(v.studentId?._id || v.studentId) === student2Id);

    let turnEvalStep = 0;
    setAIProviderOverride(async ({ feature }) => {
      if (feature === 'VIVA_QUESTION') {
        return {
          examinerGreeting: 'Welcome to your 4-question adaptive oral viva.',
          question: 'Explain the greedy choice property in Kruskal minimum spanning tree algorithm.',
          topic: 'Greedy Algorithms',
          questionType: 'CONCEPTUAL',
          bloomLevel: 'UNDERSTAND',
          expectedKeyPoints: ['Sort edges ascending', 'Union-Find cycle check'],
          focusRubric: 'Verify cut property understanding',
          modelAnswer: 'Kruskal sorts edges by weight and adds safe edges without forming cycles using DSU.',
          citedChunkIndices: []
        };
      }
      if (feature === 'VIVA_EVALUATION') {
        turnEvalStep += 1;
        // Turn 1: Strong (9.2/10) -> steps UP MEDIUM -> HARD & Bloom steps up
        if (turnEvalStep === 1) {
          // Slight async delay to test concurrent double-submission lock cleanly
          await new Promise((r) => setTimeout(r, 40));
          return {
            suggestedScore: 9.2,
            feedback: 'Excellent rigor explaining the cut property and Disjoint Set Union path compression.',
            evaluationBreakdown: {
              technicalCorrectness: 94,
              conceptualUnderstanding: 92,
              completeness: 90,
              relevance: 95,
              problemSolving: 90,
              clarity: 92,
              technicalTerminology: 94
            },
            strengths: ['Connected cut property to DSU cycle detection'],
            weaknesses: [],
            missingConcepts: [],
            incorrectExplanations: [],
            suggestions: [],
            modelAnswer: 'Kruskal applies the cut property with Union-Find in O(E log E).',
            followUpQuestion: 'Design a proof by contradiction showing why optimal substructure holds for 0/1 Knapsack DP.',
            nextTopic: 'Dynamic Programming',
            nextQuestionType: 'PROBLEM_SOLVING',
            nextBloomLevel: 'EVALUATE',
            citedChunkIndices: []
          };
        }
        // Turn 2: Weak (2.5/10) -> SIMPLIFY from HARD -> MEDIUM & drop to foundational Bloom
        if (turnEvalStep === 2) {
          return {
            suggestedScore: 2.5,
            feedback: 'Answer confused greedy fractional selection with 0/1 subproblem optimality.',
            evaluationBreakdown: {
              technicalCorrectness: 25,
              conceptualUnderstanding: 25,
              completeness: 20,
              relevance: 40,
              problemSolving: 20,
              clarity: 45,
              technicalTerminology: 30
            },
            strengths: [],
            weaknesses: ['Confused fractional knapsack with 0/1 knapsack'],
            missingConcepts: ['Cut-and-paste contradiction argument'],
            incorrectExplanations: ['Claimed sorting by value/weight ratio solves 0/1 knapsack'],
            suggestions: ['Review DP state transition dp[i][w]'],
            modelAnswer: '0/1 Knapsack cannot be solved greedily; optimal solution to capacity W must contain optimal sub-solutions.',
            followUpQuestion: 'What is the fundamental difference between memoization and tabulation in dynamic programming?',
            nextTopic: 'Dynamic Programming',
            nextQuestionType: 'CONCEPTUAL',
            nextBloomLevel: 'UNDERSTAND',
            citedChunkIndices: []
          };
        }
        // Turn 3: Brief partial answer (6.2/10, < 18 words + missing concepts) -> ELABORATE at MEDIUM
        if (turnEvalStep === 3) {
          return {
            suggestedScore: 6.2,
            feedback: 'Correct high-level distinction, but needs concrete space/stack trade-offs.',
            evaluationBreakdown: {
              technicalCorrectness: 65,
              conceptualUnderstanding: 64,
              completeness: 55,
              relevance: 70,
              problemSolving: 58,
              clarity: 68,
              technicalTerminology: 62
            },
            strengths: ['Correctly identified top-down vs bottom-up direction'],
            weaknesses: ['Too brief on recursion stack overhead'],
            missingConcepts: ['Space optimization via rolling array'],
            incorrectExplanations: [],
            suggestions: ['Give an example of reducing 2D table to 1D'],
            modelAnswer: 'Memoization is top-down with recursion cache; tabulation is bottom-up iterative with easier space optimization.',
            followUpQuestion: 'Can you elaborate with a concrete example of how tabulation reduces memory from O(nW) to O(W)?',
            nextTopic: 'Dynamic Programming',
            nextQuestionType: 'FOLLOW_UP',
            nextBloomLevel: 'APPLY',
            citedChunkIndices: []
          };
        }
        // Turn 4 (Final): Verbosity-inflated raw AI score (9.5/10) despite poor technical criteria (35s)
        // -> Server anti-verbosity reconciliation MUST pull score down!
        return {
          suggestedScore: 9.5,
          feedback: 'Response was wordy but technically imprecise about state overwrite order.',
          evaluationBreakdown: {
            technicalCorrectness: 35,
            conceptualUnderstanding: 35,
            completeness: 40,
            relevance: 45,
            problemSolving: 30,
            clarity: 75,
            technicalTerminology: 40
          },
          strengths: ['Clear speaking tone'],
          weaknesses: ['Missed reverse capacity iteration order'],
          missingConcepts: ['Reverse loop for 0/1 Knapsack 1D array'],
          incorrectExplanations: ['Iterated capacity forward causing item reuse'],
          suggestions: ['Practice tracing 1D DP state transitions'],
          modelAnswer: 'Iterate capacity w from W down to weight[i] so each item is used at most once.',
          overallSummary: 'Solid greedy foundations; needs targeted reinforcement on 0/1 DP proofs and 1D space optimization.',
          examinerClosing: 'Well done completing all 4 adaptive questions. Review the feedback report carefully.',
          citedChunkIndices: []
        };
      }
      return {};
    });

    // Start Viva 1
    const start1 = await request(app)
      .post(`/api/ai/viva/${viva1._id}/start`)
      .set('Authorization', `Bearer ${student1.token}`);
    expect(start1.status).toBe(200);
    expect(start1.body.viva.turns[0].bloomLevel).toBe('UNDERSTAND');
    expect(start1.body.viva.turns[0].difficulty).toBe('MEDIUM');

    // Rejects answer shorter than 3 chars
    const shortAns = await request(app)
      .post(`/api/ai/viva/${viva1._id}/answer`)
      .set('Authorization', `Bearer ${student1.token}`)
      .send({ answer: 'ok' });
    expect(shortAns.status).toBe(400);

    // Concurrent double-submission on Turn 1 -> one succeeds (200), one blocked by atomic turn lock (409 DUPLICATE_SUBMISSION)
    const [r1a, r1b] = await Promise.all([
      request(app)
        .post(`/api/ai/viva/${viva1._id}/answer`)
        .set('Authorization', `Bearer ${student1.token}`)
        .send({
          answer: 'Kruskal sorts all edges by weight and applies the cut property using Disjoint Set Union with path compression to avoid cycles.'
        }),
      request(app)
        .post(`/api/ai/viva/${viva1._id}/answer`)
        .set('Authorization', `Bearer ${student1.token}`)
        .send({
          answer: 'Duplicate click submission attempt.'
        })
    ]);
    const statuses = [r1a.status, r1b.status].sort();
    expect(statuses).toEqual([200, 409]);
    const turn1Success = r1a.status === 200 ? r1a : r1b;
    const turn1Blocked = r1a.status === 409 ? r1a : r1b;
    expect(turn1Blocked.body.error).toBe('DUPLICATE_SUBMISSION');
    expect(turn1Success.body.viva.currentDifficulty).toBe('HARD');
    expect(turn1Success.body.viva.turns[1].adaptiveAction).toBe('INCREASE_DIFFICULTY');
    expect(turn1Success.body.viva.turns[1].bloomLevel).toBe('EVALUATE');

    // Turn 2: Weak answer -> SIMPLIFY from HARD back to MEDIUM
    const turn2Res = await request(app)
      .post(`/api/ai/viva/${viva1._id}/answer`)
      .set('Authorization', `Bearer ${student1.token}`)
      .send({ answer: 'Sort items by value divided by weight ratio and pick greedily until bag is full.' });
    expect(turn2Res.status).toBe(200);
    expect(turn2Res.body.viva.currentDifficulty).toBe('MEDIUM');
    expect(turn2Res.body.viva.turns[2].adaptiveAction).toBe('SIMPLIFY');
    expect(turn2Res.body.viva.turns[2].bloomLevel).toBe('UNDERSTAND');

    // Turn 3: Brief partial answer (<18 words + missingConcepts) -> ELABORATE holding MEDIUM
    const turn3Res = await request(app)
      .post(`/api/ai/viva/${viva1._id}/answer`)
      .set('Authorization', `Bearer ${student1.token}`)
      .send({ answer: 'Memoization is top-down recursion with cache while tabulation is bottom-up loops.' });
    expect(turn3Res.status).toBe(200);
    expect(turn3Res.body.viva.currentDifficulty).toBe('MEDIUM');
    expect(turn3Res.body.viva.turns[3].adaptiveAction).toBe('ELABORATE');
    expect(turn3Res.body.viva.turns[3].questionType).toBe('FOLLOW_UP');

    // Turn 4 (Final): Anti-verbosity reconciliation pulls 9.5 raw score down cleanly and completes viva
    const turn4Res = await request(app)
      .post(`/api/ai/viva/${viva1._id}/answer`)
      .set('Authorization', `Bearer ${student1.token}`)
      .send({
        answer:
          'Basically in order to optimize the space we just use a single 1D array and loop forward from zero to W updating values.'
      });
    expect(turn4Res.status).toBe(200);
    expect(turn4Res.body.viva.status).toBe('COMPLETED');
    expect(turn4Res.body.viva.turns[3].aiSuggestedScore).toBeLessThan(7);
    expect(turn4Res.body.viva.evaluationAverages.technicalCorrectness).toBeTypeOf('number');
    expect(turn4Res.body.viva.difficultyHistory).toHaveLength(4);
    expect(turn4Res.body.viva.turns[0].modelAnswer).toContain('Union-Find');

    // Verify timer expiration auto-completion on Viva 2
    const start2 = await request(app)
      .post(`/api/ai/viva/${viva2._id}/start`)
      .set('Authorization', `Bearer ${student2.token}`);
    expect(start2.status).toBe(200);
    await Viva.findByIdAndUpdate(viva2._id, { $set: { expiresAt: new Date(Date.now() - 5000) } });
    const expiredResume = await request(app)
      .post(`/api/ai/viva/${viva2._id}/start`)
      .set('Authorization', `Bearer ${student2.token}`);
    expect(expiredResume.status).toBe(200);
    expect(expiredResume.body.viva.status).toBe('COMPLETED');

    // Faculty review with per-turn override (`facultyTurnScoreOverride` + `facultyTurnComment`) & publish
    const reviewRes = await request(app)
      .post(`/api/ai/viva/${viva1._id}/review`)
      .set('Authorization', `Bearer ${faculty.token}`)
      .send({
        facultyFinalScore: 26,
        facultyRemarks: 'Good greedy fundamentals; revise 0/1 DP proof and reverse 1D loop.',
        turnOverrides: [
          {
            questionNumber: 1,
            facultyTurnScoreOverride: 9.5,
            facultyTurnComment: 'Strong explanation of cut property.'
          }
        ],
        publish: true
      });
    expect(reviewRes.status).toBe(200);
    expect(reviewRes.body.viva.status).toBe('REVIEWED');
    expect(reviewRes.body.viva.published).toBe(true);
    expect(reviewRes.body.viva.facultyFinalScore).toBe(26);
    expect(reviewRes.body.viva.turns[0].facultyTurnScoreOverride).toBe(9.5);
    expect(reviewRes.body.viva.turns[0].facultyTurnComment).toBe('Strong explanation of cut property.');

    // Role-safe JSON, CSV, PDF reports + Faculty Analytics
    const jsonRep = await request(app)
      .get(`/api/ai/viva/${viva1._id}/report?format=json`)
      .set('Authorization', `Bearer ${student1.token}`);
    expect(jsonRep.status).toBe(200);
    expect(jsonRep.body.report.summary.totalMarks).toBe(26);
    expect(jsonRep.body.report.turns[0].score).toBe(9.5);

    const pdfRep = await request(app)
      .get(`/api/ai/viva/${viva1._id}/report?format=pdf`)
      .set('Authorization', `Bearer ${student1.token}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(pdfRep.status).toBe(200);
    expect(pdfRep.body.subarray(0, 4).toString('utf8')).toBe('%PDF');

    const analyticsRes = await request(app)
      .get(`/api/ai/viva/analytics?subjectId=${subjectId}`)
      .set('Authorization', `Bearer ${faculty.token}`);
    expect(analyticsRes.status).toBe(200);
    expect(analyticsRes.body.analytics.overview.totalVivas).toBe(2);
    expect(analyticsRes.body.analytics.overview.completedCount).toBe(2);
    expect(analyticsRes.body.analytics.overview.reviewedCount).toBe(1);
    expect(analyticsRes.body.analytics.commonKnowledgeGaps.length).toBeGreaterThanOrEqual(1);
  });

  // =========================================================================
  // 4. COMPLETE END-TO-END QUESTION STUDIO -> PUBLISH -> DRAFT AUTOSAVE -> SUBMIT -> EVALUATE -> REVIEW
  // =========================================================================
  it('executes complete Faculty Question Studio (DRAFT isolation, AI generate, edit, publish) and Student draft autosave, questionId guard, submission & evaluation flow', async () => {
    setAIProviderOverride(async ({ feature }) => {
      if (feature === 'VIVA_QUESTION_SET') {
        return {
          questions: [
            {
              questionText: 'Explain how Breadth-First Search finds shortest paths in an unweighted graph.',
              questionType: 'CONCEPTUAL',
              difficulty: 'MEDIUM',
              bloomLevel: 'UNDERSTAND',
              topic: 'Graphs',
              maximumMarks: 10,
              expectedAnswer: 'BFS explores vertices level by level using a FIFO queue, guaranteeing minimum edge count.',
              evaluationCriteria: 'Must mention FIFO queue and level-order traversal.',
              expectedKeyPoints: ['FIFO queue', 'Level-order traversal', 'O(V+E) complexity']
            },
            {
              questionText: 'Why is optimal substructure necessary for Dynamic Programming?',
              questionType: 'APPLICATION',
              difficulty: 'MEDIUM',
              bloomLevel: 'ANALYZE',
              topic: 'Dynamic Programming',
              maximumMarks: 10,
              expectedAnswer: 'An optimal solution to the overall problem can be constructed from optimal solutions to subproblems.',
              evaluationCriteria: 'Must connect optimal subproblem solutions to recurrence correctness.',
              expectedKeyPoints: ['Optimal subproblem composition', 'Recurrence relation']
            }
          ]
        };
      }
      if (feature === 'VIVA_EVALUATION') {
        return {
          suggestedScore: 8.5,
          feedback: 'Clear and technically accurate viva response.',
          evaluationBreakdown: {
            technicalCorrectness: 88,
            conceptualUnderstanding: 86,
            completeness: 84,
            relevance: 90,
            problemSolving: 82,
            clarity: 88,
            technicalTerminology: 85
          },
          strengths: ['Accurate core mechanism'],
          weaknesses: [],
          missingConcepts: [],
          incorrectExplanations: [],
          suggestions: ['Mention exact asymptotic complexity'],
          modelAnswer: 'Reference verified model explanation.',
          overallSummary: 'Strong performance across both preset viva questions.',
          examinerClosing: 'Thank you for completing your AI Viva examination.'
        };
      }
      return {};
    });

    // Step 1: Faculty creates a DRAFT viva (no auto-gen yet)
    const draftCreate = await request(app)
      .post('/api/ai/viva')
      .set('Authorization', `Bearer ${faculty.token}`)
      .send({
        subjectId,
        studentId: student1Id,
        title: 'CS301 Preset Question Studio Viva',
        topics: ['Graphs', 'Dynamic Programming'],
        difficulty: 'MEDIUM',
        maxQuestions: 2,
        maxTotalScore: 20,
        durationMinutes: 15,
        saveAsDraft: true,
        generateQuestionsNow: false
      });
    expect(draftCreate.status).toBe(201);
    const vivaId = draftCreate.body.viva._id;
    expect(draftCreate.body.viva.status).toBe('DRAFT');
    expect(draftCreate.body.viva.publicationStatus).toBe('DRAFT');

    // Step 2: DRAFT isolation — student cannot list, fetch, or start a DRAFT viva
    const studentListBefore = await request(app)
      .get('/api/ai/viva')
      .set('Authorization', `Bearer ${student1.token}`);
    expect(studentListBefore.status).toBe(200);
    expect(studentListBefore.body.vivas.some((v) => String(v._id) === String(vivaId))).toBe(false);

    const studentGetDraft = await request(app)
      .get(`/api/ai/viva/${vivaId}`)
      .set('Authorization', `Bearer ${student1.token}`);
    expect(studentGetDraft.status).toBe(403);
    expect(studentGetDraft.body.error).toBe('VIVA_NOT_PUBLISHED');

    const studentStartDraft = await request(app)
      .post(`/api/ai/viva/${vivaId}/start`)
      .set('Authorization', `Bearer ${student1.token}`);
    expect(studentStartDraft.status).toBe(403);
    expect(studentStartDraft.body.error).toBe('VIVA_NOT_PUBLISHED');

    // Publishing empty DRAFT without questions is blocked
    const emptyPublish = await request(app)
      .post(`/api/ai/viva/${vivaId}/publish`)
      .set('Authorization', `Bearer ${faculty.token}`)
      .send({});
    expect(emptyPublish.status).toBe(400);
    expect(emptyPublish.body.error).toBe('QUESTIONS_REQUIRED');

    // Step 3: Student cannot call faculty-only generate-questions endpoint (RBAC 403)
    const studentGenAttempt = await request(app)
      .post(`/api/ai/viva/${vivaId}/generate-questions`)
      .set('Authorization', `Bearer ${student1.token}`)
      .send({ count: 2 });
    expect(studentGenAttempt.status).toBe(403);

    // Step 4: Faculty generates AI questions via Gemini
    const genRes = await request(app)
      .post(`/api/ai/viva/${vivaId}/generate-questions`)
      .set('Authorization', `Bearer ${faculty.token}`)
      .send({ count: 2 });
    expect(genRes.status).toBe(200);
    expect(genRes.body.questions).toHaveLength(2);
    expect(genRes.body.questions[0].questionId).toMatch(/^VQ-/);
    expect(genRes.body.questions[0].expectedAnswer).toContain('FIFO queue');

    // Step 5: Faculty edits Q1 marks and prompt & saves
    const editedQuestions = genRes.body.questions.map((q, idx) =>
      idx === 0 ? { ...q, questionText: `${q.questionText} State its time complexity.`, maximumMarks: 15 } : q
    );
    const patchRes = await request(app)
      .patch(`/api/ai/viva/${vivaId}/questions`)
      .set('Authorization', `Bearer ${faculty.token}`)
      .send({ questions: editedQuestions });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.viva.maxTotalScore).toBe(25);
    expect(patchRes.body.questions[0].questionText).toContain('State its time complexity.');

    // Step 6: Faculty publishes viva to student
    const pubRes = await request(app)
      .post(`/api/ai/viva/${vivaId}/publish`)
      .set('Authorization', `Bearer ${faculty.token}`)
      .send({});
    expect(pubRes.status).toBe(200);
    expect(pubRes.body.viva.status).toBe('SCHEDULED');
    expect(pubRes.body.viva.publicationStatus).toBe('PUBLISHED');

    // Step 7: Student now sees published viva, but answer bank (`questions[]`) is stripped!
    const studentListAfter = await request(app)
      .get('/api/ai/viva')
      .set('Authorization', `Bearer ${student1.token}`);
    expect(studentListAfter.status).toBe(200);
    const listed = studentListAfter.body.vivas.find((v) => String(v._id) === String(vivaId));
    expect(listed).toBeTruthy();
    expect(listed.questions).toBeUndefined();

    // Step 8: Student starts viva -> Turn 1 loads immediately from preset Q1 (without extra AI call)
    const startRes = await request(app)
      .post(`/api/ai/viva/${vivaId}/start`)
      .set('Authorization', `Bearer ${student1.token}`);
    expect(startRes.status).toBe(200);
    expect(startRes.body.viva.status).toBe('IN_PROGRESS');
    expect(startRes.body.viva.turns).toHaveLength(1);
    const q1Id = startRes.body.viva.turns[0].questionId;
    expect(q1Id).toBe(editedQuestions[0].questionId);
    expect(startRes.body.viva.turns[0].modelAnswer).toBe(''); // hidden before completion

    // Step 9: Draft autosave persists to MongoDB and survives reload (`GET /:id`)
    const draftRes = await request(app)
      .patch(`/api/ai/viva/${vivaId}/draft`)
      .set('Authorization', `Bearer ${student1.token}`)
      .send({
        questionId: q1Id,
        questionNumber: 1,
        answer: 'BFS explores level by level using a FIFO queue in O(V+E).'
      });
    expect(draftRes.status).toBe(200);
    expect(draftRes.body.draft.draftAnswer).toContain('FIFO queue');

    const reloaded = await request(app)
      .get(`/api/ai/viva/${vivaId}`)
      .set('Authorization', `Bearer ${student1.token}`);
    expect(reloaded.status).toBe(200);
    expect(reloaded.body.viva.turns[0].draftAnswer).toContain('FIFO queue');

    // Step 10: Wrong questionId is rejected with 400 QUESTION_MISMATCH
    const wrongQidRes = await request(app)
      .post(`/api/ai/viva/${vivaId}/answer`)
      .set('Authorization', `Bearer ${student1.token}`)
      .send({
        questionId: 'VQ-WRONG-ID',
        questionNumber: 1,
        answer: 'BFS uses a queue.'
      });
    expect(wrongQidRes.status).toBe(400);
    expect(wrongQidRes.body.error).toBe('QUESTION_MISMATCH');

    // Step 11: Student submits Q1 and Q2 cleanly -> evaluated & completed
    const ans1Res = await request(app)
      .post(`/api/ai/viva/${vivaId}/answer`)
      .set('Authorization', `Bearer ${student1.token}`)
      .send({
        questionId: q1Id,
        questionNumber: 1,
        answer: 'BFS explores level by level using a FIFO queue, finding shortest unweighted paths in O(V + E) time.'
      });
    expect(ans1Res.status).toBe(200);
    expect(ans1Res.body.evaluationPending).toBe(false);
    expect(ans1Res.body.viva.turns).toHaveLength(2);
    expect(ans1Res.body.viva.turns[0].evaluationStatus).toBe('EVALUATED');
    expect(ans1Res.body.viva.turns[0].evaluationResult.correctness).toBe('PARTIALLY_CORRECT'); // 8.5/15 = 56.7%

    const q2Id = ans1Res.body.viva.turns[1].questionId;
    const ans2Res = await request(app)
      .post(`/api/ai/viva/${vivaId}/answer`)
      .set('Authorization', `Bearer ${student1.token}`)
      .send({
        questionId: q2Id,
        questionNumber: 2,
        answer: 'Optimal substructure means optimal subproblem solutions combine into an optimal global DP recurrence.'
      });
    expect(ans2Res.status).toBe(200);
    expect(ans2Res.body.viva.status).toBe('COMPLETED');
    expect(ans2Res.body.viva.evaluationStatus).toBe('EVALUATED');
    expect(ans2Res.body.viva.turns[1].evaluationResult.correctness).toBe('CORRECT'); // 8.5/10 = 85%
    expect(ans2Res.body.viva.turns[0].modelAnswer).toBeTruthy(); // revealed after completion
  });

  // =========================================================================
  // 5. AI OUTAGE RESILIENCE: PERSIST-FIRST SUBMISSION + PENDING_AI_EVALUATION RECOVERY
  // =========================================================================
  it('persists student answers without blocking during Gemini outage (PENDING_AI_EVALUATION) and lets Faculty evaluate pending answers once AI recovers', async () => {
    let simulateOutage = false;

    setAIProviderOverride(async ({ feature }) => {
      if (feature === 'VIVA_QUESTION_SET') {
        return {
          questions: [
            {
              questionText: 'Explain ACID properties in relational database transactions.',
              questionType: 'CONCEPTUAL',
              difficulty: 'MEDIUM',
              bloomLevel: 'UNDERSTAND',
              topic: 'Transactions',
              maximumMarks: 10,
              expectedAnswer: 'Atomicity, Consistency, Isolation, and Durability guarantee reliable transactions.',
              evaluationCriteria: 'Cover all four ACID guarantees.'
            },
            {
              questionText: 'Contrast optimistic and pessimistic concurrency control.',
              questionType: 'APPLICATION',
              difficulty: 'MEDIUM',
              bloomLevel: 'ANALYZE',
              topic: 'Concurrency',
              maximumMarks: 10,
              expectedAnswer: 'Pessimistic uses locks upfront; optimistic validates conflicts at commit time.',
              evaluationCriteria: 'Compare locking overhead vs rollback cost.'
            }
          ]
        };
      }
      if (feature === 'VIVA_EVALUATION') {
        if (simulateOutage) {
          const err = new Error('Quota exceeded for Gemini API (simulated 429 outage)');
          err.statusCode = 429;
          throw err;
        }
        return {
          suggestedScore: 9,
          feedback: 'Recovered AI evaluation: accurate and concise explanation.',
          evaluationBreakdown: {
            technicalCorrectness: 92,
            conceptualUnderstanding: 90,
            completeness: 88,
            relevance: 92,
            problemSolving: 88,
            clarity: 90,
            technicalTerminology: 90
          },
          strengths: ['Complete coverage of concepts'],
          weaknesses: [],
          missingConcepts: [],
          incorrectExplanations: [],
          suggestions: [],
          modelAnswer: 'Verified reference answer.'
        };
      }
      return {};
    });

    // Faculty creates viva with immediate AI question generation
    const createRes = await request(app)
      .post('/api/ai/viva')
      .set('Authorization', `Bearer ${faculty.token}`)
      .send({
        subjectId,
        studentId: student1Id,
        title: 'CS301 Outage-Resilient Viva',
        topics: ['Transactions', 'Concurrency'],
        difficulty: 'MEDIUM',
        maxQuestions: 2,
        maxTotalScore: 20,
        generateQuestionsNow: true,
        saveAsDraft: false
      });
    expect(createRes.status).toBe(201);
    const vivaId = createRes.body.viva._id;
    expect(createRes.body.viva.questions).toHaveLength(2);

    // Student starts viva
    const startRes = await request(app)
      .post(`/api/ai/viva/${vivaId}/start`)
      .set('Authorization', `Bearer ${student1.token}`);
    expect(startRes.status).toBe(200);

    // Simulate total Gemini outage during student answer submissions!
    simulateOutage = true;

    const sub1 = await request(app)
      .post(`/api/ai/viva/${vivaId}/answer`)
      .set('Authorization', `Bearer ${student1.token}`)
      .send({
        questionId: startRes.body.viva.turns[0].questionId,
        questionNumber: 1,
        answer: 'ACID stands for Atomicity, Consistency, Isolation, and Durability in database transactions.'
      });
    // MUST succeed (200), save answer, mark PENDING_AI_EVALUATION, and advance to Q2!
    expect(sub1.status).toBe(200);
    expect(sub1.body.evaluationPending).toBe(true);
    expect(sub1.body.viva.turns).toHaveLength(2);
    expect(sub1.body.viva.turns[0].studentAnswer).toContain('Atomicity');
    expect(sub1.body.viva.turns[0].evaluationStatus).toBe('PENDING_AI_EVALUATION');
    expect(sub1.body.viva.turns[0].evaluationError).toBe(''); // internal error stripped from student view!

    const sub2 = await request(app)
      .post(`/api/ai/viva/${vivaId}/answer`)
      .set('Authorization', `Bearer ${student1.token}`)
      .send({
        questionId: sub1.body.viva.turns[1].questionId,
        questionNumber: 2,
        answer: 'Pessimistic concurrency locks rows early while optimistic concurrency checks versions at commit.'
      });
    expect(sub2.status).toBe(200);
    expect(sub2.body.evaluationPending).toBe(true);
    expect(sub2.body.viva.status).toBe('COMPLETED');
    expect(sub2.body.viva.evaluationStatus).toBe('PENDING_AI_EVALUATION');

    // Verify both answers are safely persisted in MongoDB
    const persisted = await Viva.findById(vivaId).lean();
    expect(persisted.turns[0].studentAnswer).toContain('Atomicity');
    expect(persisted.turns[1].studentAnswer).toContain('optimistic concurrency');

    // Gemini recovers -> Faculty triggers POST /:id/evaluate-pending
    simulateOutage = false;
    const recoverRes = await request(app)
      .post(`/api/ai/viva/${vivaId}/evaluate-pending`)
      .set('Authorization', `Bearer ${faculty.token}`);
    expect(recoverRes.status).toBe(200);
    expect(recoverRes.body.evaluatedCount).toBe(2);
    expect(recoverRes.body.remainingPending).toBe(0);
    expect(recoverRes.body.viva.evaluationStatus).toBe('EVALUATED');
    expect(recoverRes.body.viva.aiSuggestedTotalScore).toBe(18);
    expect(recoverRes.body.viva.turns[0].evaluationStatus).toBe('EVALUATED');
    expect(recoverRes.body.viva.turns[0].evaluationResult.correctness).toBe('CORRECT');
    expect(recoverRes.body.viva.turns[1].evaluationStatus).toBe('EVALUATED');
  });
});
