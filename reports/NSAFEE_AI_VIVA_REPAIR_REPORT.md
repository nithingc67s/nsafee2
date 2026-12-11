# NSAFEE AI Viva Examiner — Complete Bug Fix & Enhancement Report

## 1. Executive Summary

This report documents the forensic root-cause investigation, backend/frontend/AI repairs, database schema extensions, automated testing, and live Gemini end-to-end verification performed on the existing **NSAFEE AI Viva Examiner** module (MERN stack, pure JavaScript/JSX). Both critical failures reported by users—(1) AI-generated viva questions not appearing and (2) students unable to submit answers—have been fully resolved without rebuilding NSAFEE or using dummy/hardcoded question or answer fallbacks.

---

## 2. Root Cause Analysis

### Bug #1 — AI-Generated Viva Questions Not Appearing

1. **Primary Gemini Model Quota Exhaustion & Circuit-Breaker Lockout (`server/src/services/ai/geminiProvider.js`)**:
   - The default configured text model (`gemini-4-hydrogen`) returned HTTP `429 Quota exceeded` on the configured Gemini API key.
   - Because `geminiProvider.js` had no model-level fallback chain, `retryManager.js` classified the 429 as `DAILY_QUOTA_EXHAUSTED` and tripped `circuitBreaker.js` OPEN until UTC midnight, blocking every subsequent AI Viva request even though `gemini-3.5-flash-lite` responded HTTP `200 OK` immediately.
2. **Missing Faculty Question Generation, Preview, Edit & Publish Workflow (`vivaRoutes.js`, `vivaService.js`, `VivaPages.jsx`)**:
   - Creating an `ASYNC_ORAL` viva via `POST /api/ai/viva` generated zero questions (`generateQuestionsNow` only executed for `LIVE_VIDEO` sessions and silently swallowed errors inside a bare `catch {}`).
   - Faculty had no endpoints or UI to generate a structured question set, preview/edit/add/remove questions, save changes, or publish a `DRAFT` viva to students.

### Bug #2 — Students Unable to Submit Answers to Viva Questions

1. **Evaluation-Before-Persistence Blocking & Answer Loss (`server/src/modules/ai/viva/vivaService.js`)**:
   - `submitGroundedVivaAnswer` invoked `generateStructuredJSONWithGemini({ feature: 'VIVA_EVALUATION' })` *before* writing `studentAnswer` to MongoDB. Whenever Gemini returned 429/502/503 or timed out, the submission failed, discarded the student's typed or spoken response, and blocked progression to the next question.
2. **Missing Draft Autosave & Question Integrity Validation (`vivaService.js`, `vivaRoutes.js`, `VivaPages.jsx`)**:
   - There was no server-persisted draft autosave (`PATCH /api/ai/viva/:id/draft`), so page refreshes wiped in-progress answers.
   - Answer submissions did not validate `questionId` / `questionNumber` against the active open turn, had no final-question submission confirmation, and exposed voice recording controls even in environments lacking `MediaRecorder` / `getUserMedia`.
   - There was no deferred evaluation recovery path (`PENDING_AI_EVALUATION` + `POST /api/ai/viva/:id/evaluate-pending`) when AI temporarily failed.

---

## 3. Modified & Added Files

