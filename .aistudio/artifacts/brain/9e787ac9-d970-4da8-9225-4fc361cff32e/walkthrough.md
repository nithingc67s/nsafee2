# Security Summary

We completed a full code-level security review and hardening pass across NSAFEE's backend APIs, code execution engine, authentication flows, file uploads, and frontend workspaces.

### Key Fixes Applied
- **Isolated Code Execution Engine:** Replaced in-process JavaScript execution (`node:vm`) with a bounded concurrency execution queue (`server/src/services/codeExecutionQueue.js`) and an out-of-process isolated worker (`server/src/workers/codeExecutionWorker.js`). Untrusted JavaScript, Python 3, C, and C++ code now runs in separate child processes with stripped environment variables (no app secrets), private temporary directories deleted after every run, 64KB source/input/output caps, OS resource limits (`prlimit` / Python `resource` / Node heap limit), and wall-clock process-group termination on timeouts. A pluggable external container judge adapter (`CODE_JUDGE_URL`) is also included for dedicated container isolation in production.
- **Closed Cross-Subject and Cross-Exam Access Gaps:** Fixed query-parameter overrides in Coding Arena (`?subjectId=`), Live Proctoring (`?examId=`), and Evaluation Queue (`?examId=`) where a user could request records outside their assigned subjects or enrolled courses. Added a shared problem-access guard enforcing enrollment, published status, hidden test-case stripping, and per-user execution rate limiting across `/problems`, `/run`, `/submit`, and `/ai-coach`.
- **Hardened Origin Checks & Account Protection:** Replaced loose prefix origin checks with exact URL origin matching against `Host`/`X-Forwarded-Host` and configured `CORS_ORIGINS` to block lookalike domain attacks. Added brute-force login lockout (5 failed attempts triggers a 15-minute lock returning HTTP 423) and single-use hashed password reset tokens that immediately revoke all prior sessions.
- **Strict File Upload & CSV Export Controls:** Added extension and MIME allowlisting (`.pdf`, `.docx`, `.txt`, `.md`) on academic resource uploads and formula-escaping on exported CSV files.

---

## PoC Verification

All security fixes were verified with live automated proof-of-concept tests in `tests/unit/backend.unit.test.js` and `tests/integration/api.integration.test.js` (`npm test` -> **20/20 passed**):

1. **Sandbox Secret & Filesystem Isolation PoC:** Executed untrusted JS attempting to read `process.env.JWT_ACCESS_SECRET` and `require('node:fs').readFileSync('/etc/passwd')` -> Verified secret returns empty/isolated and `node:fs` import is blocked with `RUNTIME_ERROR`.
2. **Infinite Loop DoS Termination PoC:** Executed `while (true) {}` with `timeLimitMs: 350` -> Verified isolated child process group is terminated cleanly and returns `TIME_LIMIT_EXCEEDED` without blocking the Express server.
3. **Coding Arena Cross-Subject & Unpublished Problem IDOR PoC:** Authenticated student enrolled only in CS301 requested `GET /api/coding/problems?subjectId=<DS502>` and attempted `POST /api/coding/problems/<draftId>/run` -> Verified both are rejected with HTTP `403 FORBIDDEN`.
4. **Faculty Proctoring & Evaluation Exam IDOR PoC:** Authenticated faculty assigned only to DS502 requested `GET /api/proctoring/live?examId=<CS301Exam>` and `GET /api/evaluations?examId=<CS301Exam>` -> Verified both are rejected with HTTP `403 FORBIDDEN`.
5. **Origin Prefix Spoofing PoC:** Sent cookie-authenticated `POST /api/auth/refresh` with `Origin: http://localhost:3000.evil.com` -> Verified rejection with HTTP `403 CSRF_REJECTED`.
6. **Malicious Upload Rejection PoC:** Uploaded `payload.sh` (`application/x-sh`) to `POST /api/ai/resources/upload` -> Verified rejection with HTTP `400`.
7. **Brute-Force Lockout & Session Revocation PoC:** Submitted 5 invalid passwords -> Verified 5th attempt returns HTTP `423 ACCOUNT_LOCKED`; completed password reset via hashed token -> Verified prior JWT is immediately revoked (`401`) and new password logs in cleanly (`200`).
