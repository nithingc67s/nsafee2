import { describe, it, expect } from 'vitest';
import {
  generateEphemeralTurnCredentials,
  isTurnConfigured,
  isValidVivaTransition,
  signProctoringMediaToken,
  signVivaRoomToken,
  verifyVivaRoomToken
} from '../../server/src/utils/mediaTokenService.js';
import {
  canActivateVivaRecording,
  sanitizeVivaForRole,
  validateVivaMarksSubmission
} from '../../server/src/modules/ai/viva/vivaService.js';

describe('Two-Way Live Video Viva — Unit Tests', () => {
  describe('Viva Lifecycle State Machine (isValidVivaTransition)', () => {
    it('allows valid forward lifecycle transitions', () => {
      expect(isValidVivaTransition('SCHEDULED', 'WAITING')).toBe(true);
      expect(isValidVivaTransition('WAITING', 'LIVE')).toBe(true);
      expect(isValidVivaTransition('LIVE', 'COMPLETED')).toBe(true);
      expect(isValidVivaTransition('COMPLETED', 'REVIEWED')).toBe(true);
      expect(isValidVivaTransition('SCHEDULED', 'CANCELLED')).toBe(true);
      expect(isValidVivaTransition('MISSED', 'SCHEDULED')).toBe(true);
    });

    it('rejects invalid backward or terminal state transitions', () => {
      expect(isValidVivaTransition('CANCELLED', 'LIVE')).toBe(false);
      expect(isValidVivaTransition('COMPLETED', 'LIVE')).toBe(false);
      expect(isValidVivaTransition('REVIEWED', 'WAITING')).toBe(false);
      expect(isValidVivaTransition('LIVE', 'SCHEDULED')).toBe(false);
      expect(isValidVivaTransition('', 'LIVE')).toBe(false);
    });
  });

  describe('Student Sanitization & Privacy Isolation (sanitizeVivaForRole)', () => {
    const sampleViva = {
      _id: '660000000000000000000001',
      title: 'CS301 Live Viva',
      deliveryFormat: 'LIVE_VIDEO',
      status: 'REVIEWED',
      published: true,
      facultyFinalScore: 34,
      maxTotalScore: 40,
      privateFacultyNotes: 'CONFIDENTIAL_EXAMINER_NOTE',
      aiSuggestions: [{ answerSummary: 'Secret AI summary', followUpQuestions: ['Probe complexity'] }],
      aiEvaluationReport: { summary: 'Internal rubric report', suggestedMarks: 32 },
      recordings: [{ recordingId: 'REC-1', storedPath: 'secret.webm' }],
      syllabusQuestions: [
        {
          questionId: 'VQ-1',
          question: 'Explain AVL tree balancing',
          topic: 'AVL Trees',
          asked: true,
          expectedKeyPoints: ['Balance factor -1..1', 'Rotations'],
          focusRubric: 'Depth of tree rotations'
        },
        {
          questionId: 'VQ-2',
          question: 'Unasked question',
          topic: 'Heaps',
          asked: false,
          expectedKeyPoints: ['Heapify O(n)']
        }
      ],
      liveTranscript: [{ entryId: 'TR-1', speakerRole: 'STUDENT', text: 'AVL trees maintain height log n.' }]
    };

    it('strips all private faculty notes, AI advisory reports, recordings, and answer keys for STUDENT', () => {
      const safe = sanitizeVivaForRole(sampleViva, 'STUDENT');
      expect(safe.privateFacultyNotes).toBeUndefined();
      expect(safe.aiSuggestions).toBeUndefined();
      expect(safe.aiEvaluationReport).toBeUndefined();
      expect(safe.recordings).toBeUndefined();
      expect(safe.syllabusQuestions).toHaveLength(1);
      expect(safe.syllabusQuestions[0].question).toBe('Explain AVL tree balancing');
      expect(safe.syllabusQuestions[0].expectedKeyPoints).toBeUndefined();
      expect(safe.syllabusQuestions[0].focusRubric).toBeUndefined();
      expect(safe.facultyFinalScore).toBe(34);
    });

    it('hides unpublished faculty marks from STUDENT until officially published', () => {
      const draftViva = { ...sampleViva, published: false, facultyFinalScore: 34, facultyRemarks: 'Draft remark' };
      const safe = sanitizeVivaForRole(draftViva, 'STUDENT');
      expect(safe.facultyFinalScore).toBeNull();
      expect(safe.facultyRemarks).toBe('');
    });

    it('preserves full faculty data for FACULTY and ADMIN roles', () => {
      const facView = sanitizeVivaForRole(sampleViva, 'FACULTY');
      expect(facView.privateFacultyNotes).toBe('CONFIDENTIAL_EXAMINER_NOTE');
      expect(facView.aiEvaluationReport.suggestedMarks).toBe(32);
      expect(facView.recordings).toHaveLength(1);
      expect(facView.syllabusQuestions).toHaveLength(2);
    });
  });

  describe('Viva Marks Validation (validateVivaMarksSubmission)', () => {
    it('accepts valid boundary and decimal marks', () => {
      expect(validateVivaMarksSubmission({ facultyFinalScore: 0, maxTotalScore: 40 })).toEqual({
        valid: true,
        normalizedScore: 0
      });
      expect(validateVivaMarksSubmission({ facultyFinalScore: 40, maxTotalScore: 40 })).toEqual({
        valid: true,
        normalizedScore: 40
      });
      expect(validateVivaMarksSubmission({ facultyFinalScore: 33.456, maxTotalScore: 40 })).toEqual({
        valid: true,
        normalizedScore: 33.46
      });
    });

    it('rejects negative, exceeding, or non-numeric marks', () => {
      expect(validateVivaMarksSubmission({ facultyFinalScore: -1, maxTotalScore: 40 }).valid).toBe(false);
      expect(validateVivaMarksSubmission({ facultyFinalScore: 40.5, maxTotalScore: 40 }).valid).toBe(false);
      expect(validateVivaMarksSubmission({ facultyFinalScore: 'abc', maxTotalScore: 40 }).valid).toBe(false);
    });
  });

  describe('Recording Institutional Policy & Dual-Consent Guard', () => {
    it('blocks recording unless institution authorized AND both faculty & student consented', () => {
      expect(
        canActivateVivaRecording({
          settings: { vivaRecordingAuthorized: false },
          meetingConfig: { facultyConsentRecording: true, studentConsentRecording: true }
        }).allowed
      ).toBe(false);

      expect(
        canActivateVivaRecording({
          settings: { vivaRecordingAuthorized: true },
          meetingConfig: { facultyConsentRecording: true, studentConsentRecording: false }
        }).allowed
      ).toBe(false);

      expect(
        canActivateVivaRecording({
          settings: { vivaRecordingAuthorized: true },
          meetingConfig: { facultyConsentRecording: false, studentConsentRecording: true }
        }).allowed
      ).toBe(false);

      expect(
        canActivateVivaRecording({
          settings: { vivaRecordingAuthorized: true },
          meetingConfig: { facultyConsentRecording: true, studentConsentRecording: true }
        }).allowed
      ).toBe(true);
    });
  });

  describe('Expiring Viva Room Tokens & Ephemeral TURN Credentials', () => {
    it('signs and verifies LIVE_VIVA_ROOM tokens and rejects wrong-purpose tokens', () => {
      const token = signVivaRoomToken({
        userId: 'user-1',
        role: 'STUDENT',
        vivaId: 'viva-123',
        roomCode: 'VIVA-ABCD1234',
        ttlSeconds: 300
      });
      const decoded = verifyVivaRoomToken(token);
      expect(decoded.sub).toBe('user-1');
      expect(decoded.vivaId).toBe('viva-123');
      expect(decoded.purpose).toBe('LIVE_VIVA_ROOM');

      const proctorToken = signProctoringMediaToken({
        userId: 'user-1',
        role: 'STUDENT',
        examId: 'exam-1'
      });
      expect(() => verifyVivaRoomToken(proctorToken)).toThrow('INVALID_VIVA_ROOM_TOKEN');
      expect(() => verifyVivaRoomToken(`${token}tampered`)).toThrow();
    });

    it('generates RFC 5766 HMAC-SHA1 ephemeral TURN credentials and detects TURN config', () => {
      const creds = generateEphemeralTurnCredentials({
        userId: 'student_42',
        sharedSecret: 'super-secret-turn-key',
        ttlSeconds: 600
      });
      expect(creds).toBeTruthy();
      expect(creds.username).toMatch(/^\d+:student_42$/);
      expect(creds.credential.length).toBeGreaterThan(10);
      expect(creds.expiresAt).toBeGreaterThan(Math.floor(Date.now() / 1000));

      expect(isTurnConfigured([{ urls: 'stun:stun.l.google.com:19302' }])).toBe(false);
      expect(
        isTurnConfigured([
          { urls: 'stun:stun.l.google.com:19302' },
          { urls: ['turn:turn.nsafee.edu:3478'], username: creds.username, credential: creds.credential }
        ])
      ).toBe(true);
    });
  });
});