| File Path | Summary of Changes |
| --- | --- |
| `server/src/services/ai/geminiProvider.js` | Added `buildGeminiModelChain(primaryModel)` (`[primaryModel, 'gemini-3.5-flash-lite']`) and `isModelLevelQuotaOrNotFoundError(err)` automatic fallback in `generateText` and `generateJSON` before tripping the provider circuit breaker. |
| `server/src/models/Viva.js` | Added `DRAFT` to `VIVA_STATUSES`; exported `VIVA_PUBLICATION_STATUSES` and `VIVA_EVALUATION_STATUSES`; added `vivaQuestionItemSchema` (`questions[]`) and `turnEvaluationResultSchema` (`evaluationResult`); extended `vivaTurnSchema` with `questionId`, `draftAnswer`, `draftUpdatedAt`, `evaluationStatus`, `evaluationError`, and `evaluationResult`; added root `publicationStatus` and `evaluationStatus`. |
| `server/src/validators/schemas.js` | Added `saveAsDraft: z.boolean().optional().default(false)` to `createVivaSchema`. |
| `server/src/modules/ai/viva/vivaService.js` | Added `generateVivaQuestionsForSession`, `updateVivaQuestions`, `publishVivaSession`, `saveVivaAnswerDraft`, `evaluatePendingVivaAnswers`, `validateVivaQuestionItem`, `classifyEvaluationCorrectness`, and `computeOverallVivaEvaluationStatus`. Repaired `startGroundedVivaSession` (DRAFT guard + deterministic preset-question start) and `submitGroundedVivaAnswer` (persist-first MongoDB save, `questionId`/`questionNumber` validation, non-blocking `PENDING_AI_EVALUATION` fallback). Hardened `sanitizeVivaForRole` to strip `questions[]`, `evaluationError`, and premature reference explanations from student responses. |
| `server/src/modules/ai/viva/vivaRoutes.js` | Filtered `DRAFT` vivas out of student `GET /api/ai/viva` and blocked direct `GET /api/ai/viva/:id` access with `403 VIVA_NOT_PUBLISHED`. Updated `POST /api/ai/viva` to support `saveAsDraft` and immediate `ASYNC_ORAL` AI question generation (surfacing `questionGenerationError` explicitly instead of swallowing). Added RBAC-protected routes: `POST /:id/generate-questions`, `PATCH /:id/questions`, `POST /:id/publish`, `PATCH /:id/draft`, and `POST /:id/evaluate-pending`. Updated `POST /:id/answer` to pass `questionId`/`questionNumber` and return `evaluationPending`. |
| `client/src/pages/VivaPages.jsx` | Added Faculty **AI Viva Question Studio** (generate/regenerate, explicit error banner, inline question editor, add/remove, save, publish), `DRAFT` filter & badge, **Pending AI Evaluation** recovery banner/button, and Schedule tab toggles (`generateQuestionsNow`, `saveAsDraft`). Added Student debounced MongoDB draft autosave + reload restoration, capability-gated voice controls, `questionId` submission, final-question confirmation prompt, and non-blocking `PENDING_AI_EVALUATION` / correctness badges. |
| `tests/unit/vivaAdaptiveEngine.unit.test.js` | Added 4 unit test suites covering `validateVivaQuestionItem`, `classifyEvaluationCorrectness`, `computeOverallVivaEvaluationStatus`, student answer-bank sanitization, and `buildGeminiModelChain`. |
| `tests/integration/vivaAdaptive.integration.test.js` | Added Integration Test 4 (complete Faculty Question Studio + DRAFT isolation + Student draft autosave + `questionId` guard + submission & evaluation lifecycle) and Integration Test 5 (Gemini 429 outage resilience with persist-first `PENDING_AI_EVALUATION` + Faculty recovery via `POST /:id/evaluate-pending`). |
| `reports/NSAFEE_AI_VIVA_REPAIR_REPORT.md` | This comprehensive repair and verification report. |

---

## 4. Repaired & Added API Endpoints

