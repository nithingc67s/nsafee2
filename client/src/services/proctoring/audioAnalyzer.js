/**
 * NSAFEE Opt-In Local Audio & Speech Energy Analyzer
 * Uses Web Audio API locally in the browser (zero audio recording or upload).
 * Features:
 *  - Policy-gated microphone capture with echoCancellation, noiseSuppression, autoGainControl
 *  - Explicit AudioContext lifecycle handling (suspended, closed, resume, device disconnect/mute)
 *  - RMS amplitude, speech-band (300Hz–3400Hz) spectral energy & vocal ratio, and Zero-Crossing Rate (ZCR)
 *  - Adaptive ambient noise-floor calibration with EMA updates
 *  - 1.5s speech hangover buffer to bridge natural pauses between words
 */

const HANGOVER_MS = 1500;

export const AUDIO_STATUSES = Object.freeze({
  DISABLED: 'DISABLED',
  MICROPHONE_CONNECTED: 'MICROPHONE_CONNECTED',
  MICROPHONE_PERMISSION_REQUIRED: 'MICROPHONE_PERMISSION_REQUIRED',
  MICROPHONE_DENIED: 'MICROPHONE_DENIED',
  MICROPHONE_UNAVAILABLE: 'MICROPHONE_UNAVAILABLE',
  MICROPHONE_MUTED: 'MICROPHONE_MUTED',
  AUDIO_MONITORING_ACTIVE: 'AUDIO_MONITORING_ACTIVE',
  AUDIO_ANALYSIS_UNAVAILABLE: 'AUDIO_ANALYSIS_UNAVAILABLE'
});

export function formatAudioStatusLabel(status = 'DISABLED') {
  switch (status) {
    case AUDIO_STATUSES.AUDIO_MONITORING_ACTIVE:
      return 'AUDIO MONITORING ACTIVE';
    case AUDIO_STATUSES.MICROPHONE_CONNECTED:
      return 'MICROPHONE CONNECTED';
    case AUDIO_STATUSES.MICROPHONE_PERMISSION_REQUIRED:
      return 'MICROPHONE PERMISSION REQUIRED';
    case AUDIO_STATUSES.MICROPHONE_DENIED:
      return 'MICROPHONE DENIED';
    case AUDIO_STATUSES.MICROPHONE_UNAVAILABLE:
      return 'MICROPHONE UNAVAILABLE';
    case AUDIO_STATUSES.MICROPHONE_MUTED:
      return 'MICROPHONE MUTED';
    case AUDIO_STATUSES.AUDIO_ANALYSIS_UNAVAILABLE:
      return 'AUDIO ANALYSIS UNAVAILABLE';
    default:
      return 'AUDIO MONITORING OFF';
  }
}

export function createAudioAnalysisState() {
  return {
    noiseFloorRms: 0.008,
    calibratedFrames: 0,
    lastVoiceAtMs: null,
    speechStartedAtMs: null,
    anomalyBurstCount: 0
  };
}

/**
 * Pure, unit-testable audio buffer analysis for time-domain waveform and FFT magnitudes.
 * Never fabricates signal values; returns exact 0s when input buffers are silent or empty.
 */
