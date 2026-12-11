import React, { useEffect, useRef } from 'react';
import {
  AlertTriangle,
  Bell,
  Camera,
  CameraOff,
  CheckCircle2,
  Eye,
  Maximize2,
  Mic,
  MicOff,
  ShieldAlert,
  UserCheck,
  Users,
  VideoOff,
  WifiOff
} from 'lucide-react';

const RISK_STYLES = {
  LOW: 'bg-[#0D9488]/90 text-white border-[#5EEAD4]/50',
  MEDIUM: 'bg-[#F59E0B]/95 text-white border-[#FDE68A]/50',
  HIGH: 'bg-[#EA580C]/95 text-white border-[#FDBA74]/50',
  CRITICAL: 'bg-[#EF4444]/95 text-white border-[#FCA5A5]/60'
};

const CONNECTION_META = {
  LIVE: {
    label: 'LIVE',
    dot: 'bg-emerald-400',
    badge: 'bg-emerald-950/85 text-emerald-300 border-emerald-500/40'
  },
  CONNECTED_NO_VIDEO: {
    label: 'CONNECTING',
    dot: 'bg-sky-400',
    badge: 'bg-sky-950/85 text-sky-300 border-sky-500/40'
  },
  CAMERA_ISSUE: {
    label: 'CAMERA ISSUE',
    dot: 'bg-amber-400',
    badge: 'bg-amber-950/85 text-amber-300 border-amber-500/40'
  },
  NOT_CONNECTED: {
    label: 'NOT CONNECTED',
    dot: 'bg-slate-400',
    badge: 'bg-slate-900/90 text-slate-300 border-slate-600/50'
  },
  SUBMITTED: {
    label: 'SUBMITTED',
    dot: 'bg-indigo-400',
    badge: 'bg-indigo-950/85 text-indigo-300 border-indigo-500/40'
  },
  TERMINATED: {
    label: 'TERMINATED',
    dot: 'bg-rose-500',
    badge: 'bg-rose-950/90 text-rose-200 border-rose-500/50'
  }
};

