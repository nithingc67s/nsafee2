# NSAFEE Live Multi-Student Video Proctoring Architecture

## 1. Objective & Design Principles

Extend the existing **NSAFEE** MERN academic examination platform so authorized **Faculty** and **Administrators** can monitor **all students attending an assigned examination** simultaneously through a real-time multi-student video grid synchronized with NSAFEE's existing AI computer-vision, audio, and browser-integrity proctoring system.

Core architectural invariants:
- **Zero simulated or placeholder video**: Every rendered `<video>` element binds strictly to a real WebRTC `MediaStream` track captured by the candidate's browser (`getUserMedia`). Offline, unjoined, submitted, terminated, or camera-unavailable candidates display honest status states.
- **No raw video over REST or Socket.IO**: Media frames travel strictly over encrypted WebRTC DTLS-SRTP peer connections. Socket.IO is used exclusively for authenticated room presence, WebRTC SDP/ICE signaling, and real-time proctoring alert synchronization.
- **Single-capture efficiency on the student client**: `ExamTakePage.jsx` reuses the single existing `getUserMedia` `MediaStream` (video track only, capped at 640x360 @ 15–20 fps) for local preview, client-side AI CV analysis, and WebRTC outbound streaming. No duplicate camera captures or duplicate CV loops are created.
- **Privacy by default**: `retainRawVideo` defaults to `false`. Live streams exist strictly in real-time memory and are terminated immediately upon exam submission, auto-submission, invigilator termination, exam closure, or disconnect.
- **Probabilistic AI / Human-in-the-Loop Governance**: AI detections and advisory risk scores are decision-support signals only; Faculty explicitly review, dismiss false positives, warn, note, or terminate sessions.

---

## 2. Media Transport & SFU Architecture Evaluation

| Option | Scalability | Operational Overhead | Browser Support | Fit for NSAFEE |
| --- | --- | --- | --- | --- |
| **Built-in WebRTC + Socket.IO Signaling (`WEBRTC_SIGNALING`)** | Reliable for 1–20 concurrent visible feeds per invigilator page (bounded by `maxGridSubscriptions`) | Zero external daemon required; runs out-of-the-box inside NSAFEE's unified Node server | Native WebRTC in Chrome, Edge, Firefox, Safari | **Default active mode** — works immediately with real live WebRTC video |
| **LiveKit SFU (`LIVEKIT_SFU`)** | 50–300+ concurrent candidates per room with server-side simulcast/dynacast forwarding | Requires external LiveKit server + `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | Native WebRTC + LiveKit SDK | **Supported upgrade path** — backend automatically issues room-scoped HS256 LiveKit JWTs when env vars are set |
| **mediasoup SFU** | High scalability (100+ feeds) | Requires native C++ worker compilation, explicit UDP port range management, and custom router orchestration | Native WebRTC | Deferred in favor of LiveKit SFU for significantly lower institutional deployment friction |

### Adaptive Bitrate & Page-Scoped Subscriptions
- **Grid cards (`LOW` profile)**: `160 kbps`, `12 fps`, `scaleResolutionDownBy: 2` — keeps bandwidth and CPU decoding sustainable across 2/3/4/5-column multi-student grids.
- **Individual Detail View & Fullscreen Modal (`HIGH` profile)**: `700 kbps`, `24 fps`, `scaleResolutionDownBy: 1` — dynamically signaled via `webrtc:quality-request` and applied via `RTCRtpSender.setParameters()`.
- **Lazy page-scoped subscriptions**: `createFacultyStreamManager` subscribes ONLY to students visible on the active grid page (capped by `SystemSettings.maxGridSubscriptions`, default `20`). Off-page students are immediately unsubscribed via `webrtc:unsubscribe`.

---

## 3. Security, RBAC & Audit Trail

1. **Dual-layer Authentication**:
   - Every REST endpoint enforces JWT + `tokenVersion` validation (`authenticateUser`) and role checks (`authorizeRoles`).
   - Every Socket.IO connection authenticates via `JWT_ACCESS_SECRET` + live MongoDB `User.status === 'ACTIVE'` + `tokenVersion` match (supporting Bearer auth token or `nsafee_access` httpOnly cookie).
2. **Authoritative Exam Room Authorization (`authorizeExamVideoRoom`)**:
   - **ADMIN**: Subscribe-only access to any examination room (`canSubscribe: true, canPublish: false`).
   - **FACULTY**: Subscribe-only access strictly to examinations belonging to their `FacultyAssignment` subjects or exams they created. Unassigned faculty receive `403 FORBIDDEN` on both REST and Socket.IO `room:join`.
   - **STUDENT**: Publish-only access (`canPublish: true, canSubscribe: false`) strictly during their own `IN_PROGRESS` `ExamAttempt` and `ACTIVE` `ProctoringSession`. Students can never subscribe to other candidates' streams.
3. **Short-Lived Room Tokens**:
   - `POST /api/proctoring/exams/:examId/stream-token` issues a 10-minute signed `JWT_MEDIA_SECRET` token scoped to `{ sub, role, examId, roomName, sessionId, attemptId, canPublish, canSubscribe }`. No TURN/LiveKit secrets are ever exposed to the frontend.
4. **Co-hosted WebSockets**:
   - Legacy `/ws` notification hub uses `WebSocketServer({ noServer: true })` and upgrades strictly `pathname === '/ws'`, preventing upgrade interference with Socket.IO on `/socket.io`.
5. **Audit Logging**:
   - `PROCTOR_LIVE_GRID_ACCESSED`, `PROCTOR_VIDEO_SUBSCRIBED` (high-res focus), `PROCTOR_FACULTY_NOTE_ADDED`, `PROCTOR_WARNING_ISSUED`, and `PROCTORING_SESSION_TERMINATED` are recorded to `AuditLog`.

---

## 4. Environment Configuration & Production Notes

- `JWT_MEDIA_SECRET`: Dedicated signing key for short-lived 10-minute room tokens (ephemeral fallback in dev).
- `WEBRTC_ICE_SERVERS`: Optional JSON array or comma-separated list of institutional STUN/TURN URLs (defaults to public Google STUN for local/LAN testing; production deployments behind strict enterprise NATs/firewalls should configure a managed TURN server via `WEBRTC_ICE_SERVERS`).
- `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`: Optional LiveKit SFU credentials for high-density exam halls (>20 simultaneous feeds per invigilator).

---

## 5. Honest Verified Limitations

- **NAT Traversal without TURN**: Default STUN servers connect direct P2P WebRTC peers on standard networks and localhost, but strict symmetric corporate/university firewalls require configuring a TURN relay in `WEBRTC_ICE_SERVERS`.
- **Single-invigilator P2P density**: Without an external LiveKit SFU configured, each student encodes one upstream peer connection per active invigilator watching their page; pagination (`maxGridSubscriptions`, default `20`) bounds browser CPU and bandwidth cleanly.
- **No Raw Video Recording**: Video is strictly ephemeral live-streamed by default (`retainRawVideo: false`) to protect student privacy and avoid unnecessary biometric storage.