export function analyzeAudioBuffers(
  timeDomain,
  freqData,
  sampleRate = 44100,
  state = createAudioAnalysisState(),
  nowMs = Date.now()
) {
  if (!timeDomain || timeDomain.length === 0) {
    return {
      rms: 0,
      noiseFloorRms: state.noiseFloorRms,
      speechBandEnergy: 0,
      vocalBandRatio: 0,
      zeroCrossingRate: 0,
      levelPercent: 0,
      voiceActive: false,
      speechDetected: false,
      anomalyDetected: false,
      sustainedSpeechSec: 0,
      sampleValid: false
    };
  }

  // 1. RMS energy and Zero-Crossing Rate (ZCR) from normalized Float32 waveform
  let sumSq = 0;
  let zeroCrossings = 0;
  let prevSample = Number(timeDomain[0]) || 0;
  let hasFinite = Number.isFinite(prevSample);
  sumSq += prevSample * prevSample;

  for (let i = 1; i < timeDomain.length; i += 1) {
    const s = Number(timeDomain[i]);
    const val = Number.isFinite(s) ? s : 0;
    if (Number.isFinite(s)) hasFinite = true;
    sumSq += val * val;
    if ((val >= 0 && prevSample < 0) || (val < 0 && prevSample >= 0)) {
      zeroCrossings += 1;
    }
    prevSample = val;
  }

  const rms = Math.sqrt(sumSq / timeDomain.length);
  const zeroCrossingRate = timeDomain.length > 1 ? zeroCrossings / (timeDomain.length - 1) : 0;

  // 2. Speech-band energy & vocal spectral ratio (300Hz - 3400Hz) from FFT bins
  let speechBandEnergy = 0;
  let vocalBandRatio = 0;
  let totalFreqEnergy = 0;
  if (freqData && freqData.length > 0) {
    const nyquist = sampleRate / 2;
    const binHz = nyquist / freqData.length;
    const lowBin = Math.max(1, Math.floor(300 / binHz));
    const highBin = Math.min(freqData.length - 1, Math.ceil(3400 / binHz));
    let speechSum = 0;
    let speechCount = 0;
    for (let i = 0; i < freqData.length; i += 1) {
      const val = Number(freqData[i]) || 0;
      totalFreqEnergy += val;
      if (i >= lowBin && i <= highBin) {
        speechSum += val;
        speechCount += 1;
      }
    }
    speechBandEnergy = speechCount > 0 ? speechSum / (speechCount * 255) : 0;
    vocalBandRatio = totalFreqEnergy > 0 ? speechSum / totalFreqEnergy : 0;
  }

  // 3. Adaptive ambient noise-floor calibration with EMA update during quiet frames
  if (state.calibratedFrames < 6) {
    const alpha = state.calibratedFrames === 0 ? 1 : 0.35;
    state.noiseFloorRms = Math.max(
      0.002,
      Math.min(0.03, state.noiseFloorRms * (1 - alpha) + rms * alpha)
    );
    state.calibratedFrames += 1;
  } else if (rms < state.noiseFloorRms * 1.4) {
    // Exponential moving average update during quiet periods
    state.noiseFloorRms = Math.max(0.002, state.noiseFloorRms * 0.94 + rms * 0.06);
  }

  const dynamicThreshold = Math.max(0.015, state.noiseFloorRms * 2.5);
  const vocalSpectralMatch =
    totalFreqEnergy === 0 ||
    speechBandEnergy >= 0.12 ||
    (vocalBandRatio >= 0.32 && speechBandEnergy >= 0.06);
  const plausibleZcr = zeroCrossingRate >= 0.005 || totalFreqEnergy > 0;
  const voiceActive = rms >= dynamicThreshold && vocalSpectralMatch && plausibleZcr;

  if (voiceActive) {
    state.lastVoiceAtMs = nowMs;
    if (!state.speechStartedAtMs) state.speechStartedAtMs = nowMs;
  }

  const withinHangover =
    state.lastVoiceAtMs !== null && nowMs - state.lastVoiceAtMs <= HANGOVER_MS;
  const speechDetected = voiceActive || withinHangover;

  if (!speechDetected) {
    state.speechStartedAtMs = null;
  }

  const sustainedSpeechSec = state.speechStartedAtMs
    ? Number(((nowMs - state.speechStartedAtMs) / 1000).toFixed(1))
    : 0;

  const anomalyDetected = rms >= Math.max(0.085, state.noiseFloorRms * 7.5);
  const levelPercent =
    rms <= 0.0001
      ? 0
      : Math.round(Math.max(1, Math.min(100, (rms / Math.max(0.055, dynamicThreshold * 2.2)) * 100)));

  return {
    rms: Number(rms.toFixed(4)),
    noiseFloorRms: Number(state.noiseFloorRms.toFixed(4)),
    speechBandEnergy: Number(speechBandEnergy.toFixed(3)),
    vocalBandRatio: Number(vocalBandRatio.toFixed(3)),
    zeroCrossingRate: Number(zeroCrossingRate.toFixed(4)),
    levelPercent,
    voiceActive,
    speechDetected,
    anomalyDetected,
    sustainedSpeechSec,
    sampleValid: hasFinite
  };
}

