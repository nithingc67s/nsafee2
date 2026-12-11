import { io } from 'socket.io-client';
import { api, getAccessToken } from '../api.js';

const QUALITY_PROFILES = {
  LOW: {
    maxBitrate: 160_000,
    maxFramerate: 12,
    scaleResolutionDownBy: 1.5
  },
  HIGH: {
    maxBitrate: 700_000,
    maxFramerate: 24,
    scaleResolutionDownBy: 1
  }
};

function applyVideoEncodingProfile(sender, quality = 'LOW') {
  if (!sender || typeof sender.getParameters !== 'function' || typeof sender.setParameters !== 'function') {
    return;
  }
  const profile = QUALITY_PROFILES[quality === 'HIGH' ? 'HIGH' : 'LOW'];
  try {
    const params = sender.getParameters() || {};
    if (!Array.isArray(params.encodings) || params.encodings.length === 0) {
      params.encodings = [{}];
    }
    params.encodings[0] = {
      ...params.encodings[0],
      maxBitrate: profile.maxBitrate,
      maxFramerate: profile.maxFramerate,
      scaleResolutionDownBy: profile.scaleResolutionDownBy
    };
    sender.setParameters(params).catch(() => {});
  } catch {
    // Some browsers restrict setParameters before negotiation completes
  }
}

/**
 * Student-side real-time WebRTC video publisher.
 * Reuses the existing webcam MediaStream without opening a second camera device.
 * Transmits live video tracks ONLY via WebRTC RTCPeerConnection using authenticated Socket.IO signaling.
 */
