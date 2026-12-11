// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { createTemporalEngine } from '../../client/src/services/proctoring/temporalEngine.js';
import {
  analyzeFaceGeometry,
  analyzeHandActivity,
  analyzeBodyPosture,
  createPostureState
} from '../../client/src/services/proctoring/poseHandAnalyzer.js';
import {
  attachBrowserIntegrityListeners,
  detectSecureBrowserEnvironment
} from '../../client/src/services/proctoring/browserIntegrityMonitor.js';
import { analyzeFrameQualityFromRgba } from '../../client/src/services/proctoring/cameraQualityAnalyzer.js';
import { analyzeMotionFromGrayscale, createMotionState } from '../../client/src/services/proctoring/motionAnalyzer.js';
import {
  AUDIO_STATUSES,
  analyzeAudioBuffers,
  createAudioAnalysisState,
  createAudioAnalyzer,
  formatAudioStatusLabel
} from '../../client/src/services/proctoring/audioAnalyzer.js';
import {
  classifyProctoringEvent,
  computeAdvisoryRisk,
  EVENT_CATEGORIES,
  isObjectPermitted
} from '../../server/src/utils/riskEngine.js';

const GOOD_QUALITY = {
  status: 'GOOD',
  cameraQualityScore: 0.96,
  avgLuma: 130,
  contrast: 35,
  sharpness: 18
};

