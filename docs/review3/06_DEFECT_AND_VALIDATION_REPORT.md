# 06. Defect and Validation Report — NSAFEE

**Evaluation Target:** BIT MCA Review 3 — Testing (Defect Root-Cause Analysis, Fixes & Regression Validation)  
**Policy:** Every defect below was genuinely discovered during independent verification of the running NSAFEE application and test suites, traced to its exact root cause in code, fixed, and regression-verified.

---

## Defect Summary

| Severity | Found | Fixed | Verified Closed | Remaining Open |
| --- | :---: | :---: | :---: | :---: |
| **Critical (P0)** | 2 | 2 | 2 | **0** |
| **High (P1)** | 4 | 4 | 4 | **0** |
| **Medium (P2)** | 2 | 2 | 2 | **0** |
| **TOTAL** | **8** | **8** | **8** | **0** |

---

## Detailed Defect Ledger

### DEF-001 (P0 — Critical) — React White-Screen Crash on Student & Faculty Dashboards
- **Module:** Frontend UI (`client/src/components/ui/index.jsx`)
- **Symptom:** Opening `/student/dashboard` or `/faculty/dashboard` crashed React with `Objects are not valid as a React child`.
- **Root Cause:** `ChartCard` rendered `{legend}` directly as a React child while `StudentPages.jsx` and `FacultyDashboardPage.jsx` passed `legend={[{ label, color }]}` arrays. `EnterpriseChartTooltip` also omitted `valueFormatter` support.
- **Fix Applied:** Updated `ChartCard` to detect array legends and render structured color dots + labels, and added `valueFormatter` support to `EnterpriseChartTooltip`.
- **Regression Validation:** **CLOSED (PASS)** — Verified via 31-route Playwright browser crawl (`0` errors) and `app.e2e.spec.js` Tests 2 & 3.

### DEF-002 (P1 — High) — Duplicate `SUSTAINED_SPEAKING_INDICATOR` Emission in Temporal Engine
- **Module:** AI Proctoring Temporal Engine (`client/src/services/proctoring/temporalEngine.js`)
- **Symptom:** `tests/unit/backend.unit.test.js` failed because `SUSTAINED_SPEECH_INDICATOR` was missing when visual mouth tracking and audio analysis both fired.
- **Root Cause:** `processSample` emitted `SUSTAINED_SPEAKING_INDICATOR` from visual mouth biometrics and then called `evaluateAudioSignal`, which unconditionally emitted a second `SUSTAINED_SPEAKING_INDICATOR` instead of separating visual (`SUSTAINED_SPEAKING_INDICATOR`) and audio (`SUSTAINED_SPEECH_INDICATOR`).
- **Fix Applied:** Added `{ emitCombinedSpeakingEvent = true }` to `evaluateAudioSignal`; `processSample` passes `{ emitCombinedSpeakingEvent: !isDetectorEnabled(detectors, 'mouthTracking') }` while standalone `processAudioSample` retains `true`.
- **Regression Validation:** **CLOSED (PASS)** — Both `backend.unit.test.js` (19/19) and `proctoring.detectors.test.js` (13/13) pass (`50/50` unit pass).

### DEF-003 (P1 — High) — Faculty Live Roster Disconnect Race Condition
- **Module:** Live Multi-Student Video Proctoring (`server/src/utils/socketHub.js`, `server/src/routes/proctoringRoutes.js`)
- **Symptom:** After a student closed their exam tab, the faculty card transitioned briefly to `CAMERA_ISSUE` and then reverted to `CONNECTED_NO_VIDEO` 400ms later on roster refresh.
- **Root Cause:** `stream:unpublish` and `disconnect` handlers in `socketHub.js` did not set `cameraActive: false` in MongoDB, and `proctoringRoutes.js` did not treat `streamState.connectionQuality === 'OFFLINE'` without an active publisher as `CAMERA_ISSUE`.
- **Fix Applied:** Persisted `cameraActive: false` in both `stream:unpublish` and `disconnect` handlers and added the `streamOffline` guard in the faculty roster builder.
- **Regression Validation:** **CLOSED (PASS)** — Verified via `proctoring-media.e2e.spec.js` Test 2 (`1.3m`, PASS) and `liveVideoProctoring.integration.test.js` (PASS).

### DEF-004 (P2 — Medium) — Headless Chromium E2E Permissions, Selector & Synthetic Camera Handling
- **Module:** System Test Suite (`tests/system/proctoring-media.e2e.spec.js`, `tests/system/app.e2e.spec.js`)
- **Symptom:** E2E login collided with `Sign In` mode tab; headless Chromium withheld loopback WebRTC ICE candidates without explicit permissions; Chromium's synthetic rotating camera triggered `PRESENCE INDICATOR` modal during Test 6.
- **Root Cause:** Ambiguous submit locator, missing `{ permissions: ['camera', 'microphone'] }` on browser contexts, and narrow locator handler regex.
- **Fix Applied:** Scoped login submit to `form button[type="submit"]`, granted camera/mic permissions on active student contexts, and matched `/CAMERA ENVIRONMENT WARNING|PRESENCE INDICATOR/i` in synthetic-camera locator handlers (without suppressing `VIOLATION DETECTED`).
- **Regression Validation:** **CLOSED (PASS)** — All **9 / 9** Playwright E2E tests pass cleanly.

