# 08. BIT MCA Review 3 — Final Project Demonstration Checklist

**Evaluation Target:** BIT MCA Review 3 — Presentation & Live Technical Demonstration (5 Marks)  
**Rule:** Every demonstration step below uses the **real running NSAFEE application** and **actual executed test evidence**. Zero mocked popups, zero fabricated screenshots, zero unverified claims.

---

## Pre-Demonstration Readiness Check (2 Minutes Before Review)

- [ ] Confirm server is running and healthy: `curl http://127.0.0.1:3000/api/health` -> verify `status: "ok"`, `database.connected: true`, `aiConfigured: true`.
- [ ] Confirm same-origin assets are served cleanly: `/monaco/vs/loader.js` (`200`) and `/mediapipe-wasm/vision_wasm_internal.js` (`200`).
- [ ] Prepare two browser profiles/windows (e.g., Chrome Window 1 for Faculty/Admin, Incognito Window 2 for Student) so live WebRTC proctoring can be demonstrated side-by-side in real time.
- [ ] Keep `/docs/review3/` open for instant evaluator inspection of test cases, defect log, and traceability matrix.

### Verified Seeded Demo Accounts

| Role | Email | Password | Assigned Scope |
| --- | --- | --- | --- |
| **Admin** | `admin@nsafee.edu` | `Admin@1234` | Institution-wide access (Users, Academics, AI Config, Automations, Audit Logs, Reports) |
| **Faculty** | `faculty@nsafee.edu` | `Faculty@1234` | Assigned to `CS301` (Data Structures) & `CS304` (Operating Systems) |
| **Student 1** | `student@nsafee.edu` | `Student@1234` | Enrolled in `CS301`, `CS304` (`Aarav Menon · CSE-2026-014`) |
| **Student 2** | `sofia.student@nsafee.edu` | `Student@1234` | Enrolled in `CS301`, `CS304` (`Sofia Lindqvist · CSE-2026-029`) |

---

## 10-Stage Live Technical Demonstration Script (12–15 Minutes)

### Stage 1 — Project Overview & Architecture (1.5 min)
- [ ] Introduce **NSAFEE (*Proctor. Assess. Manage.*)** — unified MERN academic intelligence platform combining secure examination delivery, dual-engine AI proctoring, real-time WebRTC monitoring, Coding Arena, and a shared LangChain.js + Gemini + MongoDB Vector Search AI engine.
- [ ] Highlight architectural security highlights: pure JS/JSX codebase, JWT access + HttpOnly refresh cookie rotation with `tokenVersion` revocation, strict subject-scoped RBAC, out-of-process isolated code execution worker (zero `node:vm`), and same-origin Monaco/MediaPipe hosting.

### Stage 2 — Admin, Faculty & Student RBAC Workflows (1.5 min)
- [ ] **Admin (`admin@nsafee.edu`):** Show `/admin/dashboard` KPIs & charts, `/admin/academics` (Departments/Courses/Subjects), `/admin/users` (CSV bulk import/export), `/admin/audit-logs`, and `/admin/ai-config`.
- [ ] **RBAC Proof:** Sign in as Faculty (`faculty@nsafee.edu`), manually navigate to `/admin/users` -> show immediate block & `/unauthorized` redirect (backed by `403 FORBIDDEN` API enforcement).

### Stage 3 — Examination Creation & Student Execution (2 min)
- [ ] **Faculty (`/faculty/exams`):** Open Exam Builder, demonstrate hybrid Quiz + Coding structure, proctoring policy toggles (permitted objects, thresholds), preview mode, and deploy lock.
- [ ] **Student (`student@nsafee.edu` in Window 2 -> `/student/exams`):** Launch exam readiness screen, show mandatory camera/mic verification and proctoring consent gate, enter distraction-free `ExamTakePage`, answer a question (observe live autosave indicator), and show the floating AI monitoring panel.

### Stage 4 — Live AI Proctoring & Real-Time Student Video + Microphone Monitoring (2.5 min)
- [ ] **Student Window:** Demonstrate real microphone level meter (`audioAnalyzer.js`), turn head away / cover camera briefly to show `TECHNICAL_WARNING` vs `BEHAVIORAL_WARNING` separation (with `ViolationModal` and non-accusatory wording).
- [ ] **Faculty Window (`/faculty/monitoring`):** Show the **Multi-Student Live Video Proctoring Dashboard** displaying the student's actual live WebRTC webcam feed, camera/mic/face telemetry badges, 2/3/4/5-column grid switcher, Detail View fullscreen inspection, and private Faculty Proctor Notes.
- [ ] Close/reopen Student tab (or submit exam) to demonstrate instant `CAMERA_ISSUE` / `SUBMITTED` state update.

