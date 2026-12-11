# NSAFEE — Role-Based Access Control (RBAC) Documentation

## Roles
- `ADMIN` (legacy `SUPER_ADMIN` normalized): Full platform governance, user management, academic catalog, AI configuration, system settings, and audit logs.
- `FACULTY` (legacy `PROCTOR` normalized): Scoped strictly to active `FacultyAssignment` subjects for question bank, AI generator, examinations, live proctoring, human integrity reviews, evaluations, AI Viva, and RAG uploads.
- `STUDENT`: Scoped strictly to active `Enrollment` / `ExamAssignment` and own records for taking exams, viewing published results only, AI Viva participation, and RAG study Q&A.

## Server-Side Middleware Chain (`server/src/middleware/`)
- `authenticateUser`: Verifies JWT Bearer or `HttpOnly` access cookie, active status, and `tokenVersion`.
- `authorizeRoles(...roles)` & `authorizePermissions(...perms)`: Deny-by-default role and permission enforcement.
- `authorizeFacultyAssignment(subjectIdResolver)`: Blocks cross-subject Faculty access with `403 FORBIDDEN`.
- `authorizeStudentOwnership(ownerIdResolver)` & `authorizeExamAccess`: Prevents cross-student access, hides answer keys from students, and restricts unpublished results.
- `csrfProtection`: Validates `Origin`/`Referer` for cookie-authenticated mutations.