### DEF-005 (P1 — High) — Orphaned `mongod` Process on Server SIGTERM Shutdown
- **Module:** Unified Server Lifecycle (`server/src/server.js`)
- **Symptom:** Stopping the server during Playwright teardown left orphaned `mongod` child processes holding open stdout/stderr pipes.
- **Root Cause:** `gracefulShutdown` force-exited after `1500ms` before `disconnectDatabase()` completed stopping `mongodb-memory-server`.
- **Fix Applied:** Called `httpServer.closeAllConnections?.()` immediately, bounded socket/HTTP close waits to `1000ms`, and extended `forceTimer` to `6000ms` so `disconnectDatabase()` always completes cleanly.
- **Regression Validation:** **CLOSED (PASS)** — Clean exit code `0` observed across Playwright and standalone server runs.

### DEF-006 (P0 — Critical) — Browser Cross-Origin `Script error.` from CDN Monaco Editor & MediaPipe WASM
- **Module:** Frontend Assets & Server Static Hosting (`server/src/server.js`, `client/src/utils/monacoSetup.js`, `client/src/pages/CodingArenaPage.jsx`, `client/src/pages/ExamTakePage.jsx`, `client/src/services/proctoring/visionPipeline.js`, `client/src/components/AppErrorBoundary.jsx`, `vite.config.js`)
- **Symptom:** Browser preview reported opaque `Script error.` events; Chromium script inspection confirmed 15 `<script>` tags loaded from `https://cdn.jsdelivr.net/npm/monaco-editor@0.55.1/min/vs/...` with `crossOrigin: null`, plus MediaPipe WASM pinned to an older CDN version (`0.10.22-rc` vs installed `1.2.3`).
- **Root Cause:** `@monaco-editor/loader` defaulted to cross-origin `cdn.jsdelivr.net` scripts without CORS attributes, causing Chrome to mask any iframe/resize/worker error as `"Script error."`; additionally, `client/src/main.jsx` lacked a React `ErrorBoundary`.
- **Fix Applied:** Served local `node_modules/monaco-editor/min/vs` at `/monaco/vs` and `node_modules/@mediapipe/tasks-vision/wasm` at `/mediapipe-wasm` same-origin via Express; configured `@monaco-editor/react` loader to `/monaco/vs`; prioritized `/mediapipe-wasm` in `visionPipeline.js`; stripped disabled `/@vite/client` HTML script tag; wrapped root app in `<AppErrorBoundary>`.
- **Regression Validation:** **CLOSED (PASS)** — Verified in live Chromium: `codingScriptsCrossOrigin: []`, `examScriptsCrossOrigin: []`, `MONACO=200`, `MEDIAPIPE=200`, production build & lint PASS.

### DEF-007 (P1 — High) — Coding Arena `500 INTERNAL_SERVER_ERROR` When External Judge0 Is Unreachable
- **Module:** Code Execution Service (`server/src/services/executionService.js`)
- **Symptom:** Clicking `Run Code` in Coding Arena on the live preview server returned `500 INTERNAL_SERVER_ERROR`.
- **Root Cause:** When `JUDGE0_API_URL` was set in the runtime environment but invalid or unreachable, `fetch` / `validateJudge0Url` threw an unhandled raw `Error` (HTTP `500`) instead of classifying as `503` or falling back to the local OS-isolated worker in `auto` mode.
- **Fix Applied:** Added `isValidHttpUrl` guard in `resolveActiveProvider`, mapped Judge0 network errors to `503 EXECUTION_SERVICE_UNAVAILABLE`, and added automatic fallback to the local OS-isolated worker in `auto` mode when Judge0 is unavailable and the local runtime is installed.
- **Regression Validation:** **CLOSED (PASS)** — Live `POST /api/coding/problems/:id/run` on port 3000 immediately returned `200 ACCEPTED` (`2/2` tests passed in `119ms`).

### DEF-008 (P2 — Medium) — Mongoose `VersionError` HTTP 500 Under Concurrent Proctoring Event Bursts
- **Module:** Proctoring Telemetry Endpoint (`server/src/routes/proctoringRoutes.js`)
- **Symptom:** Server stderr logged `[API Error 500] No matching document found for id "..." version N modifiedPaths "eventCounts, ..."` when simultaneous audio and vision events arrived within milliseconds for the same `ProctoringSession`.
- **Root Cause:** `POST /api/proctoring/events` mutated an in-memory Mongoose document and called `await session.save()`, triggering Mongoose optimistic concurrency (`__v`) conflicts under parallel requests.
- **Fix Applied:** Replaced `await session.save()` with atomic `ProctoringSession.findByIdAndUpdate(session._id, { $set: sessionUpdate }, { returnDocument: 'after' })` using the freshly recomputed authoritative event summary.
- **Regression Validation:** **CLOSED (PASS)** — Verified via live 6-request parallel `Promise.all` burst against `POST /api/proctoring/events` (`[201, 201, 201, 201, 400, 201]`, **0 HTTP 500 errors**) plus `18/18` integration tests PASS.
