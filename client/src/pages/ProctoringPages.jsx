import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Bell,
  ChevronLeft,
  ChevronRight,
  Clock,
  Grid,
  Radio,
  RefreshCw,
  Search,
  ShieldAlert,
  Users,
  Video,
  Wifi,
  WifiOff,
  X
} from 'lucide-react';
import { ProctoringLayout } from '../components/layouts/RoleLayouts.jsx';
import {
  Button,
  Card,
  EmptyState,
  RiskBadge,
  StatusIndicator
} from '../components/ui/index.jsx';
import StudentVideoCard from '../components/proctoring/StudentVideoCard.jsx';
import StudentDetailMonitorView from '../components/proctoring/StudentDetailMonitorView.jsx';
import { createFacultyStreamManager } from '../services/proctoring/webrtcSubscriber.js';
import { api, getErrorMessage } from '../services/api.js';
import { useToast } from '../context/ToastContext.jsx';

const FILTER_OPTIONS = [
  { key: 'ALL', label: 'All Students' },
  { key: 'LIVE', label: 'Live Active' },
  { key: 'REVIEW', label: 'Review Required' },
  { key: 'HIGH_RISK', label: 'High / Critical Risk' },
  { key: 'TECHNICAL', label: 'Technical Issues' },
  { key: 'MULTI_PERSON', label: 'Multiple Persons' },
  { key: 'NOT_CONNECTED', label: 'Not Connected' },
  { key: 'ENDED', label: 'Submitted / Ended' }
];

const COLUMN_CLASSES = {
  2: 'grid-cols-1 md:grid-cols-2',
  3: 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3',
  4: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4',
  5: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5'
};

