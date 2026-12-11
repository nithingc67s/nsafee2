import http from 'node:http';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  checkJudge0Health,
  clearJudge0Cache,
  evaluateTestCasesWithJudge0,
  fetchJudge0Languages,
  mapJudge0LanguagesToNsafee,
  normalizeExecutionOutput,
  pollJudge0Submission,
  submitToJudge0
} from '../../server/src/services/judge0Service.js';
import { executeCodeAgainstCases, resolveActiveProvider } from '../../server/src/services/executionService.js';

function createMockJudge0Server() {
  const submissions = new Map();
  let nextTokenSeq = 1;
  let mode = 'normal'; // normal | rate_limit | invalid_token | auth_required | always_processing | partial_languages
  let expectedApiKey = '';
  const recordedRequests = [];

  const fullLanguages = [
    { id: 48, name: 'C (GCC 7.4.0)' },
    { id: 50, name: 'C (GCC 9.2.0)' },
    { id: 52, name: 'C++ (GCC 7.4.0)' },
    { id: 54, name: 'C++ (GCC 9.2.0)' },
    { id: 62, name: 'Java (OpenJDK 13.0.1)' },
    { id: 91, name: 'Java (JDK 17.0.6)' },
    { id: 63, name: 'JavaScript (Node.js 12.14.0)' },
    { id: 93, name: 'JavaScript (Node.js 18.15.0)' },
    { id: 70, name: 'Python (2.7.17)' },
    { id: 71, name: 'Python (3.8.1)' },
    { id: 92, name: 'Python (3.11.2)' }
  ];

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url, 'http://127.0.0.1');
    let bodyRaw = '';
    for await (const chunk of req) {
      bodyRaw += chunk;
    }
    recordedRequests.push({
      method: req.method,
      pathname: urlObj.pathname,
      search: urlObj.search,
      headers: { ...req.headers },
      body: bodyRaw ? JSON.parse(bodyRaw) : null
    });

    if (expectedApiKey && req.headers['x-auth-token'] !== expectedApiKey) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Unauthorized' }));
    }

    if (mode === 'rate_limit') {
      res.writeHead(429, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ message: 'Too Many Requests' }));
    }

    if (req.method === 'GET' && (urlObj.pathname === '/languages/' || urlObj.pathname === '/languages')) {
      const list =
        mode === 'partial_languages'
          ? fullLanguages.filter((l) => !/^Java\s*\(/i.test(l.name))
          : fullLanguages;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(list));
    }

    if (req.method === 'GET' && urlObj.pathname === '/about') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ version: '1.13.1', homepage: 'https://judge0.com' }));
    }

    if (req.method === 'POST' && urlObj.pathname === '/submissions') {
      if (mode === 'invalid_token') {
        res.writeHead(201, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({}));
      }
      const payload = bodyRaw ? JSON.parse(bodyRaw) : {};
      const token = `tok-${nextTokenSeq++}`;
      submissions.set(token, {
        payload,
        pollCount: 0
      });
      res.writeHead(201, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ token }));
    }

    if (req.method === 'GET' && urlObj.pathname.startsWith('/submissions/')) {
      const token = decodeURIComponent(urlObj.pathname.replace('/submissions/', ''));
      const entry = submissions.get(token);
      if (!entry) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'Not found' }));
      }
      entry.pollCount += 1;

      if (mode === 'always_processing') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ status: { id: 2, description: 'Processing' } }));
      }

      // Simulate realistic Judge0 async queue -> processing -> completed lifecycle
      if (entry.pollCount === 1) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ status: { id: 1, description: 'In Queue' } }));
      }
      if (entry.pollCount === 2) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ status: { id: 2, description: 'Processing' } }));
      }

      const code = String(entry.payload.source_code || '');
      const stdin = String(entry.payload.stdin || '').trim();

      if (code.includes('COMPILE_ERR')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(
          JSON.stringify({
            stdout: null,
            stderr: null,
            compile_output: 'Main.java:1: error: class, interface, or enum expected\n',
            time: '0.000',
            memory: 0,
            status: { id: 6, description: 'Compilation Error' }
          })
        );
      }
      if (code.includes('TLE_ERR')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(
          JSON.stringify({
            stdout: '',
            stderr: '',
            compile_output: null,
            time: '2.001',
            memory: 4096,
            status: { id: 5, description: 'Time Limit Exceeded' }
          })
        );
      }
      if (code.includes('MLE_ERR')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(
          JSON.stringify({
            stdout: '',
            stderr: 'std::bad_alloc: Out of memory',
            compile_output: null,
            message: 'Memory limit exceeded',
            time: '0.120',
            memory: 131072,
            status: { id: 12, description: 'Runtime Error (Other)' }
          })
        );
      }
      if (code.includes('RUNTIME_ERR')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(
          JSON.stringify({
            stdout: '',
            stderr: 'ZeroDivisionError: division by zero\n',
            compile_output: null,
            time: '0.015',
            memory: 3420,
            status: { id: 11, description: 'Runtime Error (NZEC)' }
          })
        );
      }

      // Evaluate simple sum or partial output for deterministic test cases
      const nums = stdin.split(/\s+/).map(Number).filter((n) => !Number.isNaN(n));
      let out = '';
      if (code.includes('PARTIAL_ONLY_FIRST')) {
        out = stdin === '2 3' ? '5\r\n' : '999\r\n';
      } else if (code.includes('WRONG_OUT')) {
        out = '0\n';
      } else if (nums.length >= 2) {
        out = `${nums[0] + nums[1]}   \r\n\n`;
      } else {
        out = `${stdin}\n`;
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(
        JSON.stringify({
          stdout: out,
          stderr: null,
          compile_output: null,
          time: '0.024',
          memory: 5120,
          status: { id: 3, description: 'Accepted' }
        })
      );
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Not Found' }));
  });

  return {
    server,
    recordedRequests,
    setMode(next) {
      mode = next;
    },
    setExpectedApiKey(key) {
      expectedApiKey = key;
    },
    reset() {
      mode = 'normal';
      expectedApiKey = '';
      submissions.clear();
      recordedRequests.length = 0;
    }
  };
}

