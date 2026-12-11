# Security Summary

NSAFEE implements defense-in-depth across authentication, authorization, input handling, WebSocket telemetry, and AI/database boundaries:

- **Authentication & Session Security:**
  - Passwords hashed with `bcryptjs` (salt rounds: 12); `passwordHash` is excluded from default Mongoose projections (`select: false`).
  - Access JWTs are kept exclusively in client memory (`client/src/services/api.js`) and never stored in `localStorage` or `sessionStorage`.
  - Refresh tokens are issued as `HttpOnly`, `SameSite=Lax` (`Secure` in production) cookies (`nsafee_refresh`) and rotated on `POST /api/auth/refresh`.
  - `User.tokenVersion` is embedded in every JWT and incremented on logout and password changes, immediately revoking all previously issued tokens.
  - Public self-registration is locked to `STUDENT` accounts; `POST /api/auth/bootstrap-admin` succeeds only when zero `ADMIN` accounts exist and returns `403` thereafter.
- **Role-Based & Resource-Scoped Authorization:**
  - Every protected endpoint enforces deny-by-default middleware (`authenticateUser`, `authorizeRoles`, `authorizePermissions`, `authorizeFacultyAssignment`, `authorizeStudentOwnership`, `authorizeExamAccess`).
  - Faculty operations are strictly scoped to active `FacultyAssignment` subject records; students are scoped to active `Enrollment` / `ExamAssignment` and own records.
  - WebSocket connections (`/ws`) validate JWT signature, active user status, and `tokenVersion` before subscribing clients to role- and subject-filtered proctoring broadcasts.
- **Input Validation, Injection Defense & Transport Hardening:**
  - `helmet` security headers, explicit allowlisted `cors` (never wildcard with credentials), and `express-rate-limit` on auth and general API routes.
  - Recursive `sanitizeRequestMiddleware` strips `$`-prefixed operators, dotted keys, and prototype-pollution keys (`__proto__`, `constructor`, `prototype`) from `req.body`, `req.query`, and `req.params`.
  - Strict Zod schemas validate all request bodies and reject malformed payloads with `400 VALIDATION_ERROR`.
  - CSRF `Origin`/`Referer` validation protects state-changing cookie-authenticated endpoints.
  - Uploaded PDF/DOCX/TXT academic files are parsed in-memory with strict MIME/size bounds and scrubbed against instruction-override patterns before RAG retrieval.
- **Fail-Closed Operational Guarantees:**
  - Disconnected MongoDB causes operational `/api/*` routes to return HTTP `503 DB_UNAVAILABLE` instead of synthetic fallback responses.
  - Missing `GEMINI_API_KEY` or disabled AI configuration causes `/api/ai/*` routes to return HTTP `503 AI_SERVICE_UNAVAILABLE`.

## PoC Verification

All security boundaries below were verified against the live Express/MongoDB stack (`tests/integration/api.integration.test.js`) and real Chromium browser (`tests/system/app.e2e.spec.js`):

1. **Privilege Escalation & Cross-Subject Access Control (Verified — Blocked with `403`):**
   - An authenticated `STUDENT` requesting `GET /api/users` receives `403 FORBIDDEN`.
   - An authenticated `FACULTY` member assigned only to `CS301`/`CS304` attempting to create questions or inspect exams belonging to `DS502` receives `403 FORBIDDEN`.
   - In Chromium E2E, a logged-in `FACULTY` navigating directly to `/admin/users` is blocked by `ProtectedRoute` and redirected to `/unauthorized`.
2. **NoSQL Operator Injection & Prototype Pollution Defense (Verified — Sanitized & Rejected):**
   - Unit and integration tests pass nested objects containing `$gt`, `$ne`, dotted paths, and `__proto__` keys through `sanitizeObject` / `sanitizeRequestMiddleware` and `POST /api/auth/login`; dangerous keys are stripped recursively and invalid login payloads return `400 VALIDATION_ERROR`.
3. **Immediate Session Revocation via `tokenVersion` (Verified — Rejected with `401`):**
   - After calling `POST /api/auth/logout`, replaying the previously valid Bearer access token on `GET /api/auth/me` is rejected with `401 UNAUTHORIZED` because `decoded.tokenVersion !== user.tokenVersion`.
4. **Exam Answer-Key Isolation & Unpublished Result Confidentiality (Verified):**
   - `GET /api/exams/:id` strips `correctAnswers`, `modelAnswer`, and `rubric` whenever `req.user.role === 'STUDENT'`.
   - `GET /api/evaluations/results/mine` returns zero rows before Faculty explicitly publishes exam results (`POST /api/evaluations/exams/:examId/publish-results`), and only returns the authenticated student's own records once published.
5. **Fail-Closed Database & AI Availability (Verified — Returns `503`):**
   - With `GEMINI_API_KEY` unset, `POST /api/ai/questions/generate` returns HTTP `503` with `error: 'AI_SERVICE_UNAVAILABLE'`.
   - When MongoDB is disconnected, `requireDatabase` returns HTTP `503` with `error: 'DB_UNAVAILABLE'`.