function formatCountdown(totalSeconds) {
  const safe = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function FullscreenVideoModal({ student, mediaStream, onClose }) {
  const videoRef = useRef(null);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return undefined;
    if (!mediaStream) {
      if (el.srcObject) el.srcObject = null;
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
    return () => {
      el.removeEventListener?.('loadedmetadata', attemptPlay);
    };
  }, [mediaStream]);

  if (!student) return null;

  return (
    <div
      role="dialog"
      aria-label={`Fullscreen video feed for ${student.name}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#172033]/65 backdrop-blur-xs p-4"
    >
      <div className="w-full max-w-4xl overflow-hidden rounded-2xl border border-[var(--nexus-border)] bg-white text-[var(--nexus-text)] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--nexus-border)] bg-white px-5 py-3.5">
          <div>
            <h3 className="text-sm font-bold text-[var(--nexus-text)]">{student.name}</h3>
            <p className="text-xs text-[var(--nexus-text-secondary)]">
              {student.rollNumber ? `USN: ${student.rollNumber} · ` : ''}
              Risk {student.riskLevel} ({student.riskScore || 0}/100)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close fullscreen video"
            className="rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-bg)] p-1.5 text-[var(--nexus-text-secondary)] hover:bg-[var(--nexus-sidebar-bg)] hover:text-[var(--nexus-text)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="aspect-video w-full bg-[#0B1120]">
          {mediaStream ? (
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="h-full w-full object-contain"
            />
          ) : (
            <div className="flex h-full items-center justify-center text-sm text-slate-400">
              Live video feed ended.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function LiveMonitoringPage() {
  const { examId: routeExamId } = useParams();
  const navigate = useNavigate();
  const { showToast } = useToast();

  const [exams, setExams] = useState([]);
  const [selectedExamId, setSelectedExamId] = useState(routeExamId || '');
  const [rosterData, setRosterData] = useState(null);
  const [students, setStudents] = useState([]);
  const [loadingRoster, setLoadingRoster] = useState(false);

  const [connectionInfo, setConnectionInfo] = useState({
    state: 'IDLE',
    message: 'Select an examination to connect'
  });
  const [countdownSec, setCountdownSec] = useState(0);

  // Live MediaStreams keyed by studentId (real WebRTC streams only)
  const [streamsByStudent, setStreamsByStudent] = useState({});

  // Grid controls
  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState('ALL');
  const [eventTypeFilter, setEventTypeFilter] = useState('');
  const [sortBy, setSortBy] = useState('risk_desc');
  const [columns, setColumns] = useState(3);
  const [pageSize, setPageSize] = useState(12);
  const [page, setPage] = useState(1);

  // Detail monitoring & modals
  const [inspectedStudentId, setInspectedStudentId] = useState(null);
  const [fullscreenStudentId, setFullscreenStudentId] = useState(null);
  const [warnTarget, setWarnTarget] = useState(null);
  const [quickWarnText, setQuickWarnText] = useState('');
  const [sendingQuickWarn, setSendingQuickWarn] = useState(false);

  const streamManagerRef = useRef(null);
  const rosterRefreshTimerRef = useRef(null);
  const livePublishersRef = useRef(new Map());

  const mergePublisherIntoStudent = useCallback((studentItem, pub) => {
    if (!pub) return studentItem;
    const isEnded =
      studentItem.connectionStatus === 'SUBMITTED' ||
      studentItem.connectionStatus === 'TERMINATED';
    const nextStatus = isEnded
      ? studentItem.connectionStatus
      : pub.cameraActive
        ? 'LIVE'
        : 'CAMERA_ISSUE';
    return {
      ...studentItem,
      sessionId: studentItem.sessionId || pub.sessionId || null,
      attemptId: studentItem.attemptId || pub.attemptId || null,
      streamPublished: true,
      cameraActive: Boolean(pub.cameraActive),
      connectionState: nextStatus,
      connectionStatus: nextStatus,
      liveIndicators: {
        ...(studentItem.liveIndicators || {}),
        ...(pub.microphoneStatus ? { microphoneStatus: pub.microphoneStatus } : {}),
        ...(pub.audioStatus ? { audioStatus: pub.audioStatus } : {})
      },
      streamState: {
        ...(studentItem.streamState || {}),
        published: true,
        connectionQuality: pub.connectionQuality || studentItem.streamState?.connectionQuality || 'GOOD',
        currentTaskIndex: pub.currentTaskIndex ?? studentItem.streamState?.currentTaskIndex ?? 0,
        currentTaskLabel: pub.currentTaskLabel ?? studentItem.streamState?.currentTaskLabel ?? ''
      }
    };
  }, []);

  useEffect(() => {
    if (routeExamId && routeExamId !== selectedExamId) {
      setSelectedExamId(routeExamId);
    }
  }, [routeExamId, selectedExamId]);

  const loadExamsList = useCallback(async () => {
    try {
      const res = await api.get('/proctoring/exams');
      const list = res.data.exams || [];
      setExams(list);
      setSelectedExamId((prev) => {
        if (prev && list.some((e) => String(e._id) === String(prev))) return prev;
        if (routeExamId && list.some((e) => String(e._id) === String(routeExamId))) return routeExamId;
        return list[0]?._id ? String(list[0]._id) : '';
      });
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  }, [routeExamId, showToast]);

  const loadRoster = useCallback(
    async (examIdToLoad, { silent = false } = {}) => {
      if (!examIdToLoad) {
        setRosterData(null);
        setStudents([]);
        return;
      }
      if (!silent) setLoadingRoster(true);
      try {
        const res = await api.get(`/proctoring/exams/${examIdToLoad}/roster`);
        setRosterData(res.data);
        const livePubs = livePublishersRef.current;
        const mergedStudents = (res.data.students || []).map((s) => {
          const pub = livePubs.get(String(s.studentId));
          return pub ? mergePublisherIntoStudent(s, pub) : s;
        });
        setStudents(mergedStudents);
        setCountdownSec(res.data.exam?.remainingSeconds || 0);
      } catch (err) {
        if (!silent) {
          showToast(getErrorMessage(err), 'error');
        }
      } finally {
        if (!silent) setLoadingRoster(false);
      }
    },
    [showToast, mergePublisherIntoStudent]
  );

  const scheduleRosterRefresh = useCallback(
    (examIdToLoad) => {
      if (rosterRefreshTimerRef.current) clearTimeout(rosterRefreshTimerRef.current);
      rosterRefreshTimerRef.current = setTimeout(() => {
        loadRoster(examIdToLoad, { silent: true });
      }, 400);
    },
    [loadRoster]
  );

  useEffect(() => {
    loadExamsList();
  }, [loadExamsList]);

  useEffect(() => {
    if (!selectedExamId) return undefined;
    livePublishersRef.current = new Map();
    setInspectedStudentId(null);
    setFullscreenStudentId(null);
    setStreamsByStudent({});
    setPage(1);
    loadRoster(selectedExamId);

    const manager = createFacultyStreamManager({
      examId: selectedExamId,
      onConnectionChange: (info) => {
        setConnectionInfo(info);
      },
      onPublishersSnapshot: (publishers) => {
        livePublishersRef.current = new Map(
          (Array.isArray(publishers) ? publishers : []).map((p) => [String(p.studentId), p])
        );
        if (!Array.isArray(publishers) || publishers.length === 0) return;
        const pubMap = livePublishersRef.current;
        setStudents((prev) =>
          prev.map((s) => {
            const pub = pubMap.get(String(s.studentId));
            return pub ? mergePublisherIntoStudent(s, pub) : s;
          })
        );
      },
      onPublisherReady: (pub) => {
        const key = String(pub.studentId);
        livePublishersRef.current.set(key, pub);
        let matched = false;
        setStudents((prev) =>
          prev.map((s) => {
            if (String(s.studentId) !== key) return s;
            matched = true;
            return mergePublisherIntoStudent(s, pub);
          })
        );
        if (!matched) {
          scheduleRosterRefresh(selectedExamId);
        }
      },
      onPublisherStopped: ({ studentId }) => {
        const key = String(studentId || '');
        if (!key) return;
        livePublishersRef.current.delete(key);
        setStreamsByStudent((prev) => {
          if (!prev[key]) return prev;
          const next = { ...prev };
          delete next[key];
          return next;
        });
        setStudents((prev) =>
          prev.map((s) => {
            if (String(s.studentId) !== key) return s;
            const nextStatus =
              s.connectionStatus === 'SUBMITTED' || s.connectionStatus === 'TERMINATED'
                ? s.connectionStatus
                : 'CAMERA_ISSUE';
            return {
              ...s,
              streamPublished: false,
              cameraActive: false,
              connectionState: nextStatus,
              connectionStatus: nextStatus
            };
          })
        );
        scheduleRosterRefresh(selectedExamId);
      },
      onPublisherStatusUpdated: (payload) => {
        const key = String(payload.studentId || '');
        if (!key) return;
        const existingPub = livePublishersRef.current.get(key);
        if (existingPub) {
          livePublishersRef.current.set(key, { ...existingPub, ...payload });
        }
        setStudents((prev) =>
          prev.map((s) => {
            if (String(s.studentId) !== key) return s;
            const camOk = Boolean(payload.cameraActive);
            const nextStatus =
              s.connectionStatus === 'SUBMITTED' || s.connectionStatus === 'TERMINATED'
                ? s.connectionStatus
                : camOk
                  ? 'LIVE'
                  : 'CAMERA_ISSUE';
            return {
              ...s,
              cameraActive: camOk,
              connectionState: nextStatus,
              connectionStatus: nextStatus,
              liveIndicators: {
                ...(s.liveIndicators || {}),
                ...(payload.microphoneStatus ? { microphoneStatus: payload.microphoneStatus } : {}),
                ...(payload.audioStatus ? { audioStatus: payload.audioStatus } : {})
              },
              streamState: {
                ...(s.streamState || {}),
                connectionQuality: payload.connectionQuality || s.streamState?.connectionQuality,
                currentTaskIndex: payload.currentTaskIndex ?? s.streamState?.currentTaskIndex,
                currentTaskLabel: payload.currentTaskLabel ?? s.streamState?.currentTaskLabel
              }
            };
          })
        );
      },
      onStreamReady: (studentId, mediaStream) => {
        setStreamsByStudent((prev) => ({
          ...prev,
          [String(studentId)]: mediaStream
        }));
      },
      onStreamRemoved: (studentId) => {
        setStreamsByStudent((prev) => {
          const key = String(studentId);
          if (!prev[key]) return prev;
          const next = { ...prev };
          delete next[key];
          return next;
        });
      },
      onProctoringEvent: (eventName, payload) => {
        const key = String(payload.studentId || '');
        if (eventName === 'proctoring:event' && key) {
          setStudents((prev) =>
            prev.map((s) => {
              if (String(s.studentId) !== key) return s;
              const nextCounters = payload.counters || s.counters;
              const hasTech =
                Boolean(s.hasTechnicalIssue) || payload.category === 'TECHNICAL_WARNING';
              return {
                ...s,
                sessionId: s.sessionId || payload.sessionId || null,
                riskScore: payload.riskScore ?? s.riskScore,
                riskLevel: payload.riskLevel || s.riskLevel,
                requiresHumanReview: payload.requiresHumanReview ?? s.requiresHumanReview,
                counters: nextCounters,
                integrityEventCount:
                  (nextCounters?.behavioralWarnings || 0) +
                  (nextCounters?.securityViolations || 0),
                hasTechnicalIssue: hasTech,
                liveIndicators: payload.liveIndicators || s.liveIndicators,
                lastEvent: {
                  eventType: payload.eventType,
                  category: payload.category,
                  severity: payload.severity,
                  explanation: payload.explanation,
                  occurredAt: payload.occurredAt
                }
              };
            })
          );
        } else if (eventName === 'proctoring:heartbeat' && key) {
          setStudents((prev) =>
            prev.map((s) =>
              String(s.studentId) === key
                ? {
                    ...s,
                    cameraActive: payload.cameraActive ?? s.cameraActive,
                    liveIndicators: payload.liveIndicators || s.liveIndicators,
                    lastHeartbeatAt: payload.lastHeartbeatAt || s.lastHeartbeatAt
                  }
                : s
            )
          );
        } else if (eventName === 'proctoring:event-reviewed' && key) {
          setStudents((prev) =>
            prev.map((s) =>
              String(s.studentId) === key
                ? {
                    ...s,
                    riskScore: payload.riskScore ?? s.riskScore,
                    riskLevel: payload.riskLevel || s.riskLevel,
                    counters: payload.counters || s.counters,
                    requiresHumanReview: payload.requiresHumanReview ?? s.requiresHumanReview
                  }
                : s
            )
          );
        } else if (eventName === 'proctoring:session-ended' || eventName === 'proctoring:session-terminated') {
          if (key) {
            const endedStatus =
              eventName === 'proctoring:session-terminated' ||
              payload.sessionStatus === 'TERMINATED' ||
              payload.attemptStatus === 'TERMINATED'
                ? 'TERMINATED'
                : 'SUBMITTED';
            setStreamsByStudent((prev) => {
              if (!prev[key]) return prev;
              const next = { ...prev };
              delete next[key];
              return next;
            });
            setStudents((prev) =>
              prev.map((s) =>
                String(s.studentId) === key
                  ? {
                      ...s,
                      streamPublished: false,
                      cameraActive: false,
                      connectionState: endedStatus,
                      connectionStatus: endedStatus,
                      sessionStatus: endedStatus === 'TERMINATED' ? 'TERMINATED' : 'ENDED'
                    }
                  : s
              )
            );
          }
          scheduleRosterRefresh(selectedExamId);
        } else if (
          eventName === 'proctoring:session-started' ||
          eventName === 'proctoring:exam-ended' ||
          eventName === 'proctoring:exam-status-changed'
        ) {
          scheduleRosterRefresh(selectedExamId);
        }
      }
    });

    streamManagerRef.current = manager;
    manager.connect();

    return () => {
      if (rosterRefreshTimerRef.current) clearTimeout(rosterRefreshTimerRef.current);
      manager.destroy();
      if (streamManagerRef.current === manager) {
        streamManagerRef.current = null;
      }
    };
  }, [selectedExamId, loadRoster, scheduleRosterRefresh, mergePublisherIntoStudent]);

  // Examination countdown tick
  useEffect(() => {
    if (countdownSec <= 0) return undefined;
    const timer = setInterval(() => {
      setCountdownSec((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [countdownSec]);

  // Derived live summary metrics so stats update instantaneously as streams/events arrive
  const liveStats = useMemo(() => {
    const totalEnrolled = students.length;
    const activeCount = students.filter((s) =>
      ['LIVE', 'CONNECTED_NO_VIDEO', 'CAMERA_ISSUE'].includes(s.connectionStatus)
    ).length;
    const liveVideoCount = students.filter(
      (s) => s.connectionStatus === 'LIVE' || Boolean(streamsByStudent[s.studentId])
    ).length;
    const notConnectedCount = students.filter((s) => s.connectionStatus === 'NOT_CONNECTED').length;
    const technicalIssueCount = students.filter((s) => s.hasTechnicalIssue).length;
    const reviewRequiredCount = students.filter(
      (s) => s.requiresHumanReview || ['HIGH', 'CRITICAL'].includes(s.riskLevel)
    ).length;
    return {
      totalEnrolled,
      activeCount,
      liveVideoCount,
      notConnectedCount,
      technicalIssueCount,
      reviewRequiredCount
    };
  }, [students, streamsByStudent]);

  const filteredStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    let list = students.filter((s) => {
      if (q) {
        const hay = `${s.name || ''} ${s.rollNumber || ''} ${s.email || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (eventTypeFilter) {
        const lastType = s.lastEvent?.eventType || s.liveIndicators?.lastEventType || '';
        if (lastType !== eventTypeFilter) return false;
      }
      switch (activeFilter) {
        case 'LIVE':
          return ['LIVE', 'CONNECTED_NO_VIDEO', 'CAMERA_ISSUE'].includes(s.connectionStatus);
        case 'REVIEW':
          return s.requiresHumanReview || ['HIGH', 'CRITICAL'].includes(s.riskLevel);
        case 'HIGH_RISK':
          return ['HIGH', 'CRITICAL'].includes(s.riskLevel);
        case 'TECHNICAL':
          return Boolean(s.hasTechnicalIssue) || s.connectionStatus === 'CAMERA_ISSUE';
        case 'MULTI_PERSON':
          return (
            Boolean(s.liveIndicators?.multiplePersonActive) ||
            Number(s.liveIndicators?.faceCount || 0) > 1
          );
        case 'NOT_CONNECTED':
          return s.connectionStatus === 'NOT_CONNECTED';
        case 'ENDED':
          return ['SUBMITTED', 'TERMINATED'].includes(s.connectionStatus);
        default:
          return true;
      }
    });

    const statusOrder = {
      LIVE: 0,
      CAMERA_ISSUE: 1,
      CONNECTED_NO_VIDEO: 2,
      SUBMITTED: 3,
      TERMINATED: 4,
      NOT_CONNECTED: 5
    };

    list = [...list].sort((a, b) => {
      if (sortBy === 'alerts_desc') {
        return (b.counters?.totalAlerts || 0) - (a.counters?.totalAlerts || 0) || (b.riskScore || 0) - (a.riskScore || 0);
      }
      if (sortBy === 'active_first') {
        const sa = statusOrder[a.connectionStatus] ?? 9;
        const sb = statusOrder[b.connectionStatus] ?? 9;
        if (sa !== sb) return sa - sb;
        return (b.riskScore || 0) - (a.riskScore || 0);
      }
      if (sortBy === 'name_asc') {
        return String(a.name || '').localeCompare(String(b.name || ''));
      }
      if (sortBy === 'recent') {
        return (
          new Date(b.lastEvent?.occurredAt || b.lastHeartbeatAt || 0).getTime() -
          new Date(a.lastEvent?.occurredAt || a.lastHeartbeatAt || 0).getTime()
        );
      }
      // risk_desc default (with live students prioritized when risk scores tie)
      if ((b.riskScore || 0) !== (a.riskScore || 0)) {
        return (b.riskScore || 0) - (a.riskScore || 0);
      }
      const sa = statusOrder[a.connectionStatus] ?? 9;
      const sb = statusOrder[b.connectionStatus] ?? 9;
      if (sa !== sb) return sa - sb;
      return String(a.name || '').localeCompare(String(b.name || ''));
    });

    return list;
  }, [students, searchQuery, activeFilter, eventTypeFilter, sortBy]);

  const maxPerPage = Math.min(
    pageSize,
    rosterData?.transport?.maxConcurrentSubscriptions || 20
  );
  const totalPages = Math.max(1, Math.ceil(filteredStudents.length / maxPerPage));
  const safePage = Math.min(page, totalPages);

  const visibleStudents = useMemo(() => {
    const start = (safePage - 1) * maxPerPage;
    return filteredStudents.slice(start, start + maxPerPage);
  }, [filteredStudents, safePage, maxPerPage]);

  // Pagination-aware & detail-aware WebRTC subscription reconciliation
  // Keeps all currently visible grid students intact while upgrading inspected/fullscreen student to HIGH quality
  useEffect(() => {
    const manager = streamManagerRef.current;
    if (!manager) return;
    const visibleIds = visibleStudents.map((s) => s.studentId);
    const highQualityId = inspectedStudentId || fullscreenStudentId || null;
    manager.syncVisibleStudents(visibleIds, highQualityId);
  }, [visibleStudents, inspectedStudentId, fullscreenStudentId]);

  const inspectedStudent = useMemo(
    () => students.find((s) => String(s.studentId) === String(inspectedStudentId)) || null,
    [students, inspectedStudentId]
  );

  const fullscreenStudent = useMemo(
    () => students.find((s) => String(s.studentId) === String(fullscreenStudentId)) || null,
    [students, fullscreenStudentId]
  );

  function handleSelectExam(newExamId) {
    setSelectedExamId(newExamId);
    if (newExamId) {
      navigate(`/faculty/monitoring/${newExamId}`, { replace: true });
    }
  }

  async function handleSubmitQuickWarn(e) {
    e.preventDefault();
    if (!warnTarget?.sessionId || quickWarnText.trim().length < 3) return;
    setSendingQuickWarn(true);
    try {
      await api.post(`/proctoring/sessions/${warnTarget.sessionId}/warn`, {
        message: quickWarnText.trim()
      });
      showToast(`Live warning sent to ${warnTarget.name}.`, 'success');
      setWarnTarget(null);
      setQuickWarnText('');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setSendingQuickWarn(false);
    }
  }

  const examInfo = rosterData?.exam || null;
  const transportInfo = rosterData?.transport || null;

  return (
    <ProctoringLayout
      title="Live Proctoring Monitor"
      subtitle="Real-time multi-student WebRTC camera monitoring synchronized with AI proctoring telemetry"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <span
            data-testid="live-connection-badge"
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold tracking-wide ${
              connectionInfo.state === 'CONNECTED'
                ? 'border-[#99F6E4] bg-[#F0FDFA] text-[#0F766E]'
                : connectionInfo.state === 'ERROR'
                  ? 'border-[#FECACA] bg-[#FEF2F2] text-[#DC2626]'
                  : 'border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]'
            }`}
          >
            {connectionInfo.state === 'CONNECTED' ? (
              <Wifi className="h-3.5 w-3.5" />
            ) : (
              <WifiOff className="h-3.5 w-3.5" />
            )}
            {connectionInfo.state === 'CONNECTED'
              ? 'LIVE CONNECTED'
              : connectionInfo.state === 'RECONNECTING'
                ? 'RECONNECTING'
                : connectionInfo.state === 'CONNECTING'
                  ? 'CONNECTING'
                  : 'STANDBY'}
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              loadExamsList();
              if (selectedExamId) loadRoster(selectedExamId);
            }}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingRoster ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>
      }
    >
      {/* Examination Header & Selector */}
      <div className="mb-5 rounded-2xl border border-[var(--nexus-border)] bg-white p-5 text-[var(--nexus-text)] shadow-[var(--nexus-shadow-xs)]">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--nexus-border)] pb-4">
          <div className="min-w-[260px] flex-1">
            <label
              htmlFor="exam-monitor-select"
              className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-[var(--nexus-text-secondary)]"
            >
              Assigned Examination
            </label>
            <select
              id="exam-monitor-select"
              aria-label="Select examination to monitor"
              value={selectedExamId}
              onChange={(e) => handleSelectExam(e.target.value)}
              className="w-full max-w-xl rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-bg)] px-3.5 py-2.5 text-sm font-semibold text-[var(--nexus-text)] focus:border-[var(--nexus-primary)] focus:bg-white focus:outline-none"
            >
              {exams.length === 0 ? (
                <option value="">No assigned examinations found</option>
              ) : (
                exams.map((ex) => (
                  <option key={ex._id} value={ex._id}>
                    {ex.title} {ex.subject?.code ? `(${ex.subject.code})` : ''} — {ex.status} ·{' '}
                    {ex.activeCount || 0} active
                  </option>
                ))
              )}
            </select>
            {examInfo && (
              <p className="mt-2 text-xs text-[var(--nexus-text-secondary)]">
                Subject:{' '}
                <strong className="text-[var(--nexus-text)]">
                  {examInfo.subject ? `${examInfo.subject.code} · ${examInfo.subject.name}` : 'N/A'}
                </strong>{' '}
                · Exam ID: <code className="font-mono text-[var(--nexus-primary)]">{examInfo._id}</code>
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {transportInfo && (
              <div className="rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-bg)] px-3.5 py-2 text-right">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--nexus-text-secondary)]">
                  Video Transport
                </p>
                <p className="mt-0.5 flex items-center justify-end gap-1.5 text-xs font-bold text-[#0F766E]">
                  <Radio className="h-3.5 w-3.5 text-[#0D9488]" />
                  {transportInfo.transportMode === 'LIVEKIT_SFU' ? 'LiveKit SFU' : 'WebRTC Live'}
                </p>
              </div>
            )}

            <div className="rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-bg)] px-4 py-2 text-right">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--nexus-text-secondary)]">
                Exam Countdown
              </p>
              <p className="mt-0.5 flex items-center justify-end gap-1.5 font-mono text-sm font-bold text-[var(--nexus-text)] tabular-nums">
                <Clock className="h-4 w-4 text-[var(--nexus-primary)]" />
                {formatCountdown(countdownSec)}
              </p>
            </div>
          </div>
        </div>

        {/* Live KPI Strip */}
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-bg)] px-3.5 py-3">
            <p className="text-[11px] font-semibold text-[var(--nexus-text-secondary)]">Total Enrolled</p>
            <p className="mt-1 font-mono text-xl font-bold text-[var(--nexus-text)] tabular-nums">
              {liveStats.totalEnrolled}
            </p>
          </div>
          <div className="rounded-xl border border-[#99F6E4] bg-[#F0FDFA] px-3.5 py-3">
            <p className="text-[11px] font-semibold text-[#0F766E]">Active Students</p>
            <p className="mt-1 font-mono text-xl font-bold text-[#0D9488] tabular-nums">
              {liveStats.activeCount}
            </p>
          </div>
          <div className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-3">
            <p className="text-[11px] font-semibold text-[#1D4ED8]">Live Camera Feeds</p>
            <p className="mt-1 font-mono text-xl font-bold text-[#2563EB] tabular-nums">
              {liveStats.liveVideoCount}
            </p>
          </div>
          <div className="rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-bg)] px-3.5 py-3">
            <p className="text-[11px] font-semibold text-[var(--nexus-text-secondary)]">Not Connected</p>
            <p className="mt-1 font-mono text-xl font-bold text-[var(--nexus-text)] tabular-nums">
              {liveStats.notConnectedCount}
            </p>
          </div>
          <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-3">
            <p className="text-[11px] font-semibold text-[#B45309]">Technical Issues</p>
            <p className="mt-1 font-mono text-xl font-bold text-[#D97706] tabular-nums">
              {liveStats.technicalIssueCount}
            </p>
          </div>
          <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-3">
            <p className="text-[11px] font-semibold text-[#B91C1C]">Requiring Review</p>
            <p className="mt-1 font-mono text-xl font-bold text-[#DC2626] tabular-nums">
              {liveStats.reviewRequiredCount}
            </p>
          </div>
        </div>
      </div>

      {/* Individual Student Detail Monitoring View OR Multi-Student Video Grid */}
      {inspectedStudent ? (
        <StudentDetailMonitorView
          student={inspectedStudent}
          mediaStream={streamsByStudent[inspectedStudent.studentId] || null}
          onBack={() => setInspectedStudentId(null)}
          onFullscreen={(stu) => setFullscreenStudentId(stu.studentId)}
          onSessionUpdated={() => selectedExamId && loadRoster(selectedExamId, { silent: true })}
        />
      ) : (
        <div className="space-y-4">
          {/* Search, Filters, Sort, and Grid Layout Toolbar */}
          <div className="rounded-2xl border border-[var(--nexus-border)] bg-white p-4 shadow-[var(--nexus-shadow-xs)] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="relative min-w-[230px] flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--nexus-text-muted)]" />
                <input
                  type="text"
                  aria-label="Search students in exam grid"
                  placeholder="Search student name, USN/roll number, or email..."
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setPage(1);
                  }}
                  className="w-full rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-bg)] py-2 pl-9 pr-3 text-sm text-[var(--nexus-text)] placeholder:text-[var(--nexus-text-muted)] focus:border-[var(--nexus-primary)] focus:bg-white focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Filter by event type"
                  value={eventTypeFilter}
                  onChange={(e) => {
                    setEventTypeFilter(e.target.value);
                    setPage(1);
                  }}
                  className="rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-bg)] px-3 py-2 text-xs font-medium text-[var(--nexus-text)] focus:border-[var(--nexus-primary)] focus:bg-white focus:outline-none"
                >
                  <option value="">All Alert Types</option>
                  <option value="MULTIPLE_FACES_DETECTED">Multiple Faces Detected</option>
                  <option value="MULTIPLE_PERSONS_CONFIRMED">Multiple Persons Confirmed</option>
                  <option value="COPY_ATTEMPT">Copy Attempt</option>
                  <option value="TAB_SWITCH">Tab Switch</option>
                  <option value="FULLSCREEN_EXIT">Fullscreen Exit</option>
                  <option value="HEAD_ROTATION">Head Rotation</option>
                  <option value="PROLONGED_LOOKING_AWAY">Prolonged Looking Away</option>
                  <option value="OBJECT_DETECTED">Object Detected</option>
                  <option value="CAMERA_OBSTRUCTED">Camera Obstructed</option>
                  <option value="FACE_ABSENT">Face Absent</option>
                </select>

                <select
                  aria-label="Sort students"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value)}
                  className="rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-bg)] px-3 py-2 text-xs font-medium text-[var(--nexus-text)] focus:border-[var(--nexus-primary)] focus:bg-white focus:outline-none"
                >
                  <option value="risk_desc">Sort: Highest Risk</option>
                  <option value="alerts_desc">Sort: Most Alerts</option>
                  <option value="active_first">Sort: Live Active First</option>
                  <option value="recent">Sort: Most Recent Alert</option>
                  <option value="name_asc">Sort: Student Name (A–Z)</option>
                </select>

                {/* Responsive Grid Column Switcher (2 / 3 / 4 / 5) */}
                <div
                  role="group"
                  aria-label="Video grid columns"
                  className="inline-flex items-center gap-1 rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-bg)] p-1 text-xs"
                >
                  <Grid className="ml-1.5 h-3.5 w-3.5 text-[var(--nexus-text-muted)]" />
                  {[2, 3, 4, 5].map((col) => (
                    <button
                      key={col}
                      type="button"
                      onClick={() => setColumns(col)}
                      className={`rounded-lg px-2.5 py-1 font-semibold transition cursor-pointer ${
                        columns === col
                          ? 'bg-[var(--nexus-primary)] text-white shadow-xs'
                          : 'text-[var(--nexus-text-secondary)] hover:text-[var(--nexus-text)]'
                      }`}
                    >
                      {col} cols
                    </button>
                  ))}
                </div>

                <select
                  aria-label="Students per page"
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    setPage(1);
                  }}
                  className="rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-bg)] px-3 py-2 text-xs font-medium text-[var(--nexus-text)] focus:border-[var(--nexus-primary)] focus:bg-white focus:outline-none"
                >
                  {[8, 12, 16, 20].map((sz) => (
                    <option key={sz} value={sz}>
                      {sz} / page
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Filter Tabs */}
            <div className="flex flex-wrap items-center gap-1.5">
              {FILTER_OPTIONS.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => {
                    setActiveFilter(f.key);
                    setPage(1);
                  }}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                    activeFilter === f.key
                      ? 'border-[var(--nexus-primary)] bg-[var(--nexus-primary)] text-white shadow-xs'
                      : 'border-[var(--nexus-border)] bg-[var(--nexus-bg)] text-[var(--nexus-text-secondary)] hover:border-[#CBD5E1] hover:text-[var(--nexus-text)]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {/* Multi-Student Live Video Grid */}
          {!selectedExamId ? (
            <Card>
              <EmptyState
                icon={Video}
                title="No examination selected"
                description="Create or assign an examination to monitor all enrolled students live."
              />
            </Card>
          ) : loadingRoster && students.length === 0 ? (
            <Card>
              <div className="py-12 text-center text-sm text-[var(--nexus-text-secondary)]">
                Loading live examination roster...
              </div>
            </Card>
          ) : visibleStudents.length === 0 ? (
            <Card>
              <EmptyState
                icon={Users}
                title="No students match the current filter"
                description="Clear filters or wait for enrolled students to connect to the examination."
              />
            </Card>
          ) : (
            <>
              <div
                data-testid="live-video-grid"
                className={`grid gap-4 ${COLUMN_CLASSES[columns] || COLUMN_CLASSES[3]}`}
              >
                {visibleStudents.map((stu) => (
                  <StudentVideoCard
                    key={stu.studentId}
                    student={stu}
                    mediaStream={streamsByStudent[stu.studentId] || null}
                    onInspect={(target) => setInspectedStudentId(target.studentId)}
                    onWarn={(target) => {
                      setWarnTarget(target);
                      setQuickWarnText('');
                    }}
                    onFullscreen={(target) => setFullscreenStudentId(target.studentId)}
                  />
                ))}
              </div>

              {/* Pagination Footer */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--nexus-border)] bg-white px-4 py-3 text-xs text-[var(--nexus-text-secondary)] shadow-[var(--nexus-shadow-xs)]">
                <span className="tabular-nums">
                  Showing{' '}
                  <strong className="text-[var(--nexus-text)]">
                    {(safePage - 1) * maxPerPage + 1}–
                    {Math.min(safePage * maxPerPage, filteredStudents.length)}
                  </strong>{' '}
                  of <strong className="text-[var(--nexus-text)]">{filteredStudents.length}</strong> students · Active WebRTC
                  streams subscribed only for visible cards (cap{' '}
                  {rosterData?.transport?.maxConcurrentSubscriptions || 20})
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--nexus-border)] bg-[var(--nexus-bg)] px-2.5 py-1.5 font-semibold text-[var(--nexus-text)] hover:bg-[var(--nexus-sidebar-bg)] disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    Prev
                  </button>
                  <span className="font-mono font-semibold text-[var(--nexus-text)] tabular-nums">
                    Page {safePage} / {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--nexus-border)] bg-[var(--nexus-bg)] px-2.5 py-1.5 font-semibold text-[var(--nexus-text)] hover:bg-[var(--nexus-sidebar-bg)] disabled:opacity-40 cursor-pointer"
                  >
                    Next
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* Quick Live Warning Modal from Grid Card */}
      {warnTarget && (
        <div
          role="dialog"
          aria-label={`Send live warning to ${warnTarget.name}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#172033]/55 backdrop-blur-xs p-4"
        >
          <form
            onSubmit={handleSubmitQuickWarn}
            className="w-full max-w-md rounded-2xl border border-[var(--nexus-border)] bg-white p-5 text-[var(--nexus-text)] shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-sm font-bold text-[#B45309]">
                <Bell className="h-4 w-4 text-[#F59E0B]" />
                Send Live Warning to {warnTarget.name}
              </h3>
              <button
                type="button"
                onClick={() => setWarnTarget(null)}
                className="rounded-lg p-1 text-[var(--nexus-text-muted)] hover:bg-[var(--nexus-sidebar-bg)] hover:text-[var(--nexus-text)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1.5 text-xs text-[var(--nexus-text-secondary)]">
              Warning is delivered immediately to the student&apos;s exam screen and recorded in the
              audit log.
            </p>
            <textarea
              rows={3}
              required
              minLength={3}
              value={quickWarnText}
              onChange={(e) => setQuickWarnText(e.target.value)}
              placeholder="Enter warning message for candidate..."
              className="mt-3 w-full rounded-xl border border-[var(--nexus-border)] bg-[var(--nexus-bg)] p-3 text-xs text-[var(--nexus-text)] placeholder:text-[var(--nexus-text-muted)] focus:border-[#F59E0B] focus:bg-white focus:outline-none"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setWarnTarget(null)}
                className="rounded-xl border border-[var(--nexus-border)] bg-white px-3.5 py-2 text-xs font-semibold text-[var(--nexus-text-secondary)] hover:bg-[var(--nexus-bg)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={sendingQuickWarn || quickWarnText.trim().length < 3}
                className="rounded-xl bg-[#F59E0B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#D97706] disabled:opacity-50 cursor-pointer"
              >
                {sendingQuickWarn ? 'Sending...' : 'Send Warning'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Fullscreen Live Video Modal */}
      {fullscreenStudent && (
        <FullscreenVideoModal
          student={fullscreenStudent}
          mediaStream={streamsByStudent[fullscreenStudent.studentId] || null}
          onClose={() => setFullscreenStudentId(null)}
        />
      )}
    </ProctoringLayout>
  );
}