describe('Judge0 CE Service Unit Tests', () => {
  const mock = createMockJudge0Server();
  let baseUrl = '';
  const prevEnv = {};

  beforeAll(async () => {
    await new Promise((resolve) => mock.server.listen(0, '127.0.0.1', resolve));
    const addr = mock.server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  beforeEach(() => {
    prevEnv.CODE_JUDGE_URL = process.env.CODE_JUDGE_URL;
    prevEnv.CODE_JUDGE_API_KEY = process.env.CODE_JUDGE_API_KEY;
    prevEnv.CODE_JUDGE_TIMEOUT = process.env.CODE_JUDGE_TIMEOUT;
    prevEnv.CODE_JUDGE_POLL_INTERVAL_MS = process.env.CODE_JUDGE_POLL_INTERVAL_MS;
    prevEnv.CODE_EXECUTION_PROVIDER = process.env.CODE_EXECUTION_PROVIDER;

    process.env.CODE_JUDGE_URL = baseUrl;
    process.env.CODE_JUDGE_API_KEY = '';
    process.env.CODE_JUDGE_TIMEOUT = '5000';
    process.env.CODE_JUDGE_POLL_INTERVAL_MS = '25';
    process.env.CODE_EXECUTION_PROVIDER = 'judge0';
    mock.reset();
    clearJudge0Cache();
  });

  afterEach(() => {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    clearJudge0Cache();
  });

  afterAll(async () => {
    await new Promise((resolve) => mock.server.close(resolve));
  });

  it('dynamically maps Judge0 /languages/ to the newest versions of JS, Java, Python 3, C, and C++', () => {
    const mapped = mapJudge0LanguagesToNsafee([
      { id: 50, name: 'C (GCC 9.2.0)' },
      { id: 54, name: 'C++ (GCC 9.2.0)' },
      { id: 62, name: 'Java (OpenJDK 13.0.1)' },
      { id: 91, name: 'Java (JDK 17.0.6)' },
      { id: 63, name: 'JavaScript (Node.js 12.14.0)' },
      { id: 93, name: 'JavaScript (Node.js 18.15.0)' },
      { id: 70, name: 'Python (2.7.17)' },
      { id: 71, name: 'Python (3.8.1)' },
      { id: 92, name: 'Python (3.11.2)' }
    ]);

    expect(mapped.availableLanguages).toEqual(['javascript', 'java', 'python', 'c', 'cpp']);
    expect(mapped.languages.javascript.judge0LanguageId).toBe(93);
    expect(mapped.languages.java.judge0LanguageId).toBe(91);
    expect(mapped.languages.python.judge0LanguageId).toBe(92);
    expect(mapped.languages.c.judge0LanguageId).toBe(50);
    expect(mapped.languages.cpp.judge0LanguageId).toBe(54);
  });

  it('fetches live languages and omits unavailable languages instead of faking them', async () => {
    mock.setMode('partial_languages');
    const discovery = await fetchJudge0Languages({ forceRefresh: true });
    expect(discovery.healthy).toBe(true);
    expect(discovery.version).toBe('1.13.1');
    expect(discovery.availableLanguages).toContain('javascript');
    expect(discovery.availableLanguages).toContain('python');
    expect(discovery.availableLanguages).not.toContain('java');
    expect(discovery.languages.java.available).toBe(false);
    expect(discovery.languages.java.judge0LanguageId).toBeNull();
  });

  it('submits asynchronously with wait=false, sends optional auth key, and polls until terminal status', async () => {
    mock.setExpectedApiKey('secret-judge0-token');
    process.env.CODE_JUDGE_API_KEY = 'secret-judge0-token';

    const { token } = await submitToJudge0({
      sourceCode: 'console.log(5)',
      languageId: 93,
      stdin: '2 3',
      cpuTimeLimitSec: 2,
      memoryLimitKb: 131072
    });
    expect(token).toMatch(/^tok-/);

    const postReq = mock.recordedRequests.find((r) => r.method === 'POST' && r.pathname === '/submissions');
    expect(postReq.search).toBe('?base64_encoded=false&wait=false');
    expect(postReq.headers['x-auth-token']).toBe('secret-judge0-token');
    expect(postReq.body.language_id).toBe(93);

    const result = await pollJudge0Submission(token, { maxWaitMs: 4000, pollIntervalMs: 25 });
    expect(result.status.id).toBe(3);
    expect(result.pollAttempts).toBe(3); // 1: In Queue -> 2: Processing -> 3: Accepted
    expect(normalizeExecutionOutput(result.stdout)).toBe('5');
  });

  it('normalizes CRLF, trailing spaces, and trailing blank lines consistently', () => {
    expect(normalizeExecutionOutput('1 2 3   \r\n4 5\t \r\n\r\n')).toBe('1 2 3\n4 5');
    expect(normalizeExecutionOutput('  hello world  \n')).toBe('hello world');
  });

  it('evaluates multiple test cases with weighted scores and strictly masks hidden test cases', async () => {
    const cases = [
      { input: '2 3', expectedOutput: '5', isHidden: false, weight: 1 },
      { input: 'SECRET_10 20', expectedOutput: '30', isHidden: true, weight: 3 }
    ];

    const accepted = await evaluateTestCasesWithJudge0({
      language: 'javascript',
      code: '/* valid sum */',
      testCases: [
        { input: '2 3', expectedOutput: '5', isHidden: false, weight: 1 },
        { input: '10 20', expectedOutput: '30', isHidden: true, weight: 3 }
      ],
      hideHiddenDetails: true
    });
    expect(accepted.provider).toBe('JUDGE0');
    expect(accepted.verdict).toBe('ACCEPTED');
    expect(accepted.passedCount).toBe(2);
    expect(accepted.score).toBe(4);
    expect(accepted.maxScore).toBe(4);
    expect(accepted.executionTimeMs).toBeGreaterThan(0);
    expect(accepted.memoryKb).toBe(5120);

    const hiddenCase = accepted.testResults.find((tr) => tr.isHidden);
    expect(hiddenCase.input).toBe('[Hidden Test Case]');
    expect(hiddenCase.expectedOutput).toBe('[Hidden]');
    expect(hiddenCase.actualOutput).toBe('[Passed]');

    // Partial acceptance
    const partial = await evaluateTestCasesWithJudge0({
      language: 'python',
      code: 'PARTIAL_ONLY_FIRST',
      testCases: cases,
      hideHiddenDetails: true
    });
    expect(partial.verdict).toBe('PARTIAL_ACCEPTED');
    expect(partial.passedCount).toBe(1);
    expect(partial.score).toBe(1);
    expect(partial.maxScore).toBe(4);
    expect(partial.testResults[1].actualOutput).toBe('[Hidden]');
  });

  it('accurately classifies Compilation Error, Runtime Error, TLE, MLE, and Wrong Answer', async () => {
    const cases = [
      { input: '2 3', expectedOutput: '5', isHidden: false, weight: 1 },
      { input: '4 5', expectedOutput: '9', isHidden: true, weight: 2 }
    ];

    const ce = await evaluateTestCasesWithJudge0({ language: 'java', code: 'COMPILE_ERR', testCases: cases });
    expect(ce.verdict).toBe('COMPILATION_ERROR');
    expect(ce.errorOutput).toContain('Main.java');
    expect(ce.testResults.length).toBe(1); // short-circuits on compilation error

    const re = await evaluateTestCasesWithJudge0({ language: 'python', code: 'RUNTIME_ERR', testCases: cases });
    expect(re.verdict).toBe('RUNTIME_ERROR');
    expect(re.errorOutput).toContain('ZeroDivisionError');

    const tle = await evaluateTestCasesWithJudge0({ language: 'cpp', code: 'TLE_ERR', testCases: cases });
    expect(tle.verdict).toBe('TIME_LIMIT_EXCEEDED');

    const mle = await evaluateTestCasesWithJudge0({ language: 'c', code: 'MLE_ERR', testCases: cases });
    expect(mle.verdict).toBe('MEMORY_LIMIT_EXCEEDED');

    const wa = await evaluateTestCasesWithJudge0({ language: 'javascript', code: 'WRONG_OUT', testCases: cases });
    expect(wa.verdict).toBe('WRONG_ANSWER');
    expect(wa.passedCount).toBe(0);
  });

  it('handles polling timeouts, rate limits, missing tokens, invalid languages, and unreachable Judge0 without host fallback', async () => {
    // 1. Polling timeout
    mock.setMode('always_processing');
    await expect(
      evaluateTestCasesWithJudge0({
        language: 'javascript',
        code: 'console.log(1)',
        testCases: [{ input: '', expectedOutput: '1', isHidden: false }],
        timeoutMs: 1000,
        pollIntervalMs: 40
      })
    ).rejects.toMatchObject({ statusCode: 504, code: 'EXECUTION_POLL_TIMEOUT' });

    // 2. HTTP 429 rate limit
    mock.setMode('rate_limit');
    clearJudge0Cache();
    await expect(
      submitToJudge0({ sourceCode: 'print(1)', languageId: 92 })
    ).rejects.toMatchObject({ statusCode: 429, code: 'EXECUTION_RATE_LIMITED' });

    // 3. Missing token response
    mock.setMode('invalid_token');
    await expect(
      submitToJudge0({ sourceCode: 'print(1)', languageId: 92 })
    ).rejects.toMatchObject({ statusCode: 502, code: 'EXECUTION_TOKEN_ERROR' });

    // 4. Invalid language
    mock.setMode('normal');
    clearJudge0Cache();
    await expect(
      evaluateTestCasesWithJudge0({
        language: 'ruby',
        code: 'puts 1',
        testCases: [{ input: '', expectedOutput: '1', isHidden: false }]
      })
    ).rejects.toMatchObject({ statusCode: 400, code: 'INVALID_LANGUAGE' });

    // 5. Judge0 unreachable -> health reports OFFLINE and executeCodeAgainstCases NEVER falls back to host
    process.env.CODE_JUDGE_URL = 'http://127.0.0.1:1';
    clearJudge0Cache();
    expect(resolveActiveProvider()).toBe('JUDGE0');
    const health = await checkJudge0Health({ forceRefresh: true });
    expect(health.healthy).toBe(false);
    expect(health.status).toBe('OFFLINE');
    expect(health.CODE_JUDGE_API_KEY).toBeUndefined();

    await expect(
      executeCodeAgainstCases({
        language: 'javascript',
        code: 'function solve() { return "5"; }',
        testCases: [{ input: '2 3', expectedOutput: '5', isHidden: false }]
      })
    ).rejects.toMatchObject({ statusCode: 503, code: 'EXECUTION_SERVICE_UNAVAILABLE' });
  });
});
