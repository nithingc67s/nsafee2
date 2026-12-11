import { io } from 'socket.io-client';
import { api, getAccessToken } from '../api.js';

/**
 * Faculty/Admin multi-student WebRTC live video subscriber and real-time proctoring event receiver.
 * Enforces pagination-aware subscription limits (only subscribing to visible students)
 * and adaptive quality switching (LOW in multi-student grid, HIGH in Individual Detail View).
 */
export function createFacultyStreamManager({
  examId,
  onConnectionChange = () => {},
  onPublishersSnapshot = () => {},
  onPublisherReady = () => {},
  onPublisherStopped = () => {},
  onPublisherStatusUpdated = () => {},
  onStreamReady = () => {},
  onStreamRemoved = () => {},
  onProctoringEvent = () => {}
}) {
  let socket = null;
  let destroyed = false;
  let iceServers = [{ urls: 'stun:stun.l.google.com:19302' }];
  let maxConcurrentSubscriptions = 20;
  let currentMediaToken = '';
  let hasConnectedOnce = false;

  // studentId -> publisher metadata
  const activePublishers = new Map();
  // studentId -> 'LOW' | 'HIGH'
  const desiredStudents = new Map();
  // studentId -> { pc, publisherSocketId, quality, stream, pendingIce: [], subscribed: boolean }
  const peers = new Map();
  // studentId -> { timer, attempts }
  const retryState = new Map();

  function clearRetry(studentId) {
    const key = String(studentId);
    const r = retryState.get(key);
    if (r?.timer) {
      clearTimeout(r.timer);
    }
    retryState.delete(key);
  }

  function scheduleRetry(studentId) {
    const key = String(studentId);
    if (destroyed || !socket?.connected) return;
    if (!desiredStudents.has(key) || !activePublishers.has(key)) return;
    const prev = retryState.get(key);
    const attempts = (prev?.attempts || 0) + 1;
    if (attempts > 4) return;
    if (prev?.timer) clearTimeout(prev.timer);
    const delayMs = attempts * 1200;
    const timer = setTimeout(() => {
      const cur = retryState.get(key);
      if (cur) cur.timer = null;
      if (!destroyed && socket?.connected && desiredStudents.has(key) && activePublishers.has(key)) {
        subscribeToStudent(key, desiredStudents.get(key));
      }
    }, delayMs);
    retryState.set(key, { timer, attempts });
  }

  function closePeer(studentId, emitUnsubscribe = true, { clearRetries = true } = {}) {
    const key = String(studentId);
    if (clearRetries) {
      clearRetry(key);
    }
    const entry = peers.get(key);
    if (!entry) return;
    peers.delete(key);

    if (emitUnsubscribe && socket?.connected) {
      socket.emit('webrtc:unsubscribe', { examId, studentId: key });
    }
    try {
      entry.pc.ontrack = null;
      entry.pc.onicecandidate = null;
      entry.pc.onconnectionstatechange = null;
      entry.pc.oniceconnectionstatechange = null;
      entry.pc.close();
    } catch {
      // ignore close errors
    }
    onStreamRemoved(key);
  }

  function closeAllPeers(emitUnsubscribe = false) {
    for (const studentId of [...peers.keys()]) {
      closePeer(studentId, emitUnsubscribe);
    }
  }

  function createPeerEntry(key, quality, publisherSocketId = '') {
    const RTCPC = window.RTCPeerConnection;
    if (!RTCPC) return null;

    const pc = new RTCPC({ iceServers });
    const peerEntry = {
      pc,
      publisherSocketId,
      quality,
      stream: null,
      pendingIce: [],
      subscribed: true
    };
    peers.set(key, peerEntry);

    pc.ontrack = (event) => {
      if (destroyed || peers.get(key) !== peerEntry) return;
      const candidateStream = event.streams && event.streams[0] ? event.streams[0] : null;
      const incomingStream =
        candidateStream && candidateStream.getVideoTracks().length > 0
          ? candidateStream
          : new window.MediaStream([event.track]);
      peerEntry.stream = incomingStream;
      clearRetry(key);
      onStreamReady(key, incomingStream, { quality: peerEntry.quality });

      if (event.track) {
        event.track.onunmute = () => {
          if (!destroyed && peers.get(key) === peerEntry) {
            onStreamReady(key, incomingStream, { quality: peerEntry.quality });
          }
        };
      }
    };

    pc.onicecandidate = (event) => {
      if (event.candidate && socket?.connected && !destroyed) {
        socket.emit('webrtc:ice-candidate', {
          examId,
          studentId: key,
          candidate: event.candidate.toJSON ? event.candidate.toJSON() : event.candidate
        });
      }
    };

    pc.onconnectionstatechange = () => {
      if (peers.get(key) !== peerEntry) return;
      const st = pc.connectionState;
      if (st === 'connected') {
        clearRetry(key);
      } else if (st === 'failed' || st === 'closed') {
        closePeer(key, false, { clearRetries: false });
        scheduleRetry(key);
      }
    };

    pc.oniceconnectionstatechange = () => {
      if (peers.get(key) !== peerEntry) return;
      const iceSt = pc.iceConnectionState;
      if (iceSt === 'connected' || iceSt === 'completed') {
        clearRetry(key);
      } else if (iceSt === 'failed') {
        closePeer(key, false, { clearRetries: false });
        scheduleRetry(key);
      }
    };

    return peerEntry;
  }

  function subscribeToStudent(studentId, quality = 'LOW') {
    const key = String(studentId);
    if (destroyed || !socket?.connected) return;
    const publisher = activePublishers.get(key);
    if (!publisher) return;

    const existing = peers.get(key);
    if (existing) {
      // If student reconnected with a brand new socketId, drop stale peer and re-subscribe
      if (
        publisher.socketId &&
        existing.publisherSocketId &&
        publisher.socketId !== existing.publisherSocketId
      ) {
        closePeer(key, false);
      } else {
        if (existing.quality !== quality) {
          existing.quality = quality;
          socket.emit('webrtc:quality-request', { examId, studentId: key, quality });
        }
        return;
      }
    }

    if (peers.size >= maxConcurrentSubscriptions) return;

    const peerEntry = createPeerEntry(key, quality, publisher.socketId || '');
    if (!peerEntry) return;

    socket.emit('webrtc:subscribe', { examId, studentId: key, quality }, (ack) => {
      if (destroyed || peers.get(key) !== peerEntry) return;
      if (!ack?.ok) {
        closePeer(key, false, { clearRetries: false });
        scheduleRetry(key);
      } else if (ack.publisherSocketId) {
        peerEntry.publisherSocketId = ack.publisherSocketId;
      }
    });
  }

  async function handleOffer({ studentId, publisherSocketId, sdp }) {
    const key = String(studentId || '');
    if (!key || !sdp || destroyed) return;

    let entry = peers.get(key);
    if (!entry && activePublishers.has(key) && desiredStudents.has(key)) {
      entry = createPeerEntry(key, desiredStudents.get(key) || 'LOW', publisherSocketId || '');
    }
    if (!entry) return;
    if (publisherSocketId) {
      entry.publisherSocketId = publisherSocketId;
    }

    try {
      const RTCSessionDesc = window.RTCSessionDescription;
      await entry.pc.setRemoteDescription(RTCSessionDesc ? new RTCSessionDesc(sdp) : sdp);
      for (const cand of entry.pendingIce) {
        try {
          const RTCIce = window.RTCIceCandidate;
          await entry.pc.addIceCandidate(RTCIce ? new RTCIce(cand) : cand);
        } catch {
          // ignore stale candidate
        }
      }
      entry.pendingIce = [];

      const answer = await entry.pc.createAnswer();
      await entry.pc.setLocalDescription(answer);
      if (socket?.connected && !destroyed && entry.pc.localDescription) {
        socket.emit('webrtc:answer', {
          examId,
          studentId: key,
          sdp: {
            type: entry.pc.localDescription.type,
            sdp: entry.pc.localDescription.sdp
          }
        });
      }
    } catch {
      closePeer(key, true, { clearRetries: false });
      scheduleRetry(key);
    }
  }

  async function handleIceCandidate({ studentId, candidate }) {
    const key = String(studentId || '');
    const entry = peers.get(key);
    if (!entry || !candidate || destroyed) return;
    try {
      if (entry.pc.remoteDescription) {
        const RTCIce = window.RTCIceCandidate;
        await entry.pc.addIceCandidate(RTCIce ? new RTCIce(candidate) : candidate);
      } else {
        entry.pendingIce.push(candidate);
      }
    } catch {
      // ignore invalid ICE candidate
    }
  }

  function reconcileSubscriptions() {
    if (destroyed || !socket?.connected) return;

    // 1. Unsubscribe peers no longer visible/desired
    for (const studentId of [...peers.keys()]) {
      if (!desiredStudents.has(studentId) || !activePublishers.has(studentId)) {
        closePeer(studentId, true);
      }
    }

    // 2. Subscribe or update quality for desired visible active publishers
    for (const [studentId, quality] of desiredStudents.entries()) {
      if (activePublishers.has(studentId)) {
        subscribeToStudent(studentId, quality);
      }
    }
  }

  function syncVisibleStudents(visibleStudentIds = [], highQualityStudentId = null) {
    desiredStudents.clear();
    const highKey = highQualityStudentId ? String(highQualityStudentId) : null;
    if (highKey) {
      desiredStudents.set(highKey, 'HIGH');
    }
    for (const rawId of visibleStudentIds) {
      if (desiredStudents.size >= maxConcurrentSubscriptions) break;
      const key = String(rawId);
      if (!desiredStudents.has(key)) {
        desiredStudents.set(key, 'LOW');
      }
    }
    reconcileSubscriptions();
  }

  function setStudentQuality(studentId, quality = 'LOW') {
    const key = String(studentId);
    const normalized = quality === 'HIGH' ? 'HIGH' : 'LOW';
    if (desiredStudents.has(key)) {
      desiredStudents.set(key, normalized);
    }
    const entry = peers.get(key);
    if (entry && entry.quality !== normalized && socket?.connected) {
      entry.quality = normalized;
      socket.emit('webrtc:quality-request', { examId, studentId: key, quality: normalized });
    }
  }

  async function fetchFreshStreamToken() {
    const { data: tokenRes } = await api.post(`/proctoring/exams/${examId}/stream-token`, {});
    if (Array.isArray(tokenRes.iceServers) && tokenRes.iceServers.length > 0) {
      iceServers = tokenRes.iceServers;
    }
    if (tokenRes.maxConcurrentSubscriptions) {
      maxConcurrentSubscriptions = tokenRes.maxConcurrentSubscriptions;
    }
    currentMediaToken = tokenRes.mediaToken || '';
    return tokenRes;
  }

  async function joinRoom(forceRefreshToken = false) {
    if (destroyed || !socket) return;
    let tokenToUse = currentMediaToken;
    if (forceRefreshToken || !tokenToUse) {
      try {
        const refreshed = await fetchFreshStreamToken();
        tokenToUse = refreshed.mediaToken || '';
      } catch (err) {
        onConnectionChange({
          state: 'ERROR',
          message: err?.message || 'Unable to refresh live monitoring token.'
        });
        return;
      }
    }
    if (destroyed || !socket?.connected) return;

    const ack = await new Promise((resolve) => {
      socket.emit('room:join', { examId, mediaToken: tokenToUse }, (res) => resolve(res || {}));
    });
    if (!ack.ok) {
      onConnectionChange({
        state: 'ERROR',
        message: ack.message || 'Unable to authorize live monitoring room.'
      });
      return;
    }

    if (ack.maxConcurrentSubscriptions) {
      maxConcurrentSubscriptions = ack.maxConcurrentSubscriptions;
    }

    activePublishers.clear();
    for (const pub of ack.publishers || []) {
      activePublishers.set(String(pub.studentId), pub);
    }
    onPublishersSnapshot(ack.publishers || []);
    onConnectionChange({
      state: 'CONNECTED',
      message: 'Live monitoring connected',
      maxConcurrentSubscriptions
    });
    reconcileSubscriptions();
  }

  async function connect() {
    if (destroyed || !examId) return null;
    onConnectionChange({ state: 'CONNECTING', message: 'Authorizing live video room...' });

    try {
      const tokenRes = await fetchFreshStreamToken();
      if (destroyed) return null;

      const accessToken = getAccessToken();
      socket = io(window.location.origin, {
        path: '/socket.io',
        auth: accessToken ? { token: accessToken } : {},
        withCredentials: true,
        transports: ['websocket', 'polling'],
        reconnection: true,
        reconnectionAttempts: 15,
        reconnectionDelay: 1500
      });

      socket.on('connect', () => {
        if (!destroyed) {
          const isReconnect = hasConnectedOnce;
          hasConnectedOnce = true;
          joinRoom(isReconnect).catch(() => {});
        }
      });

      socket.on('disconnect', () => {
        closeAllPeers(false);
        if (!destroyed) {
          onConnectionChange({ state: 'RECONNECTING', message: 'Reconnecting live proctoring...' });
        }
      });

      socket.on('connect_error', (err) => {
        if (!destroyed) {
          onConnectionChange({
            state: 'ERROR',
            message: err?.message || 'Unable to reach live proctoring hub'
          });
        }
      });

      socket.on('stream:publisher-ready', ({ publisher } = {}) => {
        if (!publisher?.studentId) return;
        const key = String(publisher.studentId);
        const prevPub = activePublishers.get(key);
        activePublishers.set(key, publisher);
        onPublisherReady(publisher);
        if (desiredStudents.has(key)) {
          if (prevPub && prevPub.socketId && publisher.socketId && prevPub.socketId !== publisher.socketId) {
            closePeer(key, false);
          }
          subscribeToStudent(key, desiredStudents.get(key));
        }
      });

      socket.on('stream:publisher-stopped', (payload = {}) => {
        const key = String(payload.studentId || '');
        if (!key) return;
        activePublishers.delete(key);
        closePeer(key, false);
        onPublisherStopped(payload);
      });

      socket.on('stream:status-updated', (payload = {}) => {
        const key = String(payload.studentId || '');
        if (!key) return;
        const existing = activePublishers.get(key);
        if (existing) {
          activePublishers.set(key, { ...existing, ...payload });
        }
        onPublisherStatusUpdated(payload);
      });

      socket.on('webrtc:offer', (payload) => {
        handleOffer(payload || {}).catch(() => {});
      });

      socket.on('webrtc:ice-candidate', (payload) => {
        handleIceCandidate(payload || {}).catch(() => {});
      });

      const proctoringEvents = [
        'proctoring:event',
        'proctoring:event-acknowledged',
        'proctoring:event-reviewed',
        'proctoring:heartbeat',
        'proctoring:session-started',
        'proctoring:session-ended',
        'proctoring:session-terminated',
        'proctoring:warning-issued',
        'proctoring:note-added',
        'proctoring:exam-ended',
        'proctoring:exam-status-changed'
      ];

      for (const evtName of proctoringEvents) {
        socket.on(evtName, (payload) => {
          onProctoringEvent(evtName, payload || {});
        });
      }

      return tokenRes;
    } catch (err) {
      onConnectionChange({
        state: 'ERROR',
        message: err?.message || 'Failed to authorize live video monitoring.'
      });
      return null;
    }
  }

  function getStream(studentId) {
    return peers.get(String(studentId))?.stream || null;
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    for (const key of [...retryState.keys()]) {
      clearRetry(key);
    }
    desiredStudents.clear();
    activePublishers.clear();
    closeAllPeers(true);
    if (socket) {
      try {
        socket.removeAllListeners();
        socket.disconnect();
      } catch {
        // ignore cleanup errors
      }
      socket = null;
    }
  }

  return {
    connect,
    syncVisibleStudents,
    setStudentQuality,
    getStream,
    destroy
  };
}
