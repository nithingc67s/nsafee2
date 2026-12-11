import React, { useEffect, useRef, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  ArrowLeft,
  Bell,
  CameraOff,
  CheckCircle2,
  ClipboardList,
  Clock,
  Eye,
  FileText,
  Maximize2,
  RefreshCw,
  ShieldAlert,
  UserCheck,
  Users,
  VideoOff
} from 'lucide-react';
import { api } from '../../services/api.js';

const RISK_BADGE = {
  LOW: 'bg-[#F0FDFA] text-[#0F766E] border-[#99F6E4]',
  MEDIUM: 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]',
  HIGH: 'bg-[#FFF7ED] text-[#C2410C] border-[#FDBA74]',
  CRITICAL: 'bg-[#FEF2F2] text-[#DC2626] border-[#FECACA]'
};

function formatCode(val = '') {
  return String(val || 'NONE')
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export default function StudentDetailMonitorView({
  student,
  mediaStream = null,
  onBack,
  onFullscreen,
  onSessionUpdated
}) {
  const videoRef = useRef(null);
  const [timeline, setTimeline] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [warningMsg, setWarningMsg] = useState('');
  const [sendingWarn, setSendingWarn] = useState(false);

  const [noteText, setNoteText] = useState('');
  const [noteCategory, setNoteCategory] = useState('OBSERVATION');
  const [savingNote, setSavingNote] = useState(false);

  const [reviewingEventId, setReviewingEventId] = useState('');
  const [showTerminateModal, setShowTerminateModal] = useState(false);
  const [terminateReason, setTerminateReason] = useState(
    'Confirmed examination policy violation following live invigilator review.'
  );
  const [terminating, setTerminating] = useState(false);
  const [feedback, setFeedback] = useState('');

  const sessionId = student?.sessionId;
  const rawStatusKey = student?.connectionStatus || student?.connectionState || 'NOT_CONNECTED';
  const hasLiveVideo = Boolean(
    mediaStream && rawStatusKey !== 'SUBMITTED' && rawStatusKey !== 'TERMINATED'
  );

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

  async function fetchTimeline() {
    if (!sessionId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const { data } = await api.get(`/proctoring/sessions/${sessionId}/timeline`);
      setTimeline(data);
    } catch (err) {
      setError(err?.message || 'Unable to load student proctoring timeline.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchTimeline();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  async function handleSendWarning(e) {
    e.preventDefault();
    if (!sessionId || warningMsg.trim().length < 3) return;
    setSendingWarn(true);
    setFeedback('');
    try {
      await api.post(`/proctoring/sessions/${sessionId}/warn`, { message: warningMsg.trim() });
      setWarningMsg('');
      setFeedback('Live warning delivered to candidate and logged in audit trail.');
      await fetchTimeline();
      onSessionUpdated?.();
    } catch (err) {
      setError(err?.message || 'Failed to send warning.');
    } finally {
      setSendingWarn(false);
    }
  }

  async function handleAddNote(e) {
    e.preventDefault();
    if (!sessionId || noteText.trim().length < 2) return;
    setSavingNote(true);
    setFeedback('');
    try {
      const { data: res } = await api.post(`/proctoring/sessions/${sessionId}/notes`, {
        note: noteText.trim(),
        category: noteCategory
      });
      setNoteText('');
      setTimeline((prev) =>
        prev
          ? {
              ...prev,
              facultyNotes: res.facultyNotes || [...(prev.facultyNotes || []), res.note]
            }
          : prev
      );
      setFeedback('Faculty observation note recorded in session audit trail.');
      onSessionUpdated?.();
    } catch (err) {
      setError(err?.message || 'Failed to save faculty note.');
    } finally {
      setSavingNote(false);
    }
  }

  async function handleReviewEvent(eventId, reviewStatus) {
    setReviewingEventId(eventId);
    setFeedback('');
    try {
      const { data: res } = await api.patch(`/proctoring/events/${eventId}/review`, {
        reviewStatus,
        reviewNotes:
          reviewStatus === 'DISMISSED_FALSE_POSITIVE'
            ? 'Dismissed as false positive during live faculty inspection.'
            : reviewStatus === 'ESCALATED'
              ? 'Escalated for formal academic integrity review.'
              : 'Reviewed during live invigilation.'
      });
      setTimeline((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          session: res.session ? { ...prev.session, ...res.session } : prev.session,
          events: (prev.events || []).map((ev) => (ev._id === eventId ? res.event : ev))
        };
      });
      setFeedback(`Event marked as ${formatCode(reviewStatus)}.`);
      onSessionUpdated?.();
    } catch (err) {
      setError(err?.message || 'Failed to update event review status.');
    } finally {
      setReviewingEventId('');
    }
  }

  async function handleConfirmTerminate() {
    if (!sessionId) return;
    setTerminating(true);
    setError('');
    try {
      await api.post(`/proctoring/sessions/${sessionId}/terminate`, {
        reason: terminateReason.trim() || 'Terminated by faculty invigilator.'
      });
      setShowTerminateModal(false);
      setFeedback('Student attempt terminated and camera feed closed.');
      await fetchTimeline();
      onSessionUpdated?.();
    } catch (err) {
      setError(err?.message || 'Unable to terminate student session.');
    } finally {
      setTerminating(false);
    }
  }

  const session = timeline?.session || {};
  const indicators = session.liveIndicators || student?.liveIndicators || {};
  const events = timeline?.events || [];
  const facultyNotes = timeline?.facultyNotes || session.facultyNotes || [];
  const riskHistory = timeline?.riskHistory || [];
  const signalGroupScores = session.signalGroupScores || [];
  const evidenceReferences = timeline?.evidenceReferences || [];
  const attemptProgress = timeline?.attemptProgress || student?.attemptProgress || {};

  const statusKey = rawStatusKey;
  const riskLevel = session.riskLevel || student?.riskLevel || 'LOW';
  const riskScore = session.riskScore ?? student?.riskScore ?? 0;
  const canTerminate =
    Boolean(sessionId) &&
    session.status !== 'TERMINATED' &&
    session.status !== 'ENDED' &&
    statusKey !== 'SUBMITTED' &&
    statusKey !== 'TERMINATED';

  return (
    <div
      data-testid="student-detail-monitor-view"
      className="space-y-5 rounded-2xl border border-[var(--nexus-border)] bg-white p-5 text-[var(--nexus-text)] shadow-[var(--nexus-shadow-xs)]"
    >
      {/* Top Detail Navigation Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--nexus-border)] pb-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--nexus-text)] hover:bg-[var(--nexus-sidebar-bg)] cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" />
            Return to Grid
          </button>
          <div>
            <h2 className="text-lg font-bold text-[var(--nexus-text)] tracking-tight">{student?.name || 'Candidate'}</h2>
            <p className="text-xs text-[var(--nexus-text-secondary)]">
              {student?.rollNumber ? `USN: ${student.rollNumber} · ` : ''}
              {student?.email || ''}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`rounded-lg border px-2.5 py-1 font-mono text-xs font-bold tabular-nums ${RISK_BADGE[riskLevel] || RISK_BADGE.LOW}`}
          >
            Advisory Risk: {riskLevel} ({riskScore}/100)
          </span>
          <button
            type="button"
            onClick={fetchTimeline}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--nexus-text)] hover:bg-[var(--nexus-sidebar-bg)] cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh Telemetry
          </button>
          {canTerminate && (
            <button
              type="button"
              onClick={() => setShowTerminateModal(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3 py-1.5 text-xs font-semibold text-[#DC2626] hover:bg-[#FEE2E2] cursor-pointer"
            >
              <AlertOctagon className="h-3.5 w-3.5" />
              Terminate Attempt
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 text-xs font-medium text-[#B91C1C]">
          {error}
        </div>
      )}
      {feedback && (
        <div className="rounded-xl border border-[#99F6E4] bg-[#F0FDFA] px-4 py-2.5 text-xs font-medium text-[#0F766E]">
          {feedback}
        </div>
      )}

      {/* Main Two-Column Detail Workspace */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Left: High-Resolution Video + AI Telemetry + Progress */}
        <div className="space-y-4 xl:col-span-6">
          <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-[var(--nexus-border)] bg-[#0B1120]">
            {hasLiveVideo ? (
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                data-testid="detail-high-res-video"
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
                {statusKey === 'SUBMITTED' ? (
                  <>
                    <CheckCircle2 className="h-9 w-9 text-indigo-400" />
                    <p className="text-sm font-semibold text-indigo-200">Examination Submitted</p>
                  </>
                ) : statusKey === 'TERMINATED' ? (
                  <>
                    <ShieldAlert className="h-9 w-9 text-rose-400" />
                    <p className="text-sm font-semibold text-rose-200">Session Terminated</p>
                  </>
                ) : statusKey === 'CAMERA_ISSUE' ? (
                  <>
                    <CameraOff className="h-9 w-9 text-amber-400" />
                    <p className="text-sm font-semibold text-amber-200">Camera Feed Unavailable</p>
                  </>
                ) : (
                  <>
                    <VideoOff className="h-9 w-9 text-slate-400" />
                    <p className="text-sm font-semibold text-slate-300">No Active Live Video Stream</p>
                  </>
                )}
              </div>
            )}

            <div className="absolute left-3 top-3 flex items-center gap-2">
              <span className="rounded bg-slate-950/85 px-2 py-0.5 text-[11px] font-bold text-emerald-300">
                {hasLiveVideo ? 'HIGH-RES LIVE FEED' : statusKey}
              </span>
            </div>

            {hasLiveVideo && onFullscreen && (
              <button
                type="button"
                onClick={() => onFullscreen(student)}
                className="absolute right-3 top-3 inline-flex items-center gap-1 rounded bg-slate-950/85 px-2.5 py-1 text-xs font-medium text-white hover:bg-slate-800 cursor-pointer"
              >
                <Maximize2 className="h-3.5 w-3.5" />
                Fullscreen
              </button>
            )}
          </div>

          {/* Exam Progress Card */}
          <div className="grid grid-cols-3 gap-3 rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-bg)] p-4 text-xs">
            <div>
              <p className="text-[var(--nexus-text-secondary)]">Exam Progress</p>
              <p className="mt-0.5 font-mono text-base font-bold text-[var(--nexus-text)] tabular-nums">
                {attemptProgress.answeredCount || 0} / {attemptProgress.totalTasks || 0}
              </p>
              <p className="text-[11px] text-[var(--nexus-text-secondary)]">
                {attemptProgress.currentTaskLabel || 'Active workspace'}
              </p>
            </div>
            <div>
              <p className="text-[var(--nexus-text-secondary)]">Attempt Status</p>
              <p className="mt-0.5 text-sm font-bold text-[var(--nexus-primary)]">
                {formatCode(attemptProgress.status || session.status || 'IN_PROGRESS')}
              </p>
              <p className="text-[11px] text-[var(--nexus-text-secondary)] font-mono tabular-nums">
                Started {formatTime(attemptProgress.startedAt)}
              </p>
            </div>
            <div>
              <p className="text-[var(--nexus-text-secondary)]">Alert Summary</p>
              <p className="mt-0.5 font-mono text-xs text-[var(--nexus-text)] tabular-nums">
                Tech <strong className="text-[#2563EB]">{session.technicalWarningsCount ?? student?.counters?.technicalWarnings ?? 0}</strong> ·
                Beh <strong className="text-[#B45309]">{session.behavioralWarningsCount ?? student?.counters?.behavioralWarnings ?? 0}</strong> ·
                Sec <strong className="text-[#DC2626]">{session.securityViolationsCount ?? student?.counters?.securityViolations ?? 0}</strong>
              </p>
              <p className="text-[11px] text-[var(--nexus-text-secondary)] font-mono tabular-nums">
                Dismissed: {session.dismissedEventsCount || 0}
              </p>
            </div>
          </div>

          {/* Live AI Telemetry Indicators */}
          <div className="rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-bg)] p-4">
            <h3 className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[var(--nexus-text-secondary)]">
              <Eye className="h-4 w-4 text-[var(--nexus-primary)]" />
              Real-Time AI Proctoring Telemetry
            </h3>
            <div className="grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-3">
              <div className="rounded-xl border border-[var(--nexus-border)] bg-white p-2.5">
                <p className="text-[11px] text-[var(--nexus-text-secondary)]">Face Detection</p>
                <p className="mt-0.5 font-semibold text-[var(--nexus-text)]">
                  {formatCode(indicators.facePresence || 'UNKNOWN')} ({indicators.faceCount ?? 0})
                </p>
              </div>
              <div className="rounded-xl border border-[var(--nexus-border)] bg-white p-2.5">
                <p className="text-[11px] text-[var(--nexus-text-secondary)]">Multiple Persons</p>
                <p
                  className={`mt-0.5 font-semibold ${
                    indicators.multiplePersonActive ? 'text-[#DC2626]' : 'text-[#0D9488]'
                  }`}
                >
                  {indicators.multiplePersonActive
                    ? `Active (+${indicators.additionalFacesCount || 1})`
                    : 'None'}
                </p>
              </div>
              <div className="rounded-xl border border-[var(--nexus-border)] bg-white p-2.5">
                <p className="text-[11px] text-[var(--nexus-text-secondary)]">Head Pose</p>
                <p className="mt-0.5 font-semibold text-[var(--nexus-text)]">
                  {formatCode(indicators.headDirection || 'CENTER')} ({Math.round(indicators.headYaw || 0)}°/{Math.round(indicators.headPitch || 0)}°)
                </p>
              </div>
              <div className="rounded-xl border border-[var(--nexus-border)] bg-white p-2.5">
                <p className="text-[11px] text-[var(--nexus-text-secondary)]">Eye Gaze / Blink</p>
                <p className="mt-0.5 font-semibold text-[var(--nexus-text)]">
                  {formatCode(indicators.gazeDirection || 'CENTER')} · {Math.round(indicators.blinkRate || 0)}/m
                </p>
              </div>
              <div className="rounded-xl border border-[var(--nexus-border)] bg-white p-2.5">
                <p className="text-[11px] text-[var(--nexus-text-secondary)]">Mouth / Audio</p>
                <p className="mt-0.5 font-semibold text-[var(--nexus-text)]">
                  {formatCode(indicators.mouthStatus || 'CLOSED')} ·{' '}
                  {formatCode(indicators.microphoneStatus || indicators.audioStatus || 'DISABLED')}
                </p>
              </div>
              <div className="rounded-xl border border-[var(--nexus-border)] bg-white p-2.5">
                <p className="text-[11px] text-[var(--nexus-text-secondary)]">Camera &amp; Background</p>
                <p className="mt-0.5 font-semibold text-[var(--nexus-text)]">
                  {formatCode(indicators.cameraQualityStatus || 'GOOD')} · {formatCode(indicators.backgroundVisibilityStatus || 'CLEAR')}
                </p>
              </div>
              <div className="rounded-xl border border-[var(--nexus-border)] bg-white p-2.5">
                <p className="text-[11px] text-[var(--nexus-text-secondary)]">Object Detection</p>
                <p className="mt-0.5 font-semibold text-[var(--nexus-text)]">
                  {formatCode(indicators.objectDetectedLabel || 'NONE')}
                </p>
              </div>
              <div className="rounded-xl border border-[var(--nexus-border)] bg-white p-2.5">
                <p className="text-[11px] text-[var(--nexus-text-secondary)]">Motion</p>
                <p className="mt-0.5 font-semibold text-[var(--nexus-text)]">
                  {formatCode(indicators.motionStatus || 'CALM')}
                </p>
              </div>
              <div className="rounded-xl border border-[var(--nexus-border)] bg-white p-2.5">
                <p className="text-[11px] text-[var(--nexus-text-secondary)]">Browser Focus</p>
                <p className="mt-0.5 font-semibold text-[var(--nexus-text)]">
                  {formatCode(indicators.browserStatus || 'FOCUSED')}
                </p>
              </div>
            </div>
          </div>

          {/* Signal Group Breakdown + Risk History */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-bg)] p-4">
              <h3 className="mb-2.5 text-xs font-bold uppercase tracking-wider text-[var(--nexus-text-secondary)]">
                Signal Group Breakdown
              </h3>
              {signalGroupScores.length === 0 ? (
                <p className="text-xs text-[var(--nexus-text-secondary)]">No elevated signal groups recorded yet.</p>
              ) : (
                <div className="space-y-2">
                  {signalGroupScores.map((sg, idx) => {
                    const groupName = sg.label || formatCode(sg.group || sg.signalGroup || `Group ${idx + 1}`);
                    const pts = Number(sg.score ?? sg.points ?? 0);
                    return (
                      <div key={sg.group || sg.signalGroup || idx} className="text-xs">
                        <div className="flex justify-between text-[var(--nexus-text-secondary)]">
                          <span>{groupName}</span>
                          <span className="font-semibold text-[var(--nexus-text)]">{pts} pts</span>
                        </div>
                        <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[#E2E8F0]">
                          <div
                            className="h-full rounded-full bg-[var(--nexus-blue)]"
                            style={{ width: `${Math.min(100, pts * 2)}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-bg)] p-4">
              <h3 className="mb-2.5 text-xs font-bold uppercase tracking-wider text-[var(--nexus-text-secondary)]">
                Risk Score Progression
              </h3>
              {riskHistory.length === 0 ? (
                <p className="text-xs text-[var(--nexus-text-secondary)]">Baseline score 0 — no scored alerts yet.</p>
              ) : (
                <div className="flex h-24 items-end gap-1.5 pt-2">
                  {riskHistory.slice(-16).map((pt) => (
                    <div
                      key={pt.eventId}
                      title={`${formatCode(pt.eventType)} → ${pt.score}/100`}
                      className="flex flex-1 flex-col items-center justify-end gap-1"
                    >
                      <div
                        className={`w-full rounded-t ${
                          pt.score >= 75
                            ? 'bg-[#F97373]'
                            : pt.score >= 50
                              ? 'bg-[#FB923C]'
                              : pt.score >= 25
                                ? 'bg-[#F59E0B]'
                                : 'bg-[#3B82F6]'
                        }`}
                        style={{ height: `${Math.max(10, Math.min(100, pt.score))}%` }}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right: Live Warning, Faculty Notes, Evidence Refs, Event Timeline */}
        <div className="space-y-4 xl:col-span-6">
          {/* Live Warning Form */}
          <form
            onSubmit={handleSendWarning}
            className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-4"
          >
            <h3 className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#B45309]">
              <Bell className="h-4 w-4 text-[#F59E0B]" />
              Issue Live Warning to Candidate
            </h3>
            <div className="flex gap-2">
              <input
                type="text"
                value={warningMsg}
                onChange={(e) => setWarningMsg(e.target.value)}
                placeholder="e.g., Please keep your face centered and remove unauthorized items..."
                className="flex-1 rounded-xl border border-[#FDE68A] bg-white px-3 py-2 text-xs text-[var(--nexus-text)] placeholder:text-[var(--nexus-text-muted)] focus:border-[#F59E0B] focus:outline-none"
              />
              <button
                type="submit"
                disabled={sendingWarn || warningMsg.trim().length < 3 || !sessionId}
                className="rounded-xl bg-[#F59E0B] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#D97706] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
              >
                {sendingWarn ? 'Sending...' : 'Send Warning'}
              </button>
            </div>
          </form>

          {/* Audited Faculty Notes */}
          <div className="rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-bg)] p-4">
            <h3 className="mb-2.5 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[var(--nexus-text-secondary)]">
              <FileText className="h-4 w-4 text-[var(--nexus-primary)]" />
              Audited Faculty Notes ({facultyNotes.length})
            </h3>
            <form onSubmit={handleAddNote} className="mb-3 space-y-2">
              <div className="flex flex-wrap gap-2">
                <select
                  value={noteCategory}
                  onChange={(e) => setNoteCategory(e.target.value)}
                  className="rounded-xl border border-[var(--nexus-border)] bg-white px-2.5 py-1.5 text-xs font-medium text-[var(--nexus-text)]"
                >
                  <option value="OBSERVATION">Observation</option>
                  <option value="TECHNICAL_ISSUE">Technical Issue</option>
                  <option value="WARNING_FOLLOWUP">Warning Follow-up</option>
                  <option value="REVIEW_FLAG">Review Flag</option>
                </select>
                <input
                  type="text"
                  value={noteText}
                  onChange={(e) => setNoteText(e.target.value)}
                  placeholder="Record an audited observation note for this session..."
                  className="flex-1 min-w-[180px] rounded-xl border border-[var(--nexus-border)] bg-white px-3 py-1.5 text-xs text-[var(--nexus-text)] placeholder:text-[var(--nexus-text-muted)] focus:border-[var(--nexus-primary)] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={savingNote || noteText.trim().length < 2 || !sessionId}
                  className="rounded-xl bg-[var(--nexus-primary)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--nexus-primary-hover)] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
                >
                  {savingNote ? 'Saving...' : 'Add Note'}
                </button>
              </div>
            </form>
            {facultyNotes.length === 0 ? (
              <p className="text-xs text-[var(--nexus-text-muted)]">No faculty notes recorded for this session yet.</p>
            ) : (
              <ul className="max-h-36 space-y-2 overflow-y-auto pr-1">
                {[...facultyNotes].reverse().map((item, idx) => (
                  <li
                    key={item._id || idx}
                    className="rounded-xl border border-[var(--nexus-border)] bg-white p-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between text-[11px] text-[var(--nexus-text-secondary)]">
                      <span className="font-semibold text-[var(--nexus-primary)]">
                        {formatCode(item.category)} · {item.authorName || 'Faculty'}
                      </span>
                      <span>{formatTime(item.createdAt)}</span>
                    </div>
                    <p className="mt-1 text-[var(--nexus-text)]">{item.note}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Evidence References (when present) */}
          {evidenceReferences.length > 0 && (
            <div className="rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-bg)] p-4">
              <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--nexus-text-secondary)]">
                Evidence Metadata References ({evidenceReferences.length})
              </h3>
              <ul className="space-y-1.5 text-xs">
                {evidenceReferences.map((ref) => (
                  <li key={ref.eventId} className="flex items-center justify-between text-[var(--nexus-text)]">
                    <span>
                      {formatCode(ref.eventType)} — <code className="font-mono text-[var(--nexus-primary)]">{ref.evidenceRef}</code>
                    </span>
                    <span className="text-[var(--nexus-text-muted)]">{formatTime(ref.occurredAt)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Complete Event Timeline with Human-in-the-Loop Review Actions */}
          <div className="rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-bg)] p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[var(--nexus-text-secondary)]">
                <ClipboardList className="h-4 w-4 text-[var(--nexus-primary)]" />
                Proctoring Event Timeline ({events.length})
              </h3>
              <span className="text-[11px] text-[var(--nexus-text-secondary)]">
                AI indicators are advisory — human review required
              </span>
            </div>

            {loading ? (
              <p className="py-6 text-center text-xs text-[var(--nexus-text-secondary)]">Loading event timeline...</p>
            ) : events.length === 0 ? (
              <div className="flex flex-col items-center gap-1.5 py-6 text-center text-xs text-[var(--nexus-text-secondary)]">
                <UserCheck className="h-6 w-6 text-[#0D9488]" />
                <p>No proctoring alerts recorded for this student.</p>
              </div>
            ) : (
              <div className="max-h-96 space-y-2.5 overflow-y-auto pr-1">
                {events.map((ev) => (
                  <div
                    key={ev._id}
                    className="rounded-xl border border-[var(--nexus-border)] bg-white p-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {ev.category === 'SECURITY_VIOLATION' ? (
                          <ShieldAlert className="h-4 w-4 text-[#DC2626]" />
                        ) : ev.category === 'TECHNICAL_WARNING' ? (
                          <AlertTriangle className="h-4 w-4 text-[#2563EB]" />
                        ) : (
                          <Users className="h-4 w-4 text-[#D97706]" />
                        )}
                        <span className="font-semibold text-[var(--nexus-text)]">{formatCode(ev.eventType)}</span>
                        <span className="rounded-md border border-[var(--nexus-border)] bg-[var(--nexus-bg)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--nexus-text-secondary)]">
                          {formatCode(ev.category)}
                        </span>
                      </div>
                      <span className="flex items-center gap-1 text-[11px] text-[var(--nexus-text-secondary)]">
                        <Clock className="h-3 w-3" />
                        {formatTime(ev.occurredAt)}
                      </span>
                    </div>

                    {ev.explanation && (
                      <p className="mt-1.5 text-[var(--nexus-text-secondary)]">{ev.explanation}</p>
                    )}

                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--nexus-border)] pt-2">
                      <span className="text-[11px] text-[var(--nexus-text-secondary)]">
                        Status:{' '}
                        <strong
                          className={
                            ev.reviewStatus === 'DISMISSED_FALSE_POSITIVE'
                              ? 'text-[#0F766E]'
                              : ev.reviewStatus === 'ESCALATED'
                                ? 'text-[#DC2626]'
                                : 'text-[var(--nexus-text)]'
                          }
                        >
                          {formatCode(ev.reviewStatus || 'PENDING')}
                        </strong>
                        {ev.acknowledgedByStudent ? ' · Student Acknowledged' : ''}
                      </span>

                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          disabled={reviewingEventId === ev._id}
                          onClick={() => handleReviewEvent(ev._id, 'REVIEWED')}
                          className="rounded-lg border border-[var(--nexus-border)] bg-[var(--nexus-bg)] px-2 py-1 text-[11px] font-semibold text-[var(--nexus-text)] hover:bg-[var(--nexus-sidebar-bg)] disabled:opacity-50 cursor-pointer"
                        >
                          Mark Reviewed
                        </button>
                        <button
                          type="button"
                          disabled={reviewingEventId === ev._id}
                          onClick={() => handleReviewEvent(ev._id, 'DISMISSED_FALSE_POSITIVE')}
                          className="rounded-lg border border-[#99F6E4] bg-[#F0FDFA] px-2 py-1 text-[11px] font-semibold text-[#0F766E] hover:bg-[#CCFBF1] disabled:opacity-50 cursor-pointer"
                        >
                          Dismiss False Positive
                        </button>
                        <button
                          type="button"
                          disabled={reviewingEventId === ev._id}
                          onClick={() => handleReviewEvent(ev._id, 'ESCALATED')}
                          className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-2 py-1 text-[11px] font-semibold text-[#DC2626] hover:bg-[#FEE2E2] disabled:opacity-50 cursor-pointer"
                        >
                          Escalate
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Explicit Confirmation Modal for Session Termination */}
      {showTerminateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#172033]/55 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl border border-[#FECACA] bg-white p-5 text-[var(--nexus-text)] shadow-2xl">
            <h3 className="flex items-center gap-2 text-base font-bold text-[#DC2626]">
              <AlertOctagon className="h-5 w-5" />
              Confirm Examination Termination
            </h3>
            <p className="mt-2 text-xs text-[var(--nexus-text-secondary)]">
              This will immediately end <strong className="text-[var(--nexus-text)]">{student?.name}</strong>&apos;s examination attempt,
              close their live camera stream, and record an audited termination entry.
            </p>
            <textarea
              rows={3}
              value={terminateReason}
              onChange={(e) => setTerminateReason(e.target.value)}
              className="mt-3 w-full rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-bg)] p-2.5 text-xs text-[var(--nexus-text)] focus:border-[#DC2626] focus:bg-white focus:outline-none"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowTerminateModal(false)}
                className="rounded-xl border border-[var(--nexus-border)] bg-white px-3 py-1.5 text-xs font-semibold text-[var(--nexus-text-secondary)] hover:bg-[var(--nexus-bg)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={terminating}
                onClick={handleConfirmTerminate}
                className="rounded-xl bg-[#DC2626] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#B91C1C] disabled:opacity-50 cursor-pointer"
              >
                {terminating ? 'Terminating...' : 'Confirm Terminate'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
