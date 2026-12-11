// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import {
  buildExamRoomName,
  resolveTransportConfig,
  signProctoringMediaToken,
  verifyProctoringMediaToken
} from '../../server/src/utils/mediaTokenService.js';
import { StudentVideoCard } from '../../client/src/components/proctoring/StudentVideoCard.jsx';

describe('Live Video Proctoring — Token & Transport Utilities', () => {
  it('builds deterministic exam room names', () => {
    expect(buildExamRoomName('66f100000000000000000123')).toBe('exam:66f100000000000000000123');
  });

  it('signs and verifies short-lived proctoring media tokens with role grants', () => {
    const token = signProctoringMediaToken({
      userId: 'stu-1',
      role: 'STUDENT',
      examId: 'exam-42',
      sessionId: 'sess-9',
      attemptId: 'att-9',
      canPublish: true,
      canSubscribe: false,
      ttlSeconds: 300
    });
    const decoded = verifyProctoringMediaToken(token);
    expect(decoded.sub).toBe('stu-1');
    expect(decoded.role).toBe('STUDENT');
    expect(decoded.examId).toBe('exam-42');
    expect(decoded.roomName).toBe('exam:exam-42');
    expect(decoded.canPublish).toBe(true);
    expect(decoded.canSubscribe).toBe(false);
    expect(decoded.purpose).toBe('PROCTORING_LIVE_MEDIA');
  });

  it('resolves WebRTC signaling fallback without leaking secrets', () => {
    const cfg = resolveTransportConfig({ videoTransportMode: 'webrtc' });
    expect(cfg.transportMode).toBe('WEBRTC_SIGNALING');
    expect(Array.isArray(cfg.iceServers)).toBe(true);
    expect(cfg.iceServers.length).toBeGreaterThan(0);
    expect(cfg).not.toHaveProperty('apiSecret');
    expect(cfg).not.toHaveProperty('JWT_MEDIA_SECRET');
  });
});

describe('Live Video Proctoring — StudentVideoCard UI', () => {
  const baseCandidate = {
    studentId: 'stu-101',
    name: 'Aarav Menon',
    rollNumber: 'CSE-2026-014',
    sessionId: 'sess-101',
    attemptStatus: 'IN_PROGRESS',
    sessionStatus: 'ACTIVE',
    connectionStatus: 'NOT_CONNECTED',
    streamPublished: false,
    answeredCount: 2,
    totalQuestions: 5,
    remainingSeconds: 1200,
    riskScore: 42,
    riskLevel: 'MEDIUM',
    counters: {
      technicalWarnings: 1,
      behavioralWarnings: 2,
      securityViolations: 1,
      totalAlerts: 4
    },
    liveIndicators: {
      facePresence: 'PRESENT',
      headDirection: 'CENTER',
      browserStatus: 'FOCUSED'
    },
    lastEvent: {
      eventType: 'TAB_SWITCH',
      occurredAt: new Date().toISOString()
    }
  };

  it('renders honest offline state, identity, risk score, and triggers inspect action', () => {
    const onInspect = vi.fn();
    render(<StudentVideoCard candidate={baseCandidate} onInspect={onInspect} />);

    expect(screen.getByText('Aarav Menon')).toBeTruthy();
    expect(screen.getByText(/CSE-2026-014/)).toBeTruthy();
    expect(screen.getByText(/RISK 42 · MEDIUM/)).toBeTruthy();
    expect(screen.getByText('Not Connected Yet')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Inspect Student/i }));
    expect(onInspect).toHaveBeenCalledWith(baseCandidate);
  });

  it('renders live <video> element and fullscreen action when a MediaStream is attached', () => {
    const fakeStream = { id: 'mock-stream-1', getTracks: () => [] };
    const onFullscreen = vi.fn();
    render(
      <StudentVideoCard
        candidate={{ ...baseCandidate, connectionStatus: 'LIVE', streamPublished: true }}
        mediaStream={fakeStream}
        streamState="LIVE"
        onFullscreen={onFullscreen}
      />
    );

    const videoEl = screen.getByTestId('student-video-el-stu-101');
    expect(videoEl).toBeTruthy();
    expect(videoEl.tagName).toBe('VIDEO');

    fireEvent.click(screen.getByRole('button', { name: /Fullscreen camera for Aarav Menon/i }));
    expect(onFullscreen).toHaveBeenCalled();
  });

  it('attaches MediaStream to video.srcObject across status transitions and displays microphone status', () => {
    const fakeTrack = { addEventListener: vi.fn(), removeEventListener: vi.fn() };
    const fakeStream = {
      id: 'mock-stream-2',
      getTracks: () => [fakeTrack],
      getVideoTracks: () => [fakeTrack]
    };

    const { rerender } = render(
      <StudentVideoCard
        candidate={{ ...baseCandidate, connectionStatus: 'NOT_CONNECTED', streamPublished: false }}
        mediaStream={null}
      />
    );
    expect(screen.queryByTestId('student-video-el-stu-101')).toBeNull();

    // MediaStream arrives even before connectionStatus updates from NOT_CONNECTED
    rerender(
      <StudentVideoCard
        candidate={{
          ...baseCandidate,
          connectionStatus: 'NOT_CONNECTED',
          liveIndicators: {
            ...baseCandidate.liveIndicators,
            microphoneStatus: 'AUDIO_MONITORING_ACTIVE',
            audioStatus: 'VOICE_DETECTED'
          }
        }}
        mediaStream={fakeStream}
      />
    );

    const videoEl = screen.getByTestId('student-video-el-stu-101');
    expect(videoEl.srcObject).toBe(fakeStream);
    expect(screen.getByTestId('student-card-mic-stu-101').textContent).toMatch(/Audio Monitoring Active/i);

    // Subsequent metadata re-render must NOT detach srcObject
    rerender(
      <StudentVideoCard
        candidate={{
          ...baseCandidate,
          connectionStatus: 'LIVE',
          cameraActive: true,
          riskScore: 55,
          liveIndicators: {
            ...baseCandidate.liveIndicators,
            microphoneStatus: 'AUDIO_MONITORING_ACTIVE',
            audioStatus: 'ACTIVE_QUIET'
          }
        }}
        mediaStream={fakeStream}
      />
    );

    expect(screen.getByTestId('student-video-el-stu-101').srcObject).toBe(fakeStream);
  });
});