| Method & Path | Role(s) | Purpose |
| --- | --- | --- |
| `POST /api/ai/viva` | `ADMIN`, `FACULTY` | Supports `saveAsDraft` and immediate syllabus-grounded AI question generation for `ASYNC_ORAL` sessions, returning explicit `questionGenerationError` if AI fails. |
| `POST /api/ai/viva/:id/generate-questions` | `ADMIN`, `FACULTY` | Generates validated, deduplicated, syllabus/RAG-grounded viva questions (`questionId`, `questionText`, `questionType`, `difficulty`, `bloomLevel`, `topic`, `maximumMarks`, `expectedAnswer`, `evaluationCriteria`, `expectedKeyPoints`) via Gemini. |
| `PATCH /api/ai/viva/:id/questions` | `ADMIN`, `FACULTY` | Validates and saves faculty edits to `questions[]` while in `DRAFT`/`SCHEDULED` state prior to student answers, recalculating `maxQuestions` and `maxTotalScore`. |
| `POST /api/ai/viva/:id/publish` | `ADMIN`, `FACULTY` | Transitions `DRAFT` -> `SCHEDULED` (`publicationStatus: 'PUBLISHED'`), enforces at least 1 question (unless adaptive-only flag explicitly passed), and notifies the assigned student. |
| `PATCH /api/ai/viva/:id/draft` | `STUDENT` | Autosaves active turn `draftAnswer` to MongoDB with ownership and `questionId`/`questionNumber` verification so answers survive page reload. |
| `POST /api/ai/viva/:id/answer` | `STUDENT` | Validates `questionId`/`questionNumber`, acquires atomic turn lock, persists answer to MongoDB *before* AI evaluation, advances to next question or completes viva even if AI is temporarily unavailable (`PENDING_AI_EVALUATION`), and returns `{ viva, evaluationPending }`. |
| `POST /api/ai/viva/:id/evaluate-pending` | `ADMIN`, `FACULTY` | Batch-evaluates all saved student turns marked `PENDING` or `PENDING_AI_EVALUATION` using Gemini and recalculates totals, rubric averages, and `evaluationStatus`. |

---

## 5. Database Schema Changes (`server/src/models/Viva.js`)

- **Root Fields**:
  - `status`: Added `'DRAFT'` to `VIVA_STATUSES`.
  - `publicationStatus`: `'DRAFT' | 'PUBLISHED'` (default `'PUBLISHED'` for backwards compatibility with existing records).
  - `evaluationStatus`: `'NOT_STARTED' | 'IN_PROGRESS' | 'PENDING_AI_EVALUATION' | 'EVALUATED' | 'REVIEWED'` (default `'NOT_STARTED'`).
  - `questions`: Array of `vivaQuestionItemSchema` (`questionId`, `questionText`, `questionType`, `difficulty`, `bloomLevel`, `topic`, `maximumMarks`, `expectedAnswer`, `evaluationCriteria`, `expectedKeyPoints`, `citations`).
- **Turn Subdocument (`vivaTurnSchema`)**:
  - `questionId`: String linking each turn to its generated/curated question.
  - `draftAnswer` / `draftUpdatedAt`: Server-persisted student draft state.
  - `evaluationStatus`: `'UNANSWERED' | 'PENDING' | 'PENDING_AI_EVALUATION' | 'EVALUATED'`.
  - `evaluationError`: Internal diagnostic string (stripped from student responses).
  - `evaluationResult`: Structured object `{ awardedMarks, maximumMarks, correctness, explanation, feedback, evaluatedAt }`.

---

## 6. AI Integration Improvements

- **Resilient Gemini Model Fallback**: `geminiProvider.js` automatically tries `gemini-3.5-flash-lite` whenever the primary model (`gemini-4-hydrogen`) returns model-level HTTP `429` or `404` errors, preventing unwarranted provider-wide circuit-breaker lockouts.
- **Strict Structured Generation**: Question sets (`feature: 'VIVA_QUESTION_SET'`) and answer evaluations (`feature: 'VIVA_EVALUATION'`) use Gemini JSON `responseSchema` + Zod validation + deduplication (`isDuplicateQuestion`) + bounds clamping (`[0, maximumMarks]`).
- **Zero-Data-Loss Answer Pipeline**: Student responses are persisted to MongoDB before calling Gemini. If Gemini is unavailable, answers are retained with `evaluationStatus: 'PENDING_AI_EVALUATION'` and can be evaluated later via `POST /api/ai/viva/:id/evaluate-pending`.
- **RBAC & Answer-Key Security**: `sanitizeVivaForRole(viva, 'STUDENT')` strips `questions[]`, `privateFacultyNotes`, `expectedKeyPoints`, `focusRubric`, `evaluationError`, and hides `modelAnswer` / `evaluationResult.explanation` until completion.

