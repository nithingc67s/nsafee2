import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Mic,
  MicOff,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  Square,
  Upload,
  Volume2,
  Waves
} from 'lucide-react';
import { api, getErrorMessage } from '../../services/api.js';
import { createAudioLevelMonitor } from '../../services/viva/liveVivaWebRTC.js';
import { Button, StatusIndicator } from '../ui/index.jsx';

const VOICE_LANGUAGES = [
  { code: 'en-IN', label: 'English (India)' },
  { code: 'en-US', label: 'English (US)' },
  { code: 'en-GB', label: 'English (UK)' }
];

const MAX_AUDIO_BYTES = 25 * 1024 * 1024; // 25 MB

function formatTimer(seconds) {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function selectPreferredAudioMime() {
  if (typeof window === 'undefined' || typeof window.MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/mp4'
  ];
  for (const candidate of candidates) {
    if (window.MediaRecorder.isTypeSupported(candidate)) {
      return candidate;
    }
  }
  return '';
}

function mimeToExtension(mimeType = '') {
  const clean = String(mimeType).toLowerCase().split(';')[0].trim();
  if (clean.includes('ogg')) return 'ogg';
  if (clean.includes('mp4') || clean.includes('m4a')) return 'm4a';
  if (clean.includes('wav')) return 'wav';
  if (clean.includes('mpeg') || clean.includes('mp3')) return 'mp3';
  return 'webm';
}

export function VoiceAnswerPanel({
  vivaId,
  questionId = '',
  questionNumber = 1,
  allowTranscriptEdit = true,
  defaultLanguage = 'en-IN',
  textValue = '',
  onTextChange = () => {},
  onBeforeVoiceStart = () => {},
  onAnswerSubmitted = () => {},
  onTextSubmit = () => {},
  isFinalQuestion = false,
  disabled = false,
  busy = false,
  draftStatus = '',
  confirmFinalSubmit = false,
  onCancelFinalSubmit = () => {},
  onConfirmFinalSubmit = () => {}
}) {
  const speechRecognitionSupported = useMemo(
    () =>
      typeof window !== 'undefined' &&
      Boolean(window.SpeechRecognition || window.webkitSpeechRecognition),
    []
  );
  const mediaRecorderSupported = useMemo(
    () =>
      typeof window !== 'undefined' &&
      typeof window.MediaRecorder !== 'undefined' &&
      Boolean(navigator?.mediaDevices?.getUserMedia),
    []
  );

  // Active mode: AUTO_TRANSCRIBE | RECORD_AUDIO | TEXT
  const [mode, setMode] = useState(() =>
    speechRecognitionSupported ? 'AUTO_TRANSCRIBE' : mediaRecorderSupported ? 'RECORD_AUDIO' : 'TEXT'
  );
  const [language, setLanguage] = useState(defaultLanguage || 'en-IN');
  const [panelError, setPanelError] = useState('');
  const [successNotice, setSuccessNotice] = useState('');
  const [confirmVoiceFinal, setConfirmVoiceFinal] = useState(false);

  // ==================== MODE A: AUTO-TRANSCRIBE (WEB SPEECH API) ====================
  const [sttStatus, setSttStatus] = useState('IDLE'); // IDLE | LISTENING | PAUSED | STOPPED
  const [sttTranscript, setSttTranscript] = useState('');
  const [sttInterim, setSttInterim] = useState('');
  const [sttSeconds, setSttSeconds] = useState(0);
  const [sttSubmitting, setSttSubmitting] = useState(false);

  const recognitionRef = useRef(null);
  const sttShouldRestartRef = useRef(false);
  const sttStatusRef = useRef('IDLE');
  const sttTimerRef = useRef(null);

  // ==================== MODE B: RECORD VOICE ANSWER (MEDIARECORDER) ====================
  const [recState, setRecState] = useState('IDLE'); // IDLE | RECORDING | PAUSED | RECORDED
  const [recSeconds, setRecSeconds] = useState(0);
  const [audioLevel, setAudioLevel] = useState(0);
  const [recordedBlob, setRecordedBlob] = useState(null);
  const [recordedAudioUrl, setRecordedAudioUrl] = useState('');
  const [uploadProgress, setUploadProgress] = useState(0);
  const [pipelineStage, setPipelineStage] = useState('IDLE'); // IDLE | UPLOADING | TRANSCRIBING | READY | SUBMITTING | FAILED
  const [uploadedAnswerId, setUploadedAnswerId] = useState('');
  const [recordedTranscript, setRecordedTranscript] = useState('');
  const [sttProviderUsed, setSttProviderUsed] = useState('');

  const mediaStreamRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const audioChunksRef = useRef([]);
  const recTimerRef = useRef(null);
  const levelMonitorRef = useRef(null);

  const stopSpeechRecognition = useCallback((nextStatus = 'STOPPED') => {
    sttShouldRestartRef.current = false;
    sttStatusRef.current = nextStatus;
    setSttStatus(nextStatus);
    setSttInterim('');
    if (sttTimerRef.current) {
      window.clearInterval(sttTimerRef.current);
      sttTimerRef.current = null;
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onend = null;
        recognitionRef.current.stop();
      } catch {
        // ignore stop errors
      }
      recognitionRef.current = null;
    }
  }, []);

  const cleanupMediaRecorder = useCallback(() => {
    if (recTimerRef.current) {
      window.clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }
    if (levelMonitorRef.current) {
      levelMonitorRef.current.stop();
      levelMonitorRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    mediaRecorderRef.current = null;
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    setAudioLevel(0);
  }, []);

  // Reset per-question state cleanly when question changes
  useEffect(() => {
    stopSpeechRecognition('IDLE');
    cleanupMediaRecorder();
    setPanelError('');
    setSuccessNotice('');
    setConfirmVoiceFinal(false);
    setSttTranscript('');
    setSttInterim('');
    setSttSeconds(0);
    setRecState('IDLE');
    setRecSeconds(0);
    setRecordedBlob(null);
    setUploadedAnswerId('');
    setRecordedTranscript('');
    setSttProviderUsed('');
    setPipelineStage('IDLE');
    setUploadProgress(0);
    setRecordedAudioUrl((prevUrl) => {
      if (prevUrl) URL.revokeObjectURL(prevUrl);
      return '';
    });
  }, [questionId, questionNumber, vivaId, stopSpeechRecognition, cleanupMediaRecorder]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopSpeechRecognition('IDLE');
      cleanupMediaRecorder();
      setRecordedAudioUrl((prevUrl) => {
        if (prevUrl) URL.revokeObjectURL(prevUrl);
        return '';
      });
    };
  }, [stopSpeechRecognition, cleanupMediaRecorder]);

  // ==================== MODE A HANDLERS ====================
  const startSpeechRecognition = async (isResume = false) => {
    setPanelError('');
    setSuccessNotice('');
    onBeforeVoiceStart();

    const SpeechCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechCtor) {
      setPanelError(
        'Live browser speech recognition is not supported in this browser. Switch to "Record Voice Answer" for real audio recording and server-side transcription.'
      );
      return;
    }

    // Explicitly verify microphone permission before starting Web Speech API
    if (navigator?.mediaDevices?.getUserMedia) {
      try {
        const probeStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        probeStream.getTracks().forEach((t) => t.stop());
      } catch (permErr) {
        const msg =
          permErr?.name === 'NotAllowedError'
            ? 'Microphone permission was denied. Please allow microphone access in your browser address bar and try again.'
            : permErr?.name === 'NotFoundError'
              ? 'No microphone was detected on this device. Connect a microphone or type your answer.'
              : `Unable to access microphone: ${permErr?.message || 'Permission error'}`;
        setPanelError(msg);
        return;
      }
    }

    if (!isResume) {
      setSttSeconds(0);
    }

    const launchRecognition = () => {
      const rec = new SpeechCtor();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = language || 'en-IN';
      rec.maxAlternatives = 1;

      rec.onresult = (event) => {
        let finalChunk = '';
        let interimChunk = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          const text = result?.[0]?.transcript || '';
          if (result.isFinal) {
            finalChunk += `${text.trim()} `;
          } else {
            interimChunk += text;
          }
        }
        if (finalChunk.trim()) {
          setSttTranscript((prev) => `${prev ? `${prev.trim()} ` : ''}${finalChunk.trim()}`);
        }
        setSttInterim(interimChunk.trim());
      };

      rec.onerror = (event) => {
        const errCode = event?.error || 'unknown';
        if (errCode === 'no-speech') {
          setPanelError('No speech detected yet — speak clearly into your microphone, or check your input device.');
          return;
        }
        if (errCode === 'not-allowed' || errCode === 'service-not-allowed') {
          stopSpeechRecognition('STOPPED');
          setPanelError(
            'Microphone or speech recognition permission was denied. Enable microphone access or switch to Record Voice Answer.'
          );
          return;
        }
        if (errCode === 'audio-capture') {
          stopSpeechRecognition('STOPPED');
          setPanelError('No working microphone could capture audio. Check your microphone settings.');
          return;
        }
        if (errCode === 'network') {
          stopSpeechRecognition('STOPPED');
          setPanelError(
            'Browser speech service encountered a network issue. Switch to "Record Voice Answer" to upload audio for backend transcription.'
          );
          return;
        }
        if (errCode !== 'aborted') {
          setPanelError(`Speech recognition error (${errCode}). Your recognized text so far has been preserved.`);
        }
      };

      rec.onend = () => {
        // Keep continuous recognition active until user explicitly Pauses or Stops
        if (sttShouldRestartRef.current && sttStatusRef.current === 'LISTENING') {
          try {
            rec.start();
          } catch {
            stopSpeechRecognition('STOPPED');
          }
        }
      };

      recognitionRef.current = rec;
      try {
        rec.start();
      } catch (startErr) {
        setPanelError(startErr?.message || 'Unable to start speech recognition.');
        stopSpeechRecognition('STOPPED');
      }
    };

    sttShouldRestartRef.current = true;
    sttStatusRef.current = 'LISTENING';
    setSttStatus('LISTENING');
    launchRecognition();

    if (sttTimerRef.current) window.clearInterval(sttTimerRef.current);
    sttTimerRef.current = window.setInterval(() => {
      setSttSeconds((s) => s + 1);
    }, 1000);
  };

  const pauseSpeechRecognition = () => {
    // Commit any active interim snippet so nothing spoken is lost
    if (sttInterim.trim()) {
      setSttTranscript((prev) => `${prev ? `${prev.trim()} ` : ''}${sttInterim.trim()}`);
    }
    stopSpeechRecognition('PAUSED');
  };

  const finishSpeechRecognition = () => {
    if (sttInterim.trim()) {
      setSttTranscript((prev) => `${prev ? `${prev.trim()} ` : ''}${sttInterim.trim()}`);
    }
    stopSpeechRecognition('STOPPED');
  };

  const submitAutoTranscribedAnswer = async () => {
    const combined = `${sttTranscript.trim()}${sttInterim.trim() ? ` ${sttInterim.trim()}` : ''}`.trim();
    if (!combined) {
      setPanelError('Cannot submit an empty voice answer. Please speak clearly before submitting.');
      return;
    }
    if (isFinalQuestion && !confirmVoiceFinal) {
      setConfirmVoiceFinal(true);
      return;
    }
    stopSpeechRecognition('STOPPED');
    setConfirmVoiceFinal(false);
    setPanelError('');
    setSttSubmitting(true);
    try {
      const res = await api.post(`/v1/viva/${vivaId}/answers/voice-submit`, {
        questionId,
        questionNumber,
        transcript: combined,
        language,
        responseMode: 'VOICE_AUTO_TRANSCRIBE',
        audioDurationSeconds: sttSeconds
      });
      setSuccessNotice('Answer submitted and persisted successfully.');
      setSttTranscript('');
      setSttInterim('');
      setSttSeconds(0);
      onAnswerSubmitted(res.data);
    } catch (err) {
      setPanelError(getErrorMessage(err));
    } finally {
      setSttSubmitting(false);
    }
  };

  // ==================== MODE B HANDLERS ====================
  const startAudioRecording = async () => {
    setPanelError('');
    setSuccessNotice('');
    setConfirmVoiceFinal(false);
    onBeforeVoiceStart();

    if (!mediaRecorderSupported) {
      setPanelError('Audio recording is not supported in this browser. Please use a modern browser or Type Answer.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });
      mediaStreamRef.current = stream;

      const preferredMime = selectPreferredAudioMime();
      const recorder = preferredMime
        ? new window.MediaRecorder(stream, { mimeType: preferredMime })
        : new window.MediaRecorder(stream);

      audioChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onerror = (ev) => {
        setPanelError(ev?.error?.message || 'Audio recording encountered a hardware error.');
        cleanupMediaRecorder();
        setRecState('IDLE');
      };

      recorder.onstop = () => {
        if (recTimerRef.current) {
          window.clearInterval(recTimerRef.current);
          recTimerRef.current = null;
        }
        if (levelMonitorRef.current) {
          levelMonitorRef.current.stop();
          levelMonitorRef.current = null;
        }
        if (mediaStreamRef.current) {
          mediaStreamRef.current.getTracks().forEach((t) => t.stop());
          mediaStreamRef.current = null;
        }
        setAudioLevel(0);

        const rawMime = (recorder.mimeType || preferredMime || 'audio/webm').split(';')[0];
        const blob = new Blob(audioChunksRef.current, { type: rawMime });
        if (blob.size < 200) {
          setPanelError('Recorded audio clip was too short or silent. Please record your spoken answer again.');
          setRecState('IDLE');
          return;
        }
        if (blob.size > MAX_AUDIO_BYTES) {
          setPanelError('Recorded audio exceeds the 25 MB limit. Please keep your answer concise and re-record.');
          setRecState('IDLE');
          return;
        }

        setRecordedBlob(blob);
        setUploadedAnswerId('');
        setRecordedTranscript('');
        setPipelineStage('IDLE');
        setUploadProgress(0);
        setRecordedAudioUrl((prevUrl) => {
          if (prevUrl) URL.revokeObjectURL(prevUrl);
          return URL.createObjectURL(blob);
        });
        setRecState('RECORDED');
      };

      mediaRecorderRef.current = recorder;
      recorder.start(250);
      setRecState('RECORDING');
      setRecSeconds(0);
      setRecordedBlob(null);
      setUploadedAnswerId('');
      setRecordedTranscript('');
      setPipelineStage('IDLE');

      recTimerRef.current = window.setInterval(() => {
        setRecSeconds((s) => s + 1);
      }, 1000);

      levelMonitorRef.current = createAudioLevelMonitor(stream, ({ level }) => {
        setAudioLevel(level);
      });
    } catch (err) {
      const msg =
        err?.name === 'NotAllowedError'
          ? 'Microphone access was denied. Allow microphone permission in your browser settings and try again.'
          : err?.name === 'NotFoundError'
            ? 'No microphone device found. Connect a microphone or switch to Type Answer.'
            : err?.message || 'Unable to start audio recording.';
      setPanelError(msg);
      cleanupMediaRecorder();
      setRecState('IDLE');
    }
  };

  const pauseAudioRecording = () => {
    if (mediaRecorderRef.current?.state === 'recording') {
      mediaRecorderRef.current.pause();
      if (recTimerRef.current) {
        window.clearInterval(recTimerRef.current);
        recTimerRef.current = null;
      }
      setRecState('PAUSED');
    }
  };

  const resumeAudioRecording = () => {
    if (mediaRecorderRef.current?.state === 'paused') {
      mediaRecorderRef.current.resume();
      recTimerRef.current = window.setInterval(() => {
        setRecSeconds((s) => s + 1);
      }, 1000);
      setRecState('RECORDING');
    }
  };

  const stopAudioRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  };

  const resetRecording = () => {
    cleanupMediaRecorder();
    setRecordedBlob(null);
    setUploadedAnswerId('');
    setRecordedTranscript('');
    setSttProviderUsed('');
    setPipelineStage('IDLE');
    setUploadProgress(0);
    setRecSeconds(0);
    setRecState('IDLE');
    setPanelError('');
    setConfirmVoiceFinal(false);
    setRecordedAudioUrl((prevUrl) => {
      if (prevUrl) URL.revokeObjectURL(prevUrl);
      return '';
    });
  };

  const uploadAndTranscribeRecording = async () => {
    if (!recordedBlob) {
      setPanelError('Please record an audio answer first.');
      return;
    }
    setPanelError('');
    setSuccessNotice('');
    let answerId = uploadedAnswerId;

    try {
      if (!answerId) {
        setPipelineStage('UPLOADING');
        setUploadProgress(10);
        const ext = mimeToExtension(recordedBlob.type);
        const fd = new FormData();
        fd.append('audio', recordedBlob, `viva-answer-q${questionNumber}.${ext}`);
        fd.append('questionId', questionId || '');
        fd.append('questionNumber', String(questionNumber));
        fd.append('durationSeconds', String(Math.max(1, recSeconds)));
        fd.append('language', language || 'en-IN');

        const uploadRes = await api.post(`/v1/viva/${vivaId}/answers/audio`, fd, {
          headers: { 'Content-Type': 'multipart/form-data' },
          onUploadProgress: (progressEv) => {
            if (progressEv.total) {
              setUploadProgress(Math.min(99, Math.round((progressEv.loaded / progressEv.total) * 100)));
            }
          }
        });
        setUploadProgress(100);
        answerId = uploadRes.data?.answer?.answerId;
        if (!answerId) {
          throw new Error('Backend did not return a persisted audio answer ID.');
        }
        setUploadedAnswerId(answerId);
      }

      setPipelineStage('TRANSCRIBING');
      const transcribeRes = await api.post(`/v1/viva/${vivaId}/answers/transcribe`, {
        answerId,
        language: language || 'en-IN'
      });

      const transcriptText = String(transcribeRes.data?.transcript || '').trim();
      if (!transcriptText) {
        setPipelineStage('FAILED');
        setPanelError(
          'No clear speech was detected in your recording. Please check your microphone and re-record.'
        );
        return;
      }

      setRecordedTranscript(transcriptText);
      setSttProviderUsed(transcribeRes.data?.provider || '');
      setPipelineStage('READY');
    } catch (err) {
      setPipelineStage('FAILED');
      setPanelError(getErrorMessage(err));
    }
  };

  const submitRecordedVoiceAnswer = async () => {
    if (!uploadedAnswerId) {
      setPanelError('Upload and transcribe your recording before submitting.');
      return;
    }
    const finalTranscript = recordedTranscript.trim();
    if (!finalTranscript) {
      setPanelError('Transcribed answer cannot be empty.');
      return;
    }
    if (isFinalQuestion && !confirmVoiceFinal) {
      setConfirmVoiceFinal(true);
      return;
    }

    setConfirmVoiceFinal(false);
    setPanelError('');
    setPipelineStage('SUBMITTING');
    try {
      const res = await api.post(`/v1/viva/${vivaId}/answers/${uploadedAnswerId}/submit`, {
        editedTranscript: allowTranscriptEdit ? finalTranscript : undefined
      });
      setSuccessNotice('Recorded voice answer submitted and evaluated successfully.');
      resetRecording();
      onAnswerSubmitted(res.data);
    } catch (err) {
      setPipelineStage('READY');
      setPanelError(getErrorMessage(err));
    }
  };

  const switchMode = (nextMode) => {
    if (nextMode === mode) return;
    stopSpeechRecognition('STOPPED');
    if (recState === 'RECORDING' || recState === 'PAUSED') {
      cleanupMediaRecorder();
      setRecState('IDLE');
    }
    setPanelError('');
    setConfirmVoiceFinal(false);
    setMode(nextMode);
  };

  const isBusy = disabled || busy || sttSubmitting || ['UPLOADING', 'TRANSCRIBING', 'SUBMITTING'].includes(pipelineStage);

  return (
    <div className="space-y-3 pt-2 border-t border-[var(--nexus-border)]" data-testid="voice-answer-panel">
      {/* Mode Selector + Language Selector */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex flex-wrap rounded-xl bg-[var(--nexus-surface-subtle)] p-1 border border-[var(--nexus-border)] gap-1">
          <button
            type="button"
            data-testid="voice-tab-auto"
            onClick={() => switchMode('AUTO_TRANSCRIBE')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
              mode === 'AUTO_TRANSCRIBE'
                ? 'bg-white text-[var(--nexus-primary)] shadow-[var(--nexus-shadow-xs)] border border-[var(--nexus-border)]'
                : 'text-[var(--nexus-text-secondary)] hover:text-[var(--nexus-text)]'
            }`}
          >
            <Waves className="w-3.5 h-3.5" />
            Respond by Voice (Auto-Transcribed)
          </button>
          <button
            type="button"
            data-testid="voice-tab-record"
            onClick={() => switchMode('RECORD_AUDIO')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
              mode === 'RECORD_AUDIO'
                ? 'bg-white text-[var(--nexus-primary)] shadow-[var(--nexus-shadow-xs)] border border-[var(--nexus-border)]'
                : 'text-[var(--nexus-text-secondary)] hover:text-[var(--nexus-text)]'
            }`}
          >
            <Mic className="w-3.5 h-3.5 text-rose-500" />
            Record Voice Answer
          </button>
          <button
            type="button"
            data-testid="voice-tab-text"
            onClick={() => switchMode('TEXT')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
              mode === 'TEXT'
                ? 'bg-white text-[var(--nexus-primary)] shadow-[var(--nexus-shadow-xs)] border border-[var(--nexus-border)]'
                : 'text-[var(--nexus-text-secondary)] hover:text-[var(--nexus-text)]'
            }`}
          >
            Type Answer
          </button>
        </div>

        {mode !== 'TEXT' && (
          <label className="flex items-center gap-1.5 text-xs text-[var(--nexus-text-secondary)]">
            <span>Accent / Language:</span>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              disabled={sttStatus === 'LISTENING' || recState === 'RECORDING'}
              data-testid="voice-language-select"
              className="px-2.5 py-1 rounded-lg bg-white border border-[var(--nexus-border)] text-xs font-medium text-[var(--nexus-text)]"
            >
              {VOICE_LANGUAGES.map((opt) => (
                <option key={opt.code} value={opt.code}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {/* Error & Success Feedback */}
      {panelError && (
        <div
          data-testid="voice-panel-error"
          className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900 flex flex-wrap items-start justify-between gap-2"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <span>{panelError}</span>
          </div>
          {mode === 'AUTO_TRANSCRIBE' && mediaRecorderSupported && (
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => switchMode('RECORD_AUDIO')}
            >
              Use Audio Recording Fallback
            </Button>
          )}
        </div>
      )}

      {successNotice && (
        <div
          data-testid="voice-panel-success"
          className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{successNotice}</span>
        </div>
      )}

      {/* ==================== MODE A: AUTO-TRANSCRIBE UI ==================== */}
      {mode === 'AUTO_TRANSCRIBE' && (
        <div className="p-4 rounded-xl bg-[var(--nexus-surface-subtle)] border border-[var(--nexus-border)] space-y-3">
          {!speechRecognitionSupported ? (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-2">
              <p className="font-semibold">
                Native Browser Speech Recognition is unavailable in this browser.
              </p>
              <p>
                Switch to <strong>Record Voice Answer</strong> to capture real microphone audio and transcribe it on the server.
              </p>
              <Button type="button" size="xs" variant="aiViva" onClick={() => switchMode('RECORD_AUDIO')}>
                <Mic className="w-3.5 h-3.5" />
                Switch to Record Voice Answer
              </Button>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {sttStatus === 'IDLE' || sttStatus === 'STOPPED' ? (
                    <Button
                      type="button"
                      variant="aiViva"
                      size="sm"
                      disabled={isBusy}
                      data-testid="stt-start-btn"
                      onClick={() => startSpeechRecognition(false)}
                    >
                      <Mic className="w-4 h-4" />
                      {sttTranscript ? 'Start Speaking Again' : 'Start Listening'}
                    </Button>
                  ) : sttStatus === 'LISTENING' ? (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        data-testid="stt-pause-btn"
                        onClick={pauseSpeechRecognition}
                      >
                        <Pause className="w-4 h-4" />
                        Pause
                      </Button>
                      <Button
                        type="button"
                        variant="danger"
                        size="sm"
                        data-testid="stt-stop-btn"
                        onClick={finishSpeechRecognition}
                      >
                        <Square className="w-3.5 h-3.5" />
                        Stop
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button
                        type="button"
                        variant="aiViva"
                        size="sm"
                        data-testid="stt-resume-btn"
                        onClick={() => startSpeechRecognition(true)}
                      >
                        <Play className="w-4 h-4" />
                        Resume
                      </Button>
                      <Button
                        type="button"
                        variant="danger"
                        size="sm"
                        data-testid="stt-stop-btn"
                        onClick={finishSpeechRecognition}
                      >
                        <Square className="w-3.5 h-3.5" />
                        Stop
                      </Button>
                    </>
                  )}

                  {sttTranscript && sttStatus !== 'LISTENING' && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => {
                        setSttTranscript('');
                        setSttInterim('');
                        setSttSeconds(0);
                        setConfirmVoiceFinal(false);
                      }}
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Clear
                    </Button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {sttStatus === 'LISTENING' && (
                    <StatusIndicator label={`Listening · ${formatTimer(sttSeconds)}`} tone="danger" />
                  )}
                  {sttStatus === 'PAUSED' && (
                    <StatusIndicator label={`Paused · ${formatTimer(sttSeconds)}`} tone="amber" />
                  )}
                  {sttStatus === 'STOPPED' && sttTranscript && (
                    <StatusIndicator label="Transcript Preserved" tone="teal" />
                  )}
                </div>
              </div>

              {sttInterim && (
                <div className="px-3 py-2 rounded-lg bg-indigo-50 border border-indigo-200 text-xs text-indigo-900 italic">
                  <span className="font-semibold not-italic mr-1.5">Live caption:</span>
                  {sttInterim}
                </div>
              )}

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] text-[var(--nexus-text-secondary)]">
                  <span>
                    {allowTranscriptEdit
                      ? 'Live Transcript (you may review and fix spelling before submitting)'
                      : 'Live Transcript (locked by faculty exam policy — clear and re-speak if needed)'}
                  </span>
                  <span className="font-mono tabular-nums">{sttTranscript.trim().length} chars</span>
                </div>
                <textarea
                  rows={4}
                  data-testid="stt-transcript-textarea"
                  readOnly={!allowTranscriptEdit}
                  value={sttTranscript}
                  onChange={(e) => {
                    if (!allowTranscriptEdit) return;
                    setSttTranscript(e.target.value);
                    setConfirmVoiceFinal(false);
                  }}
                  placeholder="Click 'Start Listening' and speak your viva answer clearly. Recognized speech appears here in real time..."
                  className={`w-full p-3 text-sm border border-[var(--nexus-border)] rounded-xl focus:outline-none focus:border-[var(--nexus-primary)] ${
                    !allowTranscriptEdit ? 'bg-slate-100 text-slate-700' : 'bg-white'
                  }`}
                />
              </div>

              {confirmVoiceFinal && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
                  <span>
                    <strong>Final Question:</strong> Submitting this voice answer will complete your viva examination.
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="aiViva"
                      size="xs"
                      loading={sttSubmitting}
                      onClick={submitAutoTranscribedAnswer}
                    >
                      Confirm &amp; Finish Viva
                    </Button>
                    <Button type="button" variant="ghost" size="xs" onClick={() => setConfirmVoiceFinal(false)}>
                      Keep Editing
                    </Button>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-[var(--nexus-text-secondary)]">
                  Uses live browser speech recognition ({language}). Evaluated on technical correctness, not transcription alone.
                </span>
                <Button
                  type="button"
                  variant="aiViva"
                  data-testid="stt-submit-btn"
                  loading={sttSubmitting}
                  disabled={isBusy || (!sttTranscript.trim() && !sttInterim.trim())}
                  onClick={submitAutoTranscribedAnswer}
                >
                  <Send className="w-4 h-4" />
                  {sttSubmitting
                    ? 'Submitting & Evaluating...'
                    : isFinalQuestion
                      ? 'Submit Final Voice Answer'
                      : 'Submit Voice Answer'}
                </Button>
              </div>
            </>
          )}
        </div>
      )}

      {/* ==================== MODE B: RECORD VOICE ANSWER UI ==================== */}
      {mode === 'RECORD_AUDIO' && (
        <div className="p-4 rounded-xl bg-[var(--nexus-surface-subtle)] border border-[var(--nexus-border)] space-y-3.5">
          {!mediaRecorderSupported ? (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950">
              Your browser does not support MediaRecorder microphone capture. Please switch to Type Answer.
            </div>
          ) : (
            <>
              {/* Recording Controls Row */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  {recState === 'IDLE' && (
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      disabled={isBusy}
                      data-testid="rec-start-btn"
                      onClick={startAudioRecording}
                    >
                      <Mic className="w-4 h-4" />
                      Start Recording
                    </Button>
                  )}

                  {recState === 'RECORDING' && (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        data-testid="rec-pause-btn"
                        onClick={pauseAudioRecording}
                      >
                        <Pause className="w-4 h-4" />
                        Pause Recording
                      </Button>
                      <Button
                        type="button"
                        variant="danger"
                        size="sm"
                        data-testid="rec-stop-btn"
                        onClick={stopAudioRecording}
                      >
                        <Square className="w-3.5 h-3.5" />
                        Stop Recording
                      </Button>
                    </>
                  )}

                  {recState === 'PAUSED' && (
                    <>
                      <Button
                        type="button"
                        variant="aiViva"
                        size="sm"
                        data-testid="rec-resume-btn"
                        onClick={resumeAudioRecording}
                      >
                        <Play className="w-4 h-4" />
                        Resume Recording
                      </Button>
                      <Button
                        type="button"
                        variant="danger"
                        size="sm"
                        data-testid="rec-stop-btn"
                        onClick={stopAudioRecording}
                      >
                        <Square className="w-3.5 h-3.5" />
                        Stop Recording
                      </Button>
                    </>
                  )}

                  {recState === 'RECORDED' && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isBusy}
                      data-testid="rec-rerecord-btn"
                      onClick={resetRecording}
                    >
                      <RotateCcw className="w-4 h-4" />
                      Re-record
                    </Button>
                  )}
                </div>

                <div className="flex items-center gap-2.5">
                  {(recState === 'RECORDING' || recState === 'PAUSED') && (
                    <div className="flex items-center gap-2 px-2.5 py-1 rounded-lg bg-white border border-[var(--nexus-border)]">
                      {recState === 'RECORDING' ? (
                        <Volume2 className="w-3.5 h-3.5 text-rose-500 animate-pulse" />
                      ) : (
                        <MicOff className="w-3.5 h-3.5 text-amber-500" />
                      )}
                      <div className="w-20 h-2 bg-slate-200 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-rose-500 transition-all duration-150"
                          style={{ width: `${recState === 'RECORDING' ? Math.max(6, audioLevel) : 0}%` }}
                        />
                      </div>
                      <span className="font-mono text-xs font-bold text-[var(--nexus-text)] tabular-nums">
                        {formatTimer(recSeconds)}
                      </span>
                    </div>
                  )}

                  {recState === 'RECORDED' && (
                    <StatusIndicator
                      label={`Recorded · ${formatTimer(recSeconds)}`}
                      tone="indigo"
                    />
                  )}
                </div>
              </div>

              {/* Playback Preview & Upload / Transcription Pipeline */}
              {recState === 'RECORDED' && recordedAudioUrl && (
                <div className="p-3.5 rounded-xl bg-white border border-[var(--nexus-border)] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-[var(--nexus-text)]">
                      Audio Playback Preview ({(recordedBlob.size / 1024).toFixed(1)} KB)
                    </p>
                    <div className="flex items-center gap-2">
                      {pipelineStage === 'UPLOADING' && (
                        <StatusIndicator label={`Uploading ${uploadProgress}%`} tone="sky" />
                      )}
                      {pipelineStage === 'TRANSCRIBING' && (
                        <StatusIndicator label="Transcribing Audio..." tone="violet" />
                      )}
                      {pipelineStage === 'READY' && (
                        <StatusIndicator
                          label={`Transcribed${sttProviderUsed ? ` (${sttProviderUsed})` : ''}`}
                          tone="teal"
                        />
                      )}
                      {pipelineStage === 'FAILED' && (
                        <StatusIndicator label="Action Required" tone="danger" />
                      )}
                    </div>
                  </div>

                  <audio
                    controls
                    src={recordedAudioUrl}
                    data-testid="rec-audio-preview"
                    className="w-full h-10"
                  />

                  {pipelineStage === 'UPLOADING' && (
                    <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full bg-[var(--nexus-primary)] transition-all duration-200"
                        style={{ width: `${uploadProgress}%` }}
                      />
                    </div>
                  )}

                  {pipelineStage !== 'READY' && pipelineStage !== 'SUBMITTING' && (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] text-[var(--nexus-text-secondary)]">
                        Listen to verify clarity, then upload for server-side speech-to-text transcription.
                      </span>
                      <Button
                        type="button"
                        variant="aiViva"
                        size="sm"
                        data-testid="rec-upload-transcribe-btn"
                        loading={pipelineStage === 'UPLOADING' || pipelineStage === 'TRANSCRIBING'}
                        onClick={uploadAndTranscribeRecording}
                      >
                        {pipelineStage === 'FAILED' ? (
                          <>
                            <RefreshCw className="w-3.5 h-3.5" />
                            Retry Upload &amp; Transcribe
                          </>
                        ) : (
                          <>
                            <Upload className="w-3.5 h-3.5" />
                            Upload &amp; Transcribe Audio
                          </>
                        )}
                      </Button>
                    </div>
                  )}

                  {(pipelineStage === 'READY' || pipelineStage === 'SUBMITTING') && (
                    <div className="space-y-2.5 pt-2 border-t border-[var(--nexus-border)]">
                      <div className="flex items-center justify-between text-[11px] text-[var(--nexus-text-secondary)]">
                        <span className="font-semibold text-[var(--nexus-text)]">
                          {allowTranscriptEdit
                            ? 'Transcribed Voice Answer (review or refine before submitting)'
                            : 'Transcribed Voice Answer (locked by exam settings)'}
                        </span>
                        <span className="font-mono">{recordedTranscript.trim().length} chars</span>
                      </div>
                      <textarea
                        rows={4}
                        data-testid="rec-transcript-textarea"
                        readOnly={!allowTranscriptEdit}
                        value={recordedTranscript}
                        onChange={(e) => {
                          if (!allowTranscriptEdit) return;
                          setRecordedTranscript(e.target.value);
                          setConfirmVoiceFinal(false);
                        }}
                        className={`w-full p-3 text-sm border border-[var(--nexus-border)] rounded-xl focus:outline-none focus:border-[var(--nexus-primary)] ${
                          !allowTranscriptEdit ? 'bg-slate-100 text-slate-700' : 'bg-white'
                        }`}
                      />

                      {confirmVoiceFinal && (
                        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
                          <span>
                            <strong>Final Question:</strong> Submitting this recorded answer will complete your viva examination.
                          </span>
                          <div className="flex items-center gap-2">
                            <Button
                              type="button"
                              variant="aiViva"
                              size="xs"
                              loading={pipelineStage === 'SUBMITTING'}
                              onClick={submitRecordedVoiceAnswer}
                            >
                              Confirm &amp; Finish Viva
                            </Button>
                            <Button type="button" variant="ghost" size="xs" onClick={() => setConfirmVoiceFinal(false)}>
                              Keep Reviewing
                            </Button>
                          </div>
                        </div>
                      )}

                      <div className="flex justify-end">
                        <Button
                          type="button"
                          variant="aiViva"
                          data-testid="rec-submit-btn"
                          loading={pipelineStage === 'SUBMITTING'}
                          disabled={!recordedTranscript.trim() || pipelineStage === 'SUBMITTING'}
                          onClick={submitRecordedVoiceAnswer}
                        >
                          <Send className="w-4 h-4" />
                          {pipelineStage === 'SUBMITTING'
                            ? 'Submitting & Evaluating...'
                            : isFinalQuestion
                              ? 'Submit Final Recorded Answer'
                              : 'Submit Recorded Answer'}
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {recState === 'IDLE' && (
                <p className="text-xs text-[var(--nexus-text-secondary)]">
                  Click <strong>Start Recording</strong> to capture your spoken answer using your microphone. You can pause, resume, play back your audio, and re-record before submitting.
                </p>
              )}
            </>
          )}
        </div>
      )}

      {/* ==================== MODE C: TYPE ANSWER UI ==================== */}
      {mode === 'TEXT' && (
        <form onSubmit={onTextSubmit} className="space-y-3">
          <div className="flex items-center justify-between text-xs text-[var(--nexus-text-secondary)]">
            <span>Type your structured technical explanation below.</span>
            <div>
              {draftStatus === 'saving' && <span>Saving draft...</span>}
              {draftStatus === 'saved' && <span className="text-emerald-700 font-medium">Draft saved</span>}
            </div>
          </div>

          <textarea
            rows={4}
            required
            data-testid="text-answer-textarea"
            placeholder="Type your structured technical explanation here..."
            value={textValue}
            onChange={(e) => onTextChange(e.target.value)}
            className="w-full p-3 text-sm bg-white border border-[var(--nexus-border)] rounded-xl focus:outline-none focus:border-[var(--nexus-primary)]"
          />

          {confirmFinalSubmit && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
              <span>
                <strong>Final Question:</strong> Submitting this answer will complete your viva examination.
              </span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="aiViva"
                  size="xs"
                  loading={busy}
                  onClick={onConfirmFinalSubmit}
                >
                  Confirm &amp; Finish Viva
                </Button>
                <Button type="button" variant="ghost" size="xs" onClick={onCancelFinalSubmit}>
                  Keep Editing
                </Button>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-[var(--nexus-text-secondary)]">
              Your response auto-saves as a draft while typing.
            </span>
            <Button
              type="submit"
              variant="aiViva"
              data-testid="text-submit-btn"
              loading={busy}
              disabled={disabled || busy || !textValue.trim()}
            >
              <Send className="w-4 h-4" />
              {busy
                ? 'Evaluating...'
                : isFinalQuestion
                  ? 'Submit Final Answer'
                  : 'Submit & Next Question'}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
