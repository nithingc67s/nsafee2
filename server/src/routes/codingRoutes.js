import { Router } from 'express';
import { z } from 'zod';
import CodingProblem from '../models/CodingProblem.js';
import CodingSubmission from '../models/CodingSubmission.js';
import CodingContest from '../models/CodingContest.js';
import { authenticateUser } from '../middleware/authMiddleware.js';
import {
  authorizeRoles,
  getFacultySubjectIds,
  getStudentSubjectIds
} from '../middleware/rbacMiddleware.js';
import { validateBody } from '../middleware/validateMiddleware.js';
import { codeExecRateLimiter } from '../middleware/rateLimitMiddleware.js';
import {
  runCodeAgainstCases,
  getExecutionProviderStatsAsync,
  checkJudge0Health,
  EXECUTION_LIMITS
} from '../utils/codeRunner.js';
import { getJobStatus } from '../services/codeExecutionQueue.js';
import { getCodingCoachHintAI } from '../ai/aiProvider.js';
import { recordAudit } from '../utils/auditLogger.js';

const router = Router();
router.use(authenticateUser);

const SUPPORTED_LANGUAGES = ['javascript', 'python', 'c', 'cpp', 'java'];

const testCaseValidator = z.object({
  input: z.string().max(EXECUTION_LIMITS.MAX_INPUT_BYTES),
  expectedOutput: z.string().max(EXECUTION_LIMITS.MAX_OUTPUT_BYTES),
  explanation: z.string().max(500).optional().default(''),
  isHidden: z.boolean().optional().default(false),
  weight: z.coerce.number().min(0.5).max(100).optional().default(1)
});

const createProblemSchema = z.object({
  title: z.string().min(3).max(160),
  subjectId: z.string().min(10),
  unitTitle: z.string().max(160).optional().default(''),
  difficulty: z.enum(['EASY', 'MEDIUM', 'HARD']).default('MEDIUM'),
  bloomLevel: z.enum(['REMEMBER', 'UNDERSTAND', 'APPLY', 'ANALYZE', 'EVALUATE', 'CREATE']).optional().default('APPLY'),
  tags: z.array(z.string().max(40)).max(15).optional().default([]),
  description: z.string().min(10).max(12000),
  inputFormat: z.string().max(2000).optional().default(''),
  outputFormat: z.string().max(2000).optional().default(''),
  constraints: z.array(z.string().max(300)).max(20).optional().default([]),
  expectedComplexity: z.string().max(200).optional().default(''),
  editorial: z.string().max(12000).optional().default(''),
  starterCode: z
    .object({
      javascript: z.string().max(16000).optional().default(''),
      python: z.string().max(16000).optional().default(''),
      c: z.string().max(16000).optional().default(''),
      cpp: z.string().max(16000).optional().default(''),
      java: z.string().max(16000).optional().default('')
    })
    .optional()
    .default({}),
  testCases: z.array(testCaseValidator).min(1).max(EXECUTION_LIMITS.MAX_TEST_CASES),
  timeLimitMs: z.coerce.number().int().min(250).max(5000).optional().default(1500),
  memoryLimitMb: z.coerce.number().int().min(32).max(256).optional().default(128),
  points: z.coerce.number().int().min(5).max(200).optional().default(20),
  status: z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']).optional().default('PUBLISHED'),
  isDailyChallenge: z.boolean().optional().default(false)
});

const updateProblemSchema = createProblemSchema.partial();

const runSubmissionSchema = z.object({
  language: z.enum(SUPPORTED_LANGUAGES).default('javascript'),
  code: z.string().min(1).max(EXECUTION_LIMITS.MAX_SOURCE_BYTES),
  customInput: z.string().max(EXECUTION_LIMITS.MAX_INPUT_BYTES).optional(),
  contestId: z.string().nullable().optional()
});

const createContestSchema = z.object({
  title: z.string().min(3).max(160),
  description: z.string().max(2000).optional().default(''),
  subjectId: z.string().min(10),
  problemIds: z.array(z.string().min(10)).min(1).max(20),
  startTime: z.string(),
  endTime: z.string(),
  durationMinutes: z.coerce.number().int().min(15).max(360).optional().default(90),
  status: z.enum(['DRAFT', 'SCHEDULED', 'ACTIVE', 'ENDED']).optional().default('ACTIVE')
});

function slugify(text) {
  return String(text || 'problem')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 80);
}

async function getAuthorizedSubjectIds(user) {
  if (user.role === 'ADMIN') return null; // null = unrestricted
  if (user.role === 'FACULTY') return getFacultySubjectIds(user._id);
  return getStudentSubjectIds(user._id);
}