export function ProctoringReviewsPage() {
  const { showToast } = useToast();
  const [reviews, setReviews] = useState([]);
  const [notesById, setNotesById] = useState({});

  const loadReviews = useCallback(async () => {
    try {
      const res = await api.get('/proctoring/reviews');
      setReviews(res.data.reviews || []);
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  }, [showToast]);

  useEffect(() => {
    loadReviews();
  }, [loadReviews]);

  const submitDecision = async (sessionId, decision) => {
    const notes = notesById[sessionId] || `Reviewed and marked ${decision} by invigilator.`;
    try {
      await api.post(`/proctoring/sessions/${sessionId}/review`, { decision, notes });
      showToast(`Review recorded: ${decision}.`, 'success');
      loadReviews();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  return (
    <ProctoringLayout
      title="Proctoring Integrity Reviews"
      subtitle="Human-in-the-loop governance: every flagged session requires an explicit Faculty or Admin decision"
    >
      {reviews.length === 0 ? (
        <Card>
          <EmptyState
            icon={ShieldAlert}
            title="No flagged sessions pending review"
            description="When a proctoring session crosses advisory thresholds, it enters this review queue."
          />
        </Card>
      ) : (
        <div className="space-y-4">
          {reviews.map((rev) => {
            const sid = rev.sessionId?._id || rev.sessionId;
            return (
              <Card key={rev._id} className="space-y-3.5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <ShieldAlert className="w-4 h-4 text-[#F59E0B] shrink-0" />
                      <h3 className="text-base font-bold text-[var(--nexus-text)] tracking-tight">
                        {rev.studentId?.name} — {rev.examId?.title}
                      </h3>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 mt-2">
                      <RiskBadge
                        score={rev.sessionId?.riskScore ?? 0}
                        level={rev.sessionId?.riskLevel || 'LOW'}
                      />
                      {rev.sessionId?.dismissedEventsCount > 0 && (
                        <span className="text-xs text-[var(--nexus-text-secondary)] font-mono tabular-nums">
                          · {rev.sessionId.dismissedEventsCount} dismissed false positive(s)
                        </span>
                      )}
                    </div>
                  </div>
                  <StatusIndicator
                    label={rev.decision}
                    tone={
                      rev.decision === 'CLEARED'
                        ? 'success'
                        : rev.decision === 'CONFIRMED_MALPRACTICE'
                          ? 'danger'
                          : 'warning'
                    }
                  />
                </div>
                <textarea
                  rows={2}
                  placeholder="Enter reviewer justification and observations..."
                  value={notesById[sid] ?? rev.notes ?? ''}
                  onChange={(e) => setNotesById((prev) => ({ ...prev, [sid]: e.target.value }))}
                  className="w-full px-3.5 py-2.5 text-sm bg-[var(--nexus-bg)] text-[var(--nexus-text)] placeholder:text-[var(--nexus-text-muted)] border border-[var(--nexus-border)] rounded-xl focus:outline-none focus:bg-white focus:border-[var(--nexus-primary)]"
                />
                <div className="flex flex-wrap gap-2">
                  {['CLEARED', 'WARNING_ISSUED', 'CONFIRMED_MALPRACTICE', 'REEXAM_RECOMMENDED'].map(
                    (dec) => (
                      <Button
                        key={dec}
                        variant={
                          dec === 'CONFIRMED_MALPRACTICE'
                            ? 'danger'
                            : dec === 'CLEARED'
                              ? 'teal'
                              : 'outline'
                        }
                        size="xs"
                        onClick={() => submitDecision(sid, dec)}
                      >
                        {dec.replace(/_/g, ' ')}
                      </Button>
                    )
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </ProctoringLayout>
  );
}
