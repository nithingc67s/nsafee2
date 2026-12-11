# NSAFEE — REST API & WebSocket Documentation

Base URL: `/api` (all operational endpoints behind `requireDatabase`).

- **Health & Auth (`/api/health`, `/api/auth/*`):** `GET /health`, `GET /auth/bootstrap-status`, `POST /auth/bootstrap-admin`, `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `GET /auth/me`, `PATCH /auth/profile`, `POST /auth/change-password`.
- **Users (`/api/users/*`):** `GET /`, `POST /`, `PATCH /:id`, `DELETE /:id` (Admin full CRUD; Faculty student lookup).
- **Academics (`/api/academics/*`):** CRUD for `/departments`, `/courses`, `/subjects`, `/faculty-assignments`, `/enrollments` with role-scoped subject reads.
- **Question Bank (`/api/questions/*`):** `GET /`, `POST /`, `PATCH /:id`, `DELETE /:id` scoped to Faculty's assigned subjects.
- **Examinations (`/api/exams/*`):** `GET /`, `GET /:id` (answer keys stripped for Students), `POST /`, `PATCH /:id`, `POST /:id/transition`, `POST /:id/assign`, `POST /:id/start`, `GET /:id/attempt`, `PUT /:id/attempt/save`, `POST /:id/submit`.
- **Evaluations & Results (`/api/evaluations/*`):** `GET /`, `GET /:id`, `POST /:id/ai-assist`, `PATCH /:id`, `POST /exams/:examId/publish-results`, `GET /results/mine`, `GET /results/exam/:examId`.
- **Proctoring (`/api/proctoring/*` & `/ws`):** `POST /events`, `POST /heartbeat`, `GET /live`, `GET /sessions/:sessionId`, `POST /sessions/:sessionId/warn`, `POST /sessions/:sessionId/terminate`, `GET /reviews`, `POST /sessions/:sessionId/review`.
- **AI Generator, RAG & Viva (`/api/ai/*`):** `POST /questions/generate`, `POST /questions/approve-save`, `GET /resources`, `POST /resources/upload`, `DELETE /resources/:id`, `POST /rag/ask`, `GET/POST /vivas`, `GET /vivas/:id`, `POST /vivas/:id/start`, `POST /vivas/:id/answer`, `POST /vivas/:id/review`.
- **Analytics, Notifications & Admin Ops:** `GET /analytics/{admin,faculty,student}`, `GET /notifications`, `PATCH /notifications/:id/read`, `POST /notifications/read-all`, `POST /notifications/announce`, `GET/PATCH /admin/settings`, `GET /admin/audit-logs`, `GET /admin/ai-interactions`.