async function authorizeProblemAccess(req, problem, { requireWrite = false } = {}) {
  if (!problem) {
    return { allowed: false, status: 404, error: 'NOT_FOUND', message: 'Coding problem not found.' };
  }
  const problemSubjectId = String(problem.subjectId?._id || problem.subjectId);

  if (req.user.role === 'ADMIN') {
    return { allowed: true };
  }

  if (req.user.role === 'FACULTY') {
    const ids = await getFacultySubjectIds(req.user._id);
    if (!ids.includes(problemSubjectId)) {
      return { allowed: false, status: 403, error: 'FORBIDDEN', message: 'Not assigned to this subject.' };
    }
    return { allowed: true };
  }

  // STUDENT
  if (requireWrite) {
    return { allowed: false, status: 403, error: 'FORBIDDEN', message: 'Students cannot modify coding problems.' };
  }
  if (!problem.isPublished || problem.status === 'DRAFT' || problem.status === 'ARCHIVED') {
    return { allowed: false, status: 403, error: 'PROBLEM_UNAVAILABLE', message: 'This coding problem is not published.' };
  }
  const studentSubjectIds = await getStudentSubjectIds(req.user._id);
  if (!studentSubjectIds.includes(problemSubjectId)) {
    return { allowed: false, status: 403, error: 'FORBIDDEN', message: 'Not enrolled in the subject for this problem.' };
  }
  return { allowed: true };
}

function sanitizeSubmissionForUser(submission, role) {
  if (!submission || role !== 'STUDENT') return submission;
  return {
    ...submission,
    testResults: (submission.testResults || []).map((tr) =>
      tr.isHidden
        ? {
            ...tr,
            input: '[Hidden Test Case]',
            expectedOutput: '[Hidden]',
            actualOutput: tr.passed ? '[Passed]' : '[Hidden]'
          }
        : tr
    )
  };
}

// Runtime discovery & Judge0 CE status (queries Judge0 /languages/ dynamically; never leaks keys)
router.get('/runtimes', async (req, res, next) => {
  try {
    const forceRefresh = req.query.refresh === 'true';
    const stats = await getExecutionProviderStatsAsync({ forceRefresh });
    return res.json(stats);
  } catch (err) {
    return next(err);
  }
});

// Explicit Judge0 CE health check endpoint
router.get('/health', async (req, res, next) => {
  try {
    const forceRefresh = req.query.refresh === 'true';
    const health = await checkJudge0Health({ forceRefresh });
    return res.status(health.healthy ? 200 : 503).json(health);
  } catch (err) {
    return next(err);
  }
});

router.get('/jobs/:jobId', async (req, res) => {
  const job = getJobStatus(req.params.jobId);
  if (!job) return res.status(404).json({ error: 'NOT_FOUND', message: 'Execution job not found or expired.' });
  return res.json({ job });
});

// List coding problems (strictly RBAC-scoped — query params CANNOT bypass scoping)
router.get('/problems', async (req, res, next) => {
  try {
    const filter = {};
    const authorizedSubjectIds = await getAuthorizedSubjectIds(req.user);

    if (req.user.role === 'STUDENT') {
      filter.isPublished = true;
      filter.status = { $nin: ['DRAFT', 'ARCHIVED'] };
    } else if (req.query.status && ['DRAFT', 'PUBLISHED', 'ARCHIVED'].includes(req.query.status)) {
      filter.status = req.query.status;
    }

    if (authorizedSubjectIds !== null) {
      if (req.query.subjectId) {
        if (!authorizedSubjectIds.includes(String(req.query.subjectId))) {
          return res.status(403).json({
            error: 'FORBIDDEN',
            message: 'You do not have access to coding problems for the requested subject.'
          });
        }
        filter.subjectId = req.query.subjectId;
      } else {
        filter.subjectId = { $in: authorizedSubjectIds };
      }
    } else if (req.query.subjectId) {
      filter.subjectId = req.query.subjectId;
    }

    if (req.query.difficulty && ['EASY', 'MEDIUM', 'HARD'].includes(req.query.difficulty)) {
      filter.difficulty = req.query.difficulty;
    }
    if (req.query.tag) {
      filter.tags = String(req.query.tag).trim();
    }
    if (req.query.bookmarked === 'true') {
      filter.bookmarks = req.user._id;
    }
    if (req.query.search) {
      const rx = new RegExp(String(req.query.search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ title: rx }, { tags: rx }, { unitTitle: rx }];
    }

    const [problems, userSubmissions] = await Promise.all([
      CodingProblem.find(filter)
        .populate('subjectId', 'code name')
        .populate('createdBy', 'name role')
        .sort({ isDailyChallenge: -1, createdAt: -1 })
        .lean(),
      CodingSubmission.find({ studentId: req.user._id }).select('problemId verdict score maxScore').lean()
    ]);

    const solvedSet = new Set(userSubmissions.filter((s) => s.verdict === 'ACCEPTED').map((s) => String(s.problemId)));
    const attemptedSet = new Set(userSubmissions.map((s) => String(s.problemId)));
    const uid = String(req.user._id);

    const payload = problems.map((p) => {
      const pid = String(p._id);
      const isSolved = solvedSet.has(pid);
      const isBookmarked = (p.bookmarks || []).some((b) => String(b) === uid);
      return {
        ...p,
        bookmarksCount: (p.bookmarks || []).length,
        isBookmarked,
        bookmarks: undefined,
        editorial: req.user.role === 'STUDENT' && !isSolved ? '' : p.editorial || '',
        testCases: req.user.role === 'STUDENT' ? undefined : p.testCases,
        totalTestCases: (p.testCases || []).length,
        userStatus: isSolved ? 'SOLVED' : attemptedSet.has(pid) ? 'ATTEMPTED' : 'UNSOLVED'
      };
    });

    const dailyChallenge = payload.find((p) => p.isDailyChallenge) || payload[0] || null;
    return res.json({ problems: payload, dailyChallengeId: dailyChallenge?._id || null });
  } catch (err) {
    return next(err);
  }
});

