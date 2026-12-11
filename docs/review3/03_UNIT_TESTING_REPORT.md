# 03. Unit Testing Report — NSAFEE

**Evaluation Target:** BIT MCA Review 3 — Testing (Unit Testing Component)  
**Test Runner:** Vitest `v5.1.1` (`--pool=forks --maxWorkers=1 --reporter=verbose`)  
**Execution Command:** `npx vitest run tests/unit --pool=forks --maxWorkers=1 --reporter=verbose`  
**Execution Result:** **5 Test Files Passed (5/5) · 50 Tests Passed (50/50) · 0 Failed · 0 Skipped · Duration: 16.23s**

---

## Summary by Unit Test File

| # | Test File | Module Scope | Tests Executed | Passed | Failed | Status |
| :---: | --- | --- | :---: | :---: | :---: | :---: |
| 1 | `tests/unit/backend.unit.test.js` | RBAC role normalization, risk engine, objective grading, NoSQL sanitizer, RAG chunking/cosine, isolated out-of-process code runner (JS/Python/C/C++), MongoDB URI validator, CSRF origin check, CV/audio/temporal biometrics | 19 | 19 | 0 | **PASS** |
| 2 | `tests/unit/proctoring.detectors.test.js` | Face absence/framing, multi-person detection, head rotation (L/R/U/D), eye gaze, hand/pose landmarks, object detection + permitted objects, browser event listeners, failure transparency, multi-signal risk, calibrated audio analyzer | 13 | 13 | 0 | **PASS** |
| 3 | `tests/unit/frontend.unit.test.jsx` | `ConfirmModal`, `UnauthorizedPage`, NEXUS UI primitives (`KPICard`, `StatusIndicator`, `EmptyState`), `DataTable` client search, `LoginPage` mode switching, `ViolationModal`, `FloatingProctorPanel` | 7 | 7 | 0 | **PASS** |
| 4 | `tests/unit/liveVideoProctoring.unit.test.jsx` | Deterministic exam room naming, short-lived proctoring media JWT signing/verification, WebRTC fallback config, `StudentVideoCard` offline/live/mic/srcObject transitions | 6 | 6 | 0 | **PASS** |
| 5 | `tests/unit/aiEcosystem.unit.test.js` | Approved Gemini model enforcement & error classification, MD/PPTX parsing + LangChain chunking, reranking/deduplication/verified citations, question paper blueprint validation, HMAC-SHA256 n8n webhook signing & replay blocking | 5 | 5 | 0 | **PASS** |
| | **TOTAL** | | **50** | **50** | **0** | **100% PASS** |

---

## Executed Unit Test Log Details

### 1. `tests/unit/backend.unit.test.js` (19 / 19 PASS)
1. `normalizes legacy PROCTOR and SUPER_ADMIN roles cleanly` — PASS (`4ms`)
2. `computes explainable advisory proctoring risk scores with diminishing returns and capping` — PASS (`2ms`)
3. `classifies risk thresholds accurately` — PASS (`0ms`)
4. `auto-grades MCQ, TRUE_FALSE, and MULTI_SELECT accurately` — PASS (`1ms`)
5. `calculates academic grade bands consistently` — PASS (`0ms`)
6. `recursively strips NoSQL operators and prototype pollution keys` — PASS (`1ms`)
7. `chunks long academic documents with overlap and filters prompt injections` — PASS (`1ms`)
8. `computes cosine similarity correctly for vector embeddings` — PASS (`0ms`)
9. `evaluates JavaScript, Python, C, and C++ solutions in isolated out-of-process workers with security controls` — PASS (`4769ms`)
10. `validates and normalizes MongoDB connection URIs safely` — PASS (`1ms`)
11. `enforces exact-origin CSRF validation and blocks prefix-spoofed origins` — PASS (`1ms`)
12. `supports configurable risk weights, thresholds, duration bonuses, and explainable breakdowns` — PASS (`1ms`)
13. `exposes provider-agnostic execution stats without leaking credentials and masks hidden test cases` — PASS (`161ms`)
14. `classifies proctoring events by category, confidence tier, and duration without false accusations` — PASS (`2ms`)
15. `enforces permitted-object policies, camera-quality uncertainty dampening, and false-positive dismissal risk recalculation` — PASS (`2ms`)
16. `analyzes camera quality (obstruction, darkness, brightness, frozen frame) and dedicated frame motion deterministically` — PASS (`18ms`)
17. `applies temporal persistence, permitted-object filtering, and cooldowns without single-frame false positives` — PASS (`38ms`)
18. `computes Dlib-68 compatible EAR blink, MAR mouth, Iris gaze, and 6-point head pose deterministically` — PASS (`4ms`)
19. `calibrates local audio noise floor, detects speech with 1.5s hangover, and triggers mouth/blink/audio temporal events` — PASS (`16ms`) *(regression-verified after DEF-002 fix)*

