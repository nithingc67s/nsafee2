import { io } from 'socket.io-client';
import { api, getAccessToken } from '../api.js';

export function checkWebRTCSupport() {
  const hasRTC = typeof window !== 'undefined' && typeof window.RTCPeerConnection === 'function';
  const hasMedia = typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);
  return {
    supported: hasRTC && hasMedia,
    hasRTC,
    hasMedia,
    hasScreenShare: typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getDisplayMedia),
    hasMediaRecorder: typeof window !== 'undefined' && typeof window.MediaRecorder === 'function',
    hasSpeechRecognition:
      typeof window !== 'undefined' &&
      Boolean(window.SpeechRecognition || window.webkitSpeechRecognition)
  };
}

/**
 * Acquires real camera + microphone MediaStream with explicit permission error diagnostics
 * and graceful fallback to audio-only if camera permission is denied or hardware is missing.
 */
export async function acquireLocalMedia({
  video = true,
  audio = true,
  videoDeviceId = '',
  audioDeviceId = ''
} = {}) {
  if (!navigator.mediaDevices?.getUserMedia) {
    return {
      stream: null,
      cameraGranted: false,
      micGranted: false,
      errorCode: 'BROWSER_UNSUPPORTED',
      errorMessage: 'Your browser does not support camera/microphone capture (getUserMedia).'
    };
  }

  const videoConstraint = video
    ? videoDeviceId
      ? { deviceId: { exact: videoDeviceId }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 24 } }
      : { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 24 } }
    : false;

  const audioConstraint = audio
    ? audioDeviceId
      ? { deviceId: { exact: audioDeviceId }, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      : { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
    : false;

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: videoConstraint,
      audio: audioConstraint
    });
    return {
      stream,
      cameraGranted: stream.getVideoTracks().length > 0,
      micGranted: stream.getAudioTracks().length > 0,
      errorCode: null,
      errorMessage: ''
    };
  } catch (err) {
    // If both were requested and camera failed, try audio-only fallback so student/faculty can still speak
    if (video && audio) {
      try {
        const audioOnlyStream = await navigator.mediaDevices.getUserMedia({
          video: false,
          audio: audioConstraint
        });
        return {
          stream: audioOnlyStream,
          cameraGranted: false,
          micGranted: audioOnlyStream.getAudioTracks().length > 0,
          errorCode: err.name === 'NotAllowedError' ? 'CAMERA_PERMISSION_DENIED' : 'CAMERA_UNAVAILABLE',
          errorMessage:
            err.name === 'NotAllowedError'
              ? 'Camera permission was denied. Connected in audio-only mode — allow camera access in browser settings to enable video.'
              : 'Camera device unavailable. Connected in audio-only mode.'
        };
      } catch (audioErr) {
        return {
          stream: null,
          cameraGranted: false,
          micGranted: false,
          errorCode: audioErr.name === 'NotAllowedError' ? 'MEDIA_PERMISSION_DENIED' : 'MEDIA_UNAVAILABLE',
          errorMessage:
            audioErr.name === 'NotAllowedError'
              ? 'Camera and microphone permissions were denied. Please allow access in your browser address bar and click Retry.'
              : audioErr.message || 'Unable to access camera or microphone.'
        };
      }
    }

    return {
      stream: null,
      cameraGranted: false,
      micGranted: false,
      errorCode: err.name === 'NotAllowedError' ? 'MEDIA_PERMISSION_DENIED' : 'MEDIA_UNAVAILABLE',
      errorMessage:
        err.name === 'NotAllowedError'
          ? 'Media permission denied. Allow camera/microphone access in browser settings and retry.'
          : err.message || 'Unable to acquire media stream.'
    };
  }
}

export async function listMediaDevices() {
  if (!navigator.mediaDevices?.enumerateDevices) {
    return { cameras: [], microphones: [], speakers: [] };
  }
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return {
      cameras: devices.filter((d) => d.kind === 'videoinput'),
      microphones: devices.filter((d) => d.kind === 'audioinput'),
      speakers: devices.filter((d) => d.kind === 'audiooutput')
    };
  } catch {
    return { cameras: [], microphones: [], speakers: [] };
  }
}

