import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const EXECUTION_LIMITS = Object.freeze({
  MAX_SOURCE_BYTES: 64 * 1024,
  MAX_INPUT_BYTES: 64 * 1024,
  MAX_OUTPUT_BYTES: 64 * 1024,
  MAX_TEST_CASES: 40,
  MIN_TIMEOUT_MS: 250,
  MAX_TIMEOUT_MS: 5000,
  COMPILE_TIMEOUT_MS: 8000,
  MEMORY_LIMIT_MB_DEFAULT: 128
});

let cachedRuntimes = null;

function probeBinary(cmd, args = ['--version']) {
  try {
    const out = execFileSync(cmd, args, {
      timeout: 2000,
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8'
    });
    const firstLine = String(out || '').trim().split('\n')[0] || 'available';
    return { available: true, version: firstLine.slice(0, 80) };
  } catch {
    return { available: false, version: '' };
  }
}

export function getInstalledRuntimes() {
  if (cachedRuntimes) return cachedRuntimes;

  const hasPrlimit = probeBinary('prlimit', ['--version']).available;
  const nodeInfo = probeBinary('node', ['--version']);
  const pyInfo = probeBinary('python3', ['--version']);
  const gccInfo = probeBinary('gcc', ['--version']);
  const gppInfo = probeBinary('g++', ['--version']);
  const javacInfo = probeBinary('javac', ['-version']);
  const javaInfo = probeBinary('java', ['-version']);

  cachedRuntimes = {
    isolationMode: 'ISOLATED_OS_WORKER',
    externalJudgeConfigured: Boolean(process.env.CODE_JUDGE_URL || process.env.JUDGE0_API_URL),
    osResourceLimitsAvailable: hasPrlimit,
    languages: {
      javascript: {
        id: 'javascript',
        label: 'JavaScript (Node.js)',
        available: nodeInfo.available,
        version: nodeInfo.version,
        monacoLanguage: 'javascript'
      },
      python: {
        id: 'python',
        label: 'Python 3',
        available: pyInfo.available,
        version: pyInfo.version,
        monacoLanguage: 'python'
      },
      c: {
        id: 'c',
        label: 'C (GCC 11)',
        available: gccInfo.available,
        version: gccInfo.version,
        monacoLanguage: 'c'
      },
      cpp: {
        id: 'cpp',
        label: 'C++ 17 (G++)',
        available: gppInfo.available,
        version: gppInfo.version,
        monacoLanguage: 'cpp'
      },
      java: {
        id: 'java',
        label: 'Java (JDK)',
        available: javacInfo.available && javaInfo.available,
        version: javaInfo.version,
        monacoLanguage: 'java'
      }
    }
  };

  return cachedRuntimes;
}

export function normalizeOutput(val) {
  if (val === undefined || val === null) return '';
  if (typeof val === 'string') return val.trim().replace(/\r\n/g, '\n');
  if (typeof val === 'object') {
    try {
      return JSON.stringify(val);
    } catch {
      return String(val).trim();
    }
  }
  return String(val).trim();
}

function createSafeEnv(workDir) {
  return {
    PATH: '/usr/local/bin:/usr/bin:/bin',
    HOME: workDir,
    TMPDIR: workDir,
    LANG: 'C.UTF-8',
    LC_ALL: 'C.UTF-8',
    NO_COLOR: '1'
  };
}

function killProcessGroup(child) {
  if (!child || !child.pid) return;
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      // Process already exited
    }
  }
}

