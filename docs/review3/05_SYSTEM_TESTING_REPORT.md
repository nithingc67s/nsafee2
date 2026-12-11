# 05. System Testing Report (End-to-End Browser Verification) — NSAFEE

**Evaluation Target:** BIT MCA Review 3 — Testing (System & E2E Testing Component)  
**Test Runner:** Playwright `v1.65.1` (Headless Chromium, real WebRTC loopback peer connections, fake camera/microphone media streams, production `dist/` static build served by unified Express + MongoDB + Socket.IO server)  
**Execution Result:** **9 / 9 Playwright E2E System Tests PASSED (0 Failed, 0 Flaky) + 31 / 31 Full-Route Browser Crawl PASSED (0 JS/HTTP Errors)**

---

## Automated Playwright System Suite Results

### Spec 1: `tests/system/app.e2e.spec.js` — **7 / 7 PASS (Duration: 2.1m)**

| # | Test Scenario | Duration | Verified End-to-End Behavior | Status |
| :---: | --- | :---: | --- | :---: |
| 1 | `Admin workflow: login, dashboard KPIs, users management, and academics view` | `3.7s` | Admin signs in, dashboard KPI cards & charts load from MongoDB, `/admin/users` and `/admin/academics` render live records | **PASS** |
| 2 | `Faculty workflow: dashboard, question bank, exams, live monitoring, and RBAC boundary` | `4.4s` | Faculty signs in, views dashboard, question bank, exams, live monitoring, and is cleanly redirected to `/unauthorized` when attempting `/admin/users` | **PASS** |
| 3 | `Student workflow: exam readiness consent, live proctored exam, autosave, and final submission` | `8.5s` | Student completes readiness checks, accepts proctoring consent, starts exam, answers questions with autosave, and submits cleanly | **PASS** |
| 4 | `Coding Arena workflow: isolated runtime selector, Run & Submit evaluation verdict, and Leaderboard/Analytics tabs` | `9.3s` | Student selects problem, switches runtime, runs sample tests & submits against hidden tests with real verdicts, inspects Leaderboard & Analytics | **PASS** |
| 5 | `Admin Bulk CSV User Import and Forgot Password recovery workflow` | `7.7s` | Admin imports users via CSV upload, verifies accounts created; tests Forgot Password recovery UI workflow | **PASS** |
| 6 | `Unified Hybrid Assessment workflow: Faculty designs Quiz + Coding exam, previews, deploys, and Student executes coding task` | `29.7s` | Faculty builds hybrid Quiz + Coding exam, previews, deploys (enforcing deploy lock), and Student launches hybrid exam and runs coding task inside `ExamTakePage` | **PASS** |
| 7 | `Multi-Student Live Video Proctoring Dashboard: real concurrent WebRTC streams, alerts, detail inspection, notes, and submit teardown` | `56.5s` | Faculty monitors real concurrent student WebRTC video streams, inspects live alerts & detail view, saves private faculty proctor notes, and verifies stream teardown on submit | **PASS** |

---

### Spec 2: `tests/system/proctoring-media.e2e.spec.js` — **2 / 2 PASS (Duration: 1.8m)**

| # | Test Scenario | Duration | Verified End-to-End Media & Telemetry Behavior | Status |
| :---: | --- | :---: | --- | :---: |
| 1 | `1. Microphone Monitoring: real Web Audio capture, live meter, error states (denied & unavailable), and clean release on submit` | `21.8s` | Verified real `AudioContext`/`AnalyserNode` microphone capture, live audio level meter rendering, explicit error states when microphone permission is denied or device unavailable (without crashing or falsely claiming active), and complete track cleanup on submission | **PASS** |
| 2 | `2. Multi-Student Live Video Visibility: Student A + Student B -> Faculty Grid -> Detail View -> Disconnect -> Reconnect` | `1.3m` | Verified simultaneous WebRTC video feeds from Student A & Student B visible in Faculty Live Proctoring Grid, Detail View inspection with live `<video>` playback, accurate `CAMERA_ISSUE` state transition upon Student tab close (regression-verified after DEF-003 fix), and seamless `LIVE` recovery upon reconnect | **PASS** |

---

## Full 31-Route Live Browser Crawl & Same-Origin Asset Verification

Executed an automated Playwright Chromium crawl across all **31 authenticated routes** (10 Admin routes, 12 Faculty routes, 9 Student/Shared routes) against the live port 3000 server:

- **Admin Routes (10):** `/admin/dashboard`, `/admin/users`, `/admin/academics`, `/admin/ai-config`, `/admin/automations`, `/admin/reports`, `/admin/audit-logs`, `/admin/settings`, `/notifications`, `/profile` — **0 page errors, 0 HTTP 5xx errors**.
- **Faculty Routes (12):** `/faculty/dashboard`, `/faculty/subjects`, `/faculty/students`, `/faculty/reports`, `/faculty/questions`, `/faculty/ai-generator`, `/faculty/exams`, `/faculty/monitoring`, `/faculty/reviews`, `/faculty/evaluations`, `/faculty/viva`, `/study/rag` — **0 page errors, 0 HTTP 5xx errors**.
- **Student & Shared Routes (9):** `/student/dashboard`, `/student/subjects`, `/student/exams`, `/student/results`, `/student/viva`, `/coding`, `/study/rag`, `/notifications`, `/profile` — **0 page errors, 0 HTTP 5xx errors**.
- **Same-Origin Script Integrity Check (DEF-006 Verification):**
  - Coding Arena (`/coding`) loaded scripts from `http://127.0.0.1:3000/monaco/vs/...` — **`codingScriptsCrossOrigin: []` (0 cross-origin scripts)**.
  - Proctored Exam (`/student/exams/:id/take`) loaded MediaPipe WASM from `http://127.0.0.1:3000/mediapipe-wasm/vision_wasm_internal.js` — **`examScriptsCrossOrigin: []` (0 cross-origin scripts)**.
  - Live HTTP asset checks: `/monaco/vs/loader.js` -> `200`, `/mediapipe-wasm/vision_wasm_internal.js` -> `200`.