// Single problem detail
router.get('/problems/:id', async (req, res, next) => {
  try {
    const problem = await CodingProblem.findById(req.params.id).populate('subjectId', 'code name').lean();
    const authz = await authorizeProblemAccess(req, problem);
    if (!authz.allowed) {
      return res.status(authz.status).json({ error: authz.error, message: authz.message });
    }

    const mySubmissions = await CodingSubmission.find({
      problemId: problem._id,
      studentId: req.user._id
    })
      .sort({ createdAt: -1 })
      .limit(25)
      .lean();

    const solved = mySubmissions.some((s) => s.verdict === 'ACCEPTED');
    const isBookmarked = (problem.bookmarks || []).some((b) => String(b) === String(req.user._id));

    return res.json({
      problem: {
        ...problem,
        isBookmarked,
        bookmarks: undefined,
        editorial: req.user.role === 'STUDENT' && !solved ? '' : problem.editorial || '',
        editorialLocked: req.user.role === 'STUDENT' && !solved && Boolean(problem.editorial),
        testCases: req.user.role === 'STUDENT' ? (problem.testCases || []).filter((tc) => !tc.isHidden) : problem.testCases,
        totalTestCases: (problem.testCases || []).length
      },
      submissions: mySubmissions.map((sub) => sanitizeSubmissionForUser(sub, req.user.role))
    });
  } catch (err) {
    return next(err);
  }
});

// Create problem (Faculty / Admin)
router.post(
  '/problems',
  authorizeRoles('ADMIN', 'FACULTY'),
  validateBody(createProblemSchema),
  async (req, res, next) => {
    try {
      if (req.user.role === 'FACULTY') {
        const ids = await getFacultySubjectIds(req.user._id);
        if (!ids.includes(String(req.body.subjectId))) {
          return res.status(403).json({ error: 'FORBIDDEN', message: 'Not assigned to this subject.' });
        }
      }

      const baseSlug = slugify(req.body.title);
      const exists = await CodingProblem.exists({ slug: baseSlug });
      const slug = exists ? `${baseSlug}-${Date.now().toString(36)}` : baseSlug;

      const defaultJsStarter = `const fs = require('fs');\nconst input = fs.readFileSync(0, 'utf8').trim();\nconsole.log(input);\n`;
      const defaultPyStarter = `import sys\ndata = sys.stdin.read().strip()\nprint(data)\n`;
      const defaultCStarter = `#include <stdio.h>\nint main(void) {\n    return 0;\n}\n`;
      const defaultCppStarter = `#include <iostream>\nusing namespace std;\nint main() {\n    return 0;\n}\n`;
      const defaultJavaStarter = `import java.util.*;\n\npublic class Main {\n    public static void main(String[] args) {\n        Scanner sc = new Scanner(System.in);\n        if (sc.hasNextLine()) {\n            System.out.println(sc.nextLine().trim());\n        }\n    }\n}\n`;

      if (req.body.isDailyChallenge) {
        await CodingProblem.updateMany({ isDailyChallenge: true }, { $set: { isDailyChallenge: false } });
      }

      const created = await CodingProblem.create({
        ...req.body,
        slug,
        isPublished: req.body.status === 'PUBLISHED',
        starterCode: {
          javascript: req.body.starterCode?.javascript || defaultJsStarter,
          python: req.body.starterCode?.python || defaultPyStarter,
          c: req.body.starterCode?.c || defaultCStarter,
          cpp: req.body.starterCode?.cpp || defaultCppStarter,
          java: req.body.starterCode?.java || defaultJavaStarter
        },
        createdBy: req.user._id
      });

      await recordAudit({
        req,
        action: 'CODING_PROBLEM_CREATED',
        entityType: 'CodingProblem',
        entityId: created._id,
        metadata: { title: created.title, difficulty: created.difficulty, status: created.status }
      });

      const populated = await CodingProblem.findById(created._id).populate('subjectId', 'code name').lean();
      return res.status(201).json({ problem: populated });
    } catch (err) {
      return next(err);
    }
  }
);