export function createStudentStreamPublisher({
  examId,
  attemptId,
  sessionId = '',
  mediaStream,
  initialStatus = {},
  onStatusChange = () => {},
  onForceStop = () => {}
}) {
  let socket = null;
  let activeStream = mediaStream || null;
  let iceServers = [{ urls: 'stun:stun.l.google.com:19302' }];
  let currentMediaToken = '';
  let hasConnectedOnce = false;
  let stopped = false;
  let published = false;
  let lastStatus = {
    cameraActive: Boolean(mediaStream?.getVideoTracks?.().some((t) => t.readyState === 'live')),
    microphoneStatus: initialStatus.microphoneStatus || 'DISABLED',
    audioStatus: initialStatus.audioStatus || 'DISABLED',
    connectionQuality: initialStatus.connectionQuality || 'GOOD',
    currentTaskIndex: initialStatus.currentTaskIndex || 0,
    currentTaskLabel: initialStatus.currentTaskLabel || ''
  };

  // facultySocketId -> { pc, quality, pendingIce: [] }
  const peerConnections = new Map();

  function emitState(state, detail = '') {
    onStatusChange({
      state,
      detail,
      published,
      subscribersCount: peerConnections.size
    });
  }

  function applyProfileToPeer(entry) {
    if (!entry?.pc) return;
    const senders = entry.pc.getSenders?.() || [];
    for (const sender of senders) {
      if (sender.track?.kind === 'video') {
        applyVideoEncodingProfile(sender, entry.quality);
      }
    }
  }

  function closePeer(facultySocketId) {
    const entry = peerConnections.get(facultySocketId);
    if (!entry) return;
    peerConnections.delete(facultySocketId);
    try {
      entry.pc.onicecandidate = null;
      entry.pc.onconnectionstatechange = null;
      entry.pc.oniceconnectionstatechange = null;
      entry.pc.close();
    } catch {
      // ignore close errors
    }
    emitState(published ? 'PUBLISHING' : 'IDLE');
  }

  function closeAllPeers() {
    for (const facultySocketId of [...peerConnections.keys()]) {
      closePeer(facultySocketId);
    }
  }

  async function handleSubscriberJoin({ facultySocketId, quality = 'LOW' }) {
    if (stopped || !socket || !facultySocketId || !activeStream) return;
    const videoTracks = activeStream.getVideoTracks().filter((t) => t.readyState === 'live');
    if (videoTracks.length === 0) return;

    closePeer(facultySocketId);

    const RTCPC = window.RTCPeerConnection;
    if (!RTCPC) return;

    const pc = new RTCPC({ iceServers });
    const peerEntry = { pc, quality: quality === 'HIGH' ? 'HIGH' : 'LOW', pendingIce: [] };
    peerConnections.set(facultySocketId, peerEntry);

    // Publish video tracks ONLY (no audio eavesdropping)
    const videoOnlyStream = new window.MediaStream(videoTracks);
    for (const track of videoTracks) {
      pc.addTrack(track, videoOnlyStream);
    }

    pc.onicecandidate = (event) => {
      if (event.candidate && socket?.connected && !stopped) {
        socket.emit('webrtc:ice-candidate', {
          examId,
          targetSocketId: facultySocketId,
          candidate: event.candidate.toJSON ? event.candidate.toJSON() : event.candidate
        });
      }
    };

    pc.onconnectionstatechange = () => {
      const st = pc.connectionState;
      if (st === 'failed' || st === 'closed') {
        closePeer(facultySocketId);
      } else if (st === 'connected') {
        applyProfileToPeer(peerEntry);
        emitState('PUBLISHING', 'Live video connected to proctor');
      }
    };

    pc.oniceconnectionstatechange = () => {
      const iceSt = pc.iceConnectionState;
      if (iceSt === 'failed' || iceSt === 'closed') {
        closePeer(facultySocketId);
      }
    };

    try {
      const offer = await pc.createOffer({
        offerToReceiveAudio: false,
        offerToReceiveVideo: false
      });
      await pc.setLocalDescription(offer);
      if (socket?.connected && !stopped && pc.localDescription) {
        socket.emit('webrtc:offer', {
          examId,
          targetSocketId: facultySocketId,
          sdp: {
            type: pc.localDescription.type,
            sdp: pc.localDescription.sdp
          }
        });
      }
      emitState('PUBLISHING');
    } catch {
      closePeer(facultySocketId);
    }
  }

  async function handleAnswer({ facultySocketId, sdp }) {
    const entry = peerConnections.get(facultySocketId);
    if (!entry || !sdp) return;
    try {
      const RTCSessionDesc = window.RTCSessionDescription;
      await entry.pc.setRemoteDescription(RTCSessionDesc ? new RTCSessionDesc(sdp) : sdp);
      applyProfileToPeer(entry);
      for (const candidate of entry.pendingIce) {
        try {
          const RTCIce = window.RTCIceCandidate;
          await entry.pc.addIceCandidate(RTCIce ? new RTCIce(candidate) : candidate);
        } catch {
          // ignore stale ICE candidates
        }
      }
      entry.pendingIce = [];
    } catch {
      closePeer(facultySocketId);
    }
  }

  async function handleIceCandidate({ facultySocketId, candidate }) {
    const entry = peerConnections.get(facultySocketId);
    if (!entry || !candidate) return;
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

  function handleQualityRequest({ facultySocketId, quality = 'LOW' }) {
    const entry = peerConnections.get(facultySocketId);
    if (!entry) return;
    entry.quality = quality === 'HIGH' ? 'HIGH' : 'LOW';
    applyProfileToPeer(entry);
  }

  async function fetchFreshStreamToken() {
    const { data: tokenRes } = await api.post(`/proctoring/exams/${examId}/stream-token`, {
      attemptId: attemptId || ''
    });
    if (Array.isArray(tokenRes.iceServers) && tokenRes.iceServers.length > 0) {
      iceServers = tokenRes.iceServers;
    }
    currentMediaToken = tokenRes.mediaToken || '';
    return tokenRes;
  }

  async function emitPublish() {
    if (stopped || !socket?.connected) return false;
    const effectiveSessionId = sessionId || '';
    const pubRes = await new Promise((resolve) => {
      socket.emit(
        'stream:publish',
        {
          examId,
          attemptId,
          sessionId: effectiveSessionId,
          cameraActive: lastStatus.cameraActive,
          microphoneStatus: lastStatus.microphoneStatus,
          audioStatus: lastStatus.audioStatus,
          connectionQuality: lastStatus.connectionQuality,
          currentTaskIndex: lastStatus.currentTaskIndex,
          currentTaskLabel: lastStatus.currentTaskLabel
        },
        (ack) => resolve(ack || {})
      );
    });

    if (pubRes.ok) {
      published = true;
      emitState('PUBLISHING', 'Live proctor camera feed active');
      return true;
    }
    emitState('ERROR', pubRes.message || 'Failed to publish camera feed.');
    return false;
  }

  async function joinAndPublish(forceRefreshToken = false) {
    if (stopped || !socket) return;
    let tokenToUse = currentMediaToken;
    if (forceRefreshToken || !tokenToUse) {
      try {
        const refreshed = await fetchFreshStreamToken();
        tokenToUse = refreshed.mediaToken || '';
      } catch (err) {
        emitState('ERROR', err?.message || 'Failed to refresh live stream token.');
        return;
      }
    }
    if (stopped || !socket?.connected) return;

    const joinRes = await new Promise((resolve) => {
      socket.emit('room:join', { examId, attemptId, mediaToken: tokenToUse }, (ack) =>
        resolve(ack || {})
      );
    });
    if (!joinRes.ok) {
      emitState('ERROR', joinRes.message || 'Unable to authorize live video room.');
      return;
    }

    if (!sessionId && joinRes.sessionId) {
      sessionId = joinRes.sessionId;
    }
    await emitPublish();
  }

  async function start() {
    if (stopped || !examId) return false;
    emitState('CONNECTING', 'Authorizing live proctoring feed...');

    try {
      await fetchFreshStreamToken();
      if (stopped) return false;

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
        if (!stopped) {
          const isReconnect = hasConnectedOnce;
          hasConnectedOnce = true;
          joinAndPublish(isReconnect).catch(() => {});
        }
      });

      socket.on('disconnect', () => {
        published = false;
        closeAllPeers();
        if (!stopped) {
          emitState('RECONNECTING', 'Reconnecting live proctor stream...');
        }
      });

      socket.on('connect_error', (err) => {
        if (!stopped) {
          emitState('ERROR', err?.message || 'Signaling connection error');
        }
      });

      socket.on('webrtc:subscriber-join', (payload) => {
        handleSubscriberJoin(payload || {}).catch(() => {});
      });

      socket.on('webrtc:subscriber-leave', ({ facultySocketId } = {}) => {
        closePeer(facultySocketId);
      });

      socket.on('webrtc:answer', (payload) => {
        handleAnswer(payload || {}).catch(() => {});
      });

      socket.on('webrtc:ice-candidate', (payload) => {
        handleIceCandidate(payload || {}).catch(() => {});
      });

      socket.on('webrtc:quality-request', (payload) => {
        handleQualityRequest(payload || {});
      });

      socket.on('stream:force-stop', ({ reason } = {}) => {
        stop(reason || 'Examination ended.');
        onForceStop(reason || 'Examination ended.');
      });

      return true;
    } catch (err) {
      emitState('ERROR', err?.message || 'Live stream token request failed');
      return false;
    }
  }

  function updateStream(newStream) {
    activeStream = newStream || null;
    const videoTrack = activeStream?.getVideoTracks?.().find((t) => t.readyState === 'live') || null;
    const hadCamera = lastStatus.cameraActive;
    lastStatus.cameraActive = Boolean(videoTrack);

    for (const entry of peerConnections.values()) {
      const sender = (entry.pc.getSenders?.() || []).find((s) => s.track?.kind === 'video' || !s.track);
      if (sender && typeof sender.replaceTrack === 'function') {
        sender.replaceTrack(videoTrack).catch(() => {});
      }
    }

    if (socket?.connected) {
      if (videoTrack && (!published || !hadCamera)) {
        emitPublish().catch(() => {});
      } else if (published) {
        socket.emit('stream:status', {
          examId,
          cameraActive: lastStatus.cameraActive,
          microphoneStatus: lastStatus.microphoneStatus,
          audioStatus: lastStatus.audioStatus,
          connectionQuality: lastStatus.connectionQuality,
          currentTaskIndex: lastStatus.currentTaskIndex,
          currentTaskLabel: lastStatus.currentTaskLabel
        });
      }
    }
  }

  function updateStatus(partial = {}) {
    lastStatus = {
      ...lastStatus,
      ...partial
    };
    if (socket?.connected && published) {
      socket.emit('stream:status', {
        examId,
        cameraActive: lastStatus.cameraActive,
        microphoneStatus: lastStatus.microphoneStatus,
        audioStatus: lastStatus.audioStatus,
        connectionQuality: lastStatus.connectionQuality,
        currentTaskIndex: lastStatus.currentTaskIndex,
        currentTaskLabel: lastStatus.currentTaskLabel
      });
    }
  }

  function stop(reason = 'Student ended examination session.') {
    if (stopped) return;
    stopped = true;
    published = false;
    closeAllPeers();
    if (socket) {
      try {
        if (socket.connected) {
          socket.emit('stream:unpublish', { examId, reason });
        }
        socket.removeAllListeners();
        socket.disconnect();
      } catch {
        // ignore disconnect errors
      }
      socket = null;
    }
    emitState('STOPPED', reason);
  }

  return {
    start,
    updateStream,
    updateStatus,
    stop
  };
}
