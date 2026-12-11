# NSAFEE — Secure Academic Examination & AI Proctoring Platform

**PROCTOR. ASSESS. MANAGE.**

NSAFEE is a **100% pure JavaScript (ESM)** full-stack MERN + AI Proctoring and Academic Management platform designed for universities and examination boards. It unifies strict Role-Based Access Control (Admin, Faculty, Student), academic hierarchy management, a 9-state examination lifecycle, real browser-based proctoring with human-in-the-loop review, objective auto-grading with manual/AI-assisted descriptive evaluation, AI Question Paper Generation, persisted AI Viva Examination, and a citation-grounded PDF/DOCX/TXT RAG Study Assistant.

## Quick Start
```bash
npm install
npm run dev
```
The unified application starts on `http://localhost:3000`.

### Seeded Development Accounts (Non-Production Only)
| Role | Email | Password |
| :--- | :--- | :--- |
| **Admin** | `admin@nsafee.edu` | `Admin@1234` |
| **Faculty** | `faculty@nsafee.edu` | `Faculty@1234` |
| **Faculty (Secondary)** | `priya.faculty@nsafee.edu` | `Faculty@1234` |
| **Student** | `student@nsafee.edu` | `Student@1234` |
| **Student (Secondary)** | `sofia.student@nsafee.edu` | `Student@1234` |

## Documentation Index
- [Complete Project Audit](./NSAFEE_COMPLETE_PROJECT_AUDIT.md)
- [System Architecture](./SYSTEM_ARCHITECTURE.md)
- [Database Schema](./DATABASE_SCHEMA.md)
- [API Documentation](./API_DOCUMENTATION.md)
- [RBAC Documentation](./RBAC_DOCUMENTATION.md)
- [AI Model Selection & Governance](./AI_MODEL_SELECTION.md)
- [Proctoring Documentation](./PROCTORING_DOCUMENTATION.md)
- [Testing Report](./TESTING_REPORT.md)
- [Deployment Guide](./DEPLOYMENT_GUIDE.md)
- [Implementation Report](./NSAFEE_IMPLEMENTATION_REPORT.md)