// Update / publish / unpublish / archive problem (Faculty / Admin)
router.patch(
  '/problems/:id',
  authorizeRoles('ADMIN', 'FACULTY'),
  validateBody(updateProblemSchema),
  async (req, res, next) => {
    try {
      const existing = await CodingProblem.findById(req.params.id);
      const authz = await authorizeProblemAccess(req, existing, { requireWrite: true });
      if (!authz.allowed) {
        return res.status(authz.status).json({ error: authz.error, message: authz.message });
      }

      if (req.body.subjectId && req.user.role === 'FACULTY') {
        const ids = await getFacultySubjectIds(req.user._id);
        if (!ids.includes(String(req.body.subjectId))) {
          return res.status(403).json({ error: 'FORBIDDEN', message: 'Cannot move problem to an unassigned subject.' });
        }
      }

      if (req.body.isDailyChallenge) {
        await CodingProblem.updateMany(
          { _id: { $ne: existing._id }, isDailyChallenge: true },
          { $set: { isDailyChallenge: false } }
        );
      }

      const editableFields = [
        'title',
        'subjectId',
        'unitTitle',
        'difficulty',
        'bloomLevel',
        'tags',
        'description',
        'inputFormat',
        'outputFormat',
        'constraints',
        'expectedComplexity',
        'editorial',
        'starterCode',
        'testCases',
        'timeLimitMs',
        'memoryLimitMb',
        'points',
        'status',
        'isDailyChallenge'
      ];

      for (const field of editableFields) {
        if (req.body[field] !== undefined) {
          existing[field] = req.body[field];
        }
      }
      if (req.body.status) {
        existing.isPublished = req.body.status === 'PUBLISHED';
      }
      existing.version = (existing.version || 1) + 1;
      await existing.save();

      await recordAudit({
        req,
        action: 'CODING_PROBLEM_UPDATED',
        entityType: 'CodingProblem',
        entityId: existing._id,
        metadata: { status: existing.status, version: existing.version }
      });

      const populated = await CodingProblem.findById(existing._id).populate('subjectId', 'code name').lean();
      return res.json({ problem: populated });
    } catch (err) {
      return next(err);
    }
  }
);

// Archive / delete problem
router.delete('/problems/:id', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    const existing = await CodingProblem.findById(req.params.id);
    const authz = await authorizeProblemAccess(req, existing, { requireWrite: true });
    if (!authz.allowed) {
      return res.status(authz.status).json({ error: authz.error, message: authz.message });
    }

    existing.status = 'ARCHIVED';
    existing.isPublished = false;
    await existing.save();

    await recordAudit({
      req,
      action: 'CODING_PROBLEM_ARCHIVED',
      entityType: 'CodingProblem',
      entityId: existing._id
    });

    return res.json({ ok: true, status: 'ARCHIVED' });
  } catch (err) {
    return next(err);
  }
});

// Duplicate problem as DRAFT
router.post('/problems/:id/duplicate', authorizeRoles('ADMIN', 'FACULTY'), async (req, res, next) => {
  try {
    const existing = await CodingProblem.findById(req.params.id).lean();
    const authz = await authorizeProblemAccess(req, existing, { requireWrite: true });
    if (!authz.allowed) {
      return res.status(authz.status).json({ error: authz.error, message: authz.message });
    }

    const copyTitle = `${existing.title} (Copy)`.slice(0, 160);
    const copySlug = `${slugify(copyTitle)}-${Date.now().toString(36)}`;
    const cloned = await CodingProblem.create({
      ...existing,
      _id: undefined,
      title: copyTitle,
      slug: copySlug,
      status: 'DRAFT',
      isPublished: false,
      isDailyChallenge: false,
      bookmarks: [],
      version: 1,
      createdBy: req.user._id,
      createdAt: undefined,
      updatedAt: undefined
    });

    await recordAudit({
      req,
      action: 'CODING_PROBLEM_DUPLICATED',
      entityType: 'CodingProblem',
      entityId: cloned._id,
      metadata: { sourceProblemId: String(existing._id) }
    });

    const populated = await CodingProblem.findById(cloned._id).populate('subjectId', 'code name').lean();
    return res.status(201).json({ problem: populated });
  } catch (err) {
    return next(err);
  }
});

// Toggle personal bookmark
router.post('/problems/:id/bookmark', async (req, res, next) => {
  try {
    const problem = await CodingProblem.findById(req.params.id);
    const authz = await authorizeProblemAccess(req, problem);
    if (!authz.allowed) {
      return res.status(authz.status).json({ error: authz.error, message: authz.message });
    }

    const uid = String(req.user._id);
    const already = (problem.bookmarks || []).some((b) => String(b) === uid);
    if (already) {
      problem.bookmarks = problem.bookmarks.filter((b) => String(b) !== uid);
    } else {
      problem.bookmarks.push(req.user._id);
    }
    await problem.save();
    return res.json({ bookmarked: !already, bookmarksCount: problem.bookmarks.length });
  } catch (err) {
    return next(err);
  }
});