function formatEventLabel(code = '') {
  return String(code || '')
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function StudentVideoCard({
  student,
  candidate,
  mediaStream = null,
  onInspect,
  onWarn,
  onFullscreen
}) {
  const item = student || candidate || {};
  const videoRef = useRef(null);

  const rawStatusKey = item.connectionStatus || item.connectionState || 'NOT_CONNECTED';
  const riskLevel = item.riskLevel || 'LOW';
  const riskStyle = RISK_STYLES[riskLevel] || RISK_STYLES.LOW;
  const indicators = item.liveIndicators || {};
  const counters = item.counters || {
    technicalWarnings: 0,
    behavioralWarnings: 0,
    securityViolations: 0,
    totalAlerts: 0
  };

  const hasLiveVideo = Boolean(
    mediaStream && rawStatusKey !== 'SUBMITTED' && rawStatusKey !== 'TERMINATED'
  );
  const statusKey =
    hasLiveVideo && (rawStatusKey === 'NOT_CONNECTED' || rawStatusKey === 'CONNECTED_NO_VIDEO')
      ? 'LIVE'
      : rawStatusKey;
  const conn = CONNECTION_META[statusKey] || CONNECTION_META.NOT_CONNECTED;

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return undefined;
    if (!hasLiveVideo || !mediaStream) {
      if (el.srcObject) {
        el.srcObject = null;
      }
      return undefined;
    }

    if (el.srcObject !== mediaStream) {
      el.srcObject = mediaStream;
    }

    const attemptPlay = () => {
      const p = el.play?.();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {});
      }
    };

    attemptPlay();
    el.addEventListener?.('loadedmetadata', attemptPlay);

    const tracks = typeof mediaStream.getVideoTracks === 'function' ? mediaStream.getVideoTracks() : [];
    const onTrackUnmute = () => attemptPlay();
    for (const track of tracks) {
      track.addEventListener?.('unmute', onTrackUnmute);
    }

    return () => {
      el.removeEventListener?.('loadedmetadata', attemptPlay);
      for (const track of tracks) {
        track.removeEventListener?.('unmute', onTrackUnmute);
      }
    };
  }, [mediaStream, hasLiveVideo]);

  const isMultiPerson =
    Boolean(indicators.multiplePersonActive) || Number(indicators.faceCount || 0) > 1;
  const faceStatus = indicators.facePresence || (item.cameraActive || hasLiveVideo ? 'PRESENT' : 'UNKNOWN');
  const headStatus = indicators.headPoseStatus || 'CENTERED';
  const micStatus = indicators.microphoneStatus || indicators.audioStatus || 'DISABLED';
  const micActive =
    micStatus === 'AUDIO_MONITORING_ACTIVE' ||
    micStatus === 'MICROPHONE_CONNECTED' ||
    indicators.audioStatus === 'ACTIVE_QUIET' ||
    indicators.audioStatus === 'VOICE_DETECTED' ||
    indicators.audioStatus === 'ANOMALY';

  const borderAccent =
    riskLevel === 'CRITICAL'
      ? 'border-[#F97373] ring-1 ring-[#F97373]/30'
      : riskLevel === 'HIGH'
        ? 'border-[#F59E0B] ring-1 ring-[#F59E0B]/20'
        : isMultiPerson
          ? 'border-[#F97373]'
          : item.hasTechnicalIssue
            ? 'border-[#FCD34D]'
            : 'border-[var(--nexus-border)]';

  const totalTasks = item.attemptProgress?.totalTasks ?? item.totalQuestions ?? 0;
  const answeredCount = item.attemptProgress?.answeredCount ?? item.answeredCount ?? 0;

  return (
    <article
      data-testid={`student-video-card-${item.studentId}`}
      className={`flex flex-col overflow-hidden rounded-2xl border bg-white text-[var(--nexus-text)] shadow-[var(--nexus-shadow-xs)] transition hover:shadow-[var(--nexus-shadow-md)] hover:border-[var(--nexus-primary-border)] ${borderAccent}`}
    >
      {/* Real live video feed viewport (dark stage for sharp camera contrast) */}
      <div className="relative aspect-video w-full overflow-hidden bg-[#0B1120]">
        {hasLiveVideo ? (
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            data-testid={`student-video-el-${item.studentId}`}
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 px-4 text-center">
            {statusKey === 'SUBMITTED' ? (
              <>
                <CheckCircle2 className="h-7 w-7 text-indigo-400" />
                <p className="text-xs font-semibold text-indigo-200">Exam Submitted</p>
                <p className="text-[11px] text-slate-400">Live camera stream closed on submission</p>
              </>
            ) : statusKey === 'TERMINATED' ? (
              <>
                <ShieldAlert className="h-7 w-7 text-rose-400" />
                <p className="text-xs font-semibold text-rose-200">Session Terminated</p>
                <p className="text-[11px] text-slate-400">Camera access revoked by invigilator</p>
              </>
            ) : statusKey === 'CAMERA_ISSUE' ? (
              <>
                <CameraOff className="h-7 w-7 text-amber-400" />
                <p className="text-xs font-semibold text-amber-200">Camera Unavailable</p>
                <p className="text-[11px] text-slate-400">
                  {indicators.cameraQualityStatus && indicators.cameraQualityStatus !== 'GOOD'
                    ? formatEventLabel(indicators.cameraQualityStatus)
                    : 'Student camera disconnected or blocked'}
                </p>
              </>
            ) : statusKey === 'NOT_CONNECTED' ? (
              <>
                <WifiOff className="h-7 w-7 text-slate-500" />
                <p className="text-xs font-semibold text-slate-300">Not Connected Yet</p>
                <p className="text-[11px] text-slate-500">Waiting for candidate to start exam</p>
              </>
            ) : (
              <>
                <VideoOff className="h-7 w-7 text-sky-400" />
                <p className="text-xs font-semibold text-sky-200">Connecting Live Video...</p>
                <p className="text-[11px] text-slate-400">Negotiating WebRTC camera stream</p>
              </>
            )}
          </div>
        )}

        {/* Top-left live status badge */}
        <div className="absolute left-2 top-2 flex items-center gap-1.5">
          <span
            className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-[10px] font-bold tracking-wide ${conn.badge}`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${conn.dot}`} />
            {conn.label}
          </span>
          {item.requiresHumanReview && (
            <span className="rounded border border-rose-500/50 bg-rose-950/90 px-1.5 py-0.5 text-[10px] font-bold text-rose-200">
              REVIEW
            </span>
          )}
        </div>

        {/* Top-right risk badge + fullscreen trigger */}
        <div className="absolute right-2 top-2 flex items-center gap-1">
          <span className={`rounded border px-2 py-0.5 text-[10px] font-bold ${riskStyle}`}>
            RISK {item.riskScore || 0} · {riskLevel}
          </span>
          {hasLiveVideo && onFullscreen && (
            <button
              type="button"
              onClick={() => onFullscreen(item)}
              title="Expand video feed"
              aria-label={`Fullscreen camera for ${item.name}`}
              className="rounded border border-slate-600/70 bg-slate-950/80 p-1 text-slate-200 hover:bg-slate-800"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* Bottom overlay for multi-person or latest alert */}
        {(isMultiPerson || item.lastEvent) && statusKey !== 'NOT_CONNECTED' && (
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/95 via-slate-950/75 to-transparent px-2.5 pb-1.5 pt-4">
            {isMultiPerson ? (
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-rose-300">
                <Users className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">
                  Multiple Persons Detected ({Math.max(2, Number(indicators.faceCount || 2))} faces)
                </span>
              </div>
            ) : (
              <div className="flex items-center gap-1.5 text-[11px] text-amber-200">
                <AlertTriangle className="h-3 w-3 shrink-0 text-amber-400" />
                <span className="truncate">
                  {formatEventLabel(item.lastEvent.eventType)}
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Candidate identity + telemetry indicators */}
      <div className="flex flex-1 flex-col justify-between gap-2.5 p-3.5 bg-white">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="truncate text-sm font-bold text-[var(--nexus-text)]" title={item.name}>
              {item.name}
            </h3>
            <p className="truncate text-[11px] text-[var(--nexus-text-secondary)]">
              {item.rollNumber ? `USN: ${item.rollNumber}` : item.email}
            </p>
          </div>
          {totalTasks > 0 && (
            <span className="shrink-0 rounded-md border border-[var(--nexus-border)] bg-[var(--nexus-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--nexus-text-secondary)]">
              {answeredCount}/{totalTasks} tasks
            </span>
          )}
        </div>

        {/* AI Proctoring Status Indicators */}
        <div className="grid grid-cols-2 gap-1.5 text-[11px]">
          <div className="flex items-center gap-1.5 rounded-lg border border-[var(--nexus-border)] bg-[var(--nexus-bg)] px-2 py-1">
            <Camera
              className={`h-3.5 w-3.5 shrink-0 ${item.cameraActive || hasLiveVideo ? 'text-[#0D9488]' : 'text-[#D97706]'}`}
            />
            <span className="truncate text-[var(--nexus-text)]">
              Cam: {item.cameraActive || hasLiveVideo ? 'Active' : 'Off'}
            </span>
          </div>
          <div className="flex items-center gap-1.5 rounded-lg border border-[var(--nexus-border)] bg-[var(--nexus-bg)] px-2 py-1">
            <UserCheck
              className={`h-3.5 w-3.5 shrink-0 ${
                faceStatus === 'PRESENT'
                  ? 'text-[#0D9488]'
                  : faceStatus === 'UNKNOWN'
                    ? 'text-[var(--nexus-text-muted)]'
                    : 'text-[#D97706]'
              }`}
            />
            <span className="truncate text-[var(--nexus-text)]">Face: {formatEventLabel(faceStatus)}</span>
          </div>
          <div className="flex items-center gap-1.5 rounded-lg border border-[var(--nexus-border)] bg-[var(--nexus-bg)] px-2 py-1">
            <Users
              className={`h-3.5 w-3.5 shrink-0 ${isMultiPerson ? 'text-[#DC2626]' : 'text-[var(--nexus-text-muted)]'}`}
            />
            <span className="truncate text-[var(--nexus-text)]">
              Persons: {isMultiPerson ? `Multi (${indicators.faceCount || 2})` : 'Single'}
            </span>
          </div>
          <div className="flex items-center gap-1.5 rounded-lg border border-[var(--nexus-border)] bg-[var(--nexus-bg)] px-2 py-1">
            <Eye
              className={`h-3.5 w-3.5 shrink-0 ${
                headStatus === 'CENTERED' ? 'text-[#0D9488]' : 'text-[#D97706]'
              }`}
            />
            <span className="truncate text-[var(--nexus-text)]">AI: {formatEventLabel(headStatus)}</span>
          </div>
          <div className="col-span-2 flex items-center gap-1.5 rounded-lg border border-[var(--nexus-border)] bg-[var(--nexus-bg)] px-2 py-1">
            {micActive ? (
              <Mic className="h-3.5 w-3.5 shrink-0 text-[#0D9488]" />
            ) : (
              <MicOff className="h-3.5 w-3.5 shrink-0 text-[var(--nexus-text-muted)]" />
            )}
            <span className="truncate text-[var(--nexus-text)]" data-testid={`student-card-mic-${item.studentId}`}>
              Mic: {formatEventLabel(micStatus)}
              {indicators.audioStatus === 'VOICE_DETECTED'
                ? ' · Voice'
                : indicators.audioStatus === 'ANOMALY'
                  ? ' · Loud'
                  : ''}
            </span>
          </div>
        </div>

        {/* Categorized Alert Counters */}
        <div className="flex items-center justify-between rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-bg)] px-3 py-1.5 text-[11px] font-mono tabular-nums">
          <span className="text-[#2563EB]" title="Technical Warnings">
            Tech: <strong>{counters.technicalWarnings || 0}</strong>
          </span>
          <span className="text-[#B45309]" title="Behavioral Warnings">
            Beh: <strong>{counters.behavioralWarnings || 0}</strong>
          </span>
          <span className="text-[#DC2626]" title="Security Violations">
            Sec: <strong>{counters.securityViolations || 0}</strong>
          </span>
        </div>

        {/* Actions */}
        <div className="flex items-center gap-2 pt-0.5">
          <button
            type="button"
            disabled={!item.sessionId}
            onClick={() => onInspect?.(item)}
            className="flex-1 rounded-xl bg-[var(--nexus-primary)] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[var(--nexus-primary-hover)] disabled:cursor-not-allowed disabled:bg-[var(--nexus-sidebar-bg)] disabled:text-[var(--nexus-text-muted)] cursor-pointer"
          >
            Inspect Student
          </button>
          <button
            type="button"
            disabled={!item.sessionId || statusKey === 'SUBMITTED' || statusKey === 'TERMINATED'}
            onClick={() => onWarn?.(item)}
            title="Send live warning to student"
            className="inline-flex items-center justify-center gap-1 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-2.5 py-1.5 text-xs font-semibold text-[#B45309] transition hover:bg-[#FEF3C7] disabled:cursor-not-allowed disabled:border-[var(--nexus-border)] disabled:bg-[var(--nexus-bg)] disabled:text-[var(--nexus-text-muted)] cursor-pointer"
          >
            <Bell className="h-3.5 w-3.5" />
            Warn
          </button>
        </div>
      </div>
    </article>
  );
}

export default StudentVideoCard;