/**
 * Monitors real-time audio energy from a MediaStream using Web Audio API AnalyserNode.
 */
export function createAudioLevelMonitor(stream, onLevel) {
  if (typeof window === 'undefined' || !stream || stream.getAudioTracks().length === 0) {
    return { stop: () => {} };
  }
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return { stop: () => {} };

  let ctx = null;
  let timer = null;
  try {
    ctx = new AudioCtx();
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    source.connect(analyser);
    const data = new Uint8Array(analyser.frequencyBinCount);

    timer = window.setInterval(() => {
      if (!ctx || ctx.state === 'closed') return;
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      analyser.getByteFrequencyData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i += 1) sum += data[i];
      const avg = sum / data.length;
      const level = Math.min(100, Math.round((avg / 128) * 100));
      onLevel({ level, speaking: level > 14 });
    }, 220);
  } catch {
    // Ignore AudioContext restriction errors
  }

  return {
    stop: () => {
      if (timer) window.clearInterval(timer);
      if (ctx && ctx.state !== 'closed') {
        ctx.close().catch(() => {});
      }
    }
  };
}

/**
 * Genuine Two-Way WebRTC Peer Engine for NSAFEE Live Video Viva.
 * - Uses authenticated Socket.IO signaling on existing /socket.io hub
 * - Uses expiring server-issued roomToken & server-resolved STUN/TURN iceServers
 * - Implements WebRTC Perfect Negotiation so both sides see & hear each other reliably
 * - Supports live device switching, screen sharing (replaceTrack), ICE restart, & stats telemetry
 */
