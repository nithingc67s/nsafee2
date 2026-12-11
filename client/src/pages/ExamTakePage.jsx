import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import Editor from '@monaco-editor/react';
import '../utils/monacoSetup.js';
import {
  Camera,
  AlertTriangle,
  CheckCircle2,
  Wifi,
  WifiOff,
  Save,
  Flag,
  Maximize2,
  Play,
  Send,
  Lock,
  Terminal,
  ChevronLeft,
  ChevronRight,
  Clock,
  Cpu,
  Mic,
  MicOff
} from 'lucide-react';
import { api, getAccessToken, getErrorMessage } from '../services/api.js';
import {
  analyzeVisionFrame,
  analyzeWithDlibYoloWorker,
  checkVisionEngineStatus,
  createPipelineRuntimeState,
  initializeVisionPipeline
} from '../services/proctoring/visionPipeline.js';
import { createTemporalEngine } from '../services/proctoring/temporalEngine.js';
import {
  AUDIO_STATUSES,
  createAudioAnalyzer,
  formatAudioStatusLabel
} from '../services/proctoring/audioAnalyzer.js';
import { attachBrowserIntegrityListeners } from '../services/proctoring/browserIntegrityMonitor.js';
import { createStudentStreamPublisher } from '../services/proctoring/webrtcPublisher.js';
import { ExamLayout } from '../components/layouts/RoleLayouts.jsx';
import { ConfirmModal } from '../components/ConfirmModal.jsx';
import { ViolationModal } from '../components/exam/ViolationModal.jsx';
import { FloatingProctorPanel } from '../components/exam/FloatingProctorPanel.jsx';
import { EventHistoryModal } from '../components/exam/EventHistoryModal.jsx';
import { Button } from '../components/ui/index.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';

const LANGUAGE_META = {
  javascript: { monaco: 'javascript', fileLabel: 'JAVASCRIPT.JS' },
  python: { monaco: 'python', fileLabel: 'PYTHON.PY' },
  c: { monaco: 'c', fileLabel: 'SOLUTION.C' },
  cpp: { monaco: 'cpp', fileLabel: 'SOLUTION.CPP' },
  java: { monaco: 'java', fileLabel: 'MAIN.JAVA' }
};

