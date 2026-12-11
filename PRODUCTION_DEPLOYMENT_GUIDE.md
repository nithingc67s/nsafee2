# NSAFEE Production Deployment Guide

## 1. Required Environment Variables

Create a `.env` file (never commit secrets to version control):

| Variable | Required | Description |
|---|---|---|
| `NODE_ENV` | Yes (`production`) | Disables Vite dev middleware and enforces `Secure` auth cookies |
| `PORT` | Yes (`3000`) | HTTP + WebSocket listening port |
| `MONGODB_URI` | Yes | Managed MongoDB / Atlas URI (`mongodb://` or `mongodb+srv://`) |
| `JWT_ACCESS_SECRET` | Yes | 64+ character random secret for short-lived access tokens |
| `JWT_REFRESH_SECRET` | Yes | 64+ character random secret for rotating refresh cookies |
| `CORS_ORIGINS` | Yes | Exact comma-separated allowed frontend origins (e.g., `https://exams.university.edu`) |
| `GEMINI_API_KEY` | Optional | Enables Gemini AI Question Generation, Viva, Coding Coach, and RAG |
| `CODE_JUDGE_URL` | Recommended | External container-isolated judge microservice URL (e.g., Judge0 / dedicated Docker worker pool) |
| `CODE_JUDGE_API_KEY` | Optional | Shared secret header (`X-Judge-Key`) for `CODE_JUDGE_URL` |
| `SMTP_HOST` | Recommended | Institutional SMTP host for delivering password reset emails |

---

## 2. Container Deployment (Docker Compose)

```bash
docker compose up -d --build
```

Verify health:

```bash
curl -s http://localhost:3000/api/health
```

---

## 3. Coding Arena Isolation Modes

1. **Staging / Single-Host Mode (`CODE_JUDGE_URL` unset):** Uses `server/src/workers/codeExecutionWorker.js` via `server/src/services/codeExecutionQueue.js` — spawns out-of-process isolated workers (`node`, `python3 -I`, `gcc`, `g++`) with stripped environment variables, isolated temporary directories with guaranteed cleanup, `prlimit` OS resource caps, 64KB source/input/output caps, and process-group `SIGKILL` timeouts.
2. **Hardened Production Mode (`CODE_JUDGE_URL` set):** Routes execution to a dedicated network-isolated container judge service (`--network=none`, `--read-only`, `--pids-limit`, cgroup v2 CPU/RAM quotas) running outside the primary web host.

---

## 4. Production Hardening Checklist

- Terminate TLS 1.3 at a reverse proxy (Nginx / Cloudflare / Cloud Load Balancer) forwarding `X-Forwarded-Proto: https` and WebSocket `Upgrade` headers for `/ws`.
- Enable automated daily MongoDB backups with point-in-time recovery.
- Rotate `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` periodically.
- Configure external SMTP delivery for `POST /api/auth/forgot-password` (development token output is automatically disabled whenever `NODE_ENV=production`).
- Review `GET /api/admin-ops/audit-logs` and monitor `ACCOUNT_LOCKED` / `CODE_EXEC_RATE_LIMITED` events.
