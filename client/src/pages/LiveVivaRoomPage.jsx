import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  Brain,
  CheckCircle2,
  CircleDot,
  Clock,
  FileText,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  MonitorUp,
  PhoneOff,
  Radio,
  RefreshCw,
  Send,
  Settings2,
  ShieldCheck,
  Sparkles,
  Square,
  UserCheck,
  Video,
  VideoOff,
  Volume2,
  Wifi
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { api, getErrorMessage } from '../services/api.js';
import {
  acquireLocalMedia,
  checkWebRTCSupport,
  createAudioLevelMonitor,
  createLiveVivaWebRTCClient,
  listMediaDevices
} from '../services/viva/liveVivaWebRTC.js';
import { Button, ProgressBar, StatusIndicator } from '../components/ui/index.jsx';

function formatClock(totalSeconds) {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function qualityTone(quality) {
  if (quality === 'EXCELLENT' || quality === 'GOOD') return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/35';
  if (quality === 'FAIR' || quality === 'RECONNECTING') return 'bg-amber-500/20 text-amber-300 border-amber-500/35';
  return 'bg-rose-500/20 text-rose-300 border-rose-500/35';
}

export function LiveVivaRoomPage() {
  const { id: vivaId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { showToast } = useToast();

  const isFaculty = user?.role === 'FACULTY' || user?.role === 'ADMIN';
  const backPath = isFaculty ? '/faculty/viva' : '/student/viva';

  const [viva, setViva] = useState(null);
  const [policy, setPolicy] = useState({
    liveVivaEnabled: true,
    aiLedVivaEnabled: false,
    vivaRecordingAuthorized: false,
    turnConfigured: false
  });
  const [loading, setLoading] = useState(true);
  const [fatalError, setFatalError] = useState('');

  // Phase: PREJOIN | IN_ROOM | ENDED | REPLACED
  const [phase, setPhase] = useState('PREJOIN');
  const [joining, setJoining] = useState(false);

  // Local & remote media
  const [localStream, setLocalStream] = useState(null);
  const [remoteStream, setRemoteStream] = useState(null);
  const [cameraOn, setCameraOn] = useState(true);
  const [micOn, setMicOn] = useState(true);
  const [screenSharing, setScreenSharing] = useState(false);
  const [mediaWarning, setMediaWarning] = useState('');
  const [devices, setDevices] = useState({ cameras: [], microphones: [], speakers: [] });
  const [selectedCamera, setSelectedCamera] = useState('');
  const [selectedMic, setSelectedMic] = useState('');
  const [showDeviceMenu, setShowDeviceMenu] = useState(false);
  const [localAudioLevel, setLocalAudioLevel] = useState(0);
  const [localSpeaking, setLocalSpeaking] = useState(false);
  const [remoteSpeaking, setRemoteSpeaking] = useState(false);

  // Connection & peer state
  const [connectionState, setConnectionState] = useState('IDLE');
  const [connectionDetail, setConnectionDetail] = useState('Ready to verify camera and microphone.');
  const [peer, setPeer] = useState(null);
  const [networkStats, setNetworkStats] = useState({
    quality: 'GOOD',
    rttMs: null,
    lossPercent: 0,
    candidateType: 'p2p',
    usingRelay: false,
    iceConnectionState: 'new',
    connectionState: 'new'
  });

  // Session state
  const [vivaStatus, setVivaStatus] = useState('SCHEDULED');
  const [activePrompt, setActivePrompt] = useState('');
  const [transcript, setTranscript] = useState([]);
  const [allowStudentLeave, setAllowStudentLeave] = useState(false);
  const [recordingState, setRecordingState] = useState({
    recordingActive: false,
    facultyConsentRecording: false,
    studentConsentRecording: false
  });
  const [recordingUploadBusy, setRecordingUploadBusy] = useState(false);
  const [localRecordingSeconds, setLocalRecordingSeconds] = useState(0);
  const [remainingSeconds, setRemainingSeconds] = useState(null);
  const [endedMessage, setEndedMessage] = useState('');
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Faculty panel state (never rendered for Student)
  const [facultyTab, setFacultyTab] = useState('questions');
  const [aiBusy, setAiBusy] = useState(false);
  const [suggestInput, setSuggestInput] = useState('');
  const [manualTranscriptInput, setManualTranscriptInput] = useState('');
  const [speechListening, setSpeechListening] = useState(false);
  const [clipRecording, setClipRecording] = useState(false);
  const [privateNotes, setPrivateNotes] = useState('');
  const [notesSaving, setNotesSaving] = useState(false);
  const [finalScore, setFinalScore] = useState('');
  const [facultyRemarks, setFacultyRemarks] = useState('');
  const [publishOnEnd, setPublishOnEnd] = useState(true);
  const [completing, setCompleting] = useState(false);

  // Refs
  const roomContainerRef = useRef(null);
  const prejoinVideoRef = useRef(null);
  const localVideoRef = useRef(null);
  const remoteVideoRef = useRef(null);
  const rtcClientRef = useRef(null);
  const localStreamRef = useRef(null);
  const remoteStreamRef = useRef(null);
  const sessionRecorderRef = useRef(null);
  const sessionRecorderChunksRef = useRef([]);
  const sessionRecorderTimerRef = useRef(null);
  const sessionRecordSecondsRef = useRef(0);
  const speechRecRef = useRef(null);
  const sttClipRecorderRef = useRef(null);

  const support = useMemo(() => checkWebRTCSupport(), []);

  const loadViva = useCallback(async () => {
    setLoading(true);
    setFatalError('');
    try {
      const [vRes, pRes] = await Promise.all([
        api.get(`/ai/viva/${vivaId}`),
        api.get('/ai/viva/config/policy').catch(() => ({ data: { policy: {} } }))
      ]);
      const data = vRes.data.viva;
      setViva(data);
      setPolicy((prev) => ({ ...prev, ...(pRes.data.policy || {}) }));
      setVivaStatus(data.status || 'SCHEDULED');
      setActivePrompt(data.activePromptQuestion || '');
      setTranscript(Array.isArray(data.liveTranscript) ? data.liveTranscript : []);
      setAllowStudentLeave(Boolean(data.meetingConfig?.allowStudentLeave));
      setRecordingState({
        recordingActive: Boolean(data.meetingConfig?.recordingActive),
        facultyConsentRecording: Boolean(data.meetingConfig?.facultyConsentRecording),
        studentConsentRecording: Boolean(data.meetingConfig?.studentConsentRecording)
      });
      if (isFaculty) {
        setPrivateNotes(data.privateFacultyNotes || '');
        setFacultyRemarks(data.facultyRemarks || '');
        const suggested =
          data.facultyFinalScore ??
          data.aiEvaluationReport?.suggestedMarks ??
          data.aiSuggestedTotalScore ??
          '';
        setFinalScore(suggested !== null && suggested !== undefined ? String(suggested) : '');
      }
      if (['COMPLETED', 'REVIEWED', 'CANCELLED', 'MISSED'].includes(data.status)) {
        setPhase('ENDED');
        setEndedMessage(`This viva examination has ended (${data.status}).`);
      }
    } catch (err) {
      const msg = getErrorMessage(err);
      setFatalError(msg);
    } finally {
      setLoading(false);
    }
  }, [vivaId, isFaculty]);

  useEffect(() => {
    loadViva();
  }, [loadViva]);

  // Acquire local preview camera + mic on Pre-Join
  const initPreviewMedia = useCallback(
    async ({ videoDeviceId = '', audioDeviceId = '' } = {}) => {
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      const res = await acquireLocalMedia({
        video: true,
        audio: true,
        videoDeviceId,
        audioDeviceId
      });
      localStreamRef.current = res.stream;
      setLocalStream(res.stream);
      setCameraOn(res.cameraGranted);
      setMicOn(res.micGranted);
      setMediaWarning(res.errorMessage || '');
      const list = await listMediaDevices();
      setDevices(list);
      if (!videoDeviceId && list.cameras[0]) setSelectedCamera(list.cameras[0].deviceId);
      if (!audioDeviceId && list.microphones[0]) setSelectedMic(list.microphones[0].deviceId);
    },
    []
  );

  useEffect(() => {
    if (!loading && !fatalError && phase === 'PREJOIN') {
      initPreviewMedia();
    }
  }, [loading, fatalError, phase, initPreviewMedia]);

  // Attach localStream to whichever <video> is mounted
  useEffect(() => {
    if (prejoinVideoRef.current && localStream) {
      prejoinVideoRef.current.srcObject = localStream;
    }
    if (localVideoRef.current && localStream) {
      localVideoRef.current.srcObject = localStream;
    }
  }, [localStream, phase]);

  // Attach remoteStream to remote <video>
  useEffect(() => {
    remoteStreamRef.current = remoteStream;
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = remoteStream || null;
      if (remoteStream) {
        remoteVideoRef.current.play?.().catch(() => {});
      }
    }
  }, [remoteStream, phase]);

  // Audio level monitor for local mic
  useEffect(() => {
    if (!localStream || !micOn) {
      setLocalAudioLevel(0);
      setLocalSpeaking(false);
      return undefined;
    }
    const monitor = createAudioLevelMonitor(localStream, ({ level, speaking }) => {
      setLocalAudioLevel(level);
      setLocalSpeaking(speaking);
    });
    return () => monitor.stop();
  }, [localStream, micOn]);

  // Audio level monitor for remote peer active-speaker ring
  useEffect(() => {
    if (!remoteStream) {
      setRemoteSpeaking(false);
      return undefined;
    }
    const monitor = createAudioLevelMonitor(remoteStream, ({ speaking }) => {
      setRemoteSpeaking(speaking);
    });
    return () => monitor.stop();
  }, [remoteStream]);

  // Live examination countdown timer
  useEffect(() => {
    if (!viva || phase !== 'IN_ROOM') return undefined;
    const durationSec = Math.max(1, Number(viva.durationMinutes || 20)) * 60;
    const startTs = viva.startedAt ? new Date(viva.startedAt).getTime() : Date.now();

    const tick = () => {
      const elapsed = Math.floor((Date.now() - startTs) / 1000);
      setRemainingSeconds(Math.max(0, durationSec - elapsed));
    };
    tick();
    const interval = window.setInterval(tick, 1000);
    return () => window.clearInterval(interval);
  }, [viva, phase]);

  // Stop speech recognition & session recorder on unmount
  useEffect(() => {
    return () => {
      if (speechRecRef.current) {
        try {
          speechRecRef.current.stop();
        } catch {
          // ignore
        }
      }
      if (sessionRecorderTimerRef.current) {
        window.clearInterval(sessionRecorderTimerRef.current);
      }
      if (sessionRecorderRef.current && sessionRecorderRef.current.state !== 'inactive') {
        try {
          sessionRecorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      if (rtcClientRef.current) {
        rtcClientRef.current.leave('Browser closed or navigated away.');
        rtcClientRef.current = null;
      }
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((t) => t.stop());
        localStreamRef.current = null;
      }
    };
  }, []);

  const handlePrejoinToggleCam = () => {
    const next = !cameraOn;
    setCameraOn(next);
    localStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = next;
    });
  };

  const handlePrejoinToggleMic = () => {
    const next = !micOn;
    setMicOn(next);
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = next;
    });
  };

  const handleJoinRoom = async () => {
    if (joining) return;
    setJoining(true);
    try {
      const client = createLiveVivaWebRTCClient({
        vivaId,
        localStream: localStreamRef.current,
        initialMediaState: { cameraOn, micOn, screenSharing: false },
        onRemoteStream: (stream) => setRemoteStream(stream),
        onConnectionChange: ({ state, detail, turnConfigured }) => {
          setConnectionState(state);
          if (detail) setConnectionDetail(detail);
          if (turnConfigured !== undefined) {
            setPolicy((prev) => ({ ...prev, turnConfigured }));
          }
        },
        onPeerChange: (p) => setPeer(p),
        onPeerMediaChange: (p) => setPeer(p),
        onStatusUpdated: (st) => {
          setVivaStatus(st);
          setViva((prev) => (prev ? { ...prev, status: st, startedAt: prev.startedAt || new Date().toISOString() } : prev));
        },
        onQuestionPrompt: (payload) => {
          if (payload?.question) {
            setActivePrompt(payload.question);
          }
        },
        onTranscriptEntry: (entry) => {
          setTranscript((prev) => {
            if (prev.some((item) => item.entryId === entry.entryId)) return prev;
            return [...prev, entry];
          });
        },
        onRecordingState: (state) => {
          setRecordingState({
            recordingActive: Boolean(state.recordingActive),
            facultyConsentRecording: Boolean(state.facultyConsentRecording),
            studentConsentRecording: Boolean(state.studentConsentRecording)
          });
          if (!state.recordingActive && sessionRecorderRef.current?.state === 'recording') {
            sessionRecorderRef.current.stop();
          }
        },
        onPolicyUpdated: (payload) => {
          if (payload?.allowStudentLeave !== undefined) {
            setAllowStudentLeave(Boolean(payload.allowStudentLeave));
          }
        },
        onFacultyNotice: (payload) => {
          if (payload?.message) {
            showToast(payload.message, 'info');
          }
        },
        onNetworkStats: (stats) => setNetworkStats(stats),
        onSessionEnded: (payload) => {
          setPhase('ENDED');
          setEndedMessage(payload?.reason || 'The faculty examiner has ended this live viva examination.');
          loadViva();
        },
        onSessionReplaced: (payload) => {
          setPhase('REPLACED');
          setEndedMessage(payload?.reason || 'This viva room was opened in another browser tab.');
        },
        onError: (_code, msg) => {
          if (msg) showToast(msg, 'warning');
        }
      });

      rtcClientRef.current = client;
      const result = await client.connect();
      if (result?.tokenData?.viva) {
        setViva(result.tokenData.viva);
      }
      setPhase('IN_ROOM');
      showToast('Connected to live two-way viva room.', 'success');
    } catch (err) {
      if (rtcClientRef.current) {
        rtcClientRef.current.leave('Join failed.');
        rtcClientRef.current = null;
      }
      showToast(getErrorMessage(err), 'error');
    } finally {
      setJoining(false);
    }
  };

  const handleToggleMic = () => {
    const next = !micOn;
    setMicOn(next);
    rtcClientRef.current?.setMicEnabled(next);
  };

  const handleToggleCam = () => {
    const next = !cameraOn;
    setCameraOn(next);
    rtcClientRef.current?.setCameraEnabled(next);
  };

  const handleSwitchDevice = async (type, deviceId) => {
    try {
      if (type === 'camera') setSelectedCamera(deviceId);
      if (type === 'mic') setSelectedMic(deviceId);
      if (phase === 'PREJOIN') {
        await initPreviewMedia({
          videoDeviceId: type === 'camera' ? deviceId : selectedCamera,
          audioDeviceId: type === 'mic' ? deviceId : selectedMic
        });
      } else if (rtcClientRef.current) {
        const updatedStream = await rtcClientRef.current.switchDevice({
          videoDeviceId: type === 'camera' ? deviceId : '',
          audioDeviceId: type === 'mic' ? deviceId : ''
        });
        localStreamRef.current = updatedStream;
        setLocalStream(new MediaStream(updatedStream.getTracks()));
      }
      showToast('Media device switched.', 'success');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const handleToggleScreenShare = async () => {
    if (!rtcClientRef.current) return;
    try {
      if (screenSharing) {
        await rtcClientRef.current.stopScreenShare();
        setScreenSharing(false);
      } else {
        await rtcClientRef.current.startScreenShare();
        setScreenSharing(true);
      }
    } catch (err) {
      showToast(getErrorMessage(err), 'warning');
    }
  };

  const handleConsentChange = async (consentValue) => {
    try {
      const res = await api.post(`/ai/viva/${vivaId}/recording-consent`, {
        consent: Boolean(consentValue)
      });
      const cfg = res.data.meetingConfig || {};
      setRecordingState({
        recordingActive: Boolean(cfg.recordingActive),
        facultyConsentRecording: Boolean(cfg.facultyConsentRecording),
        studentConsentRecording: Boolean(cfg.studentConsentRecording)
      });
      showToast(
        consentValue ? 'Recording consent granted.' : 'Recording consent withdrawn.',
        'info'
      );
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const handleToggleRecording = async () => {
    if (!isFaculty) return;
    if (recordingState.recordingActive) {
      if (sessionRecorderRef.current && sessionRecorderRef.current.state !== 'inactive') {
        sessionRecorderRef.current.stop();
      } else {
        await api.post(`/ai/viva/${vivaId}/recording-consent`, {
          consent: recordingState.facultyConsentRecording,
          recordingActive: false
        });
      }
      return;
    }

    if (!policy.vivaRecordingAuthorized) {
      showToast('Recording is not authorized by institutional policy.', 'warning');
      return;
    }
    if (!recordingState.studentConsentRecording) {
      showToast('Student must explicitly grant recording consent before recording can start.', 'warning');
      return;
    }
    const RecorderCtor = window.MediaRecorder;
    if (!RecorderCtor) {
      showToast('MediaRecorder is unavailable in this browser.', 'warning');
      return;
    }

    try {
      await api.post(`/ai/viva/${vivaId}/recording-consent`, {
        consent: true,
        recordingActive: true
      });

      // Combine available video/audio tracks (prefer student remote video + mixed audio)
      const tracks = [];
      const remVideo = remoteStreamRef.current?.getVideoTracks?.()[0];
      const locVideo = localStreamRef.current?.getVideoTracks?.()[0];
      if (remVideo) tracks.push(remVideo);
      else if (locVideo) tracks.push(locVideo);

      const remAudio = remoteStreamRef.current?.getAudioTracks?.()[0];
      const locAudio = localStreamRef.current?.getAudioTracks?.()[0];
      if (remAudio) tracks.push(remAudio);
      else if (locAudio) tracks.push(locAudio);

      const combined = new MediaStream(tracks);
      const mimeType = RecorderCtor.isTypeSupported('video/webm;codecs=vp8,opus')
        ? 'video/webm;codecs=vp8,opus'
        : RecorderCtor.isTypeSupported('video/webm')
          ? 'video/webm'
          : '';
      const recorder = mimeType ? new RecorderCtor(combined, { mimeType }) : new RecorderCtor(combined);
      sessionRecorderChunksRef.current = [];
      sessionRecordSecondsRef.current = 0;
      setLocalRecordingSeconds(0);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) sessionRecorderChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        if (sessionRecorderTimerRef.current) {
          window.clearInterval(sessionRecorderTimerRef.current);
          sessionRecorderTimerRef.current = null;
        }
        const durationSec = sessionRecordSecondsRef.current;
        const blob = new Blob(sessionRecorderChunksRef.current, {
          type: (recorder.mimeType || 'video/webm').split(';')[0]
        });
        if (blob.size < 200) {
          await api
            .post(`/ai/viva/${vivaId}/recording-consent`, { consent: true, recordingActive: false })
            .catch(() => {});
          return;
        }
        setRecordingUploadBusy(true);
        try {
          const fd = new FormData();
          fd.append('recording', blob, `viva-${vivaId}.webm`);
          fd.append('durationSeconds', String(durationSec));
          await api.post(`/ai/viva/${vivaId}/recordings`, fd, {
            headers: { 'Content-Type': 'multipart/form-data' }
          });
          showToast('Consented viva recording saved securely.', 'success');
        } catch (uploadErr) {
          showToast(getErrorMessage(uploadErr), 'error');
        } finally {
          setRecordingUploadBusy(false);
        }
      };

      sessionRecorderRef.current = recorder;
      recorder.start(1000);
      sessionRecorderTimerRef.current = window.setInterval(() => {
        sessionRecordSecondsRef.current += 1;
        setLocalRecordingSeconds(sessionRecordSecondsRef.current);
      }, 1000);
      showToast('Consented viva recording started.', 'info');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  // Faculty AI Actions
  const handleGenerateQuestions = async () => {
    setAiBusy(true);
    try {
      const res = await api.post(`/ai/viva/${vivaId}/syllabus-questions`, {
        count: viva?.maxQuestions || 5
      });
      setViva(res.data.viva);
      showToast(`Generated ${res.data.generated?.length || 0} syllabus viva questions.`, 'success');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setAiBusy(false);
    }
  };

  const handleAskQuestionInRoom = async (questionId) => {
    try {
      const res = await api.post(`/ai/viva/${vivaId}/questions/${questionId}/ask`);
      setViva(res.data.viva);
      setActivePrompt(res.data.question?.question || '');
      showToast('Question displayed to student in live room.', 'success');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const handleSuggestFollowUp = async () => {
    setAiBusy(true);
    try {
      const res = await api.post(`/ai/viva/${vivaId}/ai-suggest`, {
        latestAnswer: suggestInput,
        currentQuestion: activePrompt
      });
      setViva(res.data.viva);
      setSuggestInput('');
      showToast('AI follow-up suggestions generated.', 'success');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setAiBusy(false);
    }
  };

  const handleGenerateAIReport = async () => {
    setAiBusy(true);
    try {
      const res = await api.post(`/ai/viva/${vivaId}/ai-report`);
      setViva(res.data.viva);
      if (res.data.report?.suggestedMarks !== undefined && finalScore === '') {
        setFinalScore(String(res.data.report.suggestedMarks));
      }
      showToast('AI advisory viva evaluation report generated.', 'success');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setAiBusy(false);
    }
  };

  const handleSaveNotes = async () => {
    setNotesSaving(true);
    try {
      const res = await api.patch(`/ai/viva/${vivaId}/notes`, {
        privateFacultyNotes: privateNotes
      });
      setViva((prev) => (prev ? { ...prev, privateFacultyNotes: res.data.viva.privateFacultyNotes } : prev));
      showToast('Private evaluation notes saved.', 'success');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setNotesSaving(false);
    }
  };

  const handleAddManualTranscript = async (e) => {
    e.preventDefault();
    if (!manualTranscriptInput.trim()) return;
    try {
      await api.post(`/ai/viva/${vivaId}/transcript`, {
        text: manualTranscriptInput.trim(),
        source: 'MANUAL'
      });
      setManualTranscriptInput('');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const handleToggleSpeechCaptions = () => {
    const SpeechCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechCtor) {
      showToast('Browser live speech recognition is unavailable — use Gemini Audio Clip transcription instead.', 'warning');
      return;
    }
    if (speechListening && speechRecRef.current) {
      speechRecRef.current.stop();
      setSpeechListening(false);
      return;
    }
    const rec = new SpeechCtor();
    rec.continuous = true;
    rec.interimResults = false;
    rec.lang = 'en-US';
    rec.onresult = (event) => {
      const last = event.results[event.results.length - 1];
      if (last?.isFinal && last[0]?.transcript) {
        api
          .post(`/ai/viva/${vivaId}/transcript`, {
            text: last[0].transcript.trim(),
            source: 'WEB_SPEECH'
          })
          .catch(() => {});
      }
    };
    rec.onerror = () => setSpeechListening(false);
    rec.onend = () => setSpeechListening(false);
    speechRecRef.current = rec;
    rec.start();
    setSpeechListening(true);
    showToast('Live speech transcription active.', 'info');
  };

  const handleCaptureGeminiSTT = () => {
    const RecorderCtor = window.MediaRecorder;
    const targetAudioTrack =
      remoteStreamRef.current?.getAudioTracks?.()[0] || localStreamRef.current?.getAudioTracks?.()[0];
    if (!RecorderCtor || !targetAudioTrack) {
      showToast('No live audio track available to transcribe.', 'warning');
      return;
    }
    if (clipRecording && sttClipRecorderRef.current?.state === 'recording') {
      sttClipRecorderRef.current.stop();
      return;
    }
    const audioStream = new MediaStream([targetAudioTrack]);
    const mime = RecorderCtor.isTypeSupported('audio/webm') ? 'audio/webm' : '';
    const rec = mime ? new RecorderCtor(audioStream, { mimeType: mime }) : new RecorderCtor(audioStream);
    const chunks = [];
    rec.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };
    rec.onstop = async () => {
      setClipRecording(false);
      const blob = new Blob(chunks, { type: (rec.mimeType || 'audio/webm').split(';')[0] });
      if (blob.size < 200) return;
      setAiBusy(true);
      try {
        const fd = new FormData();
        fd.append('audio', blob, 'live-clip.webm');
        fd.append('speakerRole', remoteStreamRef.current?.getAudioTracks?.()[0] ? 'STUDENT' : 'FACULTY');
        const res = await api.post(`/ai/viva/${vivaId}/live-transcribe`, fd, {
          headers: { 'Content-Type': 'multipart/form-data' }
        });
        if (res.data.transcript) {
          showToast('Audio clip transcribed via Gemini STT.', 'success');
        }
      } catch (err) {
        showToast(getErrorMessage(err), 'error');
      } finally {
        setAiBusy(false);
      }
    };
    sttClipRecorderRef.current = rec;
    rec.start();
    setClipRecording(true);
    window.setTimeout(() => {
      if (rec.state === 'recording') rec.stop();
    }, 10000);
  };

  const handleFacultyAllowLeaveToggle = async () => {
    const next = !allowStudentLeave;
    const ack = await rtcClientRef.current?.sendFacultyControl('ALLOW_LEAVE', { allowStudentLeave: next });
    if (ack?.ok) {
      setAllowStudentLeave(next);
      showToast(next ? 'Student is now permitted to leave the room.' : 'Student leave locked during active viva.', 'info');
    }
  };

  const handleRequestStudentUnmute = async () => {
    const ack = await rtcClientRef.current?.sendFacultyControl('REQUEST_UNMUTE');
    if (ack?.ok) showToast('Unmute request sent to student.', 'info');
  };

  const handleCompleteAndEvaluate = async (e) => {
    if (e) e.preventDefault();
    setCompleting(true);
    try {
      if (sessionRecorderRef.current?.state === 'recording') {
        sessionRecorderRef.current.stop();
      }
      const payload = {
        privateFacultyNotes: privateNotes,
        facultyRemarks,
        publish: publishOnEnd
      };
      if (finalScore !== '' && finalScore !== null) {
        payload.facultyFinalScore = Number(finalScore);
      }
      const res = await api.post(`/ai/viva/${vivaId}/complete-evaluate`, payload);
      setViva(res.data.viva);
      rtcClientRef.current?.leave('Viva completed and evaluated by faculty.');
      setPhase('ENDED');
      setEndedMessage(
        payload.facultyFinalScore !== undefined
          ? `Viva completed. Official Faculty Score: ${res.data.viva.facultyFinalScore}/${res.data.viva.maxTotalScore}.`
          : 'Live viva session ended. You can finalize marks from the Viva dashboard.'
      );
      showToast('Viva completed and saved.', 'success');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setCompleting(false);
    }
  };

  const handleStudentLeave = () => {
    if (!isFaculty && !allowStudentLeave && phase === 'IN_ROOM' && vivaStatus === 'LIVE') {
      showToast('Please wait for your faculty examiner to end the viva or permit leaving.', 'warning');
      return;
    }
    rtcClientRef.current?.leave('Participant exited viva room.');
    navigate(backPath);
  };

  const handleToggleFullscreen = () => {
    if (!document.fullscreenElement) {
      roomContainerRef.current?.requestFullscreen?.().then(() => setIsFullscreen(true)).catch(() => {});
    } else {
      document.exitFullscreen?.().then(() => setIsFullscreen(false)).catch(() => {});
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#0A101E] text-slate-200 flex items-center justify-center">
        <div className="text-center space-y-2">
          <Radio className="w-8 h-8 text-indigo-400 mx-auto animate-pulse" />
          <p className="text-sm font-medium">Preparing secure Live Video Viva room...</p>
        </div>
      </div>
    );
  }

  if (fatalError || !viva) {
    return (
      <div className="min-h-screen bg-[#0A101E] text-slate-100 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#111827] border border-slate-800 rounded-2xl p-6 space-y-4 text-center">
          <AlertTriangle className="w-10 h-10 text-rose-400 mx-auto" />
          <h1 className="text-lg font-bold" data-testid="viva-access-error">
            Unable to Open Viva Room
          </h1>
          <p className="text-sm text-slate-300">{fatalError || 'Viva session not found or access denied.'}</p>
          <Button variant="primary" onClick={() => navigate(backPath)}>
            <ArrowLeft className="w-4 h-4" />
            Return to Viva Dashboard
          </Button>
        </div>
      </div>
    );
  }

  // ==================== PRE-JOIN CAMERA & MICROPHONE TEST LOBBY ====================
  if (phase === 'PREJOIN') {
    const myConsent = isFaculty
      ? recordingState.facultyConsentRecording
      : recordingState.studentConsentRecording;

    return (
      <div className="min-h-screen bg-[#0A101E] text-slate-100 flex flex-col">
        <header className="h-16 px-6 border-b border-slate-800/80 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => navigate(backPath)}
              className="p-2 rounded-xl bg-slate-800/70 hover:bg-slate-800 text-slate-300 cursor-pointer"
              aria-label="Back to Viva dashboard"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div>
              <p className="text-xs font-mono uppercase tracking-wider text-cyan-400">
                NSAFEE Live Video Viva · {viva.roomCode}
              </p>
              <h1 className="text-base font-bold text-white">{viva.title}</h1>
            </div>
          </div>
          <StatusIndicator label={vivaStatus} tone={vivaStatus === 'LIVE' ? 'success' : 'primary'} />
        </header>

        <main className="flex-1 max-w-5xl w-full mx-auto px-6 py-8 grid lg:grid-cols-12 gap-6 items-start">
          {/* Camera & Mic Preview */}
          <div className="lg:col-span-7 bg-[#111827] border border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-white">Pre-Join Camera &amp; Microphone Check</h2>
              <span className="text-xs text-slate-400">
                {support.supported ? 'WebRTC Ready' : 'WebRTC Unsupported'}
              </span>
            </div>

            {!support.supported && (
              <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/35 text-xs text-rose-200">
                Your browser does not support live WebRTC video/audio. Please use a modern Chromium, Firefox, or Safari browser.
              </div>
            )}

            {mediaWarning && (
              <div className="p-3 rounded-xl bg-amber-500/15 border border-amber-500/35 text-xs text-amber-200 flex items-center justify-between gap-3">
                <span>{mediaWarning}</span>
                <Button size="xs" variant="outline" onClick={() => initPreviewMedia()}>
                  Retry Devices
                </Button>
              </div>
            )}

            <div className="relative aspect-video bg-slate-950 rounded-xl overflow-hidden border border-slate-800">
              <video
                ref={prejoinVideoRef}
                autoPlay
                muted
                playsInline
                data-testid="viva-prejoin-video"
                className={`w-full h-full object-cover ${!cameraOn || !localStream ? 'opacity-0' : 'opacity-100'}`}
              />
              {(!cameraOn || !localStream) && (
                <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-400 gap-2">
                  <VideoOff className="w-10 h-10" />
                  <p className="text-xs">Camera preview off</p>
                </div>
              )}
              <div className="absolute bottom-3 left-3 flex items-center gap-2 bg-slate-950/80 backdrop-blur-xs px-3 py-1.5 rounded-lg text-xs">
                <Volume2 className={`w-3.5 h-3.5 ${localSpeaking ? 'text-emerald-400' : 'text-slate-400'}`} />
                <div className="w-28 h-2 bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-emerald-400 transition-all duration-150"
                    style={{ width: `${micOn ? Math.max(4, localAudioLevel) : 0}%` }}
                  />
                </div>
                <span className="text-[11px] text-slate-300">{micOn ? 'Mic Live' : 'Muted'}</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handlePrejoinToggleMic}
                  className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 cursor-pointer ${
                    micOn ? 'bg-slate-800 text-white hover:bg-slate-700' : 'bg-rose-600 text-white'
                  }`}
                >
                  {micOn ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
                  {micOn ? 'Mic On' : 'Mic Muted'}
                </button>
                <button
                  type="button"
                  onClick={handlePrejoinToggleCam}
                  className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 cursor-pointer ${
                    cameraOn ? 'bg-slate-800 text-white hover:bg-slate-700' : 'bg-rose-600 text-white'
                  }`}
                >
                  {cameraOn ? <Video className="w-4 h-4" /> : <VideoOff className="w-4 h-4" />}
                  {cameraOn ? 'Camera On' : 'Camera Off'}
                </button>
              </div>
              <button
                type="button"
                onClick={() => initPreviewMedia({ videoDeviceId: selectedCamera, audioDeviceId: selectedMic })}
                className="text-xs text-cyan-400 hover:text-cyan-300 flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Refresh Devices
              </button>
            </div>

            <div className="grid sm:grid-cols-2 gap-3 pt-1">
              <label className="text-xs space-y-1">
                <span className="text-slate-400 block">Camera Device</span>
                <select
                  value={selectedCamera}
                  onChange={(e) => handleSwitchDevice('camera', e.target.value)}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-100"
                >
                  {devices.cameras.length === 0 ? (
                    <option value="">Default Camera</option>
                  ) : (
                    devices.cameras.map((d, i) => (
                      <option key={d.deviceId || i} value={d.deviceId}>
                        {d.label || `Camera ${i + 1}`}
                      </option>
                    ))
                  )}
                </select>
              </label>
              <label className="text-xs space-y-1">
                <span className="text-slate-400 block">Microphone Device</span>
                <select
                  value={selectedMic}
                  onChange={(e) => handleSwitchDevice('mic', e.target.value)}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-100"
                >
                  {devices.microphones.length === 0 ? (
                    <option value="">Default Microphone</option>
                  ) : (
                    devices.microphones.map((d, i) => (
                      <option key={d.deviceId || i} value={d.deviceId}>
                        {d.label || `Microphone ${i + 1}`}
                      </option>
                    ))
                  )}
                </select>
              </label>
            </div>
          </div>

          {/* Viva Brief & Join Card */}
          <div className="lg:col-span-5 bg-[#111827] border border-slate-800 rounded-2xl p-5 space-y-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-indigo-400">
                {isFaculty ? 'Examiner Admission' : 'Candidate Admission'}
              </p>
              <h2 className="text-lg font-bold text-white mt-1">{viva.subjectId?.code} — {viva.subjectId?.name}</h2>
            </div>

            <dl className="grid grid-cols-2 gap-3 text-xs bg-slate-900/80 border border-slate-800 rounded-xl p-3.5">
              <div>
                <dt className="text-slate-400">Examiner</dt>
                <dd className="font-semibold text-white mt-0.5">{viva.facultyId?.name || 'Faculty'}</dd>
              </div>
              <div>
                <dt className="text-slate-400">Candidate</dt>
                <dd className="font-semibold text-white mt-0.5">{viva.studentId?.name || 'Student'}</dd>
              </div>
              <div>
                <dt className="text-slate-400">Viva Mode</dt>
                <dd className="font-semibold text-cyan-300 mt-0.5">{String(viva.vivaMode || 'AI_ASSISTED').replace(/_/g, ' ')}</dd>
              </div>
              <div>
                <dt className="text-slate-400">Duration / Marks</dt>
                <dd className="font-semibold text-white mt-0.5">{viva.durationMinutes || 20} min · {viva.maxTotalScore} pts</dd>
              </div>
            </dl>

            {viva.instructions && (
              <div className="p-3.5 rounded-xl bg-slate-900/60 border border-slate-800 text-xs text-slate-300 space-y-1">
                <p className="font-semibold text-white">Examination Instructions</p>
                <p className="whitespace-pre-line">{viva.instructions}</p>
              </div>
            )}

            {viva.meetingConfig?.recordingRequested && policy.vivaRecordingAuthorized && (
              <label className="flex items-start gap-2.5 p-3 rounded-xl bg-indigo-500/10 border border-indigo-500/30 text-xs text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(myConsent)}
                  onChange={(e) => handleConsentChange(e.target.checked)}
                  className="mt-0.5 accent-indigo-500"
                />
                <span>
                  I consent to authorized session recording for academic review. Recording starts only after both faculty and student consent and shows a visible indicator.
                </span>
              </label>
            )}

            <Button
              variant="primary"
              size="lg"
              loading={joining}
              disabled={!support.hasRTC}
              onClick={handleJoinRoom}
              data-testid="viva-prejoin-btn"
              className="w-full"
            >
              <Video className="w-4 h-4" />
              {isFaculty ? 'Enter & Start Live Viva Room' : 'Join Live Viva Room'}
            </Button>

            <p className="text-[11px] text-slate-400 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              Encrypted peer-to-peer WebRTC audio/video protected by authenticated room tokens.
            </p>
          </div>
        </main>
      </div>
    );
  }

  // ==================== ENDED / REPLACED SCREEN ====================
  if (phase === 'ENDED' || phase === 'REPLACED') {
    return (
      <div className="min-h-screen bg-[#0A101E] text-slate-100 flex items-center justify-center p-6">
        <div className="max-w-lg w-full bg-[#111827] border border-slate-800 rounded-2xl p-7 space-y-5 text-center">
          <CheckCircle2 className="w-12 h-12 text-emerald-400 mx-auto" />
          <h1 className="text-xl font-bold text-white" data-testid="viva-ended-heading">
            {phase === 'REPLACED' ? 'Session Moved to Another Tab' : 'Live Video Viva Completed'}
          </h1>
          <p className="text-sm text-slate-300">{endedMessage}</p>
          {!isFaculty && viva.published && viva.facultyFinalScore !== null && viva.facultyFinalScore !== undefined && (
            <div
              className="p-4 rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-sm text-emerald-200 space-y-1"
              data-testid="student-published-score"
            >
              <p className="font-bold">
                Official Faculty Score: {viva.facultyFinalScore} / {viva.maxTotalScore}
              </p>
              {viva.facultyRemarks && <p className="text-xs">Remarks: {viva.facultyRemarks}</p>}
            </div>
          )}
          <div className="flex justify-center gap-3">
            {phase === 'REPLACED' && (
              <Button variant="outline" onClick={() => setPhase('PREJOIN')}>
                Reconnect Here
              </Button>
            )}
            <Button variant="primary" onClick={() => navigate(backPath)}>
              <ArrowLeft className="w-4 h-4" />
              Return to Viva Dashboard
            </Button>
          </div>
        </div>
      </div>
    );
  }

  // ==================== ACTIVE LIVE TWO-WAY VIDEO VIVA ROOM ====================
  const myConsent = isFaculty
    ? recordingState.facultyConsentRecording
    : recordingState.studentConsentRecording;
  const bothConsented = recordingState.facultyConsentRecording && recordingState.studentConsentRecording;
  const isTimeLow = remainingSeconds !== null && remainingSeconds <= 180;

  return (
    <div ref={roomContainerRef} className="h-screen bg-[#0A101E] text-slate-100 flex flex-col overflow-hidden">
      {/* Top Examination Bar */}
      <header className="h-14 px-4 border-b border-slate-800/90 bg-[#0D1322] flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-indigo-600 flex items-center justify-center font-bold text-xs text-white shrink-0">
            NS
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-bold text-white truncate">{viva.title}</h1>
              <span className="hidden sm:inline-block text-[11px] font-mono px-2 py-0.5 rounded bg-slate-800 text-cyan-300">
                {viva.subjectId?.code} · {viva.roomCode}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 truncate" data-testid="viva-connection-status">
              {connectionState} — {connectionDetail}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {recordingState.recordingActive && (
            <span
              data-testid="viva-rec-indicator"
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-600/25 border border-rose-500/60 text-rose-200 text-xs font-bold"
            >
              <CircleDot className="w-3.5 h-3.5 text-rose-400 animate-pulse" />
              REC {localRecordingSeconds > 0 ? formatClock(localRecordingSeconds) : 'ACTIVE'}
            </span>
          )}

          {remainingSeconds !== null && (
            <span
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border font-mono text-xs tabular-nums ${
                isTimeLow
                  ? 'bg-amber-500/20 border-amber-500/50 text-amber-200'
                  : 'bg-slate-800/80 border-slate-700 text-slate-200'
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              {formatClock(remainingSeconds)}
            </span>
          )}

          <span
            className={`hidden md:flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-semibold ${qualityTone(networkStats.quality)}`}
            title={`ICE: ${networkStats.iceConnectionState} · RTT: ${networkStats.rttMs ?? '--'}ms`}
          >
            <Wifi className="w-3.5 h-3.5" />
            {networkStats.quality}
            {networkStats.rttMs !== null ? ` · ${networkStats.rttMs}ms` : ''}
            {networkStats.usingRelay ? ' (TURN)' : ''}
          </span>

          <button
            type="button"
            onClick={() => rtcClientRef.current?.reconnect()}
            className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
            title="Reconnect WebRTC stream"
            aria-label="Reconnect media"
          >
            <RefreshCw className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={handleToggleFullscreen}
            className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
            title="Toggle fullscreen"
            aria-label="Toggle fullscreen"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Main Split Workspace: Video Stage + Role-Aware Side Panel */}
      <div className="flex-1 min-h-0 grid lg:grid-cols-12 overflow-hidden">
        {/* Video Stage */}
        <section className="lg:col-span-8 flex flex-col min-h-0 p-4 gap-3 relative">
          {/* Active Question Prompt Banner */}
          {activePrompt && (
            <div
              data-testid="viva-active-question-banner"
              className="px-4 py-2.5 rounded-xl bg-indigo-600/20 border border-indigo-400/40 text-sm text-indigo-100 flex items-start gap-2.5 shrink-0"
            >
              <Sparkles className="w-4 h-4 text-cyan-300 mt-0.5 shrink-0" />
              <div>
                <span className="text-[11px] uppercase tracking-wider font-semibold text-cyan-300 block">
                  Current Viva Question
                </span>
                <p className="font-medium">{activePrompt}</p>
              </div>
            </div>
          )}

          {/* Primary Remote Video Frame */}
          <div
            className={`relative flex-1 min-h-[260px] bg-slate-950 rounded-2xl overflow-hidden border-2 transition-colors ${
              remoteSpeaking ? 'border-emerald-400 shadow-[0_0_24px_rgba(16,185,129,0.22)]' : 'border-slate-800'
            }`}
          >
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              data-testid="viva-remote-video"
              className={`w-full h-full object-cover ${
                !remoteStream || peer?.mediaState?.cameraOn === false ? 'opacity-0' : 'opacity-100'
              }`}
            />

            {(!remoteStream || peer?.mediaState?.cameraOn === false) && (
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-6">
                <div className="w-16 h-16 rounded-2xl bg-slate-800 border border-slate-700 flex items-center justify-center text-xl font-bold text-indigo-300 mb-3">
                  {(peer?.name || (isFaculty ? viva.studentId?.name : viva.facultyId?.name) || 'P')
                    .slice(0, 2)
                    .toUpperCase()}
                </div>
                <p className="text-sm font-semibold text-white">
                  {peer
                    ? peer.mediaState?.cameraOn === false
                      ? `${peer.name} turned their camera off`
                      : `Connecting video stream with ${peer.name}...`
                    : `Waiting for ${isFaculty ? viva.studentId?.name || 'student' : viva.facultyId?.name || 'faculty examiner'} to join...`}
                </p>
                <p className="text-xs text-slate-400 mt-1">{connectionDetail}</p>
              </div>
            )}

            {/* Remote Peer Status Badge */}
            <div
              data-testid="viva-remote-peer-badge"
              className="absolute bottom-3 left-3 flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-950/80 backdrop-blur-xs border border-slate-800 text-xs"
            >
              <span className={`w-2 h-2 rounded-full ${peer ? 'bg-emerald-400' : 'bg-amber-400'}`} />
              <span className="font-semibold text-white">
                {peer?.name || (isFaculty ? viva.studentId?.name : viva.facultyId?.name)}
              </span>
              <span className="text-[11px] text-slate-400">
                ({isFaculty ? 'Student' : 'Faculty Examiner'})
              </span>
              {peer?.mediaState?.micOn === false && (
                <span className="flex items-center gap-1 text-rose-400 font-semibold" data-testid="remote-mic-muted">
                  <MicOff className="w-3.5 h-3.5" /> Muted
                </span>
              )}
              {peer?.mediaState?.cameraOn === false && (
                <span className="flex items-center gap-1 text-amber-300 font-semibold" data-testid="remote-cam-off">
                  <VideoOff className="w-3.5 h-3.5" /> Cam Off
                </span>
              )}
              {peer?.mediaState?.screenSharing && (
                <span className="text-cyan-300 font-semibold">Sharing Screen</span>
              )}
            </div>

            {/* Local Self-View PiP */}
            <div
              className={`absolute bottom-3 right-3 w-44 sm:w-56 aspect-video bg-slate-900 rounded-xl overflow-hidden border-2 shadow-lg transition-colors ${
                localSpeaking ? 'border-emerald-400' : 'border-slate-700'
              }`}
            >
              <video
                ref={localVideoRef}
                autoPlay
                muted
                playsInline
                data-testid="viva-local-video"
                className={`w-full h-full object-cover ${!cameraOn || !localStream ? 'opacity-0' : 'opacity-100'}`}
              />
              {(!cameraOn || !localStream) && (
                <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-400 text-[11px] gap-1">
                  <VideoOff className="w-5 h-5" />
                  <span>Camera Off</span>
                </div>
              )}
              <div className="absolute bottom-1.5 left-1.5 right-1.5 flex items-center justify-between px-2 py-0.5 rounded bg-slate-950/75 text-[10px] text-slate-200">
                <span className="truncate">You ({user?.role})</span>
                {!micOn && <MicOff className="w-3 h-3 text-rose-400 shrink-0" />}
              </div>
            </div>
          </div>

          {/* Bottom Media Control Bar */}
          <div className="relative bg-[#111827] border border-slate-800 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleToggleMic}
                data-testid="viva-toggle-mic"
                className={`px-3.5 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2 cursor-pointer transition-colors ${
                  micOn ? 'bg-slate-800 hover:bg-slate-700 text-white' : 'bg-rose-600 hover:bg-rose-500 text-white'
                }`}
              >
                {micOn ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
                {micOn ? 'Mute' : 'Unmute'}
              </button>

              <button
                type="button"
                onClick={handleToggleCam}
                data-testid="viva-toggle-cam"
                className={`px-3.5 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2 cursor-pointer transition-colors ${
                  cameraOn ? 'bg-slate-800 hover:bg-slate-700 text-white' : 'bg-rose-600 hover:bg-rose-500 text-white'
                }`}
              >
                {cameraOn ? <Video className="w-4 h-4" /> : <VideoOff className="w-4 h-4" />}
                {cameraOn ? 'Stop Video' : 'Start Video'}
              </button>

              <button
                type="button"
                onClick={() => setShowDeviceMenu((v) => !v)}
                className="px-3 py-2.5 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center gap-1.5 cursor-pointer"
              >
                <Settings2 className="w-4 h-4" />
                Devices
              </button>

              {isFaculty && support.hasScreenShare && (
                <button
                  type="button"
                  onClick={handleToggleScreenShare}
                  data-testid="viva-screen-share"
                  className={`px-3.5 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2 cursor-pointer transition-colors ${
                    screenSharing ? 'bg-cyan-600 text-white' : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
                  }`}
                >
                  <MonitorUp className="w-4 h-4" />
                  {screenSharing ? 'Stop Share' : 'Share Screen'}
                </button>
              )}

              {isFaculty && policy.vivaRecordingAuthorized && (
                <button
                  type="button"
                  disabled={recordingUploadBusy}
                  onClick={handleToggleRecording}
                  data-testid="viva-record-btn"
                  title={
                    bothConsented
                      ? 'Start/Stop consented viva recording'
                      : 'Requires both faculty and student recording consent'
                  }
                  className={`px-3.5 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2 cursor-pointer transition-colors ${
                    recordingState.recordingActive
                      ? 'bg-rose-600 hover:bg-rose-500 text-white'
                      : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
                  }`}
                >
                  {recordingState.recordingActive ? (
                    <>
                      <Square className="w-3.5 h-3.5" />
                      Stop Rec
                    </>
                  ) : (
                    <>
                      <CircleDot className="w-4 h-4 text-rose-400" />
                      {recordingUploadBusy ? 'Saving...' : 'Record'}
                    </>
                  )}
                </button>
              )}
            </div>

            {isFaculty ? (
              <button
                type="button"
                onClick={() => setFacultyTab('evaluate')}
                data-testid="viva-end-btn"
                className="px-4 py-2.5 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-500 text-white flex items-center gap-2 cursor-pointer"
              >
                <PhoneOff className="w-4 h-4" />
                End &amp; Evaluate
              </button>
            ) : (
              <button
                type="button"
                onClick={handleStudentLeave}
                data-testid="viva-student-leave-btn"
                className={`px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer ${
                  allowStudentLeave || vivaStatus !== 'LIVE'
                    ? 'bg-rose-600 hover:bg-rose-500 text-white'
                    : 'bg-slate-800 text-slate-400'
                }`}
              >
                <PhoneOff className="w-4 h-4" />
                Leave Room
              </button>
            )}

            {/* Floating Device Selector Popover */}
            {showDeviceMenu && (
              <div className="absolute bottom-16 left-4 z-30 w-80 bg-[#0D1322] border border-slate-700 rounded-xl p-4 shadow-2xl space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-white">Switch Camera / Microphone</p>
                  <button
                    type="button"
                    onClick={() => setShowDeviceMenu(false)}
                    className="text-xs text-slate-400 hover:text-white cursor-pointer"
                  >
                    Close
                  </button>
                </div>
                <label className="text-[11px] space-y-1 block">
                  <span className="text-slate-400">Camera</span>
                  <select
                    value={selectedCamera}
                    onChange={(e) => handleSwitchDevice('camera', e.target.value)}
                    className="w-full px-2.5 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-white"
                  >
                    {devices.cameras.map((d, i) => (
                      <option key={d.deviceId || i} value={d.deviceId}>
                        {d.label || `Camera ${i + 1}`}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-[11px] space-y-1 block">
                  <span className="text-slate-400">Microphone</span>
                  <select
                    value={selectedMic}
                    onChange={(e) => handleSwitchDevice('mic', e.target.value)}
                    className="w-full px-2.5 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-white"
                  >
                    {devices.microphones.map((d, i) => (
                      <option key={d.deviceId || i} value={d.deviceId}>
                        {d.label || `Microphone ${i + 1}`}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
          </div>
        </section>

        {/* Right Role-Restricted Side Panel */}
        {isFaculty ? (
          <aside
            data-testid="viva-faculty-panel"
            className="lg:col-span-4 border-l border-slate-800 bg-[#0D1322] flex flex-col min-h-0"
          >
            {/* Faculty Tabs */}
            <div className="grid grid-cols-3 border-b border-slate-800 text-xs font-semibold shrink-0">
              {[
                { key: 'questions', label: 'Questions & AI', icon: Brain },
                { key: 'transcript', label: 'Transcript', icon: FileText },
                { key: 'evaluate', label: 'Evaluate', icon: CheckCircle2 }
              ].map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setFacultyTab(t.key)}
                    data-testid={`faculty-tab-${t.key}`}
                    className={`py-3 px-2 flex items-center justify-center gap-1.5 border-b-2 transition-colors cursor-pointer ${
                      facultyTab === t.key
                        ? 'border-indigo-500 text-white bg-slate-900/60'
                        : 'border-transparent text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {t.label}
                  </button>
                );
              })}
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-4 nexus-scrollbar-dark">
              {facultyTab === 'questions' && (
                <>
                  {/* Participant Controls */}
                  <div className="p-3.5 rounded-xl bg-slate-900/80 border border-slate-800 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-xs font-bold text-white">{viva.studentId?.name}</p>
                        <p className="text-[11px] text-slate-400">
                          {viva.studentId?.rollNumber || viva.studentId?.email}
                        </p>
                      </div>
                      <StatusIndicator
                        label={peer ? 'Connected' : 'Waiting'}
                        tone={peer ? 'success' : 'warning'}
                      />
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={handleRequestStudentUnmute}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-semibold text-slate-200 cursor-pointer"
                      >
                        Request Unmute
                      </button>
                      <button
                        type="button"
                        onClick={handleFacultyAllowLeaveToggle}
                        className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer ${
                          allowStudentLeave
                            ? 'bg-emerald-600/25 text-emerald-300 border border-emerald-500/40'
                            : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                        }`}
                      >
                        {allowStudentLeave ? 'Student Leave: Allowed' : 'Allow Student Leave'}
                      </button>
                    </div>
                    {policy.vivaRecordingAuthorized && (
                      <div className="pt-2 border-t border-slate-800 text-[11px] text-slate-300 flex items-center justify-between gap-2">
                        <span>
                          Consent: Faculty {recordingState.facultyConsentRecording ? 'Yes' : 'No'} · Student{' '}
                          {recordingState.studentConsentRecording ? 'Yes' : 'No'}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleConsentChange(!myConsent)}
                          className="text-cyan-400 hover:underline cursor-pointer"
                        >
                          {myConsent ? 'Withdraw' : 'Consent'}
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Syllabus Questions */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                        Syllabus Viva Questions ({(viva.syllabusQuestions || []).length})
                      </h3>
                      <Button size="xs" variant="ai" loading={aiBusy} onClick={handleGenerateQuestions}>
                        <Sparkles className="w-3.5 h-3.5" />
                        Generate
                      </Button>
                    </div>

                    {(viva.syllabusQuestions || []).length === 0 ? (
                      <p className="text-xs text-slate-400 p-3 rounded-xl bg-slate-900/50 border border-slate-800">
                        Generate technical viva questions grounded in {viva.subjectId?.code} syllabus.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {(viva.syllabusQuestions || []).map((q, idx) => (
                          <div
                            key={q.questionId || idx}
                            className={`p-3 rounded-xl border text-xs space-y-1.5 ${
                              q.asked
                                ? 'bg-indigo-950/35 border-indigo-500/40'
                                : 'bg-slate-900/70 border-slate-800'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <p className="font-semibold text-white">
                                Q{idx + 1}. {q.question}
                              </p>
                              <button
                                type="button"
                                onClick={() => handleAskQuestionInRoom(q.questionId)}
                                className="px-2 py-1 rounded-md bg-indigo-600 hover:bg-indigo-500 text-[10px] font-bold text-white shrink-0 cursor-pointer"
                              >
                                {q.asked ? 'Asked' : 'Ask'}
                              </button>
                            </div>
                            <p className="text-[11px] text-cyan-300">
                              {q.topic} · {q.difficulty} · {q.bloomLevel}
                            </p>
                            {Array.isArray(q.expectedKeyPoints) && q.expectedKeyPoints.length > 0 && (
                              <p className="text-[11px] text-slate-400">
                                <strong>Key Points (Faculty Only):</strong> {q.expectedKeyPoints.join('; ')}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* AI Follow-Up Assistant */}
                  <div className="p-3.5 rounded-xl bg-indigo-950/30 border border-indigo-500/30 space-y-2.5">
                    <p className="text-xs font-bold text-indigo-200 flex items-center gap-1.5">
                      <Brain className="w-3.5 h-3.5 text-cyan-400" />
                      AI Examiner Follow-Up Assistant (Advisory)
                    </p>
                    <textarea
                      rows={2}
                      value={suggestInput}
                      onChange={(e) => setSuggestInput(e.target.value)}
                      placeholder="Optional: paste or summarize student's latest verbal answer (or leave blank to analyze live transcript)..."
                      className="w-full p-2.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100"
                    />
                    <Button size="xs" variant="ai" loading={aiBusy} onClick={handleSuggestFollowUp} className="w-full">
                      <Sparkles className="w-3.5 h-3.5" />
                      Suggest Follow-Up &amp; Analyze Concepts
                    </Button>

                    {(viva.aiSuggestions || []).slice(-3).reverse().map((sug, i) => (
                      <div key={sug.suggestionId || i} className="p-2.5 rounded-lg bg-slate-950/80 border border-slate-800 text-[11px] space-y-1.5">
                        {sug.answerSummary && (
                          <p className="text-slate-300">
                            <strong className="text-white">Summary:</strong> {sug.answerSummary}
                          </p>
                        )}
                        {Array.isArray(sug.detectedConcepts) && sug.detectedConcepts.length > 0 && (
                          <p className="text-emerald-300">
                            <strong>Detected Concepts:</strong> {sug.detectedConcepts.join(', ')}
                          </p>
                        )}
                        {sug.question && (
                          <div className="flex items-start justify-between gap-2 pt-1 border-t border-slate-800">
                            <div className="space-y-0.5">
                              <p className="text-cyan-200 font-semibold">{sug.question}</p>
                              {sug.rationale && <p className="text-slate-400">{sug.rationale}</p>}
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setActivePrompt(sug.question);
                                rtcClientRef.current?.sendFacultyControl('ASK_QUESTION', {
                                  question: sug.question,
                                  topic: sug.topic || ''
                                });
                                showToast('Follow-up question displayed in live room.', 'info');
                              }}
                              className="px-2 py-1 rounded bg-cyan-600 hover:bg-cyan-500 text-[10px] font-bold text-white shrink-0 cursor-pointer"
                            >
                              Ask
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </>
              )}

              {facultyTab === 'transcript' && (
                <div className="space-y-3">
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="xs"
                      variant={speechListening ? 'danger' : 'outline'}
                      onClick={handleToggleSpeechCaptions}
                    >
                      <Mic className="w-3.5 h-3.5" />
                      {speechListening ? 'Stop Live Speech' : 'Start Live Speech'}
                    </Button>
                    <Button
                      size="xs"
                      variant={clipRecording ? 'danger' : 'ai'}
                      loading={aiBusy}
                      onClick={handleCaptureGeminiSTT}
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                      {clipRecording ? 'Stop & Transcribe' : 'Gemini STT (10s)'}
                    </Button>
                  </div>

                  <form onSubmit={handleAddManualTranscript} className="flex gap-2">
                    <input
                      value={manualTranscriptInput}
                      onChange={(e) => setManualTranscriptInput(e.target.value)}
                      placeholder="Log verbal Q&A to transcript..."
                      className="flex-1 px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                    />
                    <Button type="submit" size="xs" variant="primary">
                      <Send className="w-3.5 h-3.5" />
                    </Button>
                  </form>

                  <div className="space-y-2 max-h-[420px] overflow-y-auto">
                    {transcript.length === 0 ? (
                      <p className="text-xs text-slate-400 p-3 rounded-xl bg-slate-900/50 border border-slate-800">
                        No live transcript entries yet. Start speech capture or add a note above.
                      </p>
                    ) : (
                      transcript.map((entry, idx) => (
                        <div
                          key={entry.entryId || idx}
                          className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800 text-xs space-y-1"
                        >
                          <div className="flex items-center justify-between text-[10px]">
                            <span
                              className={`font-bold ${
                                entry.speakerRole === 'STUDENT' ? 'text-cyan-300' : 'text-indigo-300'
                              }`}
                            >
                              {entry.speakerName} ({entry.speakerRole})
                            </span>
                            <span className="text-slate-500">{entry.source}</span>
                          </div>
                          <p className="text-slate-200">{entry.text}</p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {facultyTab === 'evaluate' && (
                <div className="space-y-4">
                  {/* Private Notes (Faculty Only) */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <label htmlFor="viva-private-notes" className="text-xs font-bold text-white">
                        Private Faculty Evaluation Notes
                      </label>
                      <span className="text-[10px] text-amber-300">Hidden from Student</span>
                    </div>
                    <textarea
                      id="viva-private-notes"
                      data-testid="viva-private-notes"
                      rows={3}
                      value={privateNotes}
                      onChange={(e) => setPrivateNotes(e.target.value)}
                      placeholder="Private examiner observations on candidate reasoning, conceptual depth, and viva integrity..."
                      className="w-full p-2.5 rounded-xl bg-slate-900 border border-slate-700 text-xs text-slate-100"
                    />
                    <Button size="xs" variant="outline" loading={notesSaving} onClick={handleSaveNotes}>
                      Save Private Notes
                    </Button>
                  </div>

                  {/* AI Advisory Report */}
                  <div className="p-3.5 rounded-xl bg-indigo-950/30 border border-indigo-500/35 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-bold text-indigo-200">AI Advisory Evaluation Report</p>
                      <Button size="xs" variant="ai" loading={aiBusy} onClick={handleGenerateAIReport}>
                        <Sparkles className="w-3.5 h-3.5" />
                        Generate Report
                      </Button>
                    </div>
                    {viva.aiEvaluationReport?.summary ? (
                      <div className="space-y-2 text-xs">
                        <p className="text-slate-200">{viva.aiEvaluationReport.summary}</p>
                        <p className="font-semibold text-cyan-300">
                          AI Suggested Marks (Advisory): {viva.aiEvaluationReport.suggestedMarks} / {viva.maxTotalScore}
                        </p>
                        {viva.aiEvaluationReport.rubricBreakdown && (
                          <div className="space-y-1.5 pt-1">
                            <ProgressBar
                              label="Conceptual Accuracy"
                              value={viva.aiEvaluationReport.rubricBreakdown.conceptualAccuracy || 0}
                              max={100}
                              tone="primary"
                            />
                            <ProgressBar
                              label="Depth"
                              value={viva.aiEvaluationReport.rubricBreakdown.depthOfUnderstanding || 0}
                              max={100}
                              tone="success"
                            />
                          </div>
                        )}
                      </div>
                    ) : (
                      <p className="text-[11px] text-slate-400">
                        Generate an advisory summary, concept check, and suggested score from the live transcript.
                      </p>
                    )}
                  </div>

                  {/* Official Faculty Marks Submission & End Viva */}
                  <form onSubmit={handleCompleteAndEvaluate} className="space-y-3 pt-2 border-t border-slate-800">
                    <h3 className="text-xs font-bold text-white flex items-center gap-1.5">
                      <UserCheck className="w-4 h-4 text-emerald-400" />
                      Submit Official Faculty Marks &amp; End Viva
                    </h3>
                    <label className="block text-xs space-y-1">
                      <span className="text-slate-300">
                        Official Marks (0 – {viva.maxTotalScore})
                      </span>
                      <input
                        type="number"
                        step="0.5"
                        min={0}
                        max={viva.maxTotalScore}
                        value={finalScore}
                        onChange={(e) => setFinalScore(e.target.value)}
                        data-testid="viva-final-score"
                        placeholder={`e.g. ${Math.round(viva.maxTotalScore * 0.85)}`}
                        className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 font-mono text-sm text-white"
                      />
                    </label>
                    <label className="block text-xs space-y-1">
                      <span className="text-slate-300">Official Remarks (Visible to Student if Published)</span>
                      <textarea
                        rows={2}
                        value={facultyRemarks}
                        onChange={(e) => setFacultyRemarks(e.target.value)}
                        data-testid="viva-faculty-remarks"
                        placeholder="Clear explanation of data structures and complexity analysis..."
                        className="w-full p-2.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                      />
                    </label>
                    <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={publishOnEnd}
                        onChange={(e) => setPublishOnEnd(e.target.checked)}
                        className="accent-indigo-500"
                      />
                      Publish official marks and notify student upon ending viva
                    </label>
                    <Button
                      type="submit"
                      variant="danger"
                      loading={completing}
                      data-testid="viva-submit-eval-btn"
                      className="w-full"
                    >
                      <PhoneOff className="w-4 h-4" />
                      End Viva &amp; Save Official Evaluation
                    </Button>
                  </form>
                </div>
              )}
            </div>
          </aside>
        ) : (
          /* Student-Safe Right Side Panel (Strictly ZERO faculty notes, answer keys, or AI rubric leaks) */
          <aside
            data-testid="viva-student-panel"
            className="lg:col-span-4 border-l border-slate-800 bg-[#0D1322] flex flex-col min-h-0 p-4 space-y-4 overflow-y-auto"
          >
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-cyan-400">
                Candidate Viva Room
              </p>
              <h2 className="text-base font-bold text-white mt-0.5">
                {viva.subjectId?.code} — {viva.subjectId?.name}
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                Examiner: <span className="text-slate-200 font-medium">{viva.facultyId?.name || 'Faculty'}</span>
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-900/80 border border-slate-800 space-y-2 text-xs">
              <p className="font-semibold text-white">Examination Instructions</p>
              <p className="text-slate-300 whitespace-pre-line">
                {viva.instructions ||
                  'Keep your camera and microphone enabled, speak clearly when answering your examiner, and remain in the viva room until the faculty completes the session.'}
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-900/80 border border-slate-800 space-y-2 text-xs">
              <p className="font-semibold text-white">Live Connection Status</p>
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="p-2 rounded-lg bg-slate-950/70">
                  <span className="text-slate-400 block">WebRTC State</span>
                  <span className="font-mono text-emerald-300 font-semibold">{networkStats.iceConnectionState}</span>
                </div>
                <div className="p-2 rounded-lg bg-slate-950/70">
                  <span className="text-slate-400 block">Quality / RTT</span>
                  <span className="font-mono text-cyan-300 font-semibold">
                    {networkStats.quality} {networkStats.rttMs !== null ? `(${networkStats.rttMs}ms)` : ''}
                  </span>
                </div>
              </div>
            </div>

            {viva.meetingConfig?.recordingRequested && policy.vivaRecordingAuthorized && (
              <div className="p-3.5 rounded-xl bg-indigo-500/10 border border-indigo-500/30 space-y-2 text-xs">
                <p className="font-semibold text-indigo-200">Session Recording Consent</p>
                <label className="flex items-start gap-2 text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(myConsent)}
                    onChange={(e) => handleConsentChange(e.target.checked)}
                    className="mt-0.5 accent-indigo-500"
                  />
                  <span>I authorize recording of this viva session.</span>
                </label>
              </div>
            )}

            {transcript.length > 0 && (
              <div className="space-y-2 flex-1 min-h-0">
                <p className="text-xs font-semibold text-slate-300">Live Captions</p>
                <div className="space-y-1.5 max-h-56 overflow-y-auto">
                  {transcript.slice(-8).map((entry, i) => (
                    <div key={entry.entryId || i} className="p-2 rounded-lg bg-slate-900/70 border border-slate-800 text-[11px]">
                      <span className="font-semibold text-cyan-300">{entry.speakerName}: </span>
                      <span className="text-slate-200">{entry.text}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
