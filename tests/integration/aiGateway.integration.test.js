import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createApp } from '../../server/src/app.js';
import { connectDatabase, disconnectDatabase } from '../../server/src/config/db.js';
import User from '../../server/src/models/User.js';
import Department from '../../server/src/models/Department.js';
import Course from '../../server/src/models/Course.js';
import Subject from '../../server/src/models/Subject.js';
import FacultyAssignment from '../../server/src/models/FacultyAssignment.js';
import AICache from '../../server/src/models/AICache.js';
import AIUsage from '../../server/src/models/AIUsage.js';
import { executeStructuredAI, invalidateAICache } from '../../server/src/services/ai/aiGateway.js';
import {
  getProviderAdapter,
  invalidateGatewayConfigCache,
  registerProvider
} from '../../server/src/services/ai/providerManager.js';
import { resetProviderCircuit } from '../../server/src/services/ai/circuitBreaker.js';
import { resetRateLimiterMemory } from '../../server/src/queues/aiRateLimiter.js';
import { ingestAcademicDocument, deleteAcademicDocument } from '../../server/src/modules/ai/ingestion/ingestionService.js';

const origGemini = getProviderAdapter('gemini');
const origGroq = getProviderAdapter('groq');
const origOllama = getProviderAdapter('ollama');

const AnswerSchema = z.object({
  answer: z.string().min(1)
});

let mongoServer;
let app;
let adminToken;
let facultyToken;
let studentToken;
let facultyUser;
let subject;

async function loginAs(email, password) {
  const res = await request(app).post('/api/auth/login').send({ email, password });
  expect(res.status).toBe(200);
  return res.body.accessToken;
}