### Stage 5 — Risk Analysis, Faculty Review & Evaluation Publishing (1.5 min)
- [ ] **Faculty (`/faculty/reviews`):** Open a proctoring review record, show the explainable advisory risk breakdown (signal group scores, correlation explanation, zero-risk technical warnings), and dismiss a false-positive event to show live risk recalculation.
- [ ] **Faculty (`/faculty/evaluations`):** Show auto-graded objective/coding marks, manual rubric scoring, and explicit **Publish Results** lock -> verify Student can then view grades under `/student/results`.

### Stage 6 — AI Question Paper Generator (1 min)
- [ ] **Faculty (`/faculty/ai-generator`):** Select `CS301`, specify topic (`AVL Trees`), Bloom level, difficulty, and marks -> generate structured questions live via Gemini (`gemini-4-hydrogen`), demonstrate mandatory Faculty review/edit before approving into the Question Bank or exporting PDF.

### Stage 7 — AI Viva Examiner (1 min)
- [ ] **Faculty (`/faculty/viva`) & Student (`/student/viva`):** Show RAG-grounded viva session configuration, multi-turn student viva evaluation (4-dimension rubric), and Faculty review/publish controls.

### Stage 8 — Shared RAG Academic Study Assistant (1 min)
- [ ] **Student (`/study/rag`):** Ask a subject-grounded question (*"What is an AVL tree balance factor and what rotations restore balance?"*) -> show grounded answer with **verified source citation** (`citations: 1`).
- [ ] Ask an out-of-syllabus question (*"What is the recipe for Italian tiramisu?"*) -> demonstrate the **zero-hallucination insufficient-context refusal** (`insufficientContext: true, citations: 0`).

### Stage 9 — Coding Arena (1.5 min)
- [ ] **Student (`/coding`):** Open *Two Sum Index Pair* in the same-origin Monaco Editor, run sample tests (`Run Code` -> `200 ACCEPTED`), switch to Python or demonstrate blocked sandbox import (`require('fs')` -> `RUNTIME_ERROR`), then show **Contests**, **Leaderboard**, **My Analytics**, and **AI Coach**.

### Stage 10 — Real Testing Evidence & Quality Metrics (1.5 min)
- [ ] Present the live verified testing summary from `/docs/review3/`:
  - **Unit Tests:** `50 / 50 PASS` (5 files, `16.23s`)
  - **Integration Tests:** `18 / 18 PASS` (3 files, `31.74s`)
  - **System / Playwright E2E Tests:** `9 / 9 PASS` (2 specs including real WebRTC + Web Audio + Hybrid Exam)
  - **Static Analysis & Build:** `eslint . --max-warnings 0` (`0 errors, 0 warnings`), `vite build` (`PASS`), Pure JS/JSX (`0` TypeScript files)
  - **Defect Closure:** Walk evaluators through `06_DEFECT_AND_VALIDATION_REPORT.md` (`DEF-001`–`DEF-008` — including real bugs caught and fixed like the `ChartCard` dashboard crash, Faculty roster disconnect race, cross-origin Monaco `Script error.`, Judge0 fallback, and concurrent Mongoose `VersionError` fix).
- [ ] State external production prerequisites honestly (external MongoDB Atlas `$vectorSearch` index, dedicated Judge0 container cluster, LiveKit SFU/TURN for large cohorts, SMTP server, and production JWT secrets).

---

## Likely BIT MCA Viva Questions & Concise Technical Answers

1. **Why not use `node:vm` for the Coding Arena?**  
   `node:vm` is not a security sandbox and shares the Express process memory/event loop. NSAFEE uses a bounded FIFO execution queue (`codeExecutionQueue.js`) spawning isolated out-of-process child workers (`shell: false`, stripped env vars, `0700` temp dirs, `prlimit` CPU/memory caps, module/import blockers, and wall-clock `SIGKILL`) plus a pluggable Judge0 CE adapter.
2. **How do you prevent AI proctoring from falsely accusing students with poor lighting or brief head movements?**  
   NSAFEE separates `TECHNICAL_WARNING` (0 risk penalty) from `BEHAVIORAL_WARNING` and `SECURITY_VIOLATION`, enforces temporal persistence + cooldown deduplication in `temporalEngine.js`, dampens risk under poor camera quality, never auto-terminates solely on focus losses, and treats risk scores strictly as advisory inputs for human Faculty review with false-positive dismissal.
3. **How does the RAG engine prevent hallucinations?**  
   Chunks are scoped strictly by RBAC-authorized `subjectId`, prompt injections are filtered, retrieval enforces a similarity threshold, and Gemini returns structured JSON validated by Zod (`insufficientContext` + `citedChunkIndices`) verified against actual retrieved chunks before display.
4. **How do live student webcams reach the Faculty dashboard without storing video files on disk?**  
   Students publish live `MediaStream` tracks over WebRTC peer connections signaled through Socket.IO (`socketHub.js`) with short-lived role-scoped media JWTs (`proctoringMediaToken.js`). Video frames stream peer-to-peer and are never persisted to server storage.