// Run against visible sample test cases OR custom input (isolated worker + rate limited + RBAC checked)
router.post(
  '/problems/:id/run',
  codeExecRateLimiter,
  validateBody(runSubmissionSchema),
  async (req, res, next) => {
    try {
      const problem = await CodingProblem.findById(req.params.id).lean();
      const authz = await authorizeProblemAccess(req, problem);
      if (!authz.allowed) {
        return res.status(authz.status).json({ error: authz.error, message: authz.message });
      }

      const { language, code, customInput } = req.body;
      let casesToRun;
      if (customInput !== undefined && String(customInput).trim() !== '') {
        casesToRun = [{ input: String(customInput), expectedOutput: '', isHidden: false, weight: 1 }];
      } else {
        casesToRun = (problem.testCases || []).filter((tc) => !tc.isHidden);
        if (casesToRun.length === 0) {
          casesToRun = (problem.testCases || []).slice(0, 1).map((tc) => ({ ...tc, isHidden: false }));
        }
      }

      const result = await runCodeAgainstCases({
        language,
        code,
        testCases: casesToRun,
        timeLimitMs: problem.timeLimitMs || 1500,
        memoryLimitMb: problem.memoryLimitMb || 128,
        hideHiddenDetails: true
      });

      return res.json({
        mode: customInput ? 'CUSTOM_INPUT' : 'SAMPLE_TESTS',
        run: result,
        ...result
      });
    } catch (err) {
      return next(err);
    }
  }
);

// Full submission evaluation against ALL test cases (visible + hidden)
router.post(
  '/problems/:id/submit',
  codeExecRateLimiter,
  validateBody(runSubmissionSchema),
  async (req, res, next) => {
    try {
      const problem = await CodingProblem.findById(req.params.id).lean();
      const authz = await authorizeProblemAccess(req, problem);
      if (!authz.allowed) {
        return res.status(authz.status).json({ error: authz.error, message: authz.message });
      }

      const { language, code, contestId } = req.body;
      let validContestId = null;
      if (contestId) {
        const contest = await CodingContest.findById(contestId).lean();
        if (!contest) {
          return res.status(404).json({ error: 'NOT_FOUND', message: 'Contest not found.' });
        }
        const inContest = (contest.problemIds || []).some((pid) => String(pid) === String(problem._id));
        if (!inContest) {
          return res.status(400).json({ error: 'INVALID_CONTEST_PROBLEM', message: 'Problem is not part of this contest.' });
        }
        validContestId = contest._id;
      }

      const evalResult = await runCodeAgainstCases({
        language,
        code,
        testCases: problem.testCases || [],
        timeLimitMs: problem.timeLimitMs || 1500,
        memoryLimitMb: problem.memoryLimitMb || 128,
        hideHiddenDetails: true
      });

      const submission = await CodingSubmission.create({
        problemId: problem._id,
        subjectId: problem.subjectId,
        studentId: req.user._id,
        contestId: validContestId,
        provider: evalResult.provider || 'JUDGE0',
        language,
        code,
        lifecycleStatus: evalResult.lifecycleStatus || 'COMPLETED',
        jobId: evalResult.jobId || '',
        verdict: evalResult.verdict,
        passedCount: evalResult.passedCount,
        totalCount: evalResult.totalCount,
        score: evalResult.score || 0,
        maxScore: evalResult.maxScore || 0,
        executionTimeMs: evalResult.executionTimeMs,
        memoryKb: evalResult.memoryKb,
        errorOutput: evalResult.errorOutput,
        testResults: evalResult.testResults
      });

      await recordAudit({
        req,
        action: 'CODING_SUBMISSION_EVALUATED',
        entityType: 'CodingSubmission',
        entityId: submission._id,
        metadata: {
          problemId: String(problem._id),
          provider: evalResult.provider || 'JUDGE0',
          language,
          verdict: evalResult.verdict,
          passedCount: evalResult.passedCount,
          totalCount: evalResult.totalCount,
          score: evalResult.score,
          maxScore: evalResult.maxScore
        }
      });

      return res.status(201).json({
        submission: sanitizeSubmissionForUser(submission.toObject(), req.user.role)
      });
    } catch (err) {
      return next(err);
    }
  }
);

