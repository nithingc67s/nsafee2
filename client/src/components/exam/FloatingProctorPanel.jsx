import React, { useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  ChevronDown,
  ChevronUp,
  GripHorizontal,
  AlertTriangle,
  Info,
  Mic,
  MicOff
} from 'lucide-react';

/**
 * Floating compact dark AI monitoring panel anchored to bottom-right.
 * Displays real local camera stream, live multi-signal monitoring telemetry
 * (Face, Eye Gaze, Mouth Tracking, Blink/EAR, 3D Head Pose, Objects, and
 * calibrated local Audio Detection with live volume meter), non-accusatory
 * framing/lighting guidance, and active warnings.
 * Draggable ONLY when explicitly allowed by exam policy (allowDrag prop).
 */
export function FloatingProctorPanel({
  videoRef,
  proctoringEnabled = true,
  cameraRequired = true,
  cameraConnected = false,
  audioEnabledByPolicy = false,
  audioGranted = false,
  audioLevel = 0,
  audioStatus = 'DISABLED',
  microphoneStatus = 'MICROPHONE_PERMISSION_REQUIRED',
  audioError = '',
  onEnableAudio = null,
  monitoringStatus = 'MONITORING ACTIVE',
  activeWarning = '',
  guidance = '',
  liveIndicators = null,
  lastAnalyzedAt = null,
  allowDrag = true
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const dragOriginRef = useRef(null);

  const handlePointerDown = (e) => {
    if (!allowDrag) return;
    dragOriginRef.current = {
      startX: e.clientX - offset.x,
      startY: e.clientY - offset.y
    };
    const onMove = (moveEvent) => {
      if (!dragOriginRef.current) return;
      const nextX = Math.max(-600, Math.min(20, moveEvent.clientX - dragOriginRef.current.startX));
      const nextY = Math.max(-420, Math.min(20, moveEvent.clientY - dragOriginRef.current.startY));
      setOffset({ x: nextX, y: nextY });
    };
    const onUp = () => {
      dragOriginRef.current = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  if (!proctoringEnabled) {
    return null;
  }

  const micMonitoringLive =
    audioGranted &&
    (microphoneStatus === 'AUDIO_MONITORING_ACTIVE' || microphoneStatus === 'MICROPHONE_CONNECTED');

  const micStatusLabelMap = {
    AUDIO_MONITORING_ACTIVE: 'AUDIO MONITORING ACTIVE',
    MICROPHONE_CONNECTED: 'MICROPHONE CONNECTED',
    MICROPHONE_PERMISSION_REQUIRED: 'MICROPHONE PERMISSION REQUIRED',
    MICROPHONE_DENIED: 'MICROPHONE DENIED',
    MICROPHONE_UNAVAILABLE: 'MICROPHONE UNAVAILABLE',
    MICROPHONE_MUTED: 'MICROPHONE MUTED',
    AUDIO_ANALYSIS_UNAVAILABLE: 'AUDIO ANALYSIS UNAVAILABLE',
    DISABLED: 'MICROPHONE PERMISSION REQUIRED'
  };

  const micDisplayLabel =
    micStatusLabelMap[microphoneStatus] ||
    (audioGranted ? 'AUDIO MONITORING ACTIVE' : 'MICROPHONE PERMISSION REQUIRED');

  const effectiveAudioActivity = micMonitoringLive
    ? audioStatus === 'ANOMALY'
      ? 'LOUD'
      : audioStatus === 'VOICE_DETECTED'
        ? 'VOICE'
        : 'QUIET'
    : 'INACTIVE';

  const audioBarColor =
    effectiveAudioActivity === 'LOUD'
      ? 'bg-red-500'
      : effectiveAudioActivity === 'VOICE'
        ? 'bg-amber-400'
        : 'bg-emerald-400';

  const micStatusColor = micMonitoringLive
    ? effectiveAudioActivity === 'LOUD'
      ? 'text-red-400 font-semibold'
      : effectiveAudioActivity === 'VOICE'
        ? 'text-amber-300 font-semibold'
        : 'text-emerald-400 font-semibold'
    : microphoneStatus === 'MICROPHONE_DENIED' ||
        microphoneStatus === 'MICROPHONE_UNAVAILABLE' ||
        microphoneStatus === 'AUDIO_ANALYSIS_UNAVAILABLE'
      ? 'text-rose-400 font-semibold'
      : 'text-amber-300 font-semibold';

  const engineLabel =
    liveIndicators?.visionEngine === 'DLIB_YOLO_WORKER'
      ? 'DLIB + YOLO'
      : monitoringStatus;

  return (
    <aside
      aria-label="Live AI Monitoring Panel"
      style={
        allowDrag && (offset.x !== 0 || offset.y !== 0)
          ? { transform: `translate3d(${offset.x}px, ${offset.y}px, 0)` }
          : undefined
      }
      className="fixed bottom-4 right-4 z-40 w-[256px] bg-[#0A0F1C] text-slate-100 rounded-2xl border border-[#233047] shadow-2xl overflow-hidden select-none"
    >
      {/* Top Bar */}
      <div
        onPointerDown={handlePointerDown}
        className={`px-3 py-2.5 bg-[#111827] border-b border-[#233047] flex items-center justify-between gap-2 ${
          allowDrag ? 'cursor-grab active:cursor-grabbing' : ''
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              cameraConnected ? 'bg-red-500 animate-pulse' : 'bg-amber-400'
            }`}
            aria-hidden="true"
          />
          <span className="text-[11px] font-bold tracking-wider text-white truncate">
            LIVE AI MONITORING
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {allowDrag && <GripHorizontal className="w-3.5 h-3.5 text-slate-500" />}
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? 'Expand monitoring panel' : 'Minimize monitoring panel'}
            className="p-0.5 text-slate-400 hover:text-white cursor-pointer"
          >
            {collapsed ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Live Camera Video Element (kept mounted so MediaStream never drops on collapse) */}
      <div className={collapsed ? 'hidden' : 'block'}>
        <div className="relative bg-black h-[92px] w-full flex items-center justify-center overflow-hidden">
          {cameraRequired ? (
            <>
              <video
                ref={videoRef}
                autoPlay
                muted
                playsInline
                data-testid="student-local-proctor-video"
                className={`w-full h-full object-cover ${cameraConnected ? 'block' : 'hidden'}`}
              />
              {!cameraConnected && (
                <div className="flex flex-col items-center justify-center text-slate-400 gap-1.5 px-3 text-center">
                  <CameraOff className="w-6 h-6 text-amber-400" />
                  <span className="text-[11px] font-mono">Camera stream offline</span>
                </div>
              )}
            </>
          ) : (
            <div className="flex flex-col items-center justify-center text-slate-400 gap-1 px-3 text-center">
              <Camera className="w-5 h-5 text-slate-500" />
              <span className="text-[11px] font-mono">Camera disabled by policy</span>
            </div>
          )}
        </div>

        {/* Proctor Status Telemetry Block */}
        <div className="px-3 py-2.5 space-y-1.5 bg-[#0B1120] border-t border-slate-800/80 text-[11px] font-mono">
          <div className="flex items-center justify-between text-slate-400">
            <span className="font-sans font-semibold tracking-wider text-[10px]">PROCTOR STATUS</span>
            <span className={cameraConnected ? 'text-emerald-400 font-semibold' : 'text-amber-400 font-semibold'}>
              {cameraRequired
                ? cameraConnected
                  ? 'CAMERA CONNECTED'
                  : 'CAMERA DISCONNECTED'
                : 'NO CAMERA POLICY'}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-slate-400 text-[10px]">ENGINE</span>
            <span className="text-sky-400 font-semibold text-[10px] truncate max-w-[170px]">
              {engineLabel}
            </span>
          </div>

          {liveIndicators && cameraConnected && (
            <div className="pt-1.5 mt-1 border-t border-slate-800/80 grid grid-cols-2 gap-x-2.5 gap-y-1 text-[10px] tabular-nums">
              <div className="flex items-center justify-between">
                <span className="text-slate-500">FACE</span>
                <span
                  className={
                    liveIndicators.facePresence === 'PRESENT' ? 'text-emerald-400' : 'text-amber-300'
                  }
                >
                  {liveIndicators.facePresence === 'PRESENT'
                    ? `${liveIndicators.faceCount || 1} OK`
                    : liveIndicators.facePresence || 'CHECK'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500">GAZE</span>
                <span
                  className={
                    liveIndicators.attentionStatus === 'DEVIATED' ? 'text-amber-300' : 'text-slate-200'
                  }
                >
                  {liveIndicators.gazeDirection && liveIndicators.gazeDirection !== 'UNAVAILABLE'
                    ? liveIndicators.gazeDirection
                    : liveIndicators.attentionStatus === 'UNAVAILABLE'
                      ? 'N/A'
                      : liveIndicators.attentionStatus || 'CENTER'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500">MOUTH</span>
                <span
                  className={
                    liveIndicators.mouthStatus === 'OPEN' || liveIndicators.mouthStatus === 'SPEAKING'
                      ? 'text-amber-300'
                      : 'text-slate-200'
                  }
                >
                  {liveIndicators.mouthStatus === 'UNAVAILABLE'
                    ? 'N/A'
                    : liveIndicators.mouthStatus || 'CLOSED'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500">BLINK</span>
                <span className="text-slate-200">
                  {Number(liveIndicators.ear) > 0
                    ? `${Number(liveIndicators.ear).toFixed(2)} · ${Math.round(liveIndicators.blinkRate || 0)}/m`
                    : 'N/A'}
                </span>
              </div>
              <div className="flex items-center justify-between col-span-2">
                <span className="text-slate-500">HEAD Y/P/R</span>
                <span
                  className={
                    liveIndicators.headPoseStatus === 'DEVIATED' ? 'text-amber-300' : 'text-slate-200'
                  }
                >
                  {liveIndicators.headPoseStatus === 'UNAVAILABLE'
                    ? 'N/A'
                    : `${liveIndicators.headYaw ?? 0}° / ${liveIndicators.headPitch ?? 0}° / ${liveIndicators.headRoll ?? 0}°${
                        liveIndicators.headDirection && liveIndicators.headDirection !== 'CENTER'
                          ? ` (${liveIndicators.headDirection})`
                          : ''
                      }`}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500">OBJECTS</span>
                <span
                  className={
                    !liveIndicators.objectDetectedLabel ||
                    liveIndicators.objectDetectedLabel === 'NONE' ||
                    String(liveIndicators.objectDetectedLabel).startsWith('PERMITTED:')
                      ? 'text-emerald-400'
                      : 'text-amber-300'
                  }
                >
                  {liveIndicators.objectDetectedLabel || 'NONE'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500">SCENE</span>
                <span
                  className={
                    liveIndicators.cameraQualityStatus === 'GOOD' &&
                    (!liveIndicators.backgroundVisibilityStatus ||
                      liveIndicators.backgroundVisibilityStatus === 'CLEAR')
                      ? 'text-emerald-400'
                      : 'text-amber-300'
                  }
                >
                  {liveIndicators.backgroundVisibilityStatus &&
                  liveIndicators.backgroundVisibilityStatus !== 'CLEAR'
                    ? liveIndicators.backgroundVisibilityStatus.replace(/_/g, ' ')
                    : liveIndicators.cameraQualityStatus || 'CLEAR'}
                </span>
              </div>
              <div className="flex items-center justify-between col-span-2">
                <span className="text-slate-500">MULTI-FACE</span>
                <span
                  className={
                    liveIndicators.multiplePersonActive || (liveIndicators.faceCount || 0) > 1
                      ? 'text-red-400 font-semibold'
                      : 'text-emerald-400'
                  }
                >
                  {liveIndicators.multiplePersonActive || (liveIndicators.faceCount || 0) > 1
                    ? `MULTIPLE (${liveIndicators.faceCount || 2})`
                    : 'SINGLE / CLEAR'}
                </span>
              </div>
            </div>
          )}

          {lastAnalyzedAt && (
            <div className="flex items-center justify-between text-[10px] text-slate-400 pt-1 border-t border-slate-800/80 tabular-nums">
              <span>LAST ANALYSIS</span>
              <span className="text-slate-300">
                {new Date(lastAnalyzedAt).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit'
                })}
              </span>
            </div>
          )}

          {/* Calibrated Local Audio Detection Live Meter & Explicit Microphone Status */}
          {audioEnabledByPolicy && (
            <div
              data-testid="proctor-audio-status-block"
              className="pt-1.5 mt-1 border-t border-slate-800/80 space-y-1"
            >
              <div className="flex items-center justify-between gap-1 text-[10px]">
                <span className="flex items-center gap-1 text-slate-400 shrink-0">
                  {micMonitoringLive ? (
                    <Mic className="w-3 h-3 text-emerald-400" />
                  ) : (
                    <MicOff className="w-3 h-3 text-amber-400" />
                  )}
                  <span>MIC</span>
                </span>
                <span
                  data-testid="proctor-mic-status"
                  className={`truncate text-right ${micStatusColor}`}
                  title={micDisplayLabel}
                >
                  {micDisplayLabel}
                </span>
              </div>

              {micMonitoringLive ? (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[10px] text-slate-400 tabular-nums">
                    <span>LEVEL ({effectiveAudioActivity})</span>
                    <span data-testid="proctor-audio-level" className="text-slate-200 font-semibold">
                      {Math.round(audioLevel)}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all duration-150 ${audioBarColor}`}
                      style={{ width: `${Math.max(0, Math.min(100, audioLevel))}%` }}
                    />
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <span className="text-[10px] text-slate-400 font-sans truncate">
                    {audioError || 'Microphone action required'}
                  </span>
                  <button
                    type="button"
                    data-testid="proctor-retry-mic-btn"
                    onClick={() => onEnableAudio && onEnableAudio()}
                    className="shrink-0 text-[10px] text-sky-400 hover:text-sky-300 underline cursor-pointer"
                  >
                    {microphoneStatus === 'MICROPHONE_PERMISSION_REQUIRED' ? 'Resume / Enable' : 'Retry Mic'}
                  </button>
                </div>
              )}
            </div>
          )}

          {guidance && (
            <div className="mt-1.5 px-2 py-1.5 rounded-md bg-slate-900 border border-slate-700 text-slate-200 font-sans text-[11px] flex items-start gap-1.5 leading-snug">
              <Info className="w-3.5 h-3.5 text-sky-400 shrink-0 mt-0.5" />
              <span>{guidance}</span>
            </div>
          )}

          {activeWarning && (
            <div className="mt-1.5 px-2 py-1.5 rounded-md bg-amber-950/70 border border-amber-700/60 text-amber-200 font-sans text-[11px] flex items-start gap-1.5 leading-snug">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
              <span>{activeWarning}</span>
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
