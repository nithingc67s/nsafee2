# NSAFEE — System Architecture

**Tagline:** *Proctor. Assess. Manage.*

## 1. Architectural Overview
NSAFEE is implemented as a **100% pure JavaScript (ESM)** full-stack MERN + AI Proctoring & Academic Management platform with zero TypeScript files or compilers anywhere in the repository.

- **Frontend (`client/src/`):** React 19, Vite 6, Tailwind CSS v4 (`@tailwindcss/vite`), React Router v7 role-protected SPA routes, Axios in-memory JWT + `HttpOnly` refresh cookie client, `@mediapipe/tasks-vision` face detection, and authenticated `/ws` WebSocket client.
- **Backend (`server/src/`):** Node.js ESM + Express 5 + Mongoose 9 serving 11 domain routers under `/api/*`, authenticated `/ws` WebSocket proctoring hub, modular Gemini AI provider (`gemini-4-hydrogen` + `gemini-embedding-2`), and Vite dev middleware / static production `dist/` hosting on port `3000`.
- **Database (MongoDB):** 18 canonical collections covering identity, academics, question bank, examinations, attempts, evaluations, results, proctoring telemetry & human reviews, RAG resources/chunks, AI vivas, notifications, audit logs, and system settings.

## 2. Core Data Flows
1. **Authentication:** bcryptjs password verification → signed `HttpOnly` refresh cookie + in-memory access JWT → `tokenVersion` revocation on logout/password change.
2. **Fail-Closed Availability:** `requireDatabase` enforces HTTP `503 DB_UNAVAILABLE` when MongoDB is disconnected; `aiProvider.js` enforces HTTP `503 AI_SERVICE_UNAVAILABLE` when `GEMINI_API_KEY` is unset or AI is disabled.
3. **9-State Examination Lifecycle:** `DRAFT` → `SCHEDULED` → `PUBLISHED` → `IN_PROGRESS` → `COMPLETED` → `EVALUATION_PENDING` → `EVALUATED` → `RESULTS_PUBLISHED` (or `CANCELLED`), validated server-side and recorded in `AuditLog`.
4. **Live Proctoring & Human Review:** Browser events stream to `POST /api/proctoring/events` with cooldown dedupe, update explainable `riskBreakdown`, broadcast over `/ws` strictly to Admin/assigned Faculty, and require a persisted `ProctoringReview` decision before integrity status changes.