// List submissions (strict RBAC)
router.get('/submissions', async (req, res, next) => {
  try {
    const filter = {};
    if (req.user.role === 'STUDENT') {
      filter.studentId = req.user._id;
    } else if (req.user.role === 'FACULTY') {
      const ids = await getFacultySubjectIds(req.user._id);
      filter.subjectId = { $in: ids };
    }
    if (req.query.problemId) filter.problemId = req.query.problemId;

    const submissions = await CodingSubmission.find(filter)
      .populate('problemId', 'title difficulty points')
      .populate('studentId', 'name rollNumber email')
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();

    return res.json({
      submissions: submissions.map((sub) => sanitizeSubmissionForUser(sub, req.user.role))
    });
  } catch (err) {
    return next(err);
  }
});

// Single submission inspection (strict ownership/subject RBAC)
router.get('/submissions/:submissionId', async (req, res, next) => {
  try {
    const submission = await CodingSubmission.findById(req.params.submissionId)
      .populate('problemId', 'title difficulty points subjectId')
      .populate('studentId', 'name rollNumber email')
      .lean();
    if (!submission) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Submission not found.' });
    }

    if (req.user.role === 'STUDENT' && String(submission.studentId?._id || submission.studentId) !== String(req.user._id)) {
      return res.status(403).json({ error: 'FORBIDDEN', message: 'Cannot view another student’s submission.' });
    }
    if (req.user.role === 'FACULTY') {
      const ids = await getFacultySubjectIds(req.user._id);
      if (!ids.includes(String(submission.subjectId))) {
        return res.status(403).json({ error: 'FORBIDDEN', message: 'Not assigned to this subject.' });
      }
    }

    return res.json({ submission: sanitizeSubmissionForUser(submission, req.user.role) });
  } catch (err) {
    return next(err);
  }
});

// Personal coding profile, mastery & streak analytics
router.get('/analytics/me', async (req, res, next) => {
  try {
    const submissions = await CodingSubmission.find({ studentId: req.user._id })
      .populate('problemId', 'title difficulty tags points')
      .sort({ createdAt: -1 })
      .lean();

    const solvedByProblem = new Map();
    const languageCounts = {};
    const verdictCounts = {};
    const tagStats = {};
    const difficultySolved = { EASY: 0, MEDIUM: 0, HARD: 0 };
    const activeDaySet = new Set();

    for (const sub of submissions) {
      languageCounts[sub.language] = (languageCounts[sub.language] || 0) + 1;
      verdictCounts[sub.verdict] = (verdictCounts[sub.verdict] || 0) + 1;
      if (sub.createdAt) {
        activeDaySet.add(new Date(sub.createdAt).toISOString().slice(0, 10));
      }
      const prob = sub.problemId;
      if (prob && sub.verdict === 'ACCEPTED' && !solvedByProblem.has(String(prob._id))) {
        solvedByProblem.set(String(prob._id), prob);
        if (difficultySolved[prob.difficulty] !== undefined) {
          difficultySolved[prob.difficulty] += 1;
        }
        for (const tag of prob.tags || []) {
          tagStats[tag] = (tagStats[tag] || 0) + 1;
        }
      }
    }

    // Compute consecutive active day streak ending today or yesterday
    let streakDays = 0;
    const cursor = new Date();
    cursor.setUTCHours(0, 0, 0, 0);
    for (let i = 0; i < 365; i += 1) {
      const key = cursor.toISOString().slice(0, 10);
      if (activeDaySet.has(key)) {
        streakDays += 1;
      } else if (i > 0) {
        break;
      }
      cursor.setUTCDate(cursor.getUTCDate() - 1);
    }

    const totalPoints = [...solvedByProblem.values()].reduce((s, p) => s + (p.points || 0), 0);
    const acceptedCount = verdictCounts.ACCEPTED || 0;
    const acceptanceRate = submissions.length > 0 ? Number(((acceptedCount / submissions.length) * 100).toFixed(1)) : 0;

    return res.json({
      summary: {
        totalSubmissions: submissions.length,
        solvedProblems: solvedByProblem.size,
        totalPoints,
        acceptanceRate,
        streakDays
      },
      difficultySolved,
      languageDistribution: Object.entries(languageCounts).map(([language, count]) => ({ language, count })),
      verdictBreakdown: Object.entries(verdictCounts).map(([verdict, count]) => ({ verdict, count })),
      topicMastery: Object.entries(tagStats)
        .map(([tag, solved]) => ({ tag, solved }))
        .sort((a, b) => b.solved - a.solved)
        .slice(0, 10),
      recentSubmissions: submissions.slice(0, 10)
    });
  } catch (err) {
    return next(err);
  }
});