---

## 7. Verification & Test Execution Results

### 7.1 Automated Unit & Integration Test Suites (Vitest)

| Test Suite | Executed | Passed | Failed |
| --- | ---: | ---: | ---: |
| `tests/unit/vivaAdaptiveEngine.unit.test.js` | 19 | 19 | 0 |
| `tests/integration/vivaAdaptive.integration.test.js` | 5 | 5 | 0 |
| `tests/unit/liveViva.unit.test.js` | 10 | 10 | 0 |
| `tests/unit/aiGateway.unit.test.js` | 8 | 8 | 0 |
| `tests/unit/aiEcosystem.unit.test.js` | 9 | 9 | 0 |
| `tests/unit/backend.unit.test.js` | 19 | 19 | 0 |
| `tests/integration/liveViva.integration.test.js` | 1 | 1 | 0 |
| **Total Automated Tests** | **71** | **71** | **0** |

### 7.2 Live End-to-End Gemini Verification (Running Server on Port 3000)

Executed against `http://127.0.0.1:3000/api` with real Gemini API calls (no mocks):

1. `POST /api/ai/viva` (`saveAsDraft: true`) -> `201 Created`, `status: DRAFT`.
2. `POST /api/ai/viva/:id/generate-questions` -> `200 OK`, generated 2 real syllabus-grounded CS301 questions via `gemini-3.5-flash-lite` (automatic fallback from `gemini-4-hydrogen` 429).
3. `PATCH /api/ai/viva/:id/questions` -> `200 OK`, updated marks (`12` + `8` = `20`).
4. `POST /api/ai/viva/:id/publish` -> `200 OK`, `status: SCHEDULED`, `publicationStatus: PUBLISHED`.
5. `POST /api/ai/viva/:id/start` (Student) -> `200 OK`, initialized Turn 1 deterministically with matching `questionId`.
6. `PATCH /api/ai/viva/:id/draft` + `GET /api/ai/viva/:id` -> `200 OK`, verified draft persisted in MongoDB and restored on reload.
7. `POST /api/ai/viva/:id/answer` (Q1 & Q2, Student) -> `200 OK` on both turns; real Gemini evaluated Q1 (`4/12`, `INCORRECT` for off-topic BFS/DFS answer to a Dijkstra question) and Q2 (`6.5/8`), finalizing viva with `status: COMPLETED`, `evaluationStatus: EVALUATED`, `aiSuggestedTotalScore: 10.5/20`.

---

## 8. Remaining Limitations & Environment Notes

- **Primary Model Quota**: On the current Gemini API key, `gemini-4-hydrogen` returns HTTP `429 Quota exceeded`, so live requests automatically fall back to `gemini-3.5-flash-lite`. Setting `GEMINI_MODEL=gemini-3.5-flash-lite` in `.env` eliminates the extra fallback hop latency.
- **Browser Microphone Permissions**: Voice answer recording requires HTTPS (or `localhost`) and browser `MediaRecorder` + `navigator.mediaDevices.getUserMedia` support. When unsupported, `StudentVivaPage` gracefully hides the microphone recording button and defaults cleanly to text submission with draft autosave.
- **Deferred Evaluation Trigger**: Answers saved during an AI outage as `PENDING_AI_EVALUATION` are currently evaluated on demand when Faculty clicks **Evaluate Pending Answers with AI** (`POST /api/ai/viva/:id/evaluate-pending`); a scheduled background worker can optionally be added later if unattended retry polling is desired.
