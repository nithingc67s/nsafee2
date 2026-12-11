# NSAFEE — Database Schema Documentation

NSAFEE persists all application state in **MongoDB via Mongoose 9** across 18 canonical models in `server/src/models/`:

1. **Identity & Governance:** `User` (`role`: `ADMIN`/`FACULTY`/`STUDENT`, `tokenVersion`, `passwordHash` excluded by default), `AuditLog`, `Notification`, `SystemSettings`.
2. **Academics Hierarchy:** `Department`, `Course`, `Subject` (with embedded syllabus `units`), `FacultyAssignment` (unique `{ facultyId, subjectId }`), `Enrollment` (unique `{ studentId, subjectId }`).
3. **Question Bank & Examinations:** `Question` (`MCQ`, `MULTI_SELECT`, `TRUE_FALSE`, `SHORT_ANSWER`, `DESCRIPTIVE`, `CODING`, Bloom level, difficulty, approval status), `Examination` (9-state lifecycle + `proctoringConfig`), `ExamAssignment` (unique `{ examId, studentId }`), `ExamAttempt` (unique `{ examId, studentId }`, server-authoritative `expiresAt`, `answers`, `environmentChecks`).
4. **Evaluation & Results:** `Evaluation` (per-item objective `autoMarks`, advisory `aiSuggestedMarks`/`aiRationale`, mandatory `facultyMarks`/`reviewedByFaculty`), `Result` (unique `{ examId, studentId }`, `isPublished`, `integrityStatus`).
5. **Proctoring:** `ProctoringSession` (advisory `riskScore`, `riskLevel`, `riskBreakdown`, `requiresHumanReview`, `proctorWarnings`), `ProctoringEvent` (typed events + severity + weight), `ProctoringReview` (human decision + notes).
6. **RAG, Viva & AI Audit:** `AcademicResource`, `ResourceChunk` (overlapping text chunks + vector `embedding`), `Viva` (persisted multi-turn transcript + `aiSuggestedTotalScore` + `facultyFinalScore`), `AIInteraction` (provider latency/status audit trail).