export function createLiveVivaWebRTCClient({
  vivaId,
  localStream,
  initialMediaState = { cameraOn: true, micOn: true, screenSharing: false },
  onRemoteStream = () => {},
  onConnectionChange = () => {},
  onPeerChange = () => {},
  onPeerMediaChange = () => {},
  onStatusUpdated = () => {},
  onQuestionPrompt = () => {},
  onTranscriptEntry = () => {},
  onRecordingState = () => {},
  onPolicyUpdated = () => {},
  onFacultyNotice = () => {},
  onNetworkStats = () => {},
  onSessionEnded = () => {},
  onSessionReplaced = () => {},
  onError = () => {}
}) {
  let socket = null;
  let pc = null;
  let activeStream = localStream || null;
  let screenStream = null;
  let remoteStream = null;
  let iceServers = [{ urls: 'stun:stun.l.google.com:19302' }];
  let turnConfigured = false;
  let currentRoomToken = '';
  let polite = true;
  let makingOffer = false;
  let ignoreOffer = false;
  let isSettingRemoteAnswerPending = false;
  let pendingIceCandidates = [];
  let statsInterval = null;
  let reconnectAttempts = 0;
  let destroyed = false;
  let currentPeer = null;
  let mediaState = {
    cameraOn: initialMediaState.cameraOn !== false,
    micOn: initialMediaState.micOn !== false,
    screenSharing: false,
    speaking: false,
    connectionQuality: 'GOOD'
  };

  function emitConnection(state, detail = '') {
    onConnectionChange({
      state,
      detail,
      turnConfigured,
      iceState: pc?.iceConnectionState || 'new',
      pcState: pc?.connectionState || 'new'
    });
  }

  function closePeerConnection() {
    if (statsInterval) {
      window.clearInterval(statsInterval);
      statsInterval = null;
    }
    if (pc) {
      try {
        pc.onnegotiationneeded = null;
        pc.onicecandidate = null;
        pc.ontrack = null;
        pc.oniceconnectionstatechange = null;
        pc.onconnectionstatechange = null;
        pc.close();
      } catch {
        // ignore close errors
      }
      pc = null;
    }
    makingOffer = false;
    ignoreOffer = false;
    isSettingRemoteAnswerPending = false;
    pendingIceCandidates = [];
    remoteStream = null;
    onRemoteStream(null);
  }

  function startStatsMonitor() {
    if (statsInterval) window.clearInterval(statsInterval);
    statsInterval = window.setInterval(async () => {
      if (!pc || pc.connectionState === 'closed') return;
      try {
        const stats = await pc.getStats();
        let rttMs = null;
        let candidateType = '';
        let inboundVideoFrames = 0;
        let inboundAudioPackets = 0;
        let packetsLost = 0;
        let packetsReceived = 0;

        stats.forEach((report) => {
          if (report.type === 'candidate-pair' && report.state === 'succeeded' && report.nominated) {
            if (typeof report.currentRoundTripTime === 'number') {
              rttMs = Math.round(report.currentRoundTripTime * 1000);
            }
            const localCand = stats.get(report.localCandidateId);
            const remoteCand = stats.get(report.remoteCandidateId);
            candidateType = localCand?.candidateType || remoteCand?.candidateType || '';
          }
          if (report.type === 'inbound-rtp' && report.kind === 'video') {
            inboundVideoFrames = report.framesDecoded || 0;
            packetsLost += report.packetsLost || 0;
            packetsReceived += report.packetsReceived || 0;
          }
          if (report.type === 'inbound-rtp' && report.kind === 'audio') {
            inboundAudioPackets = report.packetsReceived || 0;
          }
        });

        const lossRate = packetsReceived > 0 ? packetsLost / (packetsReceived + packetsLost) : 0;
        let quality = 'GOOD';
        if (pc.connectionState === 'connected') {
          if ((rttMs !== null && rttMs > 350) || lossRate > 0.08) quality = 'POOR';
          else if ((rttMs !== null && rttMs > 180) || lossRate > 0.03) quality = 'FAIR';
          else if (rttMs !== null && rttMs < 80 && lossRate < 0.01) quality = 'EXCELLENT';
          else quality = 'GOOD';
        } else if (['connecting', 'checking', 'disconnected'].includes(pc.iceConnectionState)) {
          quality = 'RECONNECTING';
        } else if (pc.iceConnectionState === 'failed') {
          quality = 'OFFLINE';
        }

        if (mediaState.connectionQuality !== quality) {
          mediaState.connectionQuality = quality;
          socket?.emit('viva:media-state', { vivaId, connectionQuality: quality });
        }

        onNetworkStats({
          quality,
          rttMs,
          lossPercent: Number((lossRate * 100).toFixed(1)),
          candidateType: candidateType || (turnConfigured ? 'auto' : 'p2p'),
          usingRelay: candidateType === 'relay',
          inboundVideoFrames,
          inboundAudioPackets,
          iceConnectionState: pc.iceConnectionState,
          connectionState: pc.connectionState
        });
      } catch {
        // Ignore transient getStats errors
      }
    }, 2500);
  }

  function ensurePeerConnection() {
    if (pc && pc.connectionState !== 'closed') return pc;
    const RTCPC = window.RTCPeerConnection;
    if (!RTCPC) {
      onError('BROWSER_UNSUPPORTED', 'WebRTC RTCPeerConnection is not supported in this browser.');
      return null;
    }

    pc = new RTCPC({ iceServers });
    remoteStream = new MediaStream();

    // Attach local audio & video tracks so both sides send and receive
    if (activeStream) {
      for (const track of activeStream.getTracks()) {
        pc.addTrack(track, activeStream);
      }
    } else {
      // Even without local camera/mic, allow receiving remote peer's video & audio
      pc.addTransceiver('video', { direction: 'recvonly' });
      pc.addTransceiver('audio', { direction: 'recvonly' });
    }

    pc.ontrack = (event) => {
      if (!remoteStream) remoteStream = new MediaStream();
      if (event.streams && event.streams[0]) {
        event.streams[0].getTracks().forEach((t) => {
          if (!remoteStream.getTracks().some((existing) => existing.id === t.id)) {
            remoteStream.addTrack(t);
          }
        });
      } else if (event.track) {
        if (!remoteStream.getTracks().some((existing) => existing.id === event.track.id)) {
          remoteStream.addTrack(event.track);
        }
      }
      onRemoteStream(new MediaStream(remoteStream.getTracks()));
    };

    pc.onicecandidate = (event) => {
      if (event.candidate && socket?.connected) {
        socket.emit('viva:webrtc-ice', {
          vivaId,
          candidate: event.candidate.toJSON ? event.candidate.toJSON() : event.candidate
        });
      }
    };

    pc.onnegotiationneeded = async () => {
      if (!socket?.connected || !currentPeer || !pc) return;
      try {
        makingOffer = true;
        const offer = await pc.createOffer();
        if (pc.signalingState !== 'stable') return;
        await pc.setLocalDescription(offer);
        socket.emit('viva:webrtc-offer', {
          vivaId,
          sdp: pc.localDescription
        });
      } catch (err) {
        onError('NEGOTIATION_ERROR', err.message || 'WebRTC negotiation failed.');
      } finally {
        makingOffer = false;
      }
    };

    pc.oniceconnectionstatechange = () => {
      if (!pc) return;
      const st = pc.iceConnectionState;
      if (st === 'connected' || st === 'completed') {
        reconnectAttempts = 0;
        emitConnection('CONNECTED', 'Live two-way video & audio connected');
      } else if (st === 'checking') {
        emitConnection('CONNECTING', 'Negotiating live audio/video connection...');
      } else if (st === 'disconnected') {
        emitConnection('RECONNECTING', 'Network interruption detected — attempting recovery...');
      } else if (st === 'failed') {
        if (reconnectAttempts < 3) {
          reconnectAttempts += 1;
          emitConnection('RECONNECTING', `ICE connection failed — retrying (${reconnectAttempts}/3)...`);
          triggerIceRestart();
        } else {
          const msg = turnConfigured
            ? 'Unable to establish peer media path even with TURN relay. Check firewall/network and click Reconnect.'
            : 'Direct peer-to-peer connection failed across networks and no TURN relay server is configured. Contact admin or retry on an open network.';
          emitConnection('FAILED', msg);
          onError('TURN_OR_ICE_FAILED', msg);
        }
      }
    };

    pc.onconnectionstatechange = () => {
      if (!pc) return;
      if (pc.connectionState === 'connected') {
        emitConnection('CONNECTED', 'Live two-way video & audio connected');
      } else if (pc.connectionState === 'failed') {
        emitConnection('FAILED', 'Media connection failed. Click Reconnect to re-establish.');
      }
    };

    startStatsMonitor();
    return pc;
  }

  async function flushPendingIce() {
    if (!pc || !pc.remoteDescription) return;
    const queue = [...pendingIceCandidates];
    pendingIceCandidates = [];
    for (const candidate of queue) {
      try {
        await pc.addIceCandidate(new window.RTCIceCandidate(candidate));
      } catch {
        // Ignore stale candidates after renegotiation
      }
    }
  }

  async function triggerIceRestart() {
    if (!pc || !socket?.connected || !currentPeer) return;
    try {
      makingOffer = true;
      const offer = await pc.createOffer({ iceRestart: true });
      await pc.setLocalDescription(offer);
      socket.emit('viva:webrtc-offer', {
        vivaId,
        sdp: pc.localDescription
      });
    } catch {
      // Ignore transient ICE restart errors
    } finally {
      makingOffer = false;
    }
  }

  async function initiateOffer() {
    const peerConn = ensurePeerConnection();
    if (!peerConn || !socket?.connected) return;
    try {
      makingOffer = true;
      const offer = await peerConn.createOffer();
      if (peerConn.signalingState !== 'stable') return;
      await peerConn.setLocalDescription(offer);
      socket.emit('viva:webrtc-offer', {
        vivaId,
        sdp: peerConn.localDescription
      });
    } catch (err) {
      onError('OFFER_FAILED', err.message || 'Unable to start WebRTC offer.');
    } finally {
      makingOffer = false;
    }
  }

  async function handleIncomingOffer({ sdp }) {
    const peerConn = ensurePeerConnection();
    if (!peerConn || !sdp) return;

    const readyForOffer =
      !makingOffer && (peerConn.signalingState === 'stable' || isSettingRemoteAnswerPending);
    const offerCollision = !readyForOffer;

    ignoreOffer = !polite && offerCollision;
    if (ignoreOffer) return;

    try {
      await peerConn.setRemoteDescription(new window.RTCSessionDescription(sdp));
      await flushPendingIce();
      const answer = await peerConn.createAnswer();
      await peerConn.setLocalDescription(answer);
      socket?.emit('viva:webrtc-answer', {
        vivaId,
        sdp: peerConn.localDescription
      });
    } catch (err) {
      onError('ANSWER_FAILED', err.message || 'Failed to answer incoming WebRTC offer.');
    }
  }

  async function handleIncomingAnswer({ sdp }) {
    if (!pc || !sdp) return;
    try {
      isSettingRemoteAnswerPending = true;
      await pc.setRemoteDescription(new window.RTCSessionDescription(sdp));
      isSettingRemoteAnswerPending = false;
      await flushPendingIce();
    } catch {
      isSettingRemoteAnswerPending = false;
    }
  }

  async function handleIncomingIce({ candidate }) {
    if (!candidate) return;
    if (!pc || !pc.remoteDescription) {
      pendingIceCandidates.push(candidate);
      return;
    }
    try {
      await pc.addIceCandidate(new window.RTCIceCandidate(candidate));
    } catch {
      if (!ignoreOffer) {
        // Ignore benign duplicate/late ICE candidates
      }
    }
  }

  async function fetchRoomTokenAndJoin() {
    emitConnection('CONNECTING', 'Requesting authenticated viva room token...');
    const res = await api.post(`/ai/viva/${vivaId}/room-token`);
    const data = res.data;
    currentRoomToken = data.roomToken;
    polite = Boolean(data.polite);
    turnConfigured = Boolean(data.turnConfigured);
    if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
      iceServers = data.iceServers;
    }

    return new Promise((resolve, reject) => {
      if (!socket?.connected) {
        return reject(new Error('Signaling socket is not connected.'));
      }
      socket.emit(
        'viva:join',
        {
          vivaId,
          roomToken: currentRoomToken,
          mediaState
        },
        (ack) => {
          if (!ack?.ok) {
            return reject(new Error(ack?.message || 'Unable to join live viva room.'));
          }
          currentPeer = ack.peer || null;
          onPeerChange(currentPeer);
          if (ack.status) onStatusUpdated(ack.status);
          if (ack.activePromptQuestion) {
            onQuestionPrompt({ question: ack.activePromptQuestion });
          }

          if (ack.peer) {
            ensurePeerConnection();
            if (ack.shouldInitiateOffer) {
              initiateOffer();
            } else {
              emitConnection('CONNECTING', `Connected to room — waiting for ${ack.peer.name}'s media handshake...`);
            }
          } else {
            emitConnection('WAITING', 'Joined viva room — waiting for counterpart to connect...');
          }
          return resolve({ tokenData: data, joinAck: ack });
        }
      );
    });
  }

  async function connect() {
    if (destroyed) return null;
    const support = checkWebRTCSupport();
    if (!support.hasRTC) {
      const msg = 'Your browser does not support WebRTC live video calls. Use a modern Chromium, Firefox, or Safari browser.';
      emitConnection('FAILED', msg);
      onError('BROWSER_UNSUPPORTED', msg);
      throw new Error(msg);
    }

    // Fetch token first so we fail fast on 403/404 before opening a socket
    emitConnection('CONNECTING', 'Authenticating viva room access...');
    const tokenRes = await api.post(`/ai/viva/${vivaId}/room-token`);
    const tokenData = tokenRes.data;
    currentRoomToken = tokenData.roomToken;
    polite = Boolean(tokenData.polite);
    turnConfigured = Boolean(tokenData.turnConfigured);
    if (Array.isArray(tokenData.iceServers) && tokenData.iceServers.length > 0) {
      iceServers = tokenData.iceServers;
    }

    const accessToken = getAccessToken();
    socket = io(window.location.origin, {
      path: '/socket.io',
      withCredentials: true,
      transports: ['websocket', 'polling'],
      auth: accessToken ? { token: accessToken } : {},
      reconnection: true,
      reconnectionAttempts: 10,
      reconnectionDelay: 1200
    });

    socket.on('viva:peer-joined', ({ peer, shouldInitiateOffer }) => {
      currentPeer = peer;
      onPeerChange(peer);
      closePeerConnection();
      ensurePeerConnection();
      if (shouldInitiateOffer) {
        initiateOffer();
      } else {
        emitConnection('CONNECTING', `${peer.name} joined — establishing two-way video & audio...`);
      }
    });

    socket.on('viva:peer-left', ({ name, reason }) => {
      currentPeer = null;
      onPeerChange(null);
      closePeerConnection();
      emitConnection('WAITING', reason || `${name || 'Participant'} left the viva room.`);
    });

    socket.on('viva:peer-disconnected', ({ name }) => {
      currentPeer = null;
      onPeerChange(null);
      closePeerConnection();
      emitConnection('WAITING', `${name || 'Participant'} disconnected — waiting for automatic reconnection...`);
    });

    socket.on('viva:webrtc-offer', handleIncomingOffer);
    socket.on('viva:webrtc-answer', handleIncomingAnswer);
    socket.on('viva:webrtc-ice', handleIncomingIce);

    socket.on('viva:peer-media-state', ({ peer }) => {
      if (peer) {
        currentPeer = peer;
        onPeerMediaChange(peer);
      }
    });

    socket.on('viva:status-updated', ({ status }) => {
      if (status) onStatusUpdated(status);
    });

    socket.on('viva:question-prompt', (payload) => {
      onQuestionPrompt(payload);
    });

    socket.on('viva:transcript-entry', ({ entry }) => {
      if (entry) onTranscriptEntry(entry);
    });

    socket.on('viva:recording-state', (payload) => {
      onRecordingState(payload);
    });

    socket.on('viva:policy-updated', (payload) => {
      onPolicyUpdated(payload);
    });

    socket.on('viva:faculty-notice', (payload) => {
      onFacultyNotice(payload);
    });

    socket.on('viva:ended', (payload) => {
      closePeerConnection();
      emitConnection('ENDED', payload?.reason || 'Viva examination ended.');
      onSessionEnded(payload);
    });

    socket.on('viva:session-replaced', (payload) => {
      closePeerConnection();
      emitConnection('REPLACED', payload?.reason || 'Session opened in another tab.');
      onSessionReplaced(payload);
    });

    socket.on('disconnect', (reason) => {
      if (!destroyed) {
        emitConnection('RECONNECTING', `Signaling disconnected (${reason}) — reconnecting...`);
      }
    });

    socket.io.on('reconnect', () => {
      if (!destroyed) {
        fetchRoomTokenAndJoin().catch((err) => {
          onError('RECONNECT_FAILED', err.message || 'Failed to rejoin viva room after reconnect.');
        });
      }
    });

    await new Promise((resolve, reject) => {
      const timeout = window.setTimeout(() => reject(new Error('Signaling connection timed out.')), 12000);
      socket.once('connect', () => {
        window.clearTimeout(timeout);
        resolve();
      });
      socket.once('connect_error', (err) => {
        window.clearTimeout(timeout);
        reject(new Error(err?.message || 'Unable to connect to real-time signaling server.'));
      });
    });

    const joinResult = await new Promise((resolve, reject) => {
      socket.emit(
        'viva:join',
        {
          vivaId,
          roomToken: currentRoomToken,
          mediaState
        },
        (ack) => {
          if (!ack?.ok) {
            return reject(new Error(ack?.message || 'Unable to join live viva room.'));
          }
          currentPeer = ack.peer || null;
          onPeerChange(currentPeer);
          if (ack.status) onStatusUpdated(ack.status);
          if (ack.activePromptQuestion) {
            onQuestionPrompt({ question: ack.activePromptQuestion });
          }
          if (ack.peer) {
            ensurePeerConnection();
            if (ack.shouldInitiateOffer) {
              initiateOffer();
            } else {
              emitConnection('CONNECTING', `Joined room — syncing audio/video with ${ack.peer.name}...`);
            }
          } else {
            emitConnection('WAITING', 'Joined live viva room — waiting for participant...');
          }
          return resolve(ack);
        }
      );
    });

    return { tokenData, joinAck: joinResult };
  }

  function updateMediaState(partial) {
    mediaState = { ...mediaState, ...partial };
    if (socket?.connected) {
      socket.emit('viva:media-state', { vivaId, ...mediaState });
    }
  }

  function setCameraEnabled(enabled) {
    if (activeStream) {
      activeStream.getVideoTracks().forEach((t) => {
        t.enabled = Boolean(enabled);
      });
    }
    updateMediaState({ cameraOn: Boolean(enabled) });
  }

  function setMicEnabled(enabled) {
    if (activeStream) {
      activeStream.getAudioTracks().forEach((t) => {
        t.enabled = Boolean(enabled);
      });
    }
    updateMediaState({ micOn: Boolean(enabled) });
  }

  async function replaceLocalTrack(kind, newTrack) {
    if (!newTrack) return;
    if (activeStream) {
      activeStream
        .getTracks()
        .filter((t) => t.kind === kind)
        .forEach((oldTrack) => {
          activeStream.removeTrack(oldTrack);
          if (oldTrack !== newTrack) oldTrack.stop();
        });
      activeStream.addTrack(newTrack);
    } else {
      activeStream = new MediaStream([newTrack]);
    }

    if (pc) {
      const sender = pc.getSenders().find((s) => s.track?.kind === kind);
      if (sender) {
        await sender.replaceTrack(newTrack);
      } else {
        pc.addTrack(newTrack, activeStream);
      }
    }
  }

  async function switchDevice({ videoDeviceId = '', audioDeviceId = '' }) {
    if (videoDeviceId) {
      const s = await navigator.mediaDevices.getUserMedia({
        video: { deviceId: { exact: videoDeviceId }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false
      });
      const track = s.getVideoTracks()[0];
      if (track) {
        track.enabled = mediaState.cameraOn;
        await replaceLocalTrack('video', track);
      }
    }
    if (audioDeviceId) {
      const s = await navigator.mediaDevices.getUserMedia({
        audio: { deviceId: { exact: audioDeviceId }, echoCancellation: true, noiseSuppression: true },
        video: false
      });
      const track = s.getAudioTracks()[0];
      if (track) {
        track.enabled = mediaState.micOn;
        await replaceLocalTrack('audio', track);
      }
    }
    return activeStream;
  }

  async function startScreenShare() {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      throw new Error('Screen sharing is not supported in this browser.');
    }
    screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
    const screenTrack = screenStream.getVideoTracks()[0];
    if (!screenTrack) throw new Error('No screen video track selected.');

    if (pc) {
      const videoSender = pc.getSenders().find((s) => s.track?.kind === 'video');
      if (videoSender) {
        await videoSender.replaceTrack(screenTrack);
      } else {
        pc.addTrack(screenTrack, screenStream);
      }
    }

    screenTrack.onended = () => {
      stopScreenShare().catch(() => {});
    };
    updateMediaState({ screenSharing: true });
    return screenStream;
  }

  async function stopScreenShare() {
    if (screenStream) {
      screenStream.getTracks().forEach((t) => t.stop());
      screenStream = null;
    }
    const camTrack = activeStream?.getVideoTracks?.()[0] || null;
    if (pc) {
      const videoSender = pc.getSenders().find((s) => s.track?.kind === 'video');
      if (videoSender) {
        await videoSender.replaceTrack(camTrack);
      }
    }
    updateMediaState({ screenSharing: false });
  }

  function sendFacultyControl(action, payload = {}) {
    return new Promise((resolve) => {
      if (!socket?.connected) return resolve({ ok: false, message: 'Not connected.' });
      socket.emit('viva:faculty-control', { vivaId, action, ...payload }, (ack) => {
        resolve(ack || { ok: false });
      });
    });
  }

  async function reconnect() {
    if (destroyed) return;
    closePeerConnection();
    if (socket?.connected) {
      await fetchRoomTokenAndJoin();
    } else if (socket) {
      socket.connect();
    }
  }

  function leave(reason = 'Participant left viva room.') {
    destroyed = true;
    if (screenStream) {
      screenStream.getTracks().forEach((t) => t.stop());
      screenStream = null;
    }
    closePeerConnection();
    if (socket) {
      try {
        if (socket.connected) {
          socket.emit('viva:leave', { vivaId, reason });
        }
        socket.removeAllListeners();
        socket.disconnect();
      } catch {
        // ignore disconnect errors
      }
      socket = null;
    }
  }

  return {
    connect,
    leave,
    reconnect,
    setCameraEnabled,
    setMicEnabled,
    updateMediaState,
    switchDevice,
    startScreenShare,
    stopScreenShare,
    sendFacultyControl,
    getLocalStream: () => activeStream,
    getRemoteStream: () => remoteStream,
    getPeerConnection: () => pc
  };
}