// Scoped Coding Leaderboard (real database aggregation)
router.get('/leaderboard', async (req, res, next) => {
  try {
    const authorizedSubjectIds = await getAuthorizedSubjectIds(req.user);
    const subFilter = {};
    if (authorizedSubjectIds !== null) {
      if (req.query.subjectId) {
        if (!authorizedSubjectIds.includes(String(req.query.subjectId))) {
          return res.status(403).json({ error: 'FORBIDDEN', message: 'Not authorized for this subject leaderboard.' });
        }
        subFilter.subjectId = req.query.subjectId;
      } else {
        subFilter.subjectId = { $in: authorizedSubjectIds };
      }
    } else if (req.query.subjectId) {
      subFilter.subjectId = req.query.subjectId;
    }

    const submissions = await CodingSubmission.find(subFilter)
      .populate('studentId', 'name rollNumber role')
      .populate('problemId', 'points')
      .lean();

    const byStudent = new Map();
    for (const sub of submissions) {
      if (!sub.studentId) continue;
      const uid = String(sub.studentId._id);
      if (!byStudent.has(uid)) {
        byStudent.set(uid, {
          studentId: uid,
          name: sub.studentId.name,
          rollNumber: sub.studentId.rollNumber || '',
          totalSubmissions: 0,
          acceptedSubmissions: 0,
          bestProblemPoints: new Map(),
          totalExecTime: 0
        });
      }
      const entry = byStudent.get(uid);
      entry.totalSubmissions += 1;
      entry.totalExecTime += Number(sub.executionTimeMs || 0);
      const pid = String(sub.problemId?._id || sub.problemId);
      const maxProblemPts = Number(sub.problemId?.points || 20);
      const earnedRatio = sub.maxScore > 0 ? Math.min(1, (sub.score || 0) / sub.maxScore) : sub.verdict === 'ACCEPTED' ? 1 : 0;
      const pts = Number((maxProblemPts * earnedRatio).toFixed(1));
      if (sub.verdict === 'ACCEPTED') {
        entry.acceptedSubmissions += 1;
      }
      const prevBest = entry.bestProblemPoints.get(pid) || { points: 0, solved: false };
      entry.bestProblemPoints.set(pid, {
        points: Math.max(prevBest.points, pts),
        solved: prevBest.solved || sub.verdict === 'ACCEPTED'
      });
    }

    const leaderboard = [...byStudent.values()]
      .map((entry) => {
        const problemEntries = [...entry.bestProblemPoints.values()];
        const totalPoints = Number(problemEntries.reduce((s, x) => s + x.points, 0).toFixed(1));
        const solvedCount = problemEntries.filter((x) => x.solved).length;
        const acceptanceRate =
          entry.totalSubmissions > 0
            ? Number(((entry.acceptedSubmissions / entry.totalSubmissions) * 100).toFixed(1))
            : 0;
        const avgTimeMs =
          entry.totalSubmissions > 0 ? Number((entry.totalExecTime / entry.totalSubmissions).toFixed(1)) : 0;
        return {
          studentId: entry.studentId,
          name: entry.name,
          rollNumber: entry.rollNumber,
          totalPoints,
          solvedCount,
          totalSubmissions: entry.totalSubmissions,
          acceptanceRate,
          avgTimeMs
        };
      })
      .sort((a, b) => b.totalPoints - a.totalPoints || b.solvedCount - a.solvedCount || a.avgTimeMs - b.avgTimeMs)
      .slice(0, 50)
      .map((row, idx) => ({ rank: idx + 1, ...row }));

    return res.json({ leaderboard });
  } catch (err) {
    return next(err);
  }
});