describe('NSAFEE Independent AI Proctoring Detectors & Integrity Architecture', () => {
  it('1. Face Absence, Exit-Motion Correlation & Face Framing Geometry (partial, out-of-frame, too-close, too-far)', () => {
    const engine = createTemporalEngine({
      temporalConfig: { minPersistenceSec: 5, cooldownMs: 12000 }
    });

    // Single absent frame does NOT trigger immediately
    const r0 = engine.processSample({ quality: GOOD_QUALITY, face: { faceCount: 0, verified: true } }, 1000);
    expect(r0.events).toHaveLength(0);

    // Sustained absence >= 5s emits FACE_ABSENT
    const r1 = engine.processSample({ quality: GOOD_QUALITY, face: { faceCount: 0, verified: true } }, 6500);
    expect(r1.events.map((e) => e.eventType)).toContain('FACE_ABSENT');
    expect(r1.liveIndicators.facePresence).toBe('ABSENT');

    // Face geometry detector independently identifies edge-clipped partial face, too-close, too-far, and out-of-frame
    const makeBoxLandmarks = (minX, maxX, minY, maxY) => {
      const pts = [];
      for (let i = 0; i < 30; i += 1) {
        const t = i / 29;
        pts.push({ x: minX + (maxX - minX) * t, y: minY + (maxY - minY) * t, z: 0 });
      }
      return pts;
    };

    const partialGeo = analyzeFaceGeometry(makeBoxLandmarks(0.005, 0.35, 0.25, 0.65));
    expect(partialGeo.partial).toBe(true);

    const closeGeo = analyzeFaceGeometry(makeBoxLandmarks(0.1, 0.85, 0.08, 0.92));
    expect(closeGeo.tooClose).toBe(true);

    const farGeo = analyzeFaceGeometry(makeBoxLandmarks(0.46, 0.54, 0.45, 0.55));
    expect(farGeo.tooFar).toBe(true);

    const outGeo = analyzeFaceGeometry(makeBoxLandmarks(0.88, 0.96, 0.4, 0.6));
    expect(outGeo.outOfFrame).toBe(true);

    // Feed partial face through temporal engine -> triggers FACE_PARTIALLY_VISIBLE
    engine.processSample({ quality: GOOD_QUALITY, face: { faceCount: 1, verified: true, partial: true } }, 20000);
    const partialOut = engine.processSample(
      { quality: GOOD_QUALITY, face: { faceCount: 1, verified: true, partial: true } },
      26000
    );
    expect(partialOut.events.map((e) => e.eventType)).toContain('FACE_PARTIALLY_VISIBLE');
  });

  it('2. Multiple Faces & Multi-Person Object Detection with persistence', () => {
    const engine = createTemporalEngine({
      detectors: { multiplePerson: true },
      temporalConfig: { minPersistenceSec: 4, cooldownMs: 12000 }
    });

    // Brief single-frame background appearance does NOT trigger immediately
    const brief = engine.processSample({ quality: GOOD_QUALITY, face: { faceCount: 2, verified: true, confidence: 0.9 } }, 1000);
    expect(brief.events).toHaveLength(0);

    // Sustained multiple faces triggers MULTIPLE_FACES_DETECTED with evidenceRef
    const sustained = engine.processSample(
      { quality: GOOD_QUALITY, face: { faceCount: 2, verified: true, confidence: 0.92 } },
      6000
    );
    expect(sustained.events.map((e) => e.eventType)).toContain('MULTIPLE_FACES_DETECTED');
    expect(sustained.events[0].evidenceRef).toMatch(/^ev:multiple_faces_detected:/);
    expect(sustained.liveIndicators.multiplePersonActive).toBe(true);
    expect(sustained.liveIndicators.additionalFacesCount).toBe(1);
  });

  it('3. Head Movement / Orientation & Eye Gaze Indicators (never single-frame)', () => {
    const engine = createTemporalEngine({
      detectors: { headPose: true, eyeGaze: true },
      temporalConfig: { minPersistenceSec: 5, cooldownMs: 12000 }
    });

    const sample = {
      quality: GOOD_QUALITY,
      face: { faceCount: 1, verified: true, confidence: 0.92 },
      headPose: { available: true, yaw: 32, pitch: 4, roll: 2, confidence: 0.86 },
      gaze: { available: true, deviated: true, direction: 'LEFT', gazeH: -0.35, gazeV: 0 }
    };

    expect(engine.processSample(sample, 1000).events).toHaveLength(0);
    const sustained = engine.processSample(sample, 6500);
    const types = sustained.events.map((e) => e.eventType);
    expect(types).toContain('HEAD_ROTATION');
    expect(types).toContain('PROLONGED_LOOKING_AWAY');
    expect(types).toContain('GAZE_DEVIATION');
  });

  it('4. Independent Hand Landmarks & Upper-Body Pose Detectors trigger contextual events after persistence', () => {
    const faceGeo = { available: true, centerX: 0.5, centerY: 0.45, boxWidth: 0.24, boxHeight: 0.3 };
    const handNearEar = Array.from({ length: 21 }, () => ({ x: 0.52, y: 0.44, z: 0 }));
    const handRes = analyzeHandActivity([handNearEar], faceGeo);
    expect(handRes.elevatedActivity).toBe(true);
    expect(handRes.zone).toBe('NEAR_FACE_OR_EAR');

    const postureState = createPostureState();
    const makePose = (lx, ly, rx, ry) => {
      const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
      lm[11] = { x: lx, y: ly, z: 0 };
      lm[12] = { x: rx, y: ry, z: 0 };
      return lm;
    };

    // Calibrate baseline across 3 neutral samples
    for (let i = 0; i < 3; i += 1) {
      const cal = analyzeBodyPosture(makePose(0.35, 0.72, 0.65, 0.72), postureState);
      expect(cal.postureShifted).toBe(false);
    }
    // Significant lateral & tilted lean away from desk
    const shifted = analyzeBodyPosture(makePose(0.55, 0.6, 0.82, 0.75), postureState);
    expect(shifted.postureShifted).toBe(true);
    expect(shifted.postureStatus).toBe('SHIFTED');

    const engine = createTemporalEngine({
      detectors: { poseAndHand: true },
      temporalConfig: { minPersistenceSec: 5, cooldownMs: 12000 }
    });
    engine.processSample({ quality: GOOD_QUALITY, face: { faceCount: 1, verified: true }, handActivity: handRes, posture: shifted }, 1000);
    const out = engine.processSample(
      { quality: GOOD_QUALITY, face: { faceCount: 1, verified: true }, handActivity: handRes, posture: shifted },
      6500
    );
    const types = out.events.map((e) => e.eventType);
    expect(types).toContain('HAND_ACTIVITY_INDICATOR');
    expect(types).toContain('POSTURE_SHIFT');
  });

  it('5. Object Detection covers all required categories and respects faculty-configured permitted objects', () => {
    const requiredCategories = [
      'cell phone',
      'tablet',
      'laptop',
      'book',
      'notes',
      'paper',
      'headphones',
      'calculator',
      'smartwatch'
    ];

    for (const cat of requiredCategories) {
      const engine = createTemporalEngine({
        materialPreset: 'STRICT_CLOSED_BOOK',
        temporalConfig: { minPersistenceSec: 3, cooldownMs: 10000 }
      });
      const sample = {
        quality: GOOD_QUALITY,
        face: { faceCount: 1, verified: true },
        objects: [{ category: cat, confidence: 0.88 }]
      };
      expect(engine.processSample(sample, 1000).events).toHaveLength(0);
      const out = engine.processSample(sample, 5000);
      const expectedEvent = cat === 'cell phone' ? 'MOBILE_PHONE_DETECTED' : 'OBJECT_DETECTED';
      expect(out.events.map((e) => e.eventType)).toContain(expectedEvent);
    }

    // Faculty custom permitted objects allow calculator & notes while still flagging mobile phone
    const customConfig = {
      materialPreset: 'CUSTOM',
      permittedObjects: ['calculator', 'notes'],
      temporalConfig: { minPersistenceSec: 3, cooldownMs: 10000 }
    };
    expect(isObjectPermitted('calculator', customConfig)).toBe(true);
    expect(isObjectPermitted('notes', customConfig)).toBe(true);
    expect(isObjectPermitted('cell phone', customConfig)).toBe(false);

    const customEngine = createTemporalEngine(customConfig);
    customEngine.processSample(
      { quality: GOOD_QUALITY, face: { faceCount: 1, verified: true }, objects: [{ category: 'calculator', confidence: 0.9 }] },
      1000
    );
    const allowedOut = customEngine.processSample(
      { quality: GOOD_QUALITY, face: { faceCount: 1, verified: true }, objects: [{ category: 'calculator', confidence: 0.9 }] },
      6000
    );
    expect(allowedOut.events).toHaveLength(0);
    expect(allowedOut.liveIndicators.objectDetectedLabel).toBe('PERMITTED:calculator');
  });

  it('6. Real Browser Event Listeners independently trigger Fullscreen Exit, Visibility/Tab Switch, Focus Loss, Copy/Paste/Cut, Right-Click, Print & DevTools', () => {
    const captured = [];
    const onEvent = (eventType, payload) => captured.push({ eventType, payload });

    const detach = attachBrowserIntegrityListeners({
      doc: document,
      win: window,
      proctoringConfig: {
        enabled: true,
        requireFullscreen: true,
        allowCopyPaste: false,
        allowRightClick: false,
        allowPrint: false
      },
      onEvent
    });

    // 1. Fullscreen exit
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
    document.dispatchEvent(new Event('fullscreenchange'));

    // 2. Visibility change (tab switch)
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));

    // 3. Window focus loss
    window.dispatchEvent(new Event('blur'));

    // 4. Clipboard copy, paste, cut
    const copyEvt = new Event('copy', { cancelable: true });
    const pasteEvt = new Event('paste', { cancelable: true });
    const cutEvt = new Event('cut', { cancelable: true });
    document.dispatchEvent(copyEvt);
    document.dispatchEvent(pasteEvt);
    document.dispatchEvent(cutEvt);
    expect(copyEvt.defaultPrevented).toBe(true);
    expect(pasteEvt.defaultPrevented).toBe(true);
    expect(cutEvt.defaultPrevented).toBe(true);

    // 5. Right-click contextmenu
    const ctxEvt = new Event('contextmenu', { cancelable: true });
    document.dispatchEvent(ctxEvt);
    expect(ctxEvt.defaultPrevented).toBe(true);

    // 6. Print & DevTools keyboard restrictions
    const printKey = new window.KeyboardEvent('keydown', { key: 'p', ctrlKey: true, cancelable: true });
    window.dispatchEvent(printKey);
    expect(printKey.defaultPrevented).toBe(true);

    const devToolsKey = new window.KeyboardEvent('keydown', { key: 'F12', cancelable: true });
    window.dispatchEvent(devToolsKey);
    expect(devToolsKey.defaultPrevented).toBe(true);

    detach();

    const types = captured.map((c) => c.eventType);
    expect(types).toContain('FULLSCREEN_EXIT');
    expect(types).toContain('TAB_SWITCH');
    expect(types).toContain('WINDOW_BLUR');
    expect(types).toContain('COPY_ATTEMPT');
    expect(types).toContain('PASTE_ATTEMPT');
    expect(types).toContain('CUT_ATTEMPT');
    expect(types).toContain('RIGHT_CLICK');
    expect(types).toContain('PRINT_ATTEMPT');
    expect(types).toContain('DEVTOOLS_OPEN');

    // Honest SEB/kiosk disclosure check
    const standardEnv = detectSecureBrowserEnvironment({ userAgent: 'Mozilla/5.0 Chrome/120.0' });
    expect(standardEnv.safeExamBrowserDetected).toBe(false);
    expect(standardEnv.lockdownLevel).toBe('BROWSER_MONITORED');
    expect(standardEnv.capabilityDisclosure).toMatch(/cannot prevent OS-level/i);

    const sebEnv = detectSecureBrowserEnvironment({ userAgent: 'Mozilla/5.0 SEB/3.6 SafeExamBrowser' });
    expect(sebEnv.safeExamBrowserDetected).toBe(true);
    expect(sebEnv.lockdownLevel).toBe('SEB_KIOSK');
  });

  it('7. Camera Failures & AI Service Failures emit explicit technical events and are NEVER treated as confirmed clean', () => {
    const w = 16;
    const h = 12;
    const darkBuf = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < darkBuf.length; i += 4) {
      darkBuf[i] = 4;
      darkBuf[i + 1] = 4;
      darkBuf[i + 2] = 4;
      darkBuf[i + 3] = 255;
    }
    const obstructed = analyzeFrameQualityFromRgba(darkBuf, w, h);
    expect(obstructed.status).toBe('OBSTRUCTED');

    // Feed unverified AI failure into temporal engine
    const engine = createTemporalEngine({ temporalConfig: { minPersistenceSec: 3, cooldownMs: 10000 } });
    const out = engine.processSample(
      {
        quality: GOOD_QUALITY,
        face: { faceCount: null, verified: false, presenceUnverified: true },
        serviceFailures: [
          { type: 'MODEL_INITIALIZATION_FAILED', reason: 'WASM blocked', source: 'vision-pipeline' },
          { type: 'DETECTION_SERVICE_TIMEOUT', reason: 'Worker timeout 4500ms', source: 'dlib-vision-worker' },
          { type: 'AI_ANALYSIS_UNAVAILABLE', reason: 'Inference failed', source: 'vision-pipeline' }
        ]
      },
      5000
    );

    const failureTypes = out.events.map((e) => e.eventType);
    expect(failureTypes).toContain('MODEL_INITIALIZATION_FAILED');
    expect(failureTypes).toContain('DETECTION_SERVICE_TIMEOUT');
    expect(failureTypes).toContain('AI_ANALYSIS_UNAVAILABLE');
    // Crucial: facePresence must be UNVERIFIED, never PRESENT!
    expect(out.liveIndicators.facePresence).toBe('UNVERIFIED');

    // Backend classification treats failure events as TECHNICAL_WARNING (never accusing students, never clean)
    for (const fType of [
      'AI_ANALYSIS_UNAVAILABLE',
      'MODEL_INITIALIZATION_FAILED',
      'DETECTION_SERVICE_TIMEOUT',
      'LOW_CAMERA_QUALITY',
      'CAMERA_DISCONNECTED'
    ]) {
      const cls = classifyProctoringEvent({ eventType: fType, confidence: 0.95 });
      expect(cls.category).toBe(EVENT_CATEGORIES.TECHNICAL_WARNING);
      expect(cls.incrementsSecurityViolations).toBe(false);
    }

    // Risk engine explicitly marks monitoringComplete = false when AI failures occurred!
    const failedRisk = computeAdvisoryRisk({ AI_ANALYSIS_UNAVAILABLE: 1, DETECTION_SERVICE_TIMEOUT: 1 }, 50);
    expect(failedRisk.monitoringComplete).toBe(false);
    expect(failedRisk.monitoringGapsCount).toBe(2);
    expect(failedRisk.riskSummaryExplanation).toMatch(/verification was incomplete/i);
  });

  it('8. Multi-Signal Risk Scoring with Event Correlation, Explainable Summary & Event Deduplication', () => {
    // Correlated Head + Gaze + Mobile Phone adds correlation bonuses and explains every factor
    const correlated = computeAdvisoryRisk(
      {
        MOBILE_PHONE_DETECTED: 1,
        HEAD_ORIENTATION_DEVIATION: 1,
        GAZE_DEVIATION: 1
      },
      45
    );
    expect(correlated.correlatedSignals.length).toBeGreaterThanOrEqual(2);
    expect(correlated.correlatedSignals.map((c) => c.id)).toContain('HEAD_AND_GAZE_ALIGNMENT');
    expect(correlated.correlatedSignals.map((c) => c.id)).toContain('DEVICE_WITH_ATTENTION_SHIFT');
    // 28 (phone) + 6 (head) + 6 (gaze) + 5 (head+gaze) + 6 (device+attention) = 51
    expect(correlated.riskScore).toBe(51);
    expect(correlated.requiresHumanReview).toBe(true);
    expect(correlated.advisoryOnly).toBe(true);
    expect(correlated.riskSummaryExplanation).toContain('Correlated multi-signal patterns');
    expect(correlated.riskSummaryExplanation).toMatch(/faculty review/i);

    // Event deduplication & cooldown in temporal engine prevents per-frame spam
    const engine = createTemporalEngine({ temporalConfig: { minPersistenceSec: 4, cooldownMs: 15000 } });
    const phoneSample = {
      quality: GOOD_QUALITY,
      face: { faceCount: 1, verified: true },
      objects: [{ category: 'cell phone', confidence: 0.92 }]
    };
    expect(engine.processSample(phoneSample, 1000).events).toHaveLength(0);
    const firstEmit = engine.processSample(phoneSample, 6000);
    expect(firstEmit.events.map((e) => e.eventType)).toEqual(['MOBILE_PHONE_DETECTED']);
    // Within 15s cooldown -> deduplicated (0 events)
    expect(engine.processSample(phoneSample, 10000).events).toHaveLength(0);
    expect(engine.processSample(phoneSample, 18000).events).toHaveLength(0);
    // After 15s cooldown -> emits occurrence #2
    const secondEmit = engine.processSample(phoneSample, 22000);
    expect(secondEmit.events).toHaveLength(1);
    expect(secondEmit.events[0].occurrenceCount).toBe(2);

    // Motion detector + repeated motion bursts
    const mState = createMotionState();
    const gA = new Float32Array(16 * 12).fill(40);
    const gB = new Float32Array(16 * 12).fill(210);
    analyzeMotionFromGrayscale(gA, 16, 12, mState, { nowMs: 1000 });
    const burst1 = analyzeMotionFromGrayscale(gB, 16, 12, mState, { nowMs: 2500 });
    expect(burst1.suddenMotion).toBe(true);
    expect(burst1.burstCountInWindow).toBe(1);
    vi.restoreAllMocks();
  });

  it('9. Head Rotation Directions (Left, Right, Up, Down), Brief Movements, Repeated Turns & Prolonged Looking Away', () => {
    const baseFace = { faceCount: 1, verified: true, confidence: 0.94 };
    const neutralGaze = { available: true, deviated: false, direction: 'CENTER' };

    // A. Ordinary brief head movements (1-2 brief turns < persistence) MUST NOT trigger misconduct
    const briefEngine = createTemporalEngine({
      detectors: { headPose: true, eyeGaze: true },
      temporalConfig: { minPersistenceSec: 4, cooldownMs: 10000, prolongedLookingAwaySec: 7 }
    });
    expect(
      briefEngine.processSample(
        { quality: GOOD_QUALITY, face: baseFace, headPose: { available: true, yaw: -28, pitch: 0, roll: 0, confidence: 0.88 }, gaze: neutralGaze },
        1000
      ).events
    ).toHaveLength(0);
    // Returns to center after 1.5s
    expect(
      briefEngine.processSample(
        { quality: GOOD_QUALITY, face: baseFace, headPose: { available: true, yaw: 2, pitch: 0, roll: 0, confidence: 0.9 }, gaze: neutralGaze },
        2500
      ).events
    ).toHaveLength(0);
    // Second brief glance right (1s) -> still ordinary, no alert!
    expect(
      briefEngine.processSample(
        { quality: GOOD_QUALITY, face: baseFace, headPose: { available: true, yaw: 29, pitch: 0, roll: 0, confidence: 0.88 }, gaze: neutralGaze },
        5000
      ).events
    ).toHaveLength(0);
    expect(
      briefEngine.processSample(
        { quality: GOOD_QUALITY, face: baseFace, headPose: { available: true, yaw: 0, pitch: 0, roll: 0, confidence: 0.9 }, gaze: neutralGaze },
        6000
      ).events
    ).toHaveLength(0);

    // Third distinct brief head turn within 25s window -> repeated head movements triggers HEAD_ROTATION
    const repeatedOut = briefEngine.processSample(
      { quality: GOOD_QUALITY, face: baseFace, headPose: { available: true, yaw: -30, pitch: 0, roll: 0, confidence: 0.88 }, gaze: neutralGaze },
      9000
    );
    const repeatedEv = repeatedOut.events.find((e) => e.eventType === 'HEAD_ROTATION');
    expect(repeatedEv).toBeTruthy();
    expect(repeatedEv.metadata.repeatedMovements).toBe(true);
    expect(repeatedEv.metadata.direction).toBe('LEFT');

    // B. Sustained Left, Right, Down, and Up rotations + Prolonged Looking Away
    const scenarios = [
      { label: 'LEFT', pose: { available: true, yaw: -32, pitch: 2, roll: 0, confidence: 0.87 } },
      { label: 'RIGHT', pose: { available: true, yaw: 33, pitch: 1, roll: 0, confidence: 0.87 } },
      { label: 'DOWN', pose: { available: true, yaw: 2, pitch: 26, roll: 0, confidence: 0.87 } },
      { label: 'UP', pose: { available: true, yaw: 1, pitch: -26, roll: 0, confidence: 0.87 } }
    ];

    for (const sc of scenarios) {
      const dirEngine = createTemporalEngine({
        detectors: { headPose: true, eyeGaze: true },
        temporalConfig: { minPersistenceSec: 4, cooldownMs: 12000, prolongedLookingAwaySec: 7 }
      });
      const sample = { quality: GOOD_QUALITY, face: baseFace, headPose: sc.pose, gaze: neutralGaze };
      expect(dirEngine.processSample(sample, 1000).events).toHaveLength(0);
      const mid = dirEngine.processSample(sample, 5500);
      const rotEv = mid.events.find((e) => e.eventType === 'HEAD_ROTATION');
      expect(rotEv).toBeTruthy();
      expect(rotEv.metadata.direction).toBe(sc.label);
      expect(mid.liveIndicators.headDirection).toBe(sc.label);
      expect(rotEv.evidenceRef).toMatch(/^ev:head_rotation:/);

      // Sustained beyond prolongedLookingAwaySec (7s -> t=8500ms) emits PROLONGED_LOOKING_AWAY
      const prolonged = dirEngine.processSample(sample, 8500);
      const awayEv = prolonged.events.find((e) => e.eventType === 'PROLONGED_LOOKING_AWAY');
      expect(awayEv).toBeTruthy();
      expect(awayEv.metadata.direction).toBe(sc.label);
    }

    // Backend classification verifies both are BEHAVIORAL_WARNING (not automatic misconduct)
    expect(classifyProctoringEvent({ eventType: 'HEAD_ROTATION', confidence: 0.85 }).category).toBe(
      EVENT_CATEGORIES.BEHAVIORAL_WARNING
    );
    expect(classifyProctoringEvent({ eventType: 'PROLONGED_LOOKING_AWAY', confidence: 0.85 }).category).toBe(
      EVENT_CATEGORIES.BEHAVIORAL_WARNING
    );
  });

  it('10. Multiple-Person Detection: Single Face Clean, 2+ Faces Deduplicated, Enter/Leave Frame Tracking', () => {
    const engine = createTemporalEngine({
      detectors: { multiplePerson: true },
      temporalConfig: { minPersistenceSec: 4, cooldownMs: 12000 }
    });

    // A. Single visible face -> zero multi-person alerts
    const single1 = engine.processSample(
      { quality: GOOD_QUALITY, face: { faceCount: 1, verified: true, confidence: 0.95 } },
      1000
    );
    const single2 = engine.processSample(
      { quality: GOOD_QUALITY, face: { faceCount: 1, verified: true, confidence: 0.95 } },
      6000
    );
    expect(single1.events).toHaveLength(0);
    expect(single2.events).toHaveLength(0);
    expect(single2.liveIndicators.additionalFacesCount).toBe(0);

    // B. Another person briefly enters (800ms) and leaves frame -> ADDITIONAL_PERSON_ENTERED_FRAME, not MULTIPLE_FACES_DETECTED
    expect(
      engine.processSample(
        { quality: GOOD_QUALITY, face: { faceCount: 2, verified: true, confidence: 0.88 } },
        10000
      ).events
    ).toHaveLength(0);
    const leftOut = engine.processSample(
      { quality: GOOD_QUALITY, face: { faceCount: 1, verified: true, confidence: 0.95 } },
      10800
    );
    expect(leftOut.events.map((e) => e.eventType)).toEqual(['ADDITIONAL_PERSON_ENTERED_FRAME']);
    expect(leftOut.events[0].metadata.trackingTransition).toBe('ENTERED_AND_LEFT_FRAME');
    expect(leftOut.events[0].evidenceRef).toMatch(/^ev:additional_person_entered_frame:/);

    // C. Two or more faces persist across frames -> MULTIPLE_FACES_DETECTED, deduplicated during cooldown
    const engineMulti = createTemporalEngine({
      detectors: { multiplePerson: true },
      temporalConfig: { minPersistenceSec: 4, cooldownMs: 12000 }
    });
    expect(
      engineMulti.processSample(
        { quality: GOOD_QUALITY, face: { faceCount: 3, verified: true, confidence: 0.91, primaryFaceIndex: 0 } },
        1000
      ).events
    ).toHaveLength(0);
    const confirmed = engineMulti.processSample(
      { quality: GOOD_QUALITY, face: { faceCount: 3, verified: true, confidence: 0.93, primaryFaceIndex: 0 } },
      5500
    );
    expect(confirmed.events.map((e) => e.eventType)).toContain('MULTIPLE_FACES_DETECTED');
    expect(confirmed.liveIndicators.additionalFacesCount).toBe(2);

    // Continuous presence during cooldown does NOT emit duplicate alerts
    expect(
      engineMulti.processSample(
        { quality: GOOD_QUALITY, face: { faceCount: 3, verified: true, confidence: 0.93 } },
        8000
      ).events
    ).toHaveLength(0);
    expect(
      engineMulti.processSample(
        { quality: GOOD_QUALITY, face: { faceCount: 3, verified: true, confidence: 0.93 } },
        12000
      ).events
    ).toHaveLength(0);

    // Backend classification checks
    const multiCls = classifyProctoringEvent({ eventType: 'MULTIPLE_FACES_DETECTED', confidence: 0.92 });
    expect(multiCls.category).toBe(EVENT_CATEGORIES.SECURITY_VIOLATION);
    expect(multiCls.incrementsSecurityViolations).toBe(true);

    const enteredCls = classifyProctoringEvent({ eventType: 'ADDITIONAL_PERSON_ENTERED_FRAME', confidence: 0.8 });
    expect(enteredCls.category).toBe(EVENT_CATEGORIES.BEHAVIORAL_WARNING);
    expect(enteredCls.incrementsSecurityViolations).toBe(false);
  });

  it('11. Background Clarity, Poor Lighting, Low Image Quality, Camera Obstruction & Technical-Warning Zero-Risk Invariant', () => {
    const w = 32;
    const h = 24;

    // A. Poor lighting (dim room)
    const dimBuf = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const idx = (y * w + x) * 4;
        const val = (x + y) % 2 === 0 ? 34 : 48;
        dimBuf[idx] = val;
        dimBuf[idx + 1] = val;
        dimBuf[idx + 2] = val;
        dimBuf[idx + 3] = 255;
      }
    }
    const dimQuality = analyzeFrameQualityFromRgba(dimBuf, w, h);
    expect(dimQuality.poorLighting).toBe(true);
    expect(dimQuality.backgroundVisibilityStatus).toBe('POOR_LIGHTING');

    // B. Glare / excessive brightness
    const glareBuf = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < glareBuf.length; i += 4) {
      glareBuf[i] = 246;
      glareBuf[i + 1] = 246;
      glareBuf[i + 2] = 246;
      glareBuf[i + 3] = 255;
    }
    const glareQuality = analyzeFrameQualityFromRgba(glareBuf, w, h);
    expect(glareQuality.glareDetected).toBe(true);
    expect(glareQuality.poorLighting).toBe(true);

    // C. Blurred/unclear background while center student face region is crisp and visible
    const blurredBgBuf = new Uint8ClampedArray(w * h * 4);
    const cMinX = Math.floor(w * 0.25);
    const cMaxX = Math.ceil(w * 0.75);
    const cMinY = Math.floor(h * 0.15);
    const cMaxY = Math.ceil(h * 0.8);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const idx = (y * w + x) * 4;
        const inCenter = x >= cMinX && x < cMaxX && y >= cMinY && y < cMaxY;
        const val = inCenter ? ((x + y) % 2 === 0 ? 175 : 85) : 118;
        blurredBgBuf[idx] = val;
        blurredBgBuf[idx + 1] = val;
        blurredBgBuf[idx + 2] = val;
        blurredBgBuf[idx + 3] = 255;
      }
    }
    const blurredBgQuality = analyzeFrameQualityFromRgba(blurredBgBuf, w, h);
    expect(blurredBgQuality.faceRegionVisible).toBe(true);
    expect(blurredBgQuality.backgroundVisibilityLow).toBe(true);
    expect(blurredBgQuality.status).toBe('BACKGROUND_LOW_VISIBILITY');
    expect(blurredBgQuality.backgroundVisibilityStatus).toBe('BLURRED_OR_LOW');
    expect(blurredBgQuality.requireEmptyBackground).toBe(false);

    // D. Whole-frame low quality (uniform soft gray with minimal contrast, not dark/obstructed)
    const lowQBuf = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const idx = (y * w + x) * 4;
        const val = 128 + ((x + y) % 2 === 0 ? 4 : -4);
        lowQBuf[idx] = val;
        lowQBuf[idx + 1] = val;
        lowQBuf[idx + 2] = val;
        lowQBuf[idx + 3] = 255;
      }
    }
    const lowQ = analyzeFrameQualityFromRgba(lowQBuf, w, h);
    expect(lowQ.imageQualityLow).toBe(true);
    expect(lowQ.status).toBe('POOR_QUALITY');

    // E. Temporal engine emits distinct technical warning events (never conflated with object detection)
    const lightEngine = createTemporalEngine({ temporalConfig: { minPersistenceSec: 3, cooldownMs: 10000 } });
    lightEngine.processSample({ quality: dimQuality, face: { faceCount: 1, verified: true } }, 1000);
    const lightOut = lightEngine.processSample({ quality: dimQuality, face: { faceCount: 1, verified: true } }, 5000);
    expect(lightOut.events.map((e) => e.eventType)).toContain('POOR_LIGHTING');
    expect(lightOut.events.map((e) => e.eventType)).not.toContain('OBJECT_DETECTED');

    const bgEngine = createTemporalEngine({ temporalConfig: { minPersistenceSec: 3, cooldownMs: 10000 } });
    bgEngine.processSample({ quality: blurredBgQuality, face: { faceCount: 1, verified: true } }, 1000);
    const bgOut = bgEngine.processSample({ quality: blurredBgQuality, face: { faceCount: 1, verified: true } }, 5000);
    expect(bgOut.events.map((e) => e.eventType)).toContain('BACKGROUND_VISIBILITY_LOW');
    expect(bgOut.events.map((e) => e.eventType)).not.toContain('OBJECT_DETECTED');
    expect(bgOut.liveIndicators.backgroundVisibilityStatus).toBe('BLURRED_OR_LOW');

    const imgEngine = createTemporalEngine({ temporalConfig: { minPersistenceSec: 3, cooldownMs: 10000 } });
    imgEngine.processSample({ quality: lowQ, face: { faceCount: 1, verified: true } }, 1000);
    const imgOut = imgEngine.processSample({ quality: lowQ, face: { faceCount: 1, verified: true } }, 5000);
    expect(imgOut.events.map((e) => e.eventType)).toContain('IMAGE_QUALITY_LOW');

    // F. Technical warnings MUST NEVER automatically increase misconduct risk!
    const technicalTypes = [
      'BACKGROUND_VISIBILITY_LOW',
      'CAMERA_OBSTRUCTED',
      'POOR_LIGHTING',
      'IMAGE_QUALITY_LOW',
      'NETWORK_INTERRUPTION',
      'MODEL_INITIALIZATION_FAILED',
      'DETECTION_SERVICE_TIMEOUT',
      'AI_ANALYSIS_UNAVAILABLE'
    ];
    for (const tType of technicalTypes) {
      const cls = classifyProctoringEvent({ eventType: tType, confidence: 0.95 });
      expect(cls.category).toBe(EVENT_CATEGORIES.TECHNICAL_WARNING);
      expect(cls.incrementsSecurityViolations).toBe(false);
    }

    const techOnlyRisk = computeAdvisoryRisk(
      {
        BACKGROUND_VISIBILITY_LOW: 3,
        CAMERA_OBSTRUCTED: 2,
        POOR_LIGHTING: 3,
        IMAGE_QUALITY_LOW: 2,
        NETWORK_INTERRUPTION: 2,
        MODEL_INITIALIZATION_FAILED: 1,
        DETECTION_SERVICE_TIMEOUT: 1,
        AI_ANALYSIS_UNAVAILABLE: 1
      },
      30
    );
    expect(techOnlyRisk.riskScore).toBe(0);
    expect(techOnlyRisk.riskLevel).toBe('LOW');
    expect(techOnlyRisk.monitoringComplete).toBe(false);
    expect(techOnlyRisk.monitoringGapsCount).toBeGreaterThanOrEqual(8);
  });

  it('12. Calibrated Audio Analyzer computes real RMS, vocal-band ratio, ZCR, hangover, and explicit mic/AudioContext failure states', async () => {
    const state = createAudioAnalysisState();
    const quietTime = new Float32Array(512).fill(0);
    const quietFreq = new Uint8Array(256).fill(0);

    // Silence must report exact 0% level (never fake non-zero values)
    const silent = analyzeAudioBuffers(quietTime, quietFreq, 44100, state, 1000);
    expect(silent.rms).toBe(0);
    expect(silent.levelPercent).toBe(0);
    expect(silent.voiceActive).toBe(false);
    expect(silent.speechDetected).toBe(false);

    // Calibrate 6 quiet frames so EMA noise floor settles
    for (let i = 1; i <= 6; i += 1) {
      analyzeAudioBuffers(quietTime, quietFreq, 44100, state, 1000 + i * 200);
    }

    // Synthetic 800Hz speech-band waveform + matching FFT bins (300Hz-3400Hz)
    const voiceTime = new Float32Array(512);
    for (let i = 0; i < voiceTime.length; i += 1) {
      voiceTime[i] = 0.06 * Math.sin((2 * Math.PI * 800 * i) / 44100);
    }
    const voiceFreq = new Uint8Array(256).fill(4);
    for (let b = 4; b <= 38; b += 1) {
      voiceFreq[b] = 170;
    }

    const activeSpeech = analyzeAudioBuffers(voiceTime, voiceFreq, 44100, state, 3000);
    expect(activeSpeech.rms).toBeGreaterThan(0.03);
    expect(activeSpeech.vocalBandRatio).toBeGreaterThan(0.5);
    expect(activeSpeech.zeroCrossingRate).toBeGreaterThan(0.01);
    expect(activeSpeech.voiceActive).toBe(true);
    expect(activeSpeech.speechDetected).toBe(true);
    expect(activeSpeech.levelPercent).toBeGreaterThan(0);

    // Hangover (1.5s) bridges brief 800ms pause between words
    const hangover = analyzeAudioBuffers(quietTime, quietFreq, 44100, state, 3800);
    expect(hangover.voiceActive).toBe(false);
    expect(hangover.speechDetected).toBe(true);

    // After hangover expires (>1.5s) speechDetected returns to false
    const cleared = analyzeAudioBuffers(quietTime, quietFreq, 44100, state, 5000);
    expect(cleared.speechDetected).toBe(false);

    // Error state classification: NotAllowedError -> MICROPHONE_DENIED, NotFoundError -> MICROPHONE_UNAVAILABLE
    const origMediaDevices = navigator.mediaDevices;
    const origAudioCtx = window.AudioContext;

    const makeMockAudioCtx = (initialState = 'running') => {
      return class MockAudioContext {
        constructor() {
          this.state = initialState;
          this.sampleRate = 44100;
          this.onstatechange = null;
          this.closed = false;
        }
        createMediaStreamSource() {
          return { connect: vi.fn(), disconnect: vi.fn() };
        }
        createAnalyser() {
          return {
            fftSize: 1024,
            frequencyBinCount: 512,
            smoothingTimeConstant: 0.4,
            getFloatTimeDomainData: (buf) => buf.set(voiceTime.subarray(0, Math.min(buf.length, voiceTime.length))),
            getByteFrequencyData: (buf) => buf.set(voiceFreq.subarray(0, Math.min(buf.length, voiceFreq.length))),
            disconnect: vi.fn()
          };
        }
        async resume() {
          this.state = 'running';
          this.onstatechange?.();
        }
        async close() {
          this.state = 'closed';
          this.closed = true;
        }
      };
    };

    try {
      window.AudioContext = makeMockAudioCtx('running');
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: {
          getUserMedia: vi.fn().mockRejectedValue(Object.assign(new Error('Denied'), { name: 'NotAllowedError' }))
        }
      });
      const deniedAnalyzer = createAudioAnalyzer();
      expect(await deniedAnalyzer.start()).toBe(false);
      expect(deniedAnalyzer.getStatus()).toBe(AUDIO_STATUSES.MICROPHONE_DENIED);
      expect(formatAudioStatusLabel(deniedAnalyzer.getStatus())).toBe('MICROPHONE DENIED');

      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: {
          getUserMedia: vi.fn().mockRejectedValue(Object.assign(new Error('No mic'), { name: 'NotFoundError' }))
        }
      });
      const missingAnalyzer = createAudioAnalyzer();
      expect(await missingAnalyzer.start()).toBe(false);
      expect(missingAnalyzer.getStatus()).toBe(AUDIO_STATUSES.MICROPHONE_UNAVAILABLE);

      // Live track + suspended AudioContext -> analysisUnavailable: true until resumed, then clean stop()
      const trackStop = vi.fn();
      const mockTrack = { readyState: 'live', muted: false, enabled: true, stop: trackStop };
      window.AudioContext = class SuspendedCtx extends makeMockAudioCtx('suspended') {
        async resume() {
          // Stay suspended on first auto-resume, succeed on explicit resume
          if (this._allowResume) {
            this.state = 'running';
            this.onstatechange?.();
          }
        }
      };
      let createdCtx = null;
      const OrigSuspended = window.AudioContext;
      window.AudioContext = class TrackedCtx extends OrigSuspended {
        constructor() {
          super();
          createdCtx = this;
        }
      };
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: {
          getUserMedia: vi.fn().mockResolvedValue({
            getAudioTracks: () => [mockTrack],
            getTracks: () => [mockTrack]
          }),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn()
        }
      });

      const liveAnalyzer = createAudioAnalyzer();
      await liveAnalyzer.start();
      expect(liveAnalyzer.getStatus()).toBe(AUDIO_STATUSES.MICROPHONE_PERMISSION_REQUIRED);
      const suspendedSample = liveAnalyzer.sample(1000);
      expect(suspendedSample.analysisUnavailable).toBe(true);
      expect(suspendedSample.levelPercent).toBe(0);

      // Resume AudioContext -> AUDIO_MONITORING_ACTIVE with live non-zero RMS
      createdCtx._allowResume = true;
      expect(await liveAnalyzer.resume()).toBe(true);
      expect(liveAnalyzer.getStatus()).toBe(AUDIO_STATUSES.AUDIO_MONITORING_ACTIVE);
      const runningSample = liveAnalyzer.sample(2000);
      expect(runningSample.analysisUnavailable).toBe(false);
      expect(runningSample.rms).toBeGreaterThan(0);

      // Mute detection
      mockTrack.muted = true;
      const mutedSample = liveAnalyzer.sample(2400);
      expect(mutedSample.muted).toBe(true);
      expect(mutedSample.levelPercent).toBe(0);
      expect(liveAnalyzer.getStatus()).toBe(AUDIO_STATUSES.MICROPHONE_MUTED);

      // Clean stop releases tracks and closes AudioContext
      liveAnalyzer.stop();
      expect(trackStop).toHaveBeenCalledTimes(1);
      expect(createdCtx.closed).toBe(true);
    } finally {
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: origMediaDevices
      });
      window.AudioContext = origAudioCtx;
    }
  });

  it('13. Temporal Engine processAudioSample emits AUDIO_ANALYSIS_UNAVAILABLE (zero risk) and mouth-correlated SUSTAINED_SPEAKING_INDICATOR', () => {
    const engine = createTemporalEngine({
      detectors: { audioMonitoring: true },
      temporalConfig: { minPersistenceSec: 3, cooldownMs: 10000 }
    });

    // Unavailable audio triggers TECHNICAL_WARNING after persistence
    const u1 = engine.processAudioSample(
      { analysisUnavailable: true, status: AUDIO_STATUSES.AUDIO_ANALYSIS_UNAVAILABLE, rms: 0, levelPercent: 0 },
      null,
      1000
    );
    expect(u1.events).toHaveLength(0);
    const u2 = engine.processAudioSample(
      { analysisUnavailable: true, status: AUDIO_STATUSES.AUDIO_ANALYSIS_UNAVAILABLE, rms: 0, levelPercent: 0 },
      null,
      5000
    );
    expect(u2.events.map((e) => e.eventType)).toContain('AUDIO_ANALYSIS_UNAVAILABLE');

    const cls = classifyProctoringEvent({ eventType: 'AUDIO_ANALYSIS_UNAVAILABLE', confidence: 0.95 });
    expect(cls.category).toBe(EVENT_CATEGORIES.TECHNICAL_WARNING);
    expect(cls.incrementsSecurityViolations).toBe(false);
    const risk = computeAdvisoryRisk({ AUDIO_ANALYSIS_UNAVAILABLE: 2 }, 40);
    expect(risk.riskScore).toBe(0);
    expect(risk.monitoringComplete).toBe(false);

    // Sustained speech + active mouth movement emits SUSTAINED_SPEAKING_INDICATOR
    const speechEngine = createTemporalEngine({
      detectors: { audioMonitoring: true },
      temporalConfig: { minPersistenceSec: 3, cooldownMs: 10000 }
    });
    const speechSample = {
      analysisUnavailable: false,
      muted: false,
      status: AUDIO_STATUSES.AUDIO_MONITORING_ACTIVE,
      rms: 0.05,
      noiseFloorRms: 0.008,
      speechBandEnergy: 0.45,
      vocalBandRatio: 0.72,
      zeroCrossingRate: 0.04,
      levelPercent: 68,
      voiceActive: true,
      speechDetected: true,
      anomalyDetected: false,
      sustainedSpeechSec: 4.5
    };
    const mouthActive = { mouthSpeaking: true, mouthOpen: true, mar: 0.42 };
    expect(speechEngine.processAudioSample(speechSample, mouthActive, 1000).events).toHaveLength(0);
    const speakingOut = speechEngine.processAudioSample(speechSample, mouthActive, 5000);
    expect(speakingOut.events.map((e) => e.eventType)).toContain('SUSTAINED_SPEAKING_INDICATOR');
  });
});
