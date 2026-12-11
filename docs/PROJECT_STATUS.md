# NSAFEE — Project Status & Architecture Audit

**Platform**: NSAFEE — Next-Generation Secure Academic Framework for Examination & Evaluation  
**Tagline**: *Proctor. Assess. Manage.*  
**Stack**: MongoDB + Mongoose · Express 5 · React 19 + Vite + Tailwind CSS v4 · Monaco Editor · WebSockets (`ws`) · Out-of-Process Code Execution Worker (+ Judge0 adapter) · MediaPipe Tasks Vision + Dlib-68 Compatible Biometrics · Google Gemini (`@google/genai`)

---

## 1. Current Architecture Overview

- **Backend (`/server/src`)**: Modular Express 5 REST API with Helmet, CORS, CSRF origin checks, NoSQL injection sanitization, express-rate-limit, Zod validation, JWT access tokens + HttpOnly refresh cookies with `tokenVersion` revocation, account lockout, and immutable `AuditLog` persistence.
- **Database (`/server/src/models`)**: 27 Mongoose schemas covering Users, Departments, Courses, Subjects, FacultyAssignments, Enrollments, Questions, Examinations, ExamAssignments, ExamAttempts, Evaluations, Results, ProctoringSessions, ProctoringEvents, ProctoringReviews, CodingProblems, CodingSubmissions, CodingContests, AcademicResources, ResourceChunks, Vivas, AIInteractions, Notifications, AuditLogs, SystemSettings, plus AutomationRules & AutomationRuns.
- **Frontend (`/client/src`)**: Role-separated shells (`AdminLayout`, `FacultyLayout`, `StudentLayout`, `ExamLayout`, `CodingArenaLayout`) with clean single-elevation enterprise UI, Monaco coding editor, dark-navy `NSAFE Browser` exam interface, floating `LIVE AI MONITORING` panel, and dynamic `ViolationModal`.
- **Testing (`/tests`)**: Vitest unit suite, Vitest + Supertest integration suite (against `mongodb-memory-server`), and Playwright E2E browser suite.

---

## 2. Repository Audit Findings

### Restored from Broken State
- Five deleted modules under `/client/src/services/proctoring/` (`cameraQualityAnalyzer.js`, `motionAnalyzer.js`, `audioAnalyzer.js`, `temporalEngine.js`, `visionPipeline.js`) broke `ExamTakePage.jsx`, `faceDetector.js`, and `tests/unit/backend.unit.test.js`. All five have been cleanly restored with full temporal persistence, cooldowns, permitted-object filtering, and technical-vs-behavioral separation.

### Working Core Modules (Verified Existing)
- Authentication (Admin bootstrap, Student registration, Login, Lockout, Forgot/Reset Password, Refresh rotation, Logout revocation, Change Password).
- Strict RBAC (`ADMIN`, `FACULTY`, `STUDENT`) with subject-level ownership checks and anti-IDOR protection.
- Academic Structure (Departments, Courses, Subjects, Faculty Assignments, Single & Bulk Student Enrollments).
- Question Bank (MCQ, Multi-Select, Short Answer, Descriptive, Coding, Viva) & AI Question Paper Generator.
- Examination Engine (Lifecycle, Server-Authoritative Timer, Autosave + Offline Recovery, Hybrid Quiz + Coding Exam, Reference-Screenshot NSAFE Browser UI).
- Sandboxed Out-of-Process Code Execution (`javascript`, `python`, `c`, `cpp`, plus Judge0 adapter and honest runtime reporting).
- AI Camera Proctoring, Live WebSocket Monitoring, Human Review Workflow, and Explainable Risk Scoring.
- Evaluation & Publishing Engine (Auto-MCQ + Auto-Coding + Manual Rubric Grading + Result Lock until Published).
- AI Viva Examiner & RAG Academic Assistant (with honest `503 AI_SERVICE_UNAVAILABLE` when `GEMINI_API_KEY` is not set).
- Notifications, Audit Logs, AI Config, and System Settings.

### Completed Enhancements & Proctoring Architecture Audit
1. **Independent Multi-Model Computer Vision**: Independent modules for face presence/absence, multiple persons, face position/framing (`partial`, `outOfFrame`, `tooClose`, `tooFar`), 3D head pose, iris eye gaze, blink/mouth biometrics, frame-difference motion, 21-pt hand landmarks (`HandLandmarker`), 33-pt upper-body posture (`PoseLandmarker`), multi-category object detection (phones, tablets, laptops, books, notes, paper, headphones, calculators, other people, additional devices) with faculty-configured permitted objects, camera obstruction, and camera quality — plus optional server-side Dlib + YOLOv8 worker fusion.
2. **Real Browser Event Detection & Honest SEB Disclosure**: Testable `browserIntegrityMonitor.js` handling fullscreen exit, visibility change, focus loss, copy/paste/cut, context menu, print, and DevTools shortcuts, with explicit disclosure that browser events do not prevent OS-level app switching and Safe Exam Browser / kiosk mode is required for OS lockdown.
3. **Explicit Failure Transparency & Policy Controls**: AI/model initialization errors, worker timeouts, and camera quality drops emit explicit technical events (`AI_ANALYSIS_UNAVAILABLE`, `MODEL_INITIALIZATION_FAILED`, `DETECTION_SERVICE_TIMEOUT`, `LOW_CAMERA_QUALITY`, `CAMERA_DISCONNECTED`) and mark monitoring incomplete rather than falsely clean. Focus losses never auto-terminate exams by default; warning thresholds, escalation policies, and mandatory human faculty review are configurable by Admins and Faculty.
4. **Multi-Signal Explainable Risk Engine**: Combines severity, confidence, duration, frequency with diminishing returns, policy weights, permitted-object filtering, camera-quality uncertainty dampening, multi-signal event correlation bonuses, and plain-language summary explanations.
5. **Platform Operations & Credential Security**: Admin Automations, role-scoped Reports & safe CSV exports, Faculty My Students & syllabus editing, protected Student Profiles, Admin password reset, zero committed secrets, empty `.env.example` secret entries, and cryptographically random ephemeral JWT fallbacks.

---

## 3. Testing & Verification Status
- **Build & Lint**: `compile_applet` PASSED · `eslint . --max-warnings 0` PASSED (0 warnings).
- **Unit Suite**: 34/34 PASSED (including dedicated independent detector & browser-listener test suite `tests/unit/proctoring.detectors.test.js`).
- **Integration Suite**: 13/13 PASSED (including RBAC, anti-IDOR, failure transparency, server cooldown deduplication, risk correlation, and focus-loss non-termination).
- **Playwright E2E Suite**: 6/6 PASSED across Admin, Faculty, Student, Coding Arena, Bulk CSV + Recovery, and Unified Hybrid Proctored Exam workflows.