function classifyMediaError(err) {
  const name = String(err?.name || '');
  const msg = String(err?.message || '');
  if (
    name === 'NotAllowedError' ||
    name === 'PermissionDeniedError' ||
    name === 'SecurityError' ||
    /permission|denied/i.test(msg)
  ) {
    return {
      status: AUDIO_STATUSES.MICROPHONE_DENIED,
      message:
        'Microphone permission was denied. Allow microphone access in your browser site settings and click Retry.'
    };
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || /not found|no audio/i.test(msg)) {
    return {
      status: AUDIO_STATUSES.MICROPHONE_UNAVAILABLE,
      message: 'No microphone device was detected. Connect a microphone and click Retry.'
    };
  }
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
    return {
      status: AUDIO_STATUSES.MICROPHONE_UNAVAILABLE,
      message:
        'Microphone is currently in use by another application or could not be opened. Close other apps using the mic and click Retry.'
    };
  }
  return {
    status: AUDIO_STATUSES.AUDIO_ANALYSIS_UNAVAILABLE,
    message: msg || 'Unable to initialize local microphone audio monitoring.'
  };
}

/**
 * Browser Web Audio API controller for policy-gated candidate microphone monitoring.
 */
export function createAudioAnalyzer({ onStatusChange = null } = {}) {
  let stream = null;
  let audioTrack = null;
  let audioCtx = null;
  let sourceNode = null;
  let analyser = null;
  let timeBuf = null;
  let freqBuf = null;
  let active = false;
  let currentStatus = AUDIO_STATUSES.MICROPHONE_PERMISSION_REQUIRED;
  let lastError = '';
  let deviceChangeHandler = null;
  const state = createAudioAnalysisState();

  function setStatus(nextStatus, errorText = '') {
    const changed = currentStatus !== nextStatus || lastError !== errorText;
    currentStatus = nextStatus;
    lastError = errorText;
    if (changed && typeof onStatusChange === 'function') {
      onStatusChange({
        status: currentStatus,
        error: lastError,
        audioContextState: audioCtx?.state || 'none',
        trackState: audioTrack?.readyState || 'none',
        muted: Boolean(audioTrack?.muted || (audioTrack && !audioTrack.enabled))
      });
    }
  }

  function detachListeners() {
    if (audioTrack) {
      audioTrack.onended = null;
      audioTrack.onmute = null;
      audioTrack.onunmute = null;
    }
    if (audioCtx) {
      audioCtx.onstatechange = null;
    }
    if (
      deviceChangeHandler &&
      typeof navigator !== 'undefined' &&
      navigator.mediaDevices?.removeEventListener
    ) {
      try {
        navigator.mediaDevices.removeEventListener('devicechange', deviceChangeHandler);
      } catch {
        // ignore listener cleanup errors
      }
      deviceChangeHandler = null;
    }
  }

  async function requestMicrophoneStream() {
    const preferredConstraints = {
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      },
      video: false
    };
    try {
      return await navigator.mediaDevices.getUserMedia(preferredConstraints);
    } catch (err) {
      if (err?.name === 'OverconstrainedError' || err?.name === 'TypeError') {
        return navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      }
      throw err;
    }
  }

  async function resume() {
    if (!audioCtx) return false;
    if (audioCtx.state === 'closed') {
      setStatus(
        AUDIO_STATUSES.AUDIO_ANALYSIS_UNAVAILABLE,
        'Audio analysis context closed. Click Retry to re-enable microphone.'
      );
      return false;
    }
    if (audioCtx.state === 'suspended') {
      try {
        await audioCtx.resume();
      } catch (err) {
        setStatus(
          AUDIO_STATUSES.MICROPHONE_PERMISSION_REQUIRED,
          err?.message || 'Browser autoplay policy paused audio analysis. Click Resume Mic.'
        );
        return false;
      }
    }
    if (audioCtx.state === 'running') {
      if (audioTrack?.readyState !== 'live') {
        setStatus(AUDIO_STATUSES.MICROPHONE_UNAVAILABLE, 'Microphone track ended.');
        return false;
      }
      if (audioTrack.muted || !audioTrack.enabled) {
        setStatus(AUDIO_STATUSES.MICROPHONE_MUTED, 'Microphone is currently muted.');
        return true;
      }
      setStatus(AUDIO_STATUSES.AUDIO_MONITORING_ACTIVE, '');
      return true;
    }
    setStatus(
      AUDIO_STATUSES.AUDIO_ANALYSIS_UNAVAILABLE,
      `AudioContext state is "${audioCtx.state}". Click Retry to resume monitoring.`
    );
    return false;
  }

  async function start() {
    lastError = '';
    // If already initialized and track is live, ensure AudioContext is running
    if (active && stream && audioTrack?.readyState === 'live' && audioCtx && audioCtx.state !== 'closed') {
      return resume();
    }

    // Clean any stale resources before re-acquiring
    stop({ preserveStatus: true });

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setStatus(
        AUDIO_STATUSES.MICROPHONE_UNAVAILABLE,
        'Microphone API is unavailable in this browser environment.'
      );
      return false;
    }

    const AudioContextCtor =
      typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null;
    if (!AudioContextCtor) {
      setStatus(
        AUDIO_STATUSES.AUDIO_ANALYSIS_UNAVAILABLE,
        'Web Audio API (AudioContext) is not supported by this browser.'
      );
      return false;
    }

    try {
      // Instantiate AudioContext before awaiting getUserMedia when possible to preserve user gesture activation
      audioCtx = new AudioContextCtor();
      stream = await requestMicrophoneStream();

      const tracks = stream.getAudioTracks();
      audioTrack = tracks[0] || null;
      if (!audioTrack || audioTrack.readyState !== 'live') {
        stop({ preserveStatus: true });
        setStatus(
          AUDIO_STATUSES.MICROPHONE_UNAVAILABLE,
          'Microphone stream opened without a live audio track.'
        );
        return false;
      }

      setStatus(AUDIO_STATUSES.MICROPHONE_CONNECTED, '');

      sourceNode = audioCtx.createMediaStreamSource(stream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.4;
      sourceNode.connect(analyser);

      timeBuf = new Float32Array(analyser.fftSize);
      freqBuf = new Uint8Array(analyser.frequencyBinCount);

      audioTrack.onended = () => {
        active = false;
        setStatus(
          AUDIO_STATUSES.MICROPHONE_UNAVAILABLE,
          'Microphone disconnected or revoked during the session. Reconnect and click Retry.'
        );
      };

      audioTrack.onmute = () => {
        setStatus(
          AUDIO_STATUSES.MICROPHONE_MUTED,
          'Microphone is muted by your device or operating system.'
        );
      };

      audioTrack.onunmute = () => {
        if (audioTrack?.readyState === 'live' && audioCtx?.state === 'running') {
          setStatus(AUDIO_STATUSES.AUDIO_MONITORING_ACTIVE, '');
        }
      };

      audioCtx.onstatechange = () => {
        if (!audioCtx) return;
        if (audioCtx.state === 'running') {
          if (audioTrack?.readyState === 'live') {
            setStatus(
              audioTrack.muted || !audioTrack.enabled
                ? AUDIO_STATUSES.MICROPHONE_MUTED
                : AUDIO_STATUSES.AUDIO_MONITORING_ACTIVE,
              audioTrack.muted || !audioTrack.enabled ? 'Microphone is muted.' : ''
            );
          }
        } else if (audioCtx.state === 'suspended') {
          setStatus(
            AUDIO_STATUSES.MICROPHONE_PERMISSION_REQUIRED,
            'Browser suspended audio analysis. Click Resume Mic to reactivate.'
          );
        } else if (audioCtx.state === 'closed' && active) {
          active = false;
          setStatus(
            AUDIO_STATUSES.AUDIO_ANALYSIS_UNAVAILABLE,
            'Audio analysis context closed unexpectedly. Click Retry to restart.'
          );
        }
      };

      if (navigator.mediaDevices.addEventListener) {
        deviceChangeHandler = () => {
          if (!audioTrack || audioTrack.readyState !== 'live') {
            active = false;
            setStatus(
              AUDIO_STATUSES.MICROPHONE_UNAVAILABLE,
              'Audio input device changed or disconnected. Click Retry to reconnect.'
            );
          }
        };
        navigator.mediaDevices.addEventListener('devicechange', deviceChangeHandler);
      }

      if (audioCtx.state === 'suspended') {
        await audioCtx.resume().catch(() => {});
      }

      active = true;
      if (audioCtx.state !== 'running') {
        setStatus(
          AUDIO_STATUSES.MICROPHONE_PERMISSION_REQUIRED,
          'Microphone connected, but browser paused AudioContext. Click Resume Mic to activate monitoring.'
        );
        return true;
      }

      if (audioTrack.muted || !audioTrack.enabled) {
        setStatus(AUDIO_STATUSES.MICROPHONE_MUTED, 'Microphone is currently muted.');
      } else {
        setStatus(AUDIO_STATUSES.AUDIO_MONITORING_ACTIVE, '');
      }
      return true;
    } catch (err) {
      const classified = classifyMediaError(err);
      stop({ preserveStatus: true });
      setStatus(classified.status, classified.message);
      return false;
    }
  }

  function sample(nowMs = Date.now()) {
    if (!active || !analyser || !timeBuf || !freqBuf || !audioCtx || !audioTrack) {
      return {
        rms: 0,
        noiseFloorRms: state.noiseFloorRms,
        speechBandEnergy: 0,
        vocalBandRatio: 0,
        zeroCrossingRate: 0,
        levelPercent: 0,
        voiceActive: false,
        speechDetected: false,
        anomalyDetected: false,
        sustainedSpeechSec: 0,
        sampleValid: false,
        analysisUnavailable: true,
        status: currentStatus || AUDIO_STATUSES.AUDIO_ANALYSIS_UNAVAILABLE,
        audioContextState: audioCtx?.state || 'none',
        trackState: audioTrack?.readyState || 'none'
      };
    }

    if (audioTrack.readyState !== 'live') {
      active = false;
      setStatus(AUDIO_STATUSES.MICROPHONE_UNAVAILABLE, 'Microphone track ended.');
      return {
        rms: 0,
        noiseFloorRms: state.noiseFloorRms,
        speechBandEnergy: 0,
        vocalBandRatio: 0,
        zeroCrossingRate: 0,
        levelPercent: 0,
        voiceActive: false,
        speechDetected: false,
        anomalyDetected: false,
        sustainedSpeechSec: 0,
        sampleValid: false,
        analysisUnavailable: true,
        status: AUDIO_STATUSES.MICROPHONE_UNAVAILABLE,
        audioContextState: audioCtx.state,
        trackState: audioTrack.readyState
      };
    }

    if (audioTrack.muted || !audioTrack.enabled) {
      setStatus(AUDIO_STATUSES.MICROPHONE_MUTED, 'Microphone is currently muted.');
      return {
        rms: 0,
        noiseFloorRms: state.noiseFloorRms,
        speechBandEnergy: 0,
        vocalBandRatio: 0,
        zeroCrossingRate: 0,
        levelPercent: 0,
        voiceActive: false,
        speechDetected: false,
        anomalyDetected: false,
        sustainedSpeechSec: 0,
        sampleValid: false,
        analysisUnavailable: false,
        muted: true,
        status: AUDIO_STATUSES.MICROPHONE_MUTED,
        audioContextState: audioCtx.state,
        trackState: audioTrack.readyState
      };
    }

    if (audioCtx.state === 'suspended') {
      // Attempt non-blocking resume; report unavailable until actually running
      audioCtx.resume().catch(() => {});
      setStatus(
        AUDIO_STATUSES.MICROPHONE_PERMISSION_REQUIRED,
        'AudioContext is suspended. Click Resume Mic to activate monitoring.'
      );
      return {
        rms: 0,
        noiseFloorRms: state.noiseFloorRms,
        speechBandEnergy: 0,
        vocalBandRatio: 0,
        zeroCrossingRate: 0,
        levelPercent: 0,
        voiceActive: false,
        speechDetected: false,
        anomalyDetected: false,
        sustainedSpeechSec: 0,
        sampleValid: false,
        analysisUnavailable: true,
        status: AUDIO_STATUSES.AUDIO_ANALYSIS_UNAVAILABLE,
        audioContextState: audioCtx.state,
        trackState: audioTrack.readyState
      };
    }

    if (audioCtx.state !== 'running') {
      setStatus(
        AUDIO_STATUSES.AUDIO_ANALYSIS_UNAVAILABLE,
        `AudioContext state is "${audioCtx.state}".`
      );
      return {
        rms: 0,
        noiseFloorRms: state.noiseFloorRms,
        speechBandEnergy: 0,
        vocalBandRatio: 0,
        zeroCrossingRate: 0,
        levelPercent: 0,
        voiceActive: false,
        speechDetected: false,
        anomalyDetected: false,
        sustainedSpeechSec: 0,
        sampleValid: false,
        analysisUnavailable: true,
        status: AUDIO_STATUSES.AUDIO_ANALYSIS_UNAVAILABLE,
        audioContextState: audioCtx.state,
        trackState: audioTrack.readyState
      };
    }

    try {
      analyser.getFloatTimeDomainData(timeBuf);
      analyser.getByteFrequencyData(freqBuf);
      const metrics = analyzeAudioBuffers(
        timeBuf,
        freqBuf,
        audioCtx.sampleRate || 44100,
        state,
        nowMs
      );
      if (currentStatus !== AUDIO_STATUSES.AUDIO_MONITORING_ACTIVE) {
        setStatus(AUDIO_STATUSES.AUDIO_MONITORING_ACTIVE, '');
      }
      return {
        ...metrics,
        analysisUnavailable: false,
        muted: false,
        status: AUDIO_STATUSES.AUDIO_MONITORING_ACTIVE,
        audioContextState: audioCtx.state,
        trackState: audioTrack.readyState
      };
    } catch (err) {
      setStatus(
        AUDIO_STATUSES.AUDIO_ANALYSIS_UNAVAILABLE,
        err?.message || 'Audio analyser failed to read live waveform buffers.'
      );
      return {
        rms: 0,
        noiseFloorRms: state.noiseFloorRms,
        speechBandEnergy: 0,
        vocalBandRatio: 0,
        zeroCrossingRate: 0,
        levelPercent: 0,
        voiceActive: false,
        speechDetected: false,
        anomalyDetected: false,
        sustainedSpeechSec: 0,
        sampleValid: false,
        analysisUnavailable: true,
        status: AUDIO_STATUSES.AUDIO_ANALYSIS_UNAVAILABLE,
        audioContextState: audioCtx?.state || 'error',
        trackState: audioTrack?.readyState || 'error'
      };
    }
  }

  function stop({ preserveStatus = false } = {}) {
    active = false;
    detachListeners();
    if (sourceNode) {
      try {
        sourceNode.disconnect();
      } catch {
        // ignore disconnect errors
      }
      sourceNode = null;
    }
    if (analyser) {
      try {
        analyser.disconnect();
      } catch {
        // ignore disconnect errors
      }
      analyser = null;
    }
    if (stream) {
      stream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore stop errors
        }
      });
      stream = null;
    }
    audioTrack = null;
    if (audioCtx) {
      if (audioCtx.state !== 'closed') {
        audioCtx.close().catch(() => {});
      }
      audioCtx = null;
    }
    timeBuf = null;
    freqBuf = null;
    if (!preserveStatus) {
      setStatus(AUDIO_STATUSES.DISABLED, '');
    }
  }

  return {
    start,
    resume,
    stop,
    sample,
    isActive: () => active,
    getStatus: () => currentStatus,
    getAudioContextState: () => audioCtx?.state || 'none',
    getLastError: () => lastError
  };
}
