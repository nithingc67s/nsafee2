# NSAFEE Security Audit & Hardening Summary

## Resolved High & Critical Issues

1. **Isolated Code Execution Architecture (`server/src/workers/codeExecutionWorker.js`, `server/src/services/codeExecutionQueue.js`):**
   - Removed in-process `node:vm` execution completely.
   - Untrusted submissions now pass through a bounded concurrency FIFO queue (`MAX_CONCURRENT_JOBS = 2`, `MAX_QUEUE_DEPTH = 30`) into out-of-process isolated child processes (`shell: false`, `detached: true`) with stripped environment variables (zero application secrets), isolated `0700` temporary working directories removed unconditionally in `finally`, 64KB source/input/output caps, `prlimit` OS CPU/memory/file-size limits for compiled C/C++, Python `resource` + import blocker, Node `--max-old-space-size` + `Module._load` blocker, and wall-clock process-group `SIGKILL` termination.
   - Includes pluggable `CODE_JUDGE_URL` external container judge adapter for dedicated network-isolated container execution in production.
2. **Eliminated Cross-Subject & Cross-Exam Data Access (IDOR):**
   - `server/src/routes/codingRoutes.js`: Enforced shared `authorizeProblemAccess` across `/problems`, `/problems/:id`, `/run`, `/submit`, `/ai-coach`, `/bookmark`, and `/submissions/:submissionId`; intersected `req.query.subjectId` with authorized subjects (`403 FORBIDDEN` on unauthorized access); enforced published state for students.
   - `server/src/routes/proctoringRoutes.js`: Intersected `req.query.examId` against faculty's authorized exam IDs (`403 FORBIDDEN` on unassigned exams).
   - `server/src/routes/evaluationRoutes.js`: Intersected `req.query.examId` against faculty's authorized exam IDs (`403 FORBIDDEN` on unassigned exams).
3. **Authentication, Session & CSRF Hardening:**
   - Exact `new URL(origin).origin` validation against `Host`/`X-Forwarded-Host` and `CORS_ORIGINS` in `server/src/middleware/authMiddleware.js`, blocking prefix-spoofed origins (e.g. `http://localhost:3000.evil.com`).
   - Account lockout after 5 consecutive failed sign-in attempts (`423 ACCOUNT_LOCKED` for 15 minutes, audit-logged).
   - Cryptographic single-use SHA-256 hashed password reset tokens (`POST /api/auth/forgot-password`, `POST /api/auth/reset-password`) that revoke all active sessions (`tokenVersion++`).
4. **File Upload & CSV Export Hardening:**
   - Added strict extension (`.pdf`, `.docx`, `.txt`, `.md`) and MIME allowlist on RAG uploads (`server/src/routes/aiRoutes.js`) with clean `400` error handling (`server/src/middleware/errorMiddleware.js`).
   - Added spreadsheet formula-injection escaping (`=`, `+`, `-`, `@`) on `GET /api/users/export-csv`.
   - Added IPv6-safe `ipKeyGenerator` on `codeExecRateLimiter`.

## Production Prerequisites (External Infrastructure)

- External container-isolated judge (`CODE_JUDGE_URL`) for high-throughput adversarial exam environments.
- Managed MongoDB cluster (`MONGODB_URI`) and strong `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET`.
- External SMTP provider (`SMTP_HOST`) for delivering password reset links in production (`NODE_ENV=production` never returns reset tokens in HTTP responses).
- Reverse proxy TLS termination and `NODE_ENV=production` so Vite dev middleware is never exposed.