### 2. `tests/unit/proctoring.detectors.test.js` (13 / 13 PASS)
1. `1. Face Absence, Exit-Motion Correlation & Face Framing Geometry (partial, out-of-frame, too-close, too-far)` — PASS
2. `2. Multiple Faces & Multi-Person Object Detection with persistence` — PASS
3. `3. Head Movement / Orientation & Eye Gaze Indicators (never single-frame)` — PASS
4. `4. Independent Hand Landmarks & Upper-Body Pose Detectors trigger contextual events after persistence` — PASS
5. `5. Object Detection covers all required categories and respects faculty-configured permitted objects` — PASS
6. `6. Real Browser Event Listeners independently trigger Fullscreen Exit, Visibility/Tab Switch, Focus Loss, Copy/Paste/Cut, Right-Click, Print & DevTools` — PASS
7. `7. Camera Failures & AI Service Failures emit explicit technical events and are NEVER treated as confirmed clean` — PASS
8. `8. Multi-Signal Risk Scoring with Event Correlation, Explainable Summary & Event Deduplication` — PASS
9. `9. Head Rotation Directions (Left, Right, Up, Down), Brief Movements, Repeated Turns & Prolonged Looking Away` — PASS
10. `10. Multiple-Person Detection: Single Face Clean, 2+ Faces Deduplicated, Enter/Leave Frame Tracking` — PASS
11. `11. Background Clarity, Poor Lighting, Low Image Quality, Camera Obstruction & Technical-Warning Zero-Risk Invariant` — PASS
12. `12. Calibrated Audio Analyzer computes real RMS, vocal-band ratio, ZCR, hangover, and explicit mic/AudioContext failure states` — PASS
13. `13. Temporal Engine processAudioSample emits AUDIO_ANALYSIS_UNAVAILABLE (zero risk) and mouth-correlated SUSTAINED_SPEAKING_INDICATOR` — PASS

### 3. `tests/unit/frontend.unit.test.jsx` (7 / 7 PASS)
1. `renders ConfirmModal and triggers confirm/cancel callbacks cleanly` — PASS (`50ms`)
2. `renders UnauthorizedPage with clear access-restricted message and safe return link` — PASS (`25ms`)
3. `renders NEXUS UI primitives (KPICard, StatusIndicator, EmptyState) accurately` — PASS (`12ms`)
4. `filters DataTable rows client-side via search input` — PASS (`21ms`)
5. `supports LoginPage mode switching between Sign In, Student Sign Up, and Forgot Password` — PASS (`176ms`)
6. `renders ViolationModal dynamically for technical warnings vs security violations and dismisses on I UNDERSTAND` — PASS (`41ms`)
7. `renders FloatingProctorPanel live camera status, multiple-face telemetry, last analysis timestamp, and active warning notice` — PASS (`19ms`)

### 4. `tests/unit/liveVideoProctoring.unit.test.jsx` (6 / 6 PASS)
1. `builds deterministic exam room names` — PASS (`2ms`)
2. `signs and verifies short-lived proctoring media tokens with role grants` — PASS (`4ms`)
3. `resolves WebRTC signaling fallback without leaking secrets` — PASS (`1ms`)
4. `renders honest offline state, identity, risk score, and triggers inspect action` — PASS (`117ms`)
5. `renders live <video> element and fullscreen action when a MediaStream is attached` — PASS (`19ms`)
6. `attaches MediaStream to video.srcObject across status transitions and displays microphone status` — PASS (`28ms`)

### 5. `tests/unit/aiEcosystem.unit.test.js` (5 / 5 PASS)
1. `enforces approved Gemini models and classifies upstream errors cleanly` — PASS (`4ms`)
2. `validates file types and parses Markdown & PPTX slides with page numbers and LangChain chunking` — PASS (`12ms`)
3. `reranks, deduplicates, filters prompt injections, and builds verified citations without hallucinations` — PASS (`2ms`)
4. `validates question paper blueprints, mark totals, and duplicate overlap detection` — PASS (`1ms`)
5. `signs and verifies n8n HMAC-SHA256 webhooks and blocks tampered or replayed requests` — PASS (`1ms`)