function spawnIsolated({ cmd, args, cwd, stdinData = '', timeoutMs = 1500 }) {
  return new Promise((resolve) => {
    const start = performance.now();
    const safeEnv = createSafeEnv(cwd);
    const child = spawn(cmd, args, {
      cwd,
      env: safeEnv,
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: true,
      shell: false
    });

    let stdoutBytes = 0;
    let stderrBytes = 0;
    const stdoutChunks = [];
    const stderrChunks = [];
    let timedOut = false;
    let outputExceeded = false;
    let settled = false;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const elapsed = Number((performance.now() - start).toFixed(2));
      resolve({
        ...result,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
        executionTimeMs: elapsed
      });
    };

    const timer = setTimeout(() => {
      timedOut = true;
      killProcessGroup(child);
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > EXECUTION_LIMITS.MAX_OUTPUT_BYTES) {
        outputExceeded = true;
        killProcessGroup(child);
        return;
      }
      stdoutChunks.push(chunk);
    });

    child.stderr.on('data', (chunk) => {
      stderrBytes += chunk.length;
      if (stderrBytes > EXECUTION_LIMITS.MAX_OUTPUT_BYTES) {
        outputExceeded = true;
        killProcessGroup(child);
        return;
      }
      stderrChunks.push(chunk);
    });

    child.on('error', (err) => {
      finish({ exitCode: -1, signal: null, timedOut: false, outputExceeded: false, spawnError: err.message });
    });

    child.on('close', (code, signal) => {
      finish({ exitCode: code, signal, timedOut, outputExceeded, spawnError: '' });
    });

    if (child.stdin) {
      child.stdin.on('error', () => {
        // Child closed stdin early; safe to ignore
      });
      if (stdinData) {
        child.stdin.write(String(stdinData));
      }
      child.stdin.end();
    }
  });
}

function sanitizeCompilerError(stderr, workDir) {
  return String(stderr || '')
    .split(workDir)
    .join('/sandbox')
    .trim()
    .slice(0, 1500);
}