describe('NSAFEE Intelligent AI Gateway — MongoDB, Semantic Cache, RAG Invalidation & Admin API Integration', () => {
  beforeAll(async () => {
    mongoServer = await MongoMemoryServer.create();
    await connectDatabase({ allowEmbedded: false, uriOverride: mongoServer.getUri() });
    app = createApp();

    const hash = await bcrypt.hash('Password@123', 10);
    await User.create({ name: 'GW Admin', email: 'gw.admin@nsafee.edu', passwordHash: hash, role: 'ADMIN' });
    facultyUser = await User.create({
      name: 'GW Faculty',
      email: 'gw.faculty@nsafee.edu',
      passwordHash: hash,
      role: 'FACULTY'
    });
    await User.create({
      name: 'GW Student',
      email: 'gw.student@nsafee.edu',
      passwordHash: hash,
      role: 'STUDENT'
    });

    const dept = await Department.create({ code: 'MCA', name: 'Computer Applications' });
    const course = await Course.create({ code: 'MCA-PG', name: 'MCA', departmentId: dept._id, durationSemesters: 4 });
    subject = await Subject.create({
      code: '22MCA31',
      name: 'Database Management Systems',
      departmentId: dept._id,
      courseId: course._id,
      semester: 3
    });
    await FacultyAssignment.create({ facultyId: facultyUser._id, subjectId: subject._id, section: 'A' });

    adminToken = await loginAs('gw.admin@nsafee.edu', 'Password@123');
    facultyToken = await loginAs('gw.faculty@nsafee.edu', 'Password@123');
    studentToken = await loginAs('gw.student@nsafee.edu', 'Password@123');
  });

  beforeEach(async () => {
    resetProviderCircuit('all');
    resetRateLimiterMemory();
    invalidateGatewayConfigCache();
    await invalidateAICache();
    await AIUsage.deleteMany({});
  });

  afterAll(async () => {
    registerProvider('gemini', origGemini);
    registerProvider('groq', origGroq);
    registerProvider('ollama', origOllama);
    await disconnectDatabase();
    if (mongoServer) await mongoServer.stop();
  });

  it('Enforces semantic cache hit within matching scope and strict isolation across institutions/roles/contextHash', async () => {
    let calls = 0;
    registerProvider('gemini', {
      name: 'gemini',
      displayName: 'Gemini Mock',
      capabilities: { text: true, jsonSchema: true, embeddings: true, transcription: false, maxContextTokens: 64000 },
      isConfigured: () => true,
      getDefaultModel: () => 'gemini-4-hydrogen',
      getEmbeddingModel: () => 'gemini-embedding-2',
      async generateJSON() {
        calls += 1;
        return {
          rawText: JSON.stringify({ answer: `Answer #${calls}: Normalization removes transitive dependency in 3NF.` }),
          model: 'gemini-4-hydrogen',
          usage: { promptTokenCount: 150, candidatesTokenCount: 60 }
        };
      },
      async embedTexts({ texts }) {
        return { embeddings: texts.map(() => [0.2, 0.4, 0.6]), model: 'gemini-embedding-2' };
      }
    });

    // 1. First query populates MongoDB AICache with semantic vector
    const first = await executeStructuredAI({
      feature: 'RAG_CHAT',
      prompt: 'Context... Explain third normal form transitive dependency in relational databases',
      queryForSemanticCache: 'Explain third normal form transitive dependency relational databases',
      zodSchema: AnswerSchema,
      institutionId: 'bit-mca',
      subjectId: String(subject._id),
      accessScope: 'SUBJECT',
      roleScope: 'STUDENT',
      contextHash: 'doc-v1',
      cacheable: true
    });
    expect(calls).toBe(1);
    expect(first.cacheStatus).toBe('MISS');

    // 2. Paraphrased query in SAME institution + subject + role + contextHash -> HIT_SEMANTIC
    const similar = await executeStructuredAI({
      feature: 'RAG_CHAT',
      prompt: 'Context... Please describe third normal form transitive dependency in relational databases',
      queryForSemanticCache: 'Please describe third normal form transitive dependency relational databases',
      zodSchema: AnswerSchema,
      institutionId: 'bit-mca',
      subjectId: String(subject._id),
      accessScope: 'SUBJECT',
      roleScope: 'STUDENT',
      contextHash: 'doc-v1',
      cacheable: true
    });
    expect(calls).toBe(1);
    expect(similar.cacheStatus).toBe('HIT_SEMANTIC');
    expect(similar.data.answer).toBe(first.data.answer);

    // 3. Same query in DIFFERENT institution -> MUST MISS (zero cross-institution leakage)
    const otherInst = await executeStructuredAI({
      feature: 'RAG_CHAT',
      prompt: 'Context... Please describe third normal form transitive dependency in relational databases',
      queryForSemanticCache: 'Please describe third normal form transitive dependency relational databases',
      zodSchema: AnswerSchema,
      institutionId: 'other-college',
      subjectId: String(subject._id),
      accessScope: 'SUBJECT',
      roleScope: 'STUDENT',
      contextHash: 'doc-v1',
      cacheable: true
    });
    expect(calls).toBe(2);
    expect(otherInst.cacheStatus).toBe('MISS');

    // 4. Same institution/subject/role but UPDATED document contextHash -> MUST MISS (prevents stale RAG)
    const updatedDoc = await executeStructuredAI({
      feature: 'RAG_CHAT',
      prompt: 'Context v2... Please describe third normal form transitive dependency in relational databases',
      queryForSemanticCache: 'Please describe third normal form transitive dependency relational databases',
      zodSchema: AnswerSchema,
      institutionId: 'bit-mca',
      subjectId: String(subject._id),
      accessScope: 'SUBJECT',
      roleScope: 'STUDENT',
      contextHash: 'doc-v2',
      cacheable: true
    });
    expect(calls).toBe(3);
    expect(updatedDoc.cacheStatus).toBe('MISS');
  });

  it('Automatically invalidates subject AI cache when academic documents are uploaded or deleted', async () => {
    registerProvider('gemini', {
      name: 'gemini',
      displayName: 'Gemini Mock',
      capabilities: { text: true, jsonSchema: true, embeddings: true, transcription: false, maxContextTokens: 64000 },
      isConfigured: () => true,
      getDefaultModel: () => 'gemini-4-hydrogen',
      getEmbeddingModel: () => 'gemini-embedding-2',
      async generateJSON() {
        return {
          rawText: JSON.stringify({ answer: 'Cached subject explanation.' }),
          model: 'gemini-4-hydrogen',
          usage: { promptTokenCount: 80, candidatesTokenCount: 25 }
        };
      },
      async embedTexts({ texts }) {
        return { embeddings: texts.map(() => [0.5, 0.5, 0.5, 0.5]), model: 'gemini-embedding-2' };
      }
    });

    await executeStructuredAI({
      feature: 'RAG_CHAT',
      prompt: 'What is BCNF?',
      zodSchema: AnswerSchema,
      subjectId: String(subject._id),
      cacheable: true
    });
    expect(await AICache.countDocuments({ subjectId: String(subject._id) })).toBe(1);

    // Upload new document for subject -> invalidates subject cache
    const doc = await ingestAcademicDocument({
      user: facultyUser,
      subjectId: subject._id,
      file: {
        buffer: Buffer.from('# Module 1 DBMS\nBCNF requires every determinant to be a super key in every functional dependency.'),
        originalname: 'bcnf-notes.md',
        mimetype: 'text/markdown',
        size: 110
      },
      title: 'BCNF Notes'
    });
    expect(await AICache.countDocuments({ subjectId: String(subject._id) })).toBe(0);

    // Populate cache again, then delete document -> invalidates subject cache again
    await executeStructuredAI({
      feature: 'RAG_CHAT',
      prompt: 'What is BCNF?',
      zodSchema: AnswerSchema,
      subjectId: String(subject._id),
      cacheable: true
    });
    expect(await AICache.countDocuments({ subjectId: String(subject._id) })).toBe(1);

    await deleteAcademicDocument(doc._id);
    expect(await AICache.countDocuments({ subjectId: String(subject._id) })).toBe(0);
  });

  it('Enforces Admin-only RBAC on /api/ai/gateway/* and exposes accurate analytics, config updates, and zero API keys', async () => {
    // Non-admins blocked with 403
    const studentDeny = await request(app)
      .get('/api/ai/gateway/analytics')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(studentDeny.status).toBe(403);

    const facultyDeny = await request(app)
      .patch('/api/ai/gateway/config')
      .set('Authorization', `Bearer ${facultyToken}`)
      .send({ fallbackEnabled: false });
    expect(facultyDeny.status).toBe(403);

    // Seed real AI usage via gateway (1 miss + 1 hit)
    registerProvider('gemini', {
      name: 'gemini',
      displayName: 'Gemini Mock',
      capabilities: { text: true, jsonSchema: true, embeddings: true, transcription: false, maxContextTokens: 64000 },
      isConfigured: () => true,
      getDefaultModel: () => 'gemini-4-hydrogen',
      async generateJSON() {
        return {
          rawText: JSON.stringify({ answer: 'Deadlock needs mutual exclusion, hold & wait, no preemption, circular wait.' }),
          model: 'gemini-4-hydrogen',
          usage: { promptTokenCount: 200, candidatesTokenCount: 50 }
        };
      }
    });

    await executeStructuredAI({
      user: facultyUser,
      feature: 'RAG_CHAT',
      prompt: 'List Coffman conditions for deadlock',
      zodSchema: AnswerSchema,
      subjectId: String(subject._id),
      cacheable: true
    });
    await executeStructuredAI({
      user: facultyUser,
      feature: 'RAG_CHAT',
      prompt: 'List Coffman conditions for deadlock',
      zodSchema: AnswerSchema,
      subjectId: String(subject._id),
      cacheable: true
    });

    // Admin analytics endpoint returns complete metrics with zero secret exposure
    const analyticsRes = await request(app)
      .get('/api/ai/gateway/analytics?windowDays=30')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(analyticsRes.status).toBe(200);
    expect(analyticsRes.body.analytics.totals.totalRequests).toBe(2);
    expect(analyticsRes.body.analytics.totals.exactHitCount).toBe(1);
    expect(analyticsRes.body.analytics.totals.cacheHitRate).toBe(50);
    expect(analyticsRes.body.analytics.totals.savedTokens).toBeGreaterThan(0);
    expect(JSON.stringify(analyticsRes.body)).not.toMatch(/AIza|gsk_|GEMINI_API_KEY|GROQ_API_KEY/);

    // Admin config update works & persists
    const patchRes = await request(app)
      .patch('/api/ai/gateway/config')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        defaultProvider: 'gemini',
        fallbackEnabled: true,
        cache: { ttlSeconds: 1800, semanticThreshold: 0.92 },
        featureFlags: { CODING_COACH: false }
      });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.config.cache.ttlSeconds).toBe(1800);
    expect(patchRes.body.config.featureFlags.CODING_COACH).toBe(false);

    // Disabled feature is cleanly blocked with 503
    await expect(
      executeStructuredAI({
        user: facultyUser,
        feature: 'CODING_COACH',
        prompt: 'Help me optimize merge sort',
        zodSchema: AnswerSchema
      })
    ).rejects.toMatchObject({ statusCode: 503 });

    // Re-enable feature & test circuit reset + cache invalidate endpoints
    const resetRes = await request(app)
      .post('/api/ai/gateway/circuit/reset')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ provider: 'all' });
    expect(resetRes.status).toBe(200);

    const flushRes = await request(app)
      .post('/api/ai/gateway/cache/invalidate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(flushRes.status).toBe(200);
    expect(flushRes.body.ok).toBe(true);
  });
});