// ======================== CODING CONTESTS ========================
router.get('/contests', async (req, res, next) => {
  try {
    const authorizedSubjectIds = await getAuthorizedSubjectIds(req.user);
    const filter = {};
    if (authorizedSubjectIds !== null) {
      filter.subjectId = { $in: authorizedSubjectIds };
    }
    if (req.user.role === 'STUDENT') {
      filter.status = { $in: ['SCHEDULED', 'ACTIVE', 'ENDED'] };
    }

    const contests = await CodingContest.find(filter)
      .populate('subjectId', 'code name')
      .populate('problemIds', 'title difficulty points')
      .sort({ startTime: -1 })
      .lean();

    const uid = String(req.user._id);
    return res.json({
      contests: contests.map((c) => ({
        ...c,
        registeredCount: (c.registeredStudentIds || []).length,
        isRegistered: (c.registeredStudentIds || []).some((id) => String(id) === uid),
        registeredStudentIds: undefined
      }))
    });
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/contests',
  authorizeRoles('ADMIN', 'FACULTY'),
  validateBody(createContestSchema),
  async (req, res, next) => {
    try {
      if (req.user.role === 'FACULTY') {
        const ids = await getFacultySubjectIds(req.user._id);
        if (!ids.includes(String(req.body.subjectId))) {
          return res.status(403).json({ error: 'FORBIDDEN', message: 'Not assigned to this subject.' });
        }
      }

      const start = new Date(req.body.startTime);
      const end = new Date(req.body.endTime);
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
        return res.status(400).json({ error: 'INVALID_WINDOW', message: 'Contest endTime must be after startTime.' });
      }

      const created = await CodingContest.create({
        ...req.body,
        startTime: start,
        endTime: end,
        createdBy: req.user._id
      });

      await recordAudit({
        req,
        action: 'CODING_CONTEST_CREATED',
        entityType: 'CodingContest',
        entityId: created._id,
        metadata: { title: created.title }
      });

      const populated = await CodingContest.findById(created._id)
        .populate('subjectId', 'code name')
        .populate('problemIds', 'title difficulty points')
        .lean();
      return res.status(201).json({ contest: populated });
    } catch (err) {
      return next(err);
    }
  }
);

router.post('/contests/:id/register', authorizeRoles('STUDENT'), async (req, res, next) => {
  try {
    const contest = await CodingContest.findById(req.params.id);
    if (!contest) return res.status(404).json({ error: 'NOT_FOUND', message: 'Contest not found.' });

    const studentSubjectIds = await getStudentSubjectIds(req.user._id);
    if (!studentSubjectIds.includes(String(contest.subjectId))) {
      return res.status(403).json({ error: 'FORBIDDEN', message: 'Not enrolled in this contest subject.' });
    }
    if (contest.status === 'DRAFT' || contest.status === 'ENDED') {
      return res.status(400).json({ error: 'REGISTRATION_CLOSED', message: 'Registration is closed for this contest.' });
    }

    const already = contest.registeredStudentIds.some((id) => String(id) === String(req.user._id));
    if (!already) {
      contest.registeredStudentIds.push(req.user._id);
      await contest.save();
    }
    return res.json({ registered: true, registeredCount: contest.registeredStudentIds.length });
  } catch (err) {
    return next(err);
  }
});

router.get('/contests/:id/leaderboard', async (req, res, next) => {
  try {
    const contest = await CodingContest.findById(req.params.id).lean();
    if (!contest) return res.status(404).json({ error: 'NOT_FOUND', message: 'Contest not found.' });

    const authorizedSubjectIds = await getAuthorizedSubjectIds(req.user);
    if (authorizedSubjectIds !== null && !authorizedSubjectIds.includes(String(contest.subjectId))) {
      return res.status(403).json({ error: 'FORBIDDEN', message: 'Not authorized for this contest.' });
    }

    const submissions = await CodingSubmission.find({ contestId: contest._id })
      .populate('studentId', 'name rollNumber')
      .populate('problemId', 'points')
      .lean();

    const map = new Map();
    for (const sub of submissions) {
      if (!sub.studentId) continue;
      const uid = String(sub.studentId._id);
      if (!map.has(uid)) {
        map.set(uid, {
          studentId: uid,
          name: sub.studentId.name,
          rollNumber: sub.studentId.rollNumber || '',
          byProb: new Map(),
          submissions: 0
        });
      }
      const row = map.get(uid);
      row.submissions += 1;
      const pid = String(sub.problemId?._id || sub.problemId);
      const pts = sub.maxScore > 0 ? ((sub.score || 0) / sub.maxScore) * (sub.problemId?.points || 20) : 0;
      const prev = row.byProb.get(pid) || 0;
      if (pts > prev) row.byProb.set(pid, pts);
    }

    const rankings = [...map.values()]
      .map((r) => ({
        studentId: r.studentId,
        name: r.name,
        rollNumber: r.rollNumber,
        totalPoints: Number([...r.byProb.values()].reduce((s, v) => s + v, 0).toFixed(1)),
        problemsAttempted: r.byProb.size,
        submissions: r.submissions
      }))
      .sort((a, b) => b.totalPoints - a.totalPoints || a.submissions - b.submissions)
      .map((r, i) => ({ rank: i + 1, ...r }));

    return res.json({ contestTitle: contest.title, leaderboard: rankings });
  } catch (err) {
    return next(err);
  }
});

// AI Coding Coach (strictly RBAC checked + rate limited)
router.post('/problems/:id/ai-coach', codeExecRateLimiter, async (req, res, next) => {
  try {
    const problem = await CodingProblem.findById(req.params.id).lean();
    const authz = await authorizeProblemAccess(req, problem);
    if (!authz.allowed) {
      return res.status(authz.status).json({ error: authz.error, message: authz.message });
    }

    const { language = 'javascript', code = '', mode = 'hint', verdict = '', lastError = '', errorOutput = '' } = req.body || {};
    if (Buffer.byteLength(String(code), 'utf8') > EXECUTION_LIMITS.MAX_SOURCE_BYTES) {
      return res.status(400).json({ error: 'CODE_TOO_LARGE', message: 'Code exceeds 64KB limit.' });
    }

    const aiRes = await getCodingCoachHintAI({
      user: req.user,
      problemTitle: problem.title,
      problemDescription: problem.description,
      language,
      code,
      verdict: verdict || mode,
      errorOutput: errorOutput || lastError
    });

    return res.json({
      advisory: true,
      aiGenerated: true,
      mode,
      model: aiRes.model,
      ...aiRes.data
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