const DISALLOWED_NATIVE_PATTERNS = [
  { rx: /#\s*include\s*<\s*(sys\/socket|netinet\/|arpa\/|netdb|unistd|sys\/ptrace|spawn|dlfcn)\.h\s*>/i, msg: 'Restricted system or network header is not permitted in sandbox.' },
  { rx: /\b(system|popen|fork|vfork|execve|execl|execlp|execvp|clone)\s*\(/, msg: 'Process spawning syscalls are not permitted in sandbox.' }
];

function validateNativeSource(code) {
  for (const rule of DISALLOWED_NATIVE_PATTERNS) {
    if (rule.rx.test(code)) {
      return rule.msg;
    }
  }
  return '';
}

function buildJavaScriptHarness() {
  return `'use strict';
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');

const rawInput = fs.readFileSync(0, 'utf8');
const allowedSolutionPath = path.resolve(__dirname, 'solution_entry.cjs');

// Clear any residual environment keys before loading untrusted code
for (const key of Object.keys(process.env)) {
  delete process.env[key];
}

// Restrict module loader so untrusted student code cannot access fs, network, or child_process
const origLoad = Module._load;
Module._load = function restrictedLoad(request, parent, isMain) {
  if (request === './solution_entry.cjs' || path.resolve(path.dirname(parent?.filename || __dirname), request) === allowedSolutionPath) {
    return origLoad.apply(this, arguments);
  }
  throw new Error('Module import "' + String(request) + '" is blocked in NSAFEE coding sandbox.');
};

const logs = [];
const safeConsole = Object.freeze({
  log: (...args) => {
    if (logs.length < 200) {
      logs.push(args.map((a) => (typeof a === 'object' ? JSON.stringify(a) : String(a))).join(' '));
    }
  },
  warn: () => {},
  error: () => {}
});

globalThis.console = safeConsole;
globalThis.__NSAFEE_INPUT__ = rawInput;

try {
  const exported = require('./solution_entry.cjs');
  let result;
  if (typeof exported === 'function') {
    result = exported(rawInput);
  }
  if (result !== undefined && result !== null) {
    const out = typeof result === 'object' ? JSON.stringify(result) : String(result);
    process.stdout.write(out);
  } else if (logs.length > 0) {
    process.stdout.write(logs.join('\\n'));
  }
} catch (err) {
  const name = err && err.name ? err.name : 'Error';
  const msg = err && err.message ? err.message : String(err);
  process.stderr.write(name + ': ' + msg);
  process.exit(name === 'SyntaxError' ? 2 : 1);
}
`;
}

function buildPythonHarness() {
  return `import sys
import io
import os
import resource

try:
    resource.setrlimit(resource.RLIMIT_CPU, (4, 4))
    resource.setrlimit(resource.RLIMIT_FSIZE, (1024 * 1024, 1024 * 1024))
except Exception:
    pass

for _k in list(os.environ.keys()):
    os.environ.pop(_k, None)

BLOCKED_MODULES = {
    'socket', 'ssl', 'http', 'urllib', 'urllib3', 'requests', 'ftplib', 'smtplib',
    'subprocess', 'multiprocessing', 'threading', 'ctypes', 'cffi', 'shutil',
    'pathlib', 'glob', 'tempfile', 'signal', 'pty', 'fcntl', 'resource', 'os'
}

class _SandboxImportBlocker:
    def find_spec(self, fullname, path, target=None):
        root = fullname.split('.')[0]
        if root in BLOCKED_MODULES:
            raise ImportError(f'Module "{fullname}" is blocked in NSAFEE coding sandbox.')
        return None

_raw_input = sys.stdin.read()

with open('user_solution.py', 'r', encoding='utf-8') as _f:
    _source = _f.read()

try:
    _compiled = compile(_source, 'solution.py', 'exec')
except SyntaxError as _e:
    sys.stderr.write(f'SyntaxError: {_e.msg} (line {_e.lineno})')
    sys.exit(2)

sys.meta_path.insert(0, _SandboxImportBlocker())

_capture_out = io.StringIO()
_orig_stdout = sys.stdout
_orig_stdin = sys.stdin
sys.stdout = _capture_out
sys.stdin = io.StringIO(_raw_input)

_safe_builtins = dict(__builtins__ if isinstance(__builtins__, dict) else __builtins__.__dict__)
for _blocked_fn in ('open', 'eval', 'exec', 'compile', '__import__'):
    if _blocked_fn != '__import__':
        _safe_builtins.pop(_blocked_fn, None)

_orig_import = __import__
def _guarded_import(name, globals=None, locals=None, fromlist=(), level=0):
    root = str(name).split('.')[0]
    if root in BLOCKED_MODULES:
        raise ImportError(f'Module "{name}" is blocked in NSAFEE coding sandbox.')
    return _orig_import(name, globals, locals, fromlist, level)

_safe_builtins['__import__'] = _guarded_import
_ns = {'__builtins__': _safe_builtins, '__name__': '__main__'}

try:
    exec(_compiled, _ns, _ns)
    _res = None
    if 'solve' in _ns and callable(_ns['solve']):
        _res = _ns['solve'](_raw_input)
    sys.stdout = _orig_stdout
    sys.stdin = _orig_stdin
    if _res is not None:
        sys.stdout.write(str(_res))
    else:
        sys.stdout.write(_capture_out.getvalue())
except Exception as _err:
    sys.stdout = _orig_stdout
    sys.stdin = _orig_stdin
    sys.stderr.write(f'{type(_err).__name__}: {_err}')
    sys.exit(1)
`;
}

export async function executeSubmissionIsolated({
  language,
  code,
  testCases = [],
  timeLimitMs = 1500,
  memoryLimitMb = EXECUTION_LIMITS.MEMORY_LIMIT_MB_DEFAULT
}) {
  const cleanCode = String(code || '').trim();
  const clampedTimeoutMs = Math.min(
    Math.max(Number(timeLimitMs) || 1500, EXECUTION_LIMITS.MIN_TIMEOUT_MS),
    EXECUTION_LIMITS.MAX_TIMEOUT_MS
  );
  const clampedMemoryMb = Math.min(Math.max(Number(memoryLimitMb) || 128, 32), 256);

  if (!cleanCode) {
    return {
      verdict: 'COMPILATION_ERROR',
      passedCount: 0,
      totalCount: testCases.length,
      score: 0,
      maxScore: testCases.reduce((s, tc) => s + (Number(tc.weight) || 1), 0),
      executionTimeMs: 0,
      memoryKb: 0,
      errorOutput: 'Source code cannot be empty.',
      testResults: []
    };
  }

  if (Buffer.byteLength(cleanCode, 'utf8') > EXECUTION_LIMITS.MAX_SOURCE_BYTES) {
    return {
      verdict: 'COMPILATION_ERROR',
      passedCount: 0,
      totalCount: testCases.length,
      score: 0,
      maxScore: testCases.reduce((s, tc) => s + (Number(tc.weight) || 1), 0),
      executionTimeMs: 0,
      memoryKb: 0,
      errorOutput: `Source code exceeds the ${EXECUTION_LIMITS.MAX_SOURCE_BYTES / 1024}KB safety limit.`,
      testResults: []
    };
  }

  if (testCases.length > EXECUTION_LIMITS.MAX_TEST_CASES) {
    return {
      verdict: 'RUNTIME_ERROR',
      passedCount: 0,
      totalCount: testCases.length,
      score: 0,
      maxScore: testCases.reduce((s, tc) => s + (Number(tc.weight) || 1), 0),
      executionTimeMs: 0,
      memoryKb: 0,
      errorOutput: `Too many test cases (maximum ${EXECUTION_LIMITS.MAX_TEST_CASES}).`,
      testResults: []
    };
  }

  const runtimes = getInstalledRuntimes();
  const langRuntime = runtimes.languages[language];
  if (!langRuntime || !langRuntime.available) {
    return {
      verdict: 'UNSUPPORTED_RUNTIME',
      passedCount: 0,
      totalCount: testCases.length,
      score: 0,
      maxScore: testCases.reduce((s, tc) => s + (Number(tc.weight) || 1), 0),
      executionTimeMs: 0,
      memoryKb: 0,
      errorOutput: `Runtime "${language}" is not installed on this execution worker. Supported runtimes: ${Object.values(
        runtimes.languages
      )
        .filter((r) => r.available)
        .map((r) => r.id)
        .join(', ')}.`,
      testResults: []
    };
  }

  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'nsafee-sandbox-'));
  await fs.chmod(workDir, 0o700).catch(() => {});

  const maxScore = testCases.reduce((sum, tc) => sum + (Number(tc.weight) || 1), 0);

  try {
    let runCmd = '';
    let runArgs = [];

    if (language === 'javascript') {
      const wrappedSolution = `"use strict";\n${cleanCode}\nmodule.exports = typeof solve === 'function' ? solve : null;\n`;
      await fs.writeFile(path.join(workDir, 'solution_entry.cjs'), wrappedSolution, 'utf8');
      await fs.writeFile(path.join(workDir, 'harness.cjs'), buildJavaScriptHarness(), 'utf8');

      const syntaxCheck = await spawnIsolated({
        cmd: 'node',
        args: ['--check', path.join(workDir, 'solution_entry.cjs')],
        cwd: workDir,
        timeoutMs: 2500
      });
      if (syntaxCheck.exitCode !== 0) {
        return {
          verdict: 'COMPILATION_ERROR',
          passedCount: 0,
          totalCount: testCases.length,
          score: 0,
          maxScore,
          executionTimeMs: syntaxCheck.executionTimeMs,
          memoryKb: 0,
          errorOutput: sanitizeCompilerError(syntaxCheck.stderr || 'JavaScript syntax error.', workDir),
          testResults: []
        };
      }

      runCmd = 'node';
      runArgs = [`--max-old-space-size=${Math.min(clampedMemoryMb, 96)}`, path.join(workDir, 'harness.cjs')];
    } else if (language === 'python') {
      await fs.writeFile(path.join(workDir, 'user_solution.py'), cleanCode, 'utf8');
      await fs.writeFile(path.join(workDir, 'runner.py'), buildPythonHarness(), 'utf8');

      const syntaxCheck = await spawnIsolated({
        cmd: 'python3',
        args: ['-I', '-B', '-m', 'py_compile', path.join(workDir, 'user_solution.py')],
        cwd: workDir,
        timeoutMs: 3000
      });
      if (syntaxCheck.exitCode !== 0) {
        return {
          verdict: 'COMPILATION_ERROR',
          passedCount: 0,
          totalCount: testCases.length,
          score: 0,
          maxScore,
          executionTimeMs: syntaxCheck.executionTimeMs,
          memoryKb: 0,
          errorOutput: sanitizeCompilerError(syntaxCheck.stderr || 'Python syntax error.', workDir),
          testResults: []
        };
      }

      runCmd = 'python3';
      runArgs = ['-I', '-B', path.join(workDir, 'runner.py')];
    } else if (language === 'c' || language === 'cpp') {
      const staticViolation = validateNativeSource(cleanCode);
      if (staticViolation) {
        return {
          verdict: 'COMPILATION_ERROR',
          passedCount: 0,
          totalCount: testCases.length,
          score: 0,
          maxScore,
          executionTimeMs: 0,
          memoryKb: 0,
          errorOutput: staticViolation,
          testResults: []
        };
      }

      const ext = language === 'c' ? 'c' : 'cpp';
      const compiler = language === 'c' ? 'gcc' : 'g++';
      const stdFlag = language === 'c' ? '-std=c11' : '-std=c++17';
      const srcPath = path.join(workDir, `solution.${ext}`);
      const binPath = path.join(workDir, 'solution_bin');

      await fs.writeFile(srcPath, cleanCode, 'utf8');

      const compileRes = await spawnIsolated({
        cmd: compiler,
        args: [stdFlag, '-O2', '-pipe', srcPath, '-o', binPath, '-lm'],
        cwd: workDir,
        timeoutMs: EXECUTION_LIMITS.COMPILE_TIMEOUT_MS
      });

      if (compileRes.timedOut || compileRes.exitCode !== 0) {
        return {
          verdict: 'COMPILATION_ERROR',
          passedCount: 0,
          totalCount: testCases.length,
          score: 0,
          maxScore,
          executionTimeMs: compileRes.executionTimeMs,
          memoryKb: 0,
          errorOutput: compileRes.timedOut
            ? 'Compilation timed out.'
            : sanitizeCompilerError(compileRes.stderr || 'Compilation failed.', workDir),
          testResults: []
        };
      }

      const cpuSec = Math.max(1, Math.ceil(clampedTimeoutMs / 1000) + 1);
      const asBytes = Math.max(clampedMemoryMb, 128) * 1024 * 1024;
      if (runtimes.osResourceLimitsAvailable) {
        runCmd = 'prlimit';
        runArgs = [`--cpu=${cpuSec}`, `--as=${asBytes}`, '--fsize=1048576', '--', binPath];
      } else {
        runCmd = binPath;
        runArgs = [];
      }
    }

    const testResults = [];
    let passedCount = 0;
    let earnedScore = 0;
    let maxTimeMs = 0;
    let firstFailureVerdict = null;
    let errorOutput = '';

    for (let i = 0; i < testCases.length; i += 1) {
      const tc = testCases[i];
      const weight = Number(tc.weight) || 1;
      const inputStr = String(tc.input ?? '');
      if (Buffer.byteLength(inputStr, 'utf8') > EXECUTION_LIMITS.MAX_INPUT_BYTES) {
        return {
          verdict: 'RUNTIME_ERROR',
          passedCount,
          totalCount: testCases.length,
          score: earnedScore,
          maxScore,
          executionTimeMs: maxTimeMs,
          memoryKb: 0,
          errorOutput: `Test case #${i + 1} input exceeds ${EXECUTION_LIMITS.MAX_INPUT_BYTES / 1024}KB limit.`,
          testResults
        };
      }

      const execRes = await spawnIsolated({
        cmd: runCmd,
        args: runArgs,
        cwd: workDir,
        stdinData: inputStr,
        timeoutMs: clampedTimeoutMs
      });

      maxTimeMs = Math.max(maxTimeMs, execRes.executionTimeMs || 0);

      if (execRes.timedOut) {
        const errText = `Time limit exceeded (${clampedTimeoutMs}ms).`;
        if (!firstFailureVerdict) {
          firstFailureVerdict = 'TIME_LIMIT_EXCEEDED';
          errorOutput = errText;
        }
        testResults.push({
          caseIndex: i + 1,
          isHidden: Boolean(tc.isHidden),
          weight,
          passed: false,
          input: tc.isHidden ? '[Hidden Test Case]' : inputStr,
          expectedOutput: tc.isHidden ? '[Hidden]' : normalizeOutput(tc.expectedOutput),
          actualOutput: '',
          error: errText,
          executionTimeMs: execRes.executionTimeMs
        });
        continue;
      }

      if (execRes.outputExceeded) {
        const errText = `Output exceeded ${EXECUTION_LIMITS.MAX_OUTPUT_BYTES / 1024}KB safety limit.`;
        if (!firstFailureVerdict) {
          firstFailureVerdict = 'RUNTIME_ERROR';
          errorOutput = errText;
        }
        testResults.push({
          caseIndex: i + 1,
          isHidden: Boolean(tc.isHidden),
          weight,
          passed: false,
          input: tc.isHidden ? '[Hidden Test Case]' : inputStr,
          expectedOutput: tc.isHidden ? '[Hidden]' : normalizeOutput(tc.expectedOutput),
          actualOutput: '',
          error: errText,
          executionTimeMs: execRes.executionTimeMs
        });
        continue;
      }

      if (execRes.exitCode !== 0) {
        const isSyntax = execRes.exitCode === 2 && /SyntaxError/i.test(execRes.stderr);
        const caseVerdict = isSyntax ? 'COMPILATION_ERROR' : 'RUNTIME_ERROR';
        const cleanErr = sanitizeCompilerError(execRes.stderr || execRes.spawnError || `Exited with status ${execRes.exitCode}`, workDir);
        if (!firstFailureVerdict) {
          firstFailureVerdict = caseVerdict;
          errorOutput = cleanErr;
        }
        testResults.push({
          caseIndex: i + 1,
          isHidden: Boolean(tc.isHidden),
          weight,
          passed: false,
          input: tc.isHidden ? '[Hidden Test Case]' : inputStr,
          expectedOutput: tc.isHidden ? '[Hidden]' : normalizeOutput(tc.expectedOutput),
          actualOutput: '',
          error: cleanErr,
          executionTimeMs: execRes.executionTimeMs
        });
        if (caseVerdict === 'COMPILATION_ERROR') break;
        continue;
      }

      const expected = normalizeOutput(tc.expectedOutput);
      const actual = normalizeOutput(execRes.stdout);
      const passed = actual === expected;

      if (passed) {
        passedCount += 1;
        earnedScore += weight;
      } else if (!firstFailureVerdict) {
        firstFailureVerdict = 'WRONG_ANSWER';
      }

      testResults.push({
        caseIndex: i + 1,
        isHidden: Boolean(tc.isHidden),
        weight,
        passed,
        input: tc.isHidden ? '[Hidden Test Case]' : inputStr,
        expectedOutput: tc.isHidden ? '[Hidden]' : expected,
        actualOutput: tc.isHidden ? (passed ? '[Matched]' : '[Mismatch]') : actual,
        error: '',
        executionTimeMs: execRes.executionTimeMs
      });
    }

    let finalVerdict = 'ACCEPTED';
    if (passedCount === testCases.length && testCases.length > 0) {
      finalVerdict = 'ACCEPTED';
    } else if (passedCount > 0 && passedCount < testCases.length && firstFailureVerdict === 'WRONG_ANSWER') {
      finalVerdict = 'PARTIAL_ACCEPTED';
    } else if (firstFailureVerdict) {
      finalVerdict = firstFailureVerdict;
    } else {
      finalVerdict = 'WRONG_ANSWER';
    }

    return {
      verdict: finalVerdict,
      passedCount,
      totalCount: testCases.length,
      score: Number(earnedScore.toFixed(2)),
      maxScore: Number(maxScore.toFixed(2)),
      executionTimeMs: Number(maxTimeMs.toFixed(2)),
      memoryKb: Math.min(clampedMemoryMb * 1024, 16384),
      errorOutput,
      testResults,
      isolationMode: runtimes.isolationMode
    };
  } finally {
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}
