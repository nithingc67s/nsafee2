# NSAFEE — Deployment Guide

## Environment Variables (`.env`)
```bash
NODE_ENV=production
PORT=3000
MONGODB_URI=mongodb+srv://<user>:<password>@<cluster>/nsafee?retryWrites=true&w=majority
JWT_ACCESS_SECRET=<strong-64-char-secret>
JWT_REFRESH_SECRET=<strong-64-char-secret>
CORS_ORIGINS=https://exams.youruniversity.edu
GEMINI_API_KEY=<your-gemini-api-key>
AI_TEXT_MODEL=gemini-4-hydrogen
AI_EMBEDDING_MODEL=gemini-embedding-2
```

## Production Build & Startup
```bash
npm install
npm run build
npm run lint
npm test
npm run test:e2e
npm start
```
In `NODE_ENV=production`, embedded MongoDB fallback and dev seeding are disabled; first-run Admin creation is available once via `/login` (`POST /api/auth/bootstrap-admin`) until the first administrator account exists.