export function ExamTakePage() {
  const { id: examId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { showToast } = useToast();

  const [exam, setExam] = useState(null);
  const [attempt, setAttempt] = useState(null);
  const [phase, setPhase] = useState('readiness'); // readiness | live | submitted
  const [consentChecked, setConsentChecked] = useState(false);
  const [cameraGranted, setCameraGranted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [networkOnline, setNetworkOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answersMap, setAnswersMap] = useState({});
  const [markedForReview, setMarkedForReview] = useState([]);
  const [saveStatus, setSaveStatus] = useState('AUTO-SAVE ACTIVE');
  const [proctorBanner, setProctorBanner] = useState('');
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Dynamic AI Proctoring Classification, Modal & Categorized Counters
  const [counters, setCounters] = useState({
    technicalWarnings: 0,
    behavioralWarnings: 0,
    securityViolations: 0
  });
  const [eventHistory, setEventHistory] = useState([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [activeAlertModal, setActiveAlertModal] = useState(null);
  const [panelWarning, setPanelWarning] = useState('');
  const [panelGuidance, setPanelGuidance] = useState('');
  const [liveIndicators, setLiveIndicators] = useState(null);
  const [lastAnalyzedAt, setLastAnalyzedAt] = useState(null);
  const [audioGranted, setAudioGranted] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [audioStatus, setAudioStatus] = useState('DISABLED');
  const [microphoneStatus, setMicrophoneStatus] = useState(
    AUDIO_STATUSES.MICROPHONE_PERMISSION_REQUIRED
  );
  const [audioError, setAudioError] = useState('');
  const [cameraError, setCameraError] = useState('');
  const [monitoringStatus, setMonitoringStatus] = useState('MONITORING ACTIVE');
  const [liveFeedStatus, setLiveFeedStatus] = useState('IDLE');

  // Unified Exam Coding Engine & Compiler Terminal state
  const [availableRuntimes, setAvailableRuntimes] = useState([]);
  const [runtimeLabels, setRuntimeLabels] = useState({});
  const [judgeStatus, setJudgeStatus] = useState({ healthy: true, error: '' });
  const [codeByProblem, setCodeByProblem] = useState({});
  const [codingRunResult, setCodingRunResult] = useState({});
  const [codingSubmissions, setCodingSubmissions] = useState([]);
  const [codingBusy, setCodingBusy] = useState(false);
  const [showCustomInput, setShowCustomInput] = useState(false);

  const videoRef = useRef(null);
  const readinessVideoRef = useRef(null);
  const streamRef = useRef(null);
  const wsRef = useRef(null);
  const publisherRef = useRef(null);
  const sessionIdRef = useRef('');
  const lastEventTimeRef = useRef({});
  const lastModalTimeRef = useRef({});
  const answersMapRef = useRef({});
  const markedRef = useRef([]);
  const codeByProblemRef = useRef({});
  const pipelineStateRef = useRef(null);
  const temporalEngineRef = useRef(null);
  const audioAnalyzerRef = useRef(null);
  const latestAudioRef = useRef(null);
  const latestBiometricsRef = useRef(null);
  const workerHealthyRef = useRef(false);
  const liveIndicatorsRef = useRef(null);
  const microphoneStatusRef = useRef(AUDIO_STATUSES.MICROPHONE_PERMISSION_REQUIRED);

  const offlineStorageKey = `nsafee:exam-backup:${examId}`;
  const proctoringEnabled = exam?.proctoringConfig?.enabled !== false;
  const cameraRequired = proctoringEnabled && exam?.proctoringConfig?.requireCamera !== false;
  const audioEnabledByPolicy =
    proctoringEnabled && Boolean(exam?.proctoringConfig?.detectors?.audioMonitoring);
  const fullscreenRequired = proctoringEnabled && Boolean(exam?.proctoringConfig?.requireFullscreen);
  const sebRequired = Boolean(exam?.proctoringConfig?.requireSafeExamBrowser);
  const sebDetected =
    typeof navigator !== 'undefined' &&
    (/SEB\//i.test(navigator.userAgent) || /SafeExamBrowser/i.test(navigator.userAgent));

  // Build unified ordered task list combining Quiz Questions + Coding Tasks
  const unifiedTasks = useMemo(() => {
    if (!exam) return [];
    const quizItems = (exam.questions || [])
      .filter((qRef) => qRef?.questionId)
      .map((qRef, idx) => ({
        kind: 'QUIZ',
        id: String(qRef.questionId._id),
        order: qRef.order ?? idx + 1,
        sectionId: qRef.sectionId || 'sec-quiz',
        marks: qRef.marksOverride ?? qRef.questionId.marks ?? 1,
        question: qRef.questionId
      }));

    const codingItems = (exam.codingTasks || [])
      .filter((cRef) => cRef?.problemId)
      .map((cRef, idx) => ({
        kind: 'CODING',
        codingNumber: idx + 1,
        id: String(cRef.problemId._id),
        order: cRef.order ?? 1000 + idx,
        sectionId: cRef.sectionId || 'sec-coding',
        marks: cRef.marksOverride ?? cRef.problemId.points ?? 20,
        submissionLimit: cRef.submissionLimit || 5,
        allowedLanguages: cRef.allowedLanguages?.length ? cRef.allowedLanguages : availableRuntimes,
        problem: cRef.problemId
      }));

    return [...quizItems, ...codingItems].sort((a, b) => a.order - b.order);
  }, [exam, availableRuntimes]);

  const activeTask = unifiedTasks[currentIndex] || null;

  useEffect(() => {
    answersMapRef.current = answersMap;
    markedRef.current = markedForReview;
    codeByProblemRef.current = codeByProblem;
    if (phase === 'live') {
      try {
        localStorage.setItem(offlineStorageKey, JSON.stringify(answersMap));
      } catch {
        // Ignore storage quota errors
      }
    }
  }, [answersMap, markedForReview, codeByProblem, phase, offlineStorageKey]);

  const buildAnswersPayload = useCallback(() => {
    return Object.entries(answersMapRef.current).map(([questionId, val]) => ({
      questionId,
      selectedOptions: val.selectedOptions || [],
      textAnswer: val.textAnswer || '',
      codeAnswer: val.codeAnswer || ''
    }));
  }, []);

  const buildCodingDraftsPayload = useCallback(() => {
    return Object.entries(codeByProblemRef.current).map(([problemId, val]) => ({
      problemId,
      language: val.language || 'javascript',
      code: val.code || ''
    }));
  }, []);

  const stopCameraAndMonitors = useCallback(() => {
    if (publisherRef.current) {
      publisherRef.current.stop('Examination session ended.');
      publisherRef.current = null;
      setLiveFeedStatus('STOPPED');
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (audioAnalyzerRef.current) {
      audioAnalyzerRef.current.stop();
      audioAnalyzerRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    if (readinessVideoRef.current) {
      readinessVideoRef.current.srcObject = null;
    }
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    microphoneStatusRef.current = AUDIO_STATUSES.DISABLED;
    setCameraGranted(false);
    setAudioGranted(false);
    setAudioLevel(0);
    setAudioStatus('DISABLED');
    setMicrophoneStatus(AUDIO_STATUSES.DISABLED);
  }, []);

  const saveAnswers = useCallback(async () => {
    if (phase !== 'live') return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setSaveStatus('OFFLINE BACKUP');
      return;
    }
    setSaveStatus('SAVING...');
    try {
      const res = await api.put(`/exams/${examId}/attempt/save`, {
        answers: buildAnswersPayload(),
        markedForReview: markedRef.current,
        codingDrafts: buildCodingDraftsPayload()
      });
      setRemainingSeconds(res.data.remainingSeconds);
      try {
        localStorage.removeItem(offlineStorageKey);
      } catch {
        // Ignore
      }
      setSaveStatus(
        `AUTO-SAVE ACTIVE · ${new Date(res.data.savedAt).toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit'
        })}`
      );
    } catch (err) {
      if (err?.response?.data?.error === 'ATTEMPT_EXPIRED') {
        stopCameraAndMonitors();
        setPhase('submitted');
      } else {
        setSaveStatus('QUEUED OFFLINE');
      }
    }
  }, [
    phase,
    examId,
    buildAnswersPayload,
    buildCodingDraftsPayload,
    stopCameraAndMonitors,
    offlineStorageKey
  ]);

  const emitProctoringEvent = useCallback(
    async (
      eventType,
      {
        confidence = 1,
        durationSeconds = 0,
        occurrenceCount = 1,
        detectionSource = 'browser-monitor',
        modelName = '',
        modelVersion = '',
        evidenceRef = '',
        liveIndicators: indicatorSnapshot = null,
        metadata = {}
      } = {}
    ) => {
      if (!attempt?._id || !proctoringEnabled) return;
      const now = Date.now();
      if (now - (lastEventTimeRef.current[eventType] || 0) < 4000) return;
      lastEventTimeRef.current[eventType] = now;

      try {
        const res = await api.post('/proctoring/events', {
          attemptId: attempt._id,
          eventType,
          confidence,
          durationSeconds,
          occurrenceCount,
          detectionSource,
          modelName,
          modelVersion,
          evidenceRef,
          liveIndicators: indicatorSnapshot || liveIndicatorsRef.current || undefined,
          metadata
        });
        const data = res.data;
        if (data.counters) {
          setCounters(data.counters);
        }
        if (data.event) {
          setEventHistory((prev) => [data.event, ...prev.slice(0, 59)]);
        }

        const cls = data.classification;
        if (cls && cls.actionTaken === 'ADVISORY_WARNING' && !data.deduplicated) {
          setPanelWarning(cls.categoryLabel);
        }
        if (cls && cls.shouldShowModal && !data.deduplicated) {
          setPanelWarning(cls.categoryLabel);
          // Prevent popup spam for repeated occurrences of the exact same event
          const lastModalAt = lastModalTimeRef.current[eventType] || 0;
          if (now - lastModalAt >= 12000) {
            lastModalTimeRef.current[eventType] = now;
            const nextModal = {
              eventId: data.event?._id || null,
              eventType,
              category: cls.category,
              severity: data.event?.severity || cls.severity || 'MEDIUM',
              headerTitle: cls.headerTitle,
              categoryLabel: cls.categoryLabel,
              explanation: cls.explanation,
              statusMessage: cls.statusMessage,
              confidence: cls.confidence,
              occurredAt: data.event?.occurredAt || new Date().toISOString()
            };
            const priorityRank = {
              TECHNICAL_WARNING: 1,
              BEHAVIORAL_WARNING: 2,
              SECURITY_VIOLATION: 3
            };
            setActiveAlertModal((prev) => {
              if (!prev) return nextModal;
              const prevRank = priorityRank[prev.category] || 1;
              const nextRank = priorityRank[nextModal.category] || 1;
              return nextRank >= prevRank ? nextModal : prev;
            });
          }
        }
      } catch {
        // Non-blocking telemetry
      }
    },
    [attempt, proctoringEnabled]
  );

  const handleAcknowledgeAlert = useCallback(() => {
    const currentAlert = activeAlertModal;
    setActiveAlertModal(null);
    if (!currentAlert?.eventId) return;

    const acknowledgedAt = new Date().toISOString();
    setEventHistory((prev) =>
      prev.map((ev) =>
        String(ev._id) === String(currentAlert.eventId)
          ? { ...ev, acknowledgedByStudent: true, acknowledgedAt }
          : ev
      )
    );

    api
      .patch(`/proctoring/events/${currentAlert.eventId}/acknowledge`)
      .then((res) => {
        if (res.data?.event) {
          setEventHistory((prev) =>
            prev.map((ev) =>
              String(ev._id) === String(res.data.event._id) ? res.data.event : ev
            )
          );
        }
      })
      .catch(() => {
        // Non-blocking: acknowledgement never removes the persisted event
      });
  }, [activeAlertModal]);

  useEffect(() => {
    const onOnline = () => {
      setNetworkOnline(true);
      setMonitoringStatus('MONITORING ACTIVE');
      if (phase === 'live') saveAnswers();
    };
    const onOffline = () => {
      setNetworkOnline(false);
      setMonitoringStatus('NETWORK RECONNECTING');
      if (phase === 'live') {
        setSaveStatus('OFFLINE BACKUP');
        emitProctoringEvent('NETWORK_INTERRUPTION', {
          confidence: 0.95,
          detectionSource: 'network-monitor'
        });
      }
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [phase, saveAnswers, emitProctoringEvent]);

  useEffect(() => {
    Promise.all([
      api.get(`/exams/${examId}`),
      api.get(`/exams/${examId}/attempt`),
      api.get('/coding/runtimes').catch(() => ({ data: {} }))
    ])
      .then(([examRes, attRes, runRes]) => {
        const loadedExam = examRes.data.exam;
        setExam(loadedExam);
        const discoveredLangs = Array.isArray(runRes.data?.availableLanguages)
          ? runRes.data.availableLanguages
          : [];
        setAvailableRuntimes(discoveredLangs);
        const labelMap = {};
        Object.entries(runRes.data?.languages || {}).forEach(([k, v]) => {
          if (v?.label) labelMap[k] = v.label;
        });
        setRuntimeLabels(labelMap);
        setJudgeStatus({
          healthy: runRes.data?.healthy !== false && discoveredLangs.length > 0,
          error: runRes.data?.error || ''
        });

        const initialCode = {};
        (loadedExam?.codingTasks || []).forEach((cRef) => {
          const p = cRef.problemId;
          if (!p) return;
          const allowed = cRef.allowedLanguages?.length ? cRef.allowedLanguages : ['javascript'];
          const matchingAllowed = allowed.filter((l) => discoveredLangs.includes(l));
          const defaultLang = matchingAllowed[0] || allowed[0] || 'javascript';
          initialCode[String(p._id)] = {
            language: defaultLang,
            code: p.starterCode?.[defaultLang] || '// Write your code here...\n',
            customInput: ''
          };
        });

        if (attRes.data.attempt) {
          const existing = attRes.data.attempt;
          setAttempt(existing);
          if (attRes.data.session?._id) {
            sessionIdRef.current = String(attRes.data.session._id);
          }
          setCodingSubmissions(attRes.data.codingSubmissions || []);
          setMarkedForReview(existing.markedForReview || []);
          if (attRes.data.proctoringCounters) {
            setCounters(attRes.data.proctoringCounters);
          }
          if (Array.isArray(attRes.data.proctoringEvents)) {
            setEventHistory(attRes.data.proctoringEvents);
          }
          (existing.codingTaskScores || []).forEach((s) => {
            if (s.latestCode) {
              initialCode[String(s.problemId)] = {
                language: s.language || 'javascript',
                code: s.latestCode,
                customInput: ''
              };
            }
          });

          const restored = {};
          (existing.answers || []).forEach((a) => {
            restored[String(a.questionId)] = {
              selectedOptions: a.selectedOptions || [],
              textAnswer: a.textAnswer || '',
              codeAnswer: a.codeAnswer || ''
            };
          });
          try {
            const rawLocal = localStorage.getItem(offlineStorageKey);
            if (rawLocal && existing.status === 'IN_PROGRESS') {
              Object.assign(restored, JSON.parse(rawLocal));
            }
          } catch {
            // Ignore malformed local backup
          }
          setAnswersMap(restored);
          setRemainingSeconds(attRes.data.remainingSeconds || 0);
          if (existing.status !== 'IN_PROGRESS') {
            setPhase('submitted');
          }
        }
        setCodeByProblem(initialCode);
      })
      .catch((err) => {
        showToast(getErrorMessage(err), 'error');
        navigate('/student/exams');
      });

    return () => {
      stopCameraAndMonitors();
    };
  }, [examId, navigate, showToast, stopCameraAndMonitors, offlineStorageKey]);

  const requestCamera = async () => {
    if (!cameraRequired) return false;
    setCameraError('');
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('Browser camera API is unavailable.');
        return false;
      }
      if (streamRef.current) {
        const existingLive = streamRef.current
          .getVideoTracks()
          .some((t) => t.readyState === 'live');
        if (existingLive) {
          setCameraGranted(true);
          return true;
        }
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 640 },
          height: { ideal: 360 },
          frameRate: { ideal: 15, max: 20 }
        },
        audio: false
      });
      streamRef.current = stream;
      setCameraGranted(true);
      if (publisherRef.current) {
        publisherRef.current.updateStream(stream);
      }
      const track = stream.getVideoTracks()[0];
      if (track) {
        track.onended = () => {
          setCameraGranted(false);
          setMonitoringStatus('CAMERA DISCONNECTED');
          publisherRef.current?.updateStatus({
            cameraActive: false,
            connectionQuality: 'OFFLINE'
          });
          emitProctoringEvent('CAMERA_DISCONNECTED', {
            confidence: 0.98,
            detectionSource: 'media-stream-track'
          });
        };
      }
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.play?.()?.catch?.(() => {});
      }
      if (readinessVideoRef.current) {
        readinessVideoRef.current.srcObject = stream;
        readinessVideoRef.current.play?.()?.catch?.(() => {});
      }
      return true;
    } catch (err) {
      setCameraGranted(false);
      setCameraError(err?.message || 'Camera permission was denied or no camera device was found.');
      return false;
    }
  };

  const enterFullscreen = async () => {
    try {
      if (document.documentElement?.requestFullscreen && !document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
        setIsFullscreen(true);
      }
    } catch {
      // Browser may decline non-gesture fullscreen
    }
  };

  const handleFinalSubmit = useCallback(
    async (autoSubmitted = false) => {
      setSubmitting(true);
      try {
        await api.post(`/exams/${examId}/submit`, {
          answers: buildAnswersPayload(),
          autoSubmitted
        });
        try {
          localStorage.removeItem(offlineStorageKey);
        } catch {
          // Ignore
        }
        stopCameraAndMonitors();
        if (document.fullscreenElement) {
          document.exitFullscreen?.().catch(() => {});
        }
        setConfirmSubmitOpen(false);
        setPhase('submitted');
        showToast(
          autoSubmitted
            ? 'Time expired. Attempt auto-submitted.'
            : 'Examination submitted successfully.',
          'success'
        );
      } catch (err) {
        showToast(getErrorMessage(err), 'error');
      } finally {
        setSubmitting(false);
      }
    },
    [examId, buildAnswersPayload, stopCameraAndMonitors, showToast, offlineStorageKey]
  );

  const applyMicrophoneStatus = useCallback((nextMicStatus, errorText = '') => {
    const resolved = nextMicStatus || AUDIO_STATUSES.MICROPHONE_PERMISSION_REQUIRED;
    microphoneStatusRef.current = resolved;
    setMicrophoneStatus(resolved);
    setAudioError(errorText || '');

    const isLive =
      resolved === AUDIO_STATUSES.AUDIO_MONITORING_ACTIVE ||
      resolved === AUDIO_STATUSES.MICROPHONE_CONNECTED;
    setAudioGranted(isLive || resolved === AUDIO_STATUSES.MICROPHONE_MUTED);
    if (!isLive) {
      setAudioLevel(0);
      setAudioStatus(
        resolved === AUDIO_STATUSES.MICROPHONE_MUTED
          ? 'MUTED'
          : resolved === AUDIO_STATUSES.AUDIO_ANALYSIS_UNAVAILABLE ||
              resolved === AUDIO_STATUSES.MICROPHONE_DENIED ||
              resolved === AUDIO_STATUSES.MICROPHONE_UNAVAILABLE
            ? 'UNAVAILABLE'
            : 'DISABLED'
      );
    }

    if (liveIndicatorsRef.current) {
      liveIndicatorsRef.current = {
        ...liveIndicatorsRef.current,
        microphoneStatus: resolved
      };
    }
    publisherRef.current?.updateStatus({
      microphoneStatus: resolved,
      audioStatus: isLive ? 'ACTIVE_QUIET' : 'UNAVAILABLE'
    });
  }, []);

  const requestOptionalAudio = useCallback(async () => {
    if (!audioEnabledByPolicy) return false;
    setAudioError('');
    if (!audioAnalyzerRef.current) {
      audioAnalyzerRef.current = createAudioAnalyzer({
        onStatusChange: ({ status, error }) => {
          applyMicrophoneStatus(status, error);
        }
      });
    }

    let ok = false;
    if (
      audioAnalyzerRef.current.isActive() &&
      audioAnalyzerRef.current.getAudioContextState() === 'suspended'
    ) {
      ok = await audioAnalyzerRef.current.resume();
    } else {
      ok = await audioAnalyzerRef.current.start();
    }

    const latestStatus = audioAnalyzerRef.current.getStatus();
    const latestErr = audioAnalyzerRef.current.getLastError();
    applyMicrophoneStatus(latestStatus, latestErr);
    if (ok && latestStatus === AUDIO_STATUSES.AUDIO_MONITORING_ACTIVE) {
      setAudioStatus('ACTIVE_QUIET');
    }
    return ok;
  }, [audioEnabledByPolicy, applyMicrophoneStatus]);

  // Live microphone level meter during Readiness Check so candidate can verify real audio detection
  useEffect(() => {
    if (phase !== 'readiness' || !audioEnabledByPolicy || !audioGranted || !audioAnalyzerRef.current) {
      return undefined;
    }
    const meterTimer = setInterval(() => {
      if (!audioAnalyzerRef.current?.isActive()) return;
      const sample = audioAnalyzerRef.current.sample();
      latestAudioRef.current = sample;
      if (sample.status && sample.status !== microphoneStatusRef.current) {
        applyMicrophoneStatus(sample.status, audioAnalyzerRef.current.getLastError());
      }
      if (sample.analysisUnavailable || sample.muted) {
        setAudioLevel(0);
        setAudioStatus(sample.muted ? 'MUTED' : 'UNAVAILABLE');
        return;
      }
      setAudioLevel(sample.levelPercent || 0);
      setAudioStatus(
        sample.anomalyDetected
          ? 'ANOMALY'
          : sample.voiceActive || sample.speechDetected
            ? 'VOICE_DETECTED'
            : 'ACTIVE_QUIET'
      );
    }, 250);
    return () => clearInterval(meterTimer);
  }, [phase, audioEnabledByPolicy, audioGranted, applyMicrophoneStatus]);

  const beginExam = async () => {
    if (!consentChecked) return;
    // Start/resume microphone FIRST inside click handler to preserve browser user-gesture activation for AudioContext
    const audioPromise = audioEnabledByPolicy
      ? requestOptionalAudio().catch(() => false)
      : Promise.resolve(false);
    const camPromise = cameraRequired
      ? cameraGranted && streamRef.current?.getVideoTracks?.().some((t) => t.readyState === 'live')
        ? Promise.resolve(true)
        : requestCamera()
      : Promise.resolve(false);

    const [camOk] = await Promise.all([camPromise, audioPromise]);

    if (fullscreenRequired) {
      await enterFullscreen();
    }
    try {
      const res = await api.post(`/exams/${examId}/start`, {
        cameraGranted: camOk,
        fullscreenVerified: Boolean(document.fullscreenElement),
        consentAccepted: true
      });
      setAttempt(res.data.attempt);
      if (res.data.session?._id) {
        sessionIdRef.current = String(res.data.session._id);
      }
      setExam(res.data.exam);
      setCodingSubmissions(res.data.codingSubmissions || []);
      if (res.data.proctoringCounters) {
        setCounters(res.data.proctoringCounters);
      }
      if (Array.isArray(res.data.proctoringEvents)) {
        setEventHistory(res.data.proctoringEvents);
      }
      setRemainingSeconds(res.data.remainingSeconds || 0);
      pipelineStateRef.current = createPipelineRuntimeState();
      temporalEngineRef.current = createTemporalEngine(res.data.exam?.proctoringConfig || {});
      setPhase('live');
      if (cameraRequired && camOk) {
        checkVisionEngineStatus(api).then((status) => {
          workerHealthyRef.current = Boolean(status.workerHealthy);
        });
        initializeVisionPipeline(res.data.exam?.proctoringConfig?.detectors || {}).then((pStatus) => {
          if (pStatus?.modelInitFailed) {
            setMonitoringStatus('AI VERIFICATION DEGRADED');
          }
        });
      }
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  // Reliably bind active camera MediaStream to whichever <video> element is mounted (readiness or live)
  useEffect(() => {
    const stream = streamRef.current;
    if (!stream || !cameraGranted) return;
    const targetEl = phase === 'readiness' ? readinessVideoRef.current : videoRef.current;
    if (!targetEl) return;
    if (targetEl.srcObject !== stream) {
      targetEl.srcObject = stream;
    }
    targetEl.play?.()?.catch?.(() => {});
  }, [phase, cameraGranted]);

  const attemptId = attempt?._id || '';

  // Publish student's existing webcam stream over WebRTC to authorized Faculty/Admin monitors
  useEffect(() => {
    if (phase !== 'live' || !attemptId || !proctoringEnabled || !cameraGranted || !streamRef.current) {
      return undefined;
    }

    const publisher = createStudentStreamPublisher({
      examId,
      attemptId,
      sessionId: sessionIdRef.current || '',
      mediaStream: streamRef.current,
      initialStatus: {
        cameraActive: true,
        microphoneStatus: audioEnabledByPolicy
          ? microphoneStatusRef.current
          : AUDIO_STATUSES.DISABLED,
        audioStatus: audioEnabledByPolicy ? 'ACTIVE_QUIET' : 'DISABLED'
      },
      onStatusChange: (status) => {
        setLiveFeedStatus(status?.state || 'IDLE');
      },
      onForceStop: () => {
        stopCameraAndMonitors();
        setPhase('submitted');
      }
    });
    publisherRef.current = publisher;
    publisher.start();

    return () => {
      publisher.stop('Examination component cleanup.');
      if (publisherRef.current === publisher) {
        publisherRef.current = null;
      }
    };
  }, [phase, attemptId, examId, proctoringEnabled, cameraGranted, audioEnabledByPolicy, stopCameraAndMonitors]);

  // Keep Faculty live dashboard synced with student's current task, mic status, and network state
  useEffect(() => {
    if (phase !== 'live' || !publisherRef.current) return;
    const taskLabel = activeTask
      ? activeTask.kind === 'CODING'
        ? `Code Task ${activeTask.codingNumber || currentIndex + 1}`
        : `Question ${currentIndex + 1} of ${unifiedTasks.length}`
      : '';
    publisherRef.current.updateStatus({
      cameraActive: cameraGranted,
      microphoneStatus: audioEnabledByPolicy ? microphoneStatus : AUDIO_STATUSES.DISABLED,
      audioStatus: audioEnabledByPolicy ? audioStatus : 'DISABLED',
      connectionQuality: networkOnline ? 'GOOD' : 'RECONNECTING',
      currentTaskIndex: currentIndex,
      currentTaskLabel: taskLabel
    });
  }, [
    phase,
    cameraGranted,
    audioEnabledByPolicy,
    microphoneStatus,
    audioStatus,
    networkOnline,
    currentIndex,
    activeTask,
    unifiedTasks.length
  ]);

  // Server-synced countdown timer
  useEffect(() => {
    if (phase !== 'live') return undefined;
    const timer = setInterval(() => {
      setRemainingSeconds((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          handleFinalSubmit(true);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [phase, handleFinalSubmit]);

  // Real AI Vision, Browser Lockdown Listeners, Autosave & WebSocket Sync
  useEffect(() => {
    if (phase !== 'live' || !attempt?._id) return undefined;

    const autosaveTimer = setInterval(saveAnswers, 15000);
    if (!pipelineStateRef.current) {
      pipelineStateRef.current = createPipelineRuntimeState();
    }
    if (!temporalEngineRef.current) {
      temporalEngineRef.current = createTemporalEngine(exam?.proctoringConfig || {});
    }

    const sampleIntervalMs = Math.max(
      2500,
      Math.min(10000, Number(exam?.proctoringConfig?.temporalConfig?.sampleIntervalMs) || 3500)
    );

    // Fast 400ms calibrated local audio detection loop (runs continuously regardless of camera state)
    const audioTimer =
      proctoringEnabled && audioEnabledByPolicy
        ? setInterval(() => {
            const nowMs = Date.now();
            const audioSample = audioAnalyzerRef.current
              ? audioAnalyzerRef.current.sample(nowMs)
              : {
                  rms: 0,
                  levelPercent: 0,
                  voiceActive: false,
                  speechDetected: false,
                  anomalyDetected: false,
                  sustainedSpeechSec: 0,
                  sampleValid: false,
                  analysisUnavailable: true,
                  status: microphoneStatusRef.current || AUDIO_STATUSES.MICROPHONE_PERMISSION_REQUIRED
                };

            latestAudioRef.current = audioSample;
            if (audioSample.status && audioSample.status !== microphoneStatusRef.current) {
              applyMicrophoneStatus(
                audioSample.status,
                audioAnalyzerRef.current?.getLastError?.() || ''
              );
            }

            const nextAudioStatus = audioSample.analysisUnavailable
              ? 'UNAVAILABLE'
              : audioSample.muted
                ? 'MUTED'
                : audioSample.anomalyDetected
                  ? 'ANOMALY'
                  : audioSample.voiceActive || audioSample.speechDetected
                    ? 'VOICE_DETECTED'
                    : 'ACTIVE_QUIET';

            const nextLevel =
              audioSample.analysisUnavailable || audioSample.muted ? 0 : audioSample.levelPercent || 0;
            setAudioLevel(nextLevel);
            setAudioStatus(nextAudioStatus);

            const nextMicStatus =
              audioSample.status || microphoneStatusRef.current || AUDIO_STATUSES.AUDIO_ANALYSIS_UNAVAILABLE;

            liveIndicatorsRef.current = {
              ...(liveIndicatorsRef.current || {}),
              audioStatus: nextAudioStatus,
              microphoneStatus: nextMicStatus,
              audioLevel: nextLevel
            };

            // Feed real audio sample + latest mouth biometrics into temporal engine on every 400ms tick
            if (temporalEngineRef.current?.processAudioSample) {
              const audioResult = temporalEngineRef.current.processAudioSample(
                audioSample,
                latestBiometricsRef.current,
                nowMs
              );
              for (const ev of audioResult.events || []) {
                emitProctoringEvent(ev.eventType, {
                  confidence: ev.confidence,
                  durationSeconds: ev.durationSeconds,
                  occurrenceCount: ev.occurrenceCount,
                  detectionSource: ev.detectionSource,
                  modelName: ev.modelName,
                  modelVersion: ev.modelVersion,
                  liveIndicators: {
                    ...(liveIndicatorsRef.current || {}),
                    audioStatus: nextAudioStatus,
                    microphoneStatus: nextMicStatus,
                    audioLevel: nextLevel
                  },
                  metadata: ev.metadata
                });
              }
            }
          }, 400)
        : null;

    let visionBusy = false;
    const visionTimer = proctoringEnabled
      ? setInterval(async () => {
          if (visionBusy) return;
          if (cameraRequired && videoRef.current && cameraGranted) {
            visionBusy = true;
            try {
              const workerAnalysis = workerHealthyRef.current
                ? await analyzeWithDlibYoloWorker(
                    api,
                    attempt._id,
                    videoRef.current,
                    pipelineStateRef.current
                  )
                : null;
              const frame = analyzeVisionFrame(
                videoRef.current,
                exam?.proctoringConfig || {},
                pipelineStateRef.current,
                workerAnalysis
              );
              if (frame.ready) {
                latestBiometricsRef.current = frame.biometrics || null;
                const audioSample = audioEnabledByPolicy
                  ? latestAudioRef.current || audioAnalyzerRef.current?.sample() || null
                  : null;
                const processed = temporalEngineRef.current.processSample(
                  { ...frame, audio: audioSample },
                  Date.now()
                );
                const indicators = {
                  ...processed.liveIndicators,
                  microphoneStatus: audioEnabledByPolicy
                    ? audioSample?.status || microphoneStatusRef.current
                    : AUDIO_STATUSES.DISABLED,
                  browserStatus: document.hidden
                    ? 'TAB_AWAY'
                    : fullscreenRequired && !document.fullscreenElement
                      ? 'FULLSCREEN_EXITED'
                      : 'FOCUSED',
                  networkStatus: navigator.onLine ? 'ONLINE' : 'INTERRUPTED'
                };
                liveIndicatorsRef.current = indicators;
                setLiveIndicators(indicators);
                setLastAnalyzedAt(new Date().toISOString());
                setPanelGuidance(processed.guidance || '');

                if (indicators.cameraQualityStatus === 'OBSTRUCTED') {
                  setMonitoringStatus('CAMERA OBSTRUCTED');
                } else if (indicators.cameraQualityStatus === 'FROZEN') {
                  setMonitoringStatus('FROZEN FEED');
                } else if (
                  ['LOW_LIGHT', 'EXCESSIVE_DARKNESS', 'EXCESSIVE_BRIGHTNESS'].includes(
                    indicators.cameraQualityStatus
                  )
                ) {
                  setMonitoringStatus('POOR LIGHTING');
                } else if (indicators.cameraQualityStatus === 'BACKGROUND_LOW_VISIBILITY') {
                  setMonitoringStatus('BACKGROUND UNCLEAR');
                } else if (indicators.cameraQualityStatus === 'POOR_QUALITY') {
                  setMonitoringStatus('LOW IMAGE QUALITY');
                } else if (indicators.facePresence === 'UNVERIFIED') {
                  setMonitoringStatus('AI VERIFICATION DEGRADED');
                } else if (indicators.facePresence === 'ABSENT') {
                  setMonitoringStatus('FACE NOT VISIBLE');
                } else if (indicators.multiplePersonActive) {
                  setMonitoringStatus('MULTIPLE FACES');
                } else {
                  setMonitoringStatus('MONITORING ACTIVE');
                }

                if (processed.events.length === 0 && indicators.cameraQualityStatus === 'GOOD') {
                  setPanelWarning('');
                }

                for (const ev of processed.events) {
                  emitProctoringEvent(ev.eventType, {
                    confidence: ev.confidence,
                    durationSeconds: ev.durationSeconds,
                    occurrenceCount: ev.occurrenceCount,
                    detectionSource: ev.detectionSource,
                    modelName: ev.modelName,
                    modelVersion: ev.modelVersion,
                    evidenceRef: ev.evidenceRef || '',
                    liveIndicators: indicators,
                    metadata: ev.metadata
                  });
                }
              }
            } finally {
              visionBusy = false;
            }
          }
        }, sampleIntervalMs)
      : null;

    const heartbeatTimer = proctoringEnabled
      ? setInterval(() => {
          api
            .post('/proctoring/heartbeat', {
              attemptId: attempt._id,
              cameraActive: cameraGranted,
              liveIndicators: {
                cameraQualityStatus: cameraGranted ? 'GOOD' : 'OFFLINE',
                browserStatus: document.hidden ? 'TAB_AWAY' : 'FOCUSED',
                networkStatus: navigator.onLine ? 'ONLINE' : 'INTERRUPTED',
                ...(liveIndicatorsRef.current || {}),
                microphoneStatus: audioEnabledByPolicy
                  ? microphoneStatusRef.current
                  : AUDIO_STATUSES.DISABLED
              }
            })
            .catch(() => {});
        }, 10000)
      : null;

    const detachBrowserListeners = attachBrowserIntegrityListeners({
      doc: document,
      win: window,
      proctoringConfig: exam?.proctoringConfig || { enabled: proctoringEnabled },
      onEvent: (eventType, payload) => emitProctoringEvent(eventType, payload),
      onFullscreenChangeState: setIsFullscreen
    });

    const token = getAccessToken();
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    try {
      const ws = new WebSocket(
        `${proto}//${window.location.host}/ws${token ? `?token=${encodeURIComponent(token)}` : ''}`
      );
      wsRef.current = ws;
      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          if (msg.type === 'PROCTOR_WARNING') {
            setProctorBanner(`Invigilator Warning: ${msg.message}`);
            setActiveAlertModal({
              eventType: 'PROCTOR_WARNING',
              category: 'BEHAVIORAL_WARNING',
              headerTitle: 'INVIGILATOR NOTICE',
              categoryLabel: 'DIRECT PROCTOR MESSAGE',
              explanation: msg.message,
              statusMessage: 'Please acknowledge and follow your invigilator instructions.',
              confidence: 1,
              occurredAt: msg.issuedAt || new Date().toISOString()
            });
          } else if (msg.type === 'PROCTORING_EVENT_SYNC' && msg.counters) {
            setCounters(msg.counters);
          } else if (msg.type === 'SESSION_TERMINATED') {
            stopCameraAndMonitors();
            setPhase('submitted');
          }
        } catch {
          // ignore malformed frames
        }
      };
    } catch {
      // ignore ws init failure
    }

    return () => {
      clearInterval(autosaveTimer);
      if (audioTimer) clearInterval(audioTimer);
      if (visionTimer) clearInterval(visionTimer);
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      detachBrowserListeners();
    };
  }, [
    phase,
    attempt,
    exam,
    proctoringEnabled,
    cameraRequired,
    audioEnabledByPolicy,
    fullscreenRequired,
    cameraGranted,
    applyMicrophoneStatus,
    saveAnswers,
    emitProctoringEvent,
    stopCameraAndMonitors
  ]);

  const handleRunCodingTask = async (task) => {
    const pid = task.id;
    const state = codeByProblem[pid] || { language: 'javascript', code: '', customInput: '' };
    setCodingBusy(true);
    try {
      const res = await api.post(`/exams/${examId}/coding/${pid}/run`, {
        language: state.language,
        code: state.code,
        customInput: state.customInput
      });
      setCodingRunResult((prev) => ({ ...prev, [pid]: res.data }));
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setCodingBusy(false);
    }
  };

  const handleSubmitCodingTask = async (task) => {
    const pid = task.id;
    const state = codeByProblem[pid] || { language: 'javascript', code: '' };
    setCodingBusy(true);
    try {
      const res = await api.post(`/exams/${examId}/coding/${pid}/submit`, {
        language: state.language,
        code: state.code
      });
      setCodingRunResult((prev) => ({ ...prev, [pid]: res.data.submission }));
      setCodingSubmissions((prev) => [res.data.submission, ...prev]);
      showToast(
        `Coding submission evaluated: ${res.data.submission.verdict} (${res.data.taskScore.marksAwarded}/${res.data.taskScore.maxMarks} marks)`,
        res.data.submission.verdict === 'ACCEPTED' ? 'success' : 'info'
      );
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setCodingBusy(false);
    }
  };

  const toggleMarkForReview = (taskId) => {
    setMarkedForReview((prev) =>
      prev.includes(taskId) ? prev.filter((id) => id !== taskId) : [...prev, taskId]
    );
  };

  const mins = String(Math.floor(remainingSeconds / 60)).padStart(2, '0');
  const secs = String(remainingSeconds % 60).padStart(2, '0');

  if (!exam) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F1F5F9] text-slate-600 text-sm">
        Loading NSAFE Examination Environment...
      </div>
    );
  }

  if (phase === 'submitted') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F1F5F9] p-6">
        <div className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full p-8 text-center shadow-sm">
          <div className="w-12 h-12 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center mx-auto mb-4">
            <CheckCircle2 className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-bold text-[#0F172A]">Examination Submitted</h1>
          <p className="text-sm text-slate-600 mt-2 leading-relaxed">
            Your responses for <strong className="text-[#0F172A]">{exam.title}</strong> have been
            recorded and your webcam stream has been safely released. Objective and coding tasks have
            been evaluated server-side; official results appear once finalized and published by Faculty.
          </p>
          <Button className="mt-6" onClick={() => navigate('/student/exams')}>
            Return to Examinations
          </Button>
        </div>
      </div>
    );
  }

  if (phase === 'readiness') {
    const quizTotal = (exam.questions || []).length;
    const codingTotal = (exam.codingTasks || []).length;
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F1F5F9] p-6">
        <div className="bg-white border border-slate-200 rounded-2xl max-w-2xl w-full p-8 space-y-5 shadow-sm">
          <div>
            <p className="font-mono text-xs font-semibold text-[#2563EB]">
              PRE-EXAM READINESS &amp; CONSENT
            </p>
            <h1 className="text-2xl font-bold text-[#0F172A] mt-1">{exam.title}</h1>
            <p className="text-sm text-slate-600 mt-2">{exam.instructions}</p>
          </div>

          <div className="grid sm:grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-4 text-sm">
            <div>
              <p className="text-xs text-slate-500">Duration</p>
              <p className="font-bold font-mono text-[#0F172A] tabular-nums">
                {exam.durationMinutes} min
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Tasks &amp; Marks</p>
              <p className="font-bold font-mono text-[#0F172A] tabular-nums">
                {quizTotal} quiz{codingTotal > 0 ? ` + ${codingTotal} coding` : ''} · {exam.totalMarks} marks
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Network Status</p>
              <p className="font-semibold text-[#0F172A] flex items-center gap-1.5 mt-0.5">
                {networkOnline ? (
                  <>
                    <Wifi className="w-4 h-4 text-emerald-600" />
                    <span>Connected</span>
                  </>
                ) : (
                  <>
                    <WifiOff className="w-4 h-4 text-red-600" />
                    <span>Offline</span>
                  </>
                )}
              </p>
            </div>
          </div>

          <div className="p-4 border border-slate-200 rounded-xl space-y-2 text-xs text-slate-700">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-900 flex items-center gap-1.5">
                <Lock className="w-4 h-4 text-[#2563EB]" />
                Examination Security Mode
              </span>
              <span className="font-mono font-semibold text-slate-700">
                {sebDetected ? 'Safe Exam Browser / Kiosk Detected' : 'Standard Browser Monitoring'}
              </span>
            </div>
            <p className="text-slate-600 leading-relaxed">
              {sebRequired
                ? 'This examination requires Safe Exam Browser (SEB) or an approved kiosk environment for OS-level application lockdown.'
                : 'Browser-level monitoring detects fullscreen exits, tab switching, focus loss, and configured clipboard restrictions. Standard browsers cannot block OS-level shortcuts; technical warnings (such as low light) are tracked separately and do not automatically count as cheating violations.'}
            </p>
          </div>

          {cameraRequired ? (
            <div className="p-4 border border-slate-200 rounded-xl space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <Camera className="w-5 h-5 text-[#2563EB] shrink-0" />
                  <div>
                    <p className="text-sm font-semibold text-[#0F172A]">Webcam Verification</p>
                    <p className="text-xs text-slate-500">
                      {cameraGranted
                        ? 'Camera verified — live proctoring video streams only to authorized invigilators during your active attempt; raw video is not recorded by default'
                        : 'Test webcam access before entering the proctored session'}
                    </p>
                  </div>
                </div>
                <Button variant="outline" size="sm" onClick={requestCamera}>
                  {cameraGranted ? 'Verified' : 'Enable Camera'}
                </Button>
              </div>
              {cameraGranted && (
                <div className="w-44 aspect-video rounded-lg overflow-hidden bg-slate-950 border border-slate-200">
                  <video
                    ref={readinessVideoRef}
                    autoPlay
                    muted
                    playsInline
                    data-testid="readiness-camera-preview"
                    className="w-full h-full object-cover"
                  />
                </div>
              )}
              {cameraError && <p className="text-xs text-rose-700">{cameraError}</p>}
            </div>
          ) : (
            <div className="p-3.5 border border-slate-200 rounded-xl bg-slate-50 text-xs text-slate-600">
              Camera proctoring is disabled by policy for this assessment. Your webcam will not be accessed.
            </div>
          )}

          {Array.isArray(exam?.proctoringConfig?.permittedObjects) &&
            exam.proctoringConfig.permittedObjects.length > 0 && (
              <div className="p-3.5 border border-slate-200 rounded-xl bg-slate-50 text-xs text-slate-700">
                <strong className="text-slate-900">Permitted Assessment Materials:</strong>{' '}
                {exam.proctoringConfig.permittedObjects.join(', ')}
              </div>
            )}

          {audioEnabledByPolicy && (
            <div className="p-4 border border-slate-200 rounded-xl space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  {microphoneStatus === AUDIO_STATUSES.AUDIO_MONITORING_ACTIVE ||
                  microphoneStatus === AUDIO_STATUSES.MICROPHONE_CONNECTED ? (
                    <Mic className="w-5 h-5 text-emerald-600 shrink-0" />
                  ) : (
                    <MicOff className="w-5 h-5 text-[#2563EB] shrink-0" />
                  )}
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold text-[#0F172A]">
                        Local Audio Detection &amp; Microphone Test
                      </p>
                      <span
                        data-testid="readiness-mic-status"
                        className={`text-[11px] font-mono font-bold ${
                          microphoneStatus === AUDIO_STATUSES.AUDIO_MONITORING_ACTIVE ||
                          microphoneStatus === AUDIO_STATUSES.MICROPHONE_CONNECTED
                            ? 'text-emerald-700'
                            : microphoneStatus === AUDIO_STATUSES.MICROPHONE_DENIED ||
                                microphoneStatus === AUDIO_STATUSES.MICROPHONE_UNAVAILABLE ||
                                microphoneStatus === AUDIO_STATUSES.AUDIO_ANALYSIS_UNAVAILABLE
                              ? 'text-rose-700'
                              : 'text-amber-700'
                        }`}
                      >
                        {formatAudioStatusLabel(microphoneStatus)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500">
                      Calibrated acoustic energy monitoring runs locally in memory — audio is never recorded, stored, or transcribed.
                    </p>
                  </div>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  data-testid="readiness-mic-btn"
                  onClick={requestOptionalAudio}
                >
                  {microphoneStatus === AUDIO_STATUSES.AUDIO_MONITORING_ACTIVE
                    ? 'Microphone Active'
                    : microphoneStatus === AUDIO_STATUSES.MICROPHONE_DENIED ||
                        microphoneStatus === AUDIO_STATUSES.MICROPHONE_UNAVAILABLE ||
                        microphoneStatus === AUDIO_STATUSES.AUDIO_ANALYSIS_UNAVAILABLE
                      ? 'Retry Microphone'
                      : 'Enable & Test Microphone'}
                </Button>
              </div>
              {(microphoneStatus === AUDIO_STATUSES.AUDIO_MONITORING_ACTIVE ||
                microphoneStatus === AUDIO_STATUSES.MICROPHONE_CONNECTED) && (
                <div className="space-y-1 pt-1">
                  <div className="flex items-center justify-between text-xs font-mono tabular-nums">
                    <span className="text-slate-600">
                      {audioStatus === 'ANOMALY'
                        ? 'Loud sound detected'
                        : audioStatus === 'VOICE_DETECTED'
                          ? 'Voice activity detected — microphone working!'
                          : 'Listening — speak aloud to test live level meter'}
                    </span>
                    <span data-testid="readiness-audio-level" className="font-semibold text-slate-800">
                      {Math.round(audioLevel)}%
                    </span>
                  </div>
                  <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden border border-slate-200">
                    <div
                      className={`h-full transition-all duration-150 ${
                        audioStatus === 'ANOMALY'
                          ? 'bg-red-500'
                          : audioStatus === 'VOICE_DETECTED'
                            ? 'bg-amber-500'
                            : 'bg-emerald-500'
                      }`}
                      style={{ width: `${Math.max(0, Math.min(100, audioLevel))}%` }}
                    />
                  </div>
                </div>
              )}
              {audioError && (
                <p data-testid="readiness-mic-error" className="text-xs text-amber-700">
                  {audioError}
                </p>
              )}
            </div>
          )}

          <label className="flex items-start gap-2.5 text-sm text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={consentChecked}
              onChange={(e) => setConsentChecked(e.target.checked)}
              className="mt-1 accent-[#2563EB]"
            />
            <span>
              I consent to the configured examination monitoring policies for this assessment. I
              understand that technical warnings are separated from security violations and all
              flagged events are reviewed by human Faculty.
            </span>
          </label>

          <div className="flex justify-end gap-3 pt-2">
            <Button variant="outline" onClick={() => navigate('/student/exams')}>
              Back
            </Button>
            <Button disabled={!consentChecked || (sebRequired && !sebDetected)} onClick={beginExam}>
              Begin Proctored Examination
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const isTaskAnswered = (task) => {
    if (task.kind === 'CODING') {
      return codingSubmissions.some((s) => String(s.problemId?._id || s.problemId) === task.id);
    }
    const ans = answersMap[task.id];
    return (
      (ans?.selectedOptions?.length || 0) > 0 ||
      Boolean(ans?.textAnswer?.trim()) ||
      Boolean(ans?.codeAnswer?.trim())
    );
  };

  const answeredCount = unifiedTasks.filter(isTaskAnswered).length;
  const progressPercent =
    unifiedTasks.length > 0
      ? Math.max(
          Math.round(((currentIndex + 1) / unifiedTasks.length) * 100),
          Math.round((answeredCount / unifiedTasks.length) * 100)
        )
      : 100;

  const activeQuestion = activeTask?.kind === 'QUIZ' ? activeTask.question : null;
  const currentAns = activeQuestion ? answersMap[String(activeQuestion._id)] || {} : {};

  const updateCurrentAnswer = (patch) => {
    if (!activeQuestion) return;
    const qid = String(activeQuestion._id);
    setAnswersMap((prev) => ({
      ...prev,
      [qid]: { ...(prev[qid] || {}), ...patch }
    }));
  };

  const activeCodingState =
    activeTask?.kind === 'CODING'
      ? codeByProblem[activeTask.id] || {
          language: activeTask.allowedLanguages[0] || 'javascript',
          code:
            activeTask.problem?.starterCode?.[activeTask.allowedLanguages[0] || 'javascript'] ||
            '// Write your code here...\n',
          customInput: ''
        }
      : null;

  const activeCodingSubs =
    activeTask?.kind === 'CODING'
      ? codingSubmissions.filter((s) => String(s.problemId?._id || s.problemId) === activeTask.id)
      : [];

  const activeCodingOutput = activeTask?.kind === 'CODING' ? codingRunResult[activeTask.id] : null;
  const isCurrentMarked = activeTask ? markedForReview.includes(activeTask.id) : false;
  const activeLangMeta = activeCodingState
    ? LANGUAGE_META[activeCodingState.language] || {
        monaco: 'javascript',
        fileLabel: `${String(activeCodingState.language).toUpperCase()}`
      }
    : null;

  return (
    <ExamLayout
      examTitle={exam.title}
      candidateName={user?.name || 'Candidate'}
      lockdownSubtitle={
        proctoringEnabled
          ? `${
              sebDetected
                ? 'Exam Environment: ACTIVE LOCKDOWN (SEB KIOSK)'
                : 'Exam Environment: ACTIVE LOCKDOWN'
            }${liveFeedStatus === 'PUBLISHING' ? ' · LIVE PROCTOR FEED' : ''}`
          : 'Exam Environment: STANDARD ASSESSMENT'
      }
      timerDisplay={`${mins}:${secs}`}
      timerUrgent={remainingSeconds > 0 && remainingSeconds <= 300}
      violationsCount={counters.securityViolations}
      technicalWarningsCount={counters.technicalWarnings}
      behavioralWarningsCount={counters.behavioralWarnings}
      onViolationsClick={() => setHistoryOpen(true)}
      progressPercent={progressPercent}
      networkOnline={networkOnline}
      saveStatus={saveStatus}
    >
      {proctorBanner && (
        <div className="mb-3 bg-amber-50 border border-amber-200 rounded-xl px-4 py-2.5 flex items-center gap-2.5 text-xs sm:text-sm text-amber-900">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
          <span>{proctorBanner}</span>
        </div>
      )}

      {fullscreenRequired && !isFullscreen && (
        <div className="mb-3 bg-[#0B1220] text-slate-100 rounded-xl px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span>
            Fullscreen monitoring is active. Re-enter fullscreen to stay compliant with exam policy.
          </span>
          <button
            type="button"
            onClick={enterFullscreen}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#2563EB] hover:bg-blue-700 text-white font-semibold cursor-pointer"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            Enter Fullscreen
          </button>
        </div>
      )}

      {/* Primary Split Examination Workspace: Left ~33% Question Panel | Right ~67% Editor + Compiler Terminal */}
      <div className="flex-1 flex flex-col lg:flex-row gap-4 min-h-[calc(100vh-110px)]">
        {/* LEFT PANEL (~33%): White Rounded Question Panel + Bottom Green SUBMIT EXAM */}
        <section
          aria-label="Question Panel"
          className="w-full lg:w-[34%] xl:w-[33%] bg-white border border-slate-200/90 rounded-2xl shadow-xs flex flex-col overflow-hidden"
        >
          {/* Compact Task Switcher Bar */}
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {unifiedTasks.map((task, idx) => {
                const answered = isTaskAnswered(task);
                const marked = markedForReview.includes(task.id);
                return (
                  <button
                    key={`${task.kind}-${task.id}`}
                    type="button"
                    onClick={() => {
                      saveAnswers();
                      setCurrentIndex(idx);
                    }}
                    title={
                      task.kind === 'CODING'
                        ? `Code Task: ${task.problem?.title}`
                        : `Question ${idx + 1}`
                    }
                    className={`min-w-[32px] h-7 px-2 text-xs font-mono font-bold rounded-md border transition-colors cursor-pointer ${
                      idx === currentIndex
                        ? 'bg-[#2563EB] text-white border-[#2563EB]'
                        : marked
                          ? 'bg-amber-50 text-amber-800 border-amber-300'
                          : answered
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {task.kind === 'CODING' ? `C${idx + 1}` : idx + 1}
                  </button>
                );
              })}
            </div>
            <span className="text-[11px] font-mono text-slate-500 tabular-nums">
              {answeredCount}/{unifiedTasks.length} done
            </span>
          </div>

          {/* Dynamic Question Content Area */}
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {activeTask && activeTask.kind === 'CODING' && activeTask.problem && (
              <>
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-mono font-bold tracking-wider text-[#2563EB]">
                      CODE TASK {activeTask.codingNumber}
                    </span>
                    <button
                      type="button"
                      onClick={() => toggleMarkForReview(activeTask.id)}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded border cursor-pointer ${
                        isCurrentMarked
                          ? 'bg-amber-50 border-amber-300 text-amber-800'
                          : 'bg-white border-slate-200 text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      <Flag className="w-3 h-3" />
                      {isCurrentMarked ? 'Marked' : 'Flag'}
                    </button>
                  </div>
                  <h1 className="text-xl font-bold tracking-tight text-[#0F172A] uppercase">
                    {activeTask.problem.title}
                  </h1>
                  <p className="text-xs font-mono text-slate-500 tabular-nums">
                    Task {currentIndex + 1} of {unifiedTasks.length} · CODING · {activeTask.marks} marks
                  </p>
                </div>

                <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-line">
                  {activeTask.problem.description}
                </p>

                {activeTask.problem.inputFormat && (
                  <div className="space-y-1">
                    <p className="text-xs font-bold text-slate-900">Input Format:</p>
                    <p className="text-xs text-slate-600 leading-relaxed whitespace-pre-line">
                      {activeTask.problem.inputFormat}
                    </p>
                  </div>
                )}

                {activeTask.problem.outputFormat && (
                  <div className="space-y-1">
                    <p className="text-xs font-bold text-slate-900">Output Format:</p>
                    <p className="text-xs text-slate-600 leading-relaxed whitespace-pre-line">
                      {activeTask.problem.outputFormat}
                    </p>
                  </div>
                )}

                {/* Assessment Criteria Box */}
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                  <p className="text-xs font-bold text-slate-900">Assessment Criteria:</p>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Implement the logic to satisfy all hidden test cases. Performance and edge-case
                    handling are being tracked.
                  </p>
                </div>

                {/* Sample Input / Output Blocks */}
                {(activeTask.problem.testCases || []).length > 0 && (
                  <div className="space-y-2.5">
                    {activeTask.problem.testCases.slice(0, 2).map((tc, i) => (
                      <div key={i} className="space-y-1.5 text-xs">
                        <div>
                          <p className="font-semibold text-slate-700 mb-1">
                            Sample Input{activeTask.problem.testCases.length > 1 ? ` #${i + 1}` : ''}:
                          </p>
                          <pre className="p-2.5 rounded-lg bg-slate-100 border border-slate-200 font-mono text-slate-900 whitespace-pre-wrap">
                            {tc.input}
                          </pre>
                        </div>
                        <div>
                          <p className="font-semibold text-slate-700 mb-1">
                            Sample Output{activeTask.problem.testCases.length > 1 ? ` #${i + 1}` : ''}:
                          </p>
                          <pre className="p-2.5 rounded-lg bg-slate-100 border border-slate-200 font-mono text-emerald-700 whitespace-pre-wrap">
                            {tc.expectedOutput}
                          </pre>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {(activeTask.problem.constraints || []).length > 0 && (
                  <div>
                    <p className="text-xs font-bold text-slate-900 mb-1">Constraints:</p>
                    <ul className="list-disc pl-5 text-xs text-slate-600 font-mono space-y-0.5">
                      {activeTask.problem.constraints.map((c, idx) => (
                        <li key={idx}>{c}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="pt-2 border-t border-slate-200 text-xs text-slate-500 space-y-1 font-mono">
                  <div className="flex justify-between">
                    <span>Time / Memory Limit</span>
                    <span className="text-slate-700">
                      {activeTask.problem.timeLimitMs || 1500}ms · {activeTask.problem.memoryLimitMb || 128}MB
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Submissions</span>
                    <span className="text-slate-700 font-semibold">
                      Submissions: {activeCodingSubs.length} / {activeTask.submissionLimit}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Hidden Test Cases</span>
                    <span className="text-slate-700">
                      {activeTask.problem.hiddenTestCaseCount || 0} (server-protected)
                    </span>
                  </div>
                </div>
              </>
            )}

            {activeTask && activeTask.kind === 'QUIZ' && activeQuestion && (
              <>
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-mono font-bold tracking-wider text-[#2563EB] tabular-nums">
                      Question {currentIndex + 1} of {unifiedTasks.length} · {activeQuestion.type}
                    </span>
                    <button
                      type="button"
                      onClick={() => toggleMarkForReview(activeTask.id)}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded border cursor-pointer ${
                        isCurrentMarked
                          ? 'bg-amber-50 border-amber-300 text-amber-800'
                          : 'bg-white border-slate-200 text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      <Flag className="w-3 h-3" />
                      {isCurrentMarked ? 'Marked' : 'Flag'}
                    </button>
                  </div>
                  <p className="text-xs text-slate-500 font-mono">
                    Marks: {activeTask.marks} · Auto-saved continuously
                  </p>
                </div>

                <h1 className="text-base sm:text-lg font-bold text-[#0F172A] leading-relaxed">
                  {activeQuestion.prompt}
                </h1>

                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 leading-relaxed">
                  <strong className="text-slate-900 block mb-1">Assessment Criteria:</strong>
                  Select or author your response in the workspace on the right. Your answer is
                  automatically persisted to the server and backed up locally.
                </div>
              </>
            )}
          </div>

          {/* Left Footer: Navigation + Prominent Green SUBMIT EXAM Button */}
          <div className="p-4 border-t border-slate-200 bg-slate-50/80 space-y-3">
            {unifiedTasks.length > 1 && (
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={currentIndex === 0}
                  onClick={() => {
                    saveAnswers();
                    setCurrentIndex((i) => Math.max(0, i - 1));
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  Previous
                </button>
                <button
                  type="button"
                  onClick={saveAnswers}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5 text-[#2563EB]" />
                  Save
                </button>
                <button
                  type="button"
                  disabled={currentIndex >= unifiedTasks.length - 1}
                  onClick={() => {
                    saveAnswers();
                    setCurrentIndex((i) => Math.min(unifiedTasks.length - 1, i + 1));
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 disabled:opacity-40 cursor-pointer"
                >
                  Next
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setConfirmSubmitOpen(true)}
              className="w-full py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold tracking-wide transition-colors cursor-pointer shadow-xs"
            >
              SUBMIT EXAM
            </button>
          </div>
        </section>

        {/* RIGHT PANEL (~67%): Upper Code Editor + Lower Compiler Terminal (or Quiz Response Canvas) */}
        <section
          aria-label="Exam Workspace"
          className="flex-1 flex flex-col gap-4 min-w-0 pb-44 lg:pb-40"
        >
          {activeTask && activeTask.kind === 'CODING' && activeTask.problem && activeCodingState ? (
            <>
              {/* UPPER-RIGHT: Dark Charcoal Code Editor */}
              <div className="bg-[#161B26] rounded-2xl border border-slate-800 overflow-hidden shadow-sm flex flex-col">
                <div className="px-4 py-2.5 bg-[#0F172A] border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="font-mono text-xs font-bold tracking-wide text-slate-100 whitespace-nowrap">
                      {activeLangMeta?.fileLabel} – NSAFE EDITOR
                    </span>
                    <select
                      aria-label="Exam Coding Language"
                      value={activeCodingState.language}
                      disabled={activeTask.allowedLanguages.filter((lang) => availableRuntimes.includes(lang)).length === 0}
                      onChange={(e) => {
                        const nextLang = e.target.value;
                        setCodeByProblem((prev) => ({
                          ...prev,
                          [activeTask.id]: {
                            ...activeCodingState,
                            language: nextLang,
                            code:
                              activeTask.problem.starterCode?.[nextLang] ||
                              '// Write your code here...\n'
                          }
                        }));
                      }}
                      className="px-2.5 py-1 text-xs font-mono font-semibold bg-[#1E293B] text-slate-100 border border-slate-700 rounded-md disabled:opacity-50"
                    >
                      {activeTask.allowedLanguages.filter((lang) => availableRuntimes.includes(lang)).length === 0 ? (
                        <option value="">Judge0 Runtimes Unavailable</option>
                      ) : (
                        activeTask.allowedLanguages
                          .filter((lang) => availableRuntimes.includes(lang))
                          .map((lang) => (
                            <option key={lang} value={lang}>
                              {runtimeLabels[lang] || lang.toUpperCase()}
                            </option>
                          ))
                      )}
                    </select>
                  </div>

                  <div className="flex items-center gap-3">
                    {!judgeStatus.healthy && (
                      <span className="text-[11px] font-mono font-semibold text-amber-400 whitespace-nowrap">
                        Judge0 Offline
                      </span>
                    )}
                    <span className="text-[11px] font-mono font-semibold text-emerald-400 whitespace-nowrap">
                      {saveStatus}
                    </span>
                    <button
                      type="button"
                      disabled={codingBusy || !judgeStatus.healthy || activeCodingSubs.length >= activeTask.submissionLimit}
                      onClick={() => handleSubmitCodingTask(activeTask)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-45 cursor-pointer whitespace-nowrap"
                    >
                      <Send className="w-3.5 h-3.5" />
                      Submit Solution
                    </button>
                  </div>
                </div>

                <div className="h-[340px] sm:h-[380px] bg-[#1E1E1E]">
                  <Editor
                    height="100%"
                    language={activeLangMeta?.monaco || 'javascript'}
                    theme="vs-dark"
                    value={activeCodingState.code}
                    onChange={(val) =>
                      setCodeByProblem((prev) => ({
                        ...prev,
                        [activeTask.id]: { ...activeCodingState, code: val ?? '' }
                      }))
                    }
                    options={{
                      fontFamily: "'JetBrains Mono', monospace",
                      fontSize: 13.5,
                      lineNumbers: 'on',
                      minimap: { enabled: false },
                      scrollBeyondLastLine: false,
                      padding: { top: 14, bottom: 14 },
                      automaticLayout: true
                    }}
                  />
                </div>
              </div>

              {/* LOWER-RIGHT: Large Dark Navy Compiler Terminal */}
              <div className="bg-[#0B1220] text-slate-100 rounded-2xl border border-slate-800 overflow-hidden shadow-sm flex-1 flex flex-col min-h-[240px]">
                <div className="px-4 py-2.5 bg-[#0F172A] border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Terminal className="w-4 h-4 text-sky-400" />
                    <span className="font-mono text-xs font-bold tracking-wider text-white">
                      COMPILER TERMINAL
                    </span>
                    {activeCodingOutput && (
                      <span className="hidden sm:inline-flex items-center gap-2 text-[11px] font-mono text-slate-400 ml-2 tabular-nums">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {activeCodingOutput.executionTimeMs || 0}ms
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Cpu className="w-3 h-3" />
                          {activeCodingOutput.memoryKb || 0}KB
                        </span>
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2 lg:mr-[260px]">
                    <button
                      type="button"
                      onClick={() => setShowCustomInput((v) => !v)}
                      className="px-2.5 py-1.5 text-[11px] font-mono text-slate-300 hover:text-white border border-slate-700 rounded-md cursor-pointer"
                    >
                      {showCustomInput ? 'Hide Custom Input' : 'Custom Input'}
                    </button>
                    <button
                      type="button"
                      disabled={codingBusy || !judgeStatus.healthy}
                      onClick={() => handleRunCodingTask(activeTask)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-bold tracking-wide disabled:opacity-50 cursor-pointer whitespace-nowrap"
                    >
                      <Play className="w-3.5 h-3.5" />
                      {codingBusy ? 'RUNNING...' : 'RUN CODE'}
                    </button>
                  </div>
                </div>

                {showCustomInput && (
                  <div className="px-4 py-2.5 bg-[#0F172A]/80 border-b border-slate-800">
                    <label className="block text-[11px] font-mono text-slate-400 mb-1">
                      Custom Stdin (leave blank to run sample test cases):
                    </label>
                    <textarea
                      rows={2}
                      value={activeCodingState.customInput || ''}
                      onChange={(e) =>
                        setCodeByProblem((prev) => ({
                          ...prev,
                          [activeTask.id]: { ...activeCodingState, customInput: e.target.value }
                        }))
                      }
                      placeholder="Enter custom stdin input..."
                      className="w-full p-2 text-xs font-mono bg-[#0B1220] text-slate-100 border border-slate-700 rounded-lg"
                    />
                  </div>
                )}

                <div className="p-4 font-mono text-xs flex-1 overflow-y-auto space-y-3">
                  {!activeCodingOutput ? (
                    <p className="text-slate-400">
                      Terminal Idle. Click &quot;Run Code&quot; to evaluate your solution.
                    </p>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800">
                        <span
                          className={`font-bold ${
                            activeCodingOutput.verdict === 'ACCEPTED'
                              ? 'text-emerald-400'
                              : activeCodingOutput.verdict === 'PARTIAL_ACCEPTED'
                                ? 'text-sky-400'
                                : 'text-red-400'
                          }`}
                        >
                          Verdict: {activeCodingOutput.verdict}
                        </span>
                        <span className="text-slate-300 tabular-nums">
                          Passed {activeCodingOutput.passedCount}/{activeCodingOutput.totalCount} cases ·{' '}
                          {activeCodingOutput.executionTimeMs || 0}ms
                          {activeCodingOutput.memoryKb ? ` · ${activeCodingOutput.memoryKb}KB` : ''}
                        </span>
                      </div>

                      {activeCodingOutput.errorOutput && (
                        <pre className="p-3 rounded-lg bg-red-950/50 border border-red-800/70 text-red-200 whitespace-pre-wrap text-[11px]">
                          {activeCodingOutput.errorOutput}
                        </pre>
                      )}

                      <div className="space-y-1.5">
                        {(activeCodingOutput.testResults || []).map((tr, idx) => (
                          <div
                            key={tr.caseIndex ?? idx}
                            className="p-2.5 rounded-lg bg-[#111A2E] border border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                          >
                            <div className="space-y-0.5">
                              <p className="text-slate-200 font-semibold">
                                Case #{tr.caseIndex} {tr.isHidden ? '(Hidden Test Case)' : '(Sample)'}
                              </p>
                              {!tr.isHidden && (
                                <p className="text-slate-400">
                                  Expected: <span className="text-slate-200">{tr.expectedOutput || '(custom)'}</span>{' '}
                                  · Output:{' '}
                                  <span className={tr.passed ? 'text-emerald-400' : 'text-red-400'}>
                                    {tr.actualOutput || tr.error || '(empty)'}
                                  </span>
                                </p>
                              )}
                            </div>
                            <span
                              className={`font-bold ${tr.passed ? 'text-emerald-400' : 'text-red-400'}`}
                            >
                              {tr.passed ? 'PASS' : 'FAIL'}
                            </span>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              </div>
            </>
          ) : (
            /* RIGHT PANEL FOR QUIZ / SUBJECTIVE / TEXT-CODING QUESTIONS */
            activeQuestion && (
              <div className="bg-white border border-slate-200 rounded-2xl shadow-xs flex-1 flex flex-col overflow-hidden">
                <div className="px-5 py-3.5 bg-[#0F172A] text-white flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-bold tracking-wider">
                    {activeQuestion.type === 'CODING'
                      ? 'SOLUTION – NSAFE EDITOR'
                      : `RESPONSE WORKSPACE · ${activeQuestion.type}`}
                  </span>
                  <span className="text-[11px] font-mono text-emerald-400 font-semibold">
                    {saveStatus}
                  </span>
                </div>

                <div className="p-6 flex-1 space-y-4">
                  {['MCQ', 'TRUE_FALSE'].includes(activeQuestion.type) && (
                    <div className="space-y-3">
                      {(activeQuestion.options || []).map((opt) => {
                        const checked = (currentAns.selectedOptions || []).includes(opt.label);
                        return (
                          <label
                            key={opt.label}
                            className={`flex items-center gap-3.5 p-4 rounded-xl border cursor-pointer text-sm transition-colors ${
                              checked
                                ? 'border-[#2563EB] bg-blue-50/70 font-semibold text-[#0F172A]'
                                : 'border-slate-200 hover:bg-slate-50 text-[#0F172A]'
                            }`}
                          >
                            <input
                              type="radio"
                              name={`q-${activeQuestion._id}`}
                              checked={checked}
                              onChange={() => updateCurrentAnswer({ selectedOptions: [opt.label] })}
                              className="accent-[#2563EB]"
                            />
                            <span className="font-mono font-bold text-[#2563EB]">{opt.label}.</span>
                            <span>{opt.text}</span>
                          </label>
                        );
                      })}
                    </div>
                  )}

                  {activeQuestion.type === 'MULTI_SELECT' && (
                    <div className="space-y-3">
                      {(activeQuestion.options || []).map((opt) => {
                        const selected = currentAns.selectedOptions || [];
                        const checked = selected.includes(opt.label);
                        return (
                          <label
                            key={opt.label}
                            className={`flex items-center gap-3.5 p-4 rounded-xl border cursor-pointer text-sm transition-colors ${
                              checked
                                ? 'border-[#2563EB] bg-blue-50/70 font-semibold text-[#0F172A]'
                                : 'border-slate-200 hover:bg-slate-50 text-[#0F172A]'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => {
                                const next = checked
                                  ? selected.filter((v) => v !== opt.label)
                                  : [...selected, opt.label];
                                updateCurrentAnswer({ selectedOptions: next });
                              }}
                              className="accent-[#2563EB]"
                            />
                            <span className="font-mono font-bold text-[#2563EB]">{opt.label}.</span>
                            <span>{opt.text}</span>
                          </label>
                        );
                      })}
                    </div>
                  )}

                  {['SHORT_ANSWER', 'DESCRIPTIVE', 'CODING'].includes(activeQuestion.type) && (
                    <textarea
                      rows={12}
                      placeholder={
                        activeQuestion.type === 'CODING'
                          ? '// Write your code here...'
                          : 'Write your detailed academic response here...'
                      }
                      value={
                        activeQuestion.type === 'CODING'
                          ? currentAns.codeAnswer || ''
                          : currentAns.textAnswer || ''
                      }
                      onChange={(e) =>
                        activeQuestion.type === 'CODING'
                          ? updateCurrentAnswer({ codeAnswer: e.target.value })
                          : updateCurrentAnswer({ textAnswer: e.target.value })
                      }
                      className={`w-full p-4 text-sm border rounded-xl focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25 focus:border-[#2563EB] ${
                        activeQuestion.type === 'CODING'
                          ? 'font-mono bg-[#0F172A] text-slate-100 border-slate-700'
                          : 'bg-white text-[#0F172A] border-slate-200'
                      }`}
                    />
                  )}
                </div>
              </div>
            )
          )}
        </section>
      </div>

      {/* Bottom-Right Floating Live AI Monitoring Panel */}
      <FloatingProctorPanel
        videoRef={videoRef}
        proctoringEnabled={proctoringEnabled}
        cameraRequired={cameraRequired}
        cameraConnected={cameraGranted}
        audioEnabledByPolicy={audioEnabledByPolicy}
        audioGranted={audioGranted}
        audioLevel={audioLevel}
        audioStatus={audioStatus}
        microphoneStatus={microphoneStatus}
        audioError={audioError}
        onEnableAudio={requestOptionalAudio}
        monitoringStatus={monitoringStatus}
        activeWarning={panelWarning}
        guidance={panelGuidance}
        liveIndicators={liveIndicators}
        lastAnalyzedAt={lastAnalyzedAt}
        allowDrag={true}
      />

      {/* Centered Dynamic AI Violation / Technical / Behavioral Warning Modal */}
      <ViolationModal alert={activeAlertModal} onDismiss={handleAcknowledgeAlert} />

      {/* Candidate Transparent Monitoring History Modal */}
      <EventHistoryModal
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        counters={counters}
        events={eventHistory}
      />

      {/* Final Examination Submission Confirmation Modal */}
      <ConfirmModal
        open={confirmSubmitOpen}
        title="Submit Examination Attempt"
        message="Are you ready to submit your final examination attempt? You will not be able to modify answers afterward."
        confirmLabel="Submit Final Attempt"
        busy={submitting}
        onConfirm={() => handleFinalSubmit(false)}
        onCancel={() => setConfirmSubmitOpen(false)}
      />
    </ExamLayout>
  );
}
