/**
 * NSAFEE Temporal Behavioral, Computer-Vision & Environmental Proctoring Engine
 *
 * Enforces:
 *  - Minimum persistence windows (eliminates single-frame false positives)
 *  - Per-event cooldowns, deduplication & repeated-occurrence tracking
 *  - Full object-category coverage (phones, tablets, laptops, books, notes, paper,
 *    headphones, calculators, other people, additional devices) with faculty-configured
 *    permitted-object filtering
 *  - Strict separation of technical/environmental/service-failure events vs behavioral/security signals
 *  - Explicit propagation of AI analysis failures so unavailable analysis is NEVER treated as clean
 */

import { classifyHeadOrientation } from './facialBiometrics.js';

const PRESET_PERMITTED_OBJECTS = {
  STRICT_CLOSED_BOOK: [],
  CLOSED_BOOK: [],
  OPEN_BOOK: ['book', 'notebook', 'notes', 'paper', 'calculator'],
  CALCULATOR_ALLOWED: ['calculator', 'paper'],
  SCRATCH_PAPER_ALLOWED: ['paper', 'notebook', 'notes', 'pen', 'pencil'],
  PROGRAMMING_LAB: ['book', 'notebook', 'notes', 'paper', 'headphones'],
  CUSTOM: []
};

const CATEGORY_ALIASES = {
  'cell phone': 'mobile_phone',
  'mobile phone': 'mobile_phone',
  cellphone: 'mobile_phone',
  smartphone: 'mobile_phone',
  phone: 'mobile_phone',
  mobile: 'mobile_phone',
  mobile_phone: 'mobile_phone',
  tablet: 'tablet',
  ipad: 'tablet',
  laptop: 'laptop',
  book: 'book',
  textbook: 'book',
  notebook: 'notebook',
  notes: 'notes',
  paper: 'paper',
  sheet: 'paper',
  headphones: 'headphones',
  earphones: 'headphones',
  earbuds: 'headphones',
  headset: 'headphones',
  calculator: 'calculator',
  remote: 'additional_device',
  tv: 'additional_device',
  monitor: 'additional_device',
  second_screen: 'additional_device',
  smartwatch: 'additional_device',
  keyboard: 'additional_device',
  person: 'other_person'
};

const MONITORED_OBJECT_CATEGORIES = new Set([
  'mobile_phone',
  'tablet',
  'laptop',
  'book',
  'notebook',
  'notes',
  'paper',
  'headphones',
  'calculator',
  'additional_device'
]);

function normalizeCategory(label) {
  const raw = String(label || '').trim().toLowerCase().replace(/\s+/g, ' ');
  return CATEGORY_ALIASES[raw] || raw.replace(/\s+/g, '_');
}

function isDetectorEnabled(detectors, primaryKey, aliasKey = null) {
  if (detectors[primaryKey] === false) return false;
  if (aliasKey && detectors[aliasKey] === false) return false;
  return true;
}

export function createTemporalEngine(proctoringConfig = {}) {
  const detectors = proctoringConfig?.detectors || {};
  const temporalCfg = proctoringConfig?.temporalConfig || {};
  const minPersistenceMs = Math.max(1500, (Number(temporalCfg.minPersistenceSec) || 5) * 1000);
  const cooldownMs = Math.max(4000, Number(temporalCfg.cooldownMs) || 12000);
  const headYawThreshold = Number(temporalCfg.headYawThreshold) || 24;
  const headPitchThreshold = Number(temporalCfg.headPitchThreshold) || 20;
  const headRollThreshold = Number(temporalCfg.headRollThreshold) || 22;
  const prolongedLookingAwayMs = Math.max(
    minPersistenceMs,
    (Number(temporalCfg.prolongedLookingAwaySec) || Math.max((Number(temporalCfg.minPersistenceSec) || 5) + 3, 8)) * 1000
  );
  const minConfidence = Number(
    proctoringConfig?.minConfidence ??
      temporalCfg?.confidenceThresholds?.medium ??
      0.55
  );

  const preset = String(proctoringConfig?.materialPreset || 'STRICT_CLOSED_BOOK').toUpperCase();
  const explicitPermitted = Array.isArray(proctoringConfig?.permittedObjects)
    ? proctoringConfig.permittedObjects.map(normalizeCategory)
    : [];
  const presetPermitted = (PRESET_PERMITTED_OBJECTS[preset] || []).map(normalizeCategory);
  const permittedSet = new Set(
    explicitPermitted.length > 0 || preset === 'CUSTOM'
      ? explicitPermitted
      : [...presetPermitted, ...explicitPermitted]
  );

  const activeSince = {};
  const lastEmittedAt = {};
  const occurrenceCounts = {};
  let lastMotionBurstAt = 0;
  let prevEffectivePersonCount = 1;
  let additionalPersonEnteredAt = null;
  let additionalPersonEpisodeEmitted = false;
  let prevHeadDirection = 'CENTER';
  let headTurnEvents = [];

  function makeEvidenceRef(eventType, nowMs) {
    return `ev:${String(eventType || 'event').toLowerCase()}:${nowMs}`;
  }

  function canEmit(key, nowMs, customCooldownMs = cooldownMs) {
    if (lastEmittedAt[key] === undefined) return true;
    return nowMs - lastEmittedAt[key] >= customCooldownMs;
  }

  function trackPersistence(key, conditionActive, nowMs, requiredMs = minPersistenceMs) {
    if (!conditionActive) {
      delete activeSince[key];
      return { ready: false, durationSec: 0 };
    }
    if (activeSince[key] === undefined) {
      activeSince[key] = nowMs;
      return { ready: false, durationSec: 0 };
    }
    const elapsedMs = nowMs - activeSince[key];
    const durationSec = Number((elapsedMs / 1000).toFixed(1));
    if (elapsedMs >= requiredMs && canEmit(key, nowMs)) {
      lastEmittedAt[key] = nowMs;
      occurrenceCounts[key] = (occurrenceCounts[key] || 0) + 1;
      return {
        ready: true,
        durationSec,
        occurrenceCount: occurrenceCounts[key]
      };
    }
    return { ready: false, durationSec };
  }

  function processSample(sample = {}, nowMs = Date.now()) {
    const events = [];
    const quality = sample.quality || { status: 'GOOD', cameraQualityScore: 1 };
    const cameraQualityScore = Number(quality.cameraQualityScore ?? 1);
    const face = sample.face || { faceCount: 1, verified: true, confidence: 0.9 };
    const headPose = sample.headPose || { available: false, yaw: 0, pitch: 0, roll: 0, confidence: 0 };
    const gaze = sample.gaze || { available: false, deviated: false, direction: 'CENTER' };
    const motion = sample.motion || { motionScore: 0, motionStatus: 'CALM', burstCountInWindow: 0 };
    const biometrics = sample.biometrics || null;
    const handActivity = sample.handActivity || null;
    const posture = sample.posture || null;
    const objects = Array.isArray(sample.objects) ? sample.objects : [];
    const audio = sample.audio || null;
    const serviceFailures = Array.isArray(sample.serviceFailures) ? sample.serviceFailures : [];

    let guidance = '';

    // 0. Explicit AI / Vision Service Failure Handling (NEVER interpret failure as clean)
    for (const failure of serviceFailures) {
      const fType = failure?.type || 'AI_ANALYSIS_UNAVAILABLE';
      if (canEmit(`failure:${fType}`, nowMs, Math.max(cooldownMs, 20000))) {
        lastEmittedAt[`failure:${fType}`] = nowMs;
        occurrenceCounts[`failure:${fType}`] = (occurrenceCounts[`failure:${fType}`] || 0) + 1;
        events.push({
          eventType: fType,
          confidence: 0.95,
          durationSeconds: 0,
          occurrenceCount: occurrenceCounts[`failure:${fType}`],
          detectionSource: failure?.source || 'vision-pipeline',
          modelName: 'pipeline_health_monitor',
          modelVersion: '3.0',
          metadata: {
            reason: failure?.reason || 'Automated vision verification unavailable.',
            cameraQualityScore
          }
        });
      }
      if (!guidance) {
        guidance =
          'Automated visual verification is temporarily degraded. Your session continues under monitoring for human review.';
      }
    }

    // 1. Technical / Environmental Camera Quality & Background Clarity (strictly separated from misconduct)
    const qualityStatus = quality.status || 'GOOD';
    const poorLightingActive =
      Boolean(quality.poorLighting) ||
      ['EXCESSIVE_DARKNESS', 'LOW_LIGHT', 'EXCESSIVE_BRIGHTNESS'].includes(qualityStatus);
    const backgroundVisibilityLowActive =
      !quality.cameraObstructed &&
      !poorLightingActive &&
      (Boolean(quality.backgroundVisibilityLow) || qualityStatus === 'BACKGROUND_LOW_VISIBILITY');
    const imageQualityLowActive =
      !quality.cameraObstructed &&
      !poorLightingActive &&
      !backgroundVisibilityLowActive &&
      (Boolean(quality.imageQualityLow || quality.poorQuality) || qualityStatus === 'POOR_QUALITY');

    const qualityChecks = [
      {
        key: 'quality:obstructed',
        active: qualityStatus === 'OBSTRUCTED' || Boolean(quality.cameraObstructed),
        eventType: 'CAMERA_OBSTRUCTED',
        guidance: 'Camera appears obstructed or covered. Please uncover the lens.'
      },
      {
        key: 'quality:frozen',
        active: qualityStatus === 'FROZEN' || Boolean(quality.frozenFrame),
        eventType: 'FROZEN_FRAME',
        guidance: 'Camera feed appears frozen. Please check your webcam connection.'
      },
      {
        key: 'quality:lighting',
        active: poorLightingActive,
        eventType: 'POOR_LIGHTING',
        guidance:
          qualityStatus === 'EXCESSIVE_BRIGHTNESS' || quality.glareDetected
            ? 'Strong glare detected behind or on camera. Reduce direct light.'
            : 'Lighting conditions are insufficient for reliable monitoring. Please improve front lighting.'
      },
      {
        key: 'quality:background',
        active: backgroundVisibilityLowActive,
        eventType: 'BACKGROUND_VISIBILITY_LOW',
        guidance:
          'Surrounding camera scene appears blurred or unclear. Ensure your face and camera view are clear.'
      },
      {
        key: 'quality:image',
        active: imageQualityLowActive,
        eventType: 'IMAGE_QUALITY_LOW',
        guidance: 'Camera image clarity is low or blurry. Clean the lens or adjust focus.'
      }
    ];

    for (const check of qualityChecks) {
      const res = trackPersistence(check.key, check.active, nowMs, Math.min(minPersistenceMs, 4000));
      if (check.active && !guidance) guidance = check.guidance;
      if (res.ready) {
        events.push({
          eventType: check.eventType,
          confidence: 0.85,
          durationSeconds: res.durationSec,
          occurrenceCount: res.occurrenceCount,
          detectionSource: 'camera-quality-analyzer',
          modelName: 'luma_contrast_sharpness_v3',
          modelVersion: '3.0',
          evidenceRef: makeEvidenceRef(check.eventType, nowMs),
          metadata: {
            qualityStatus,
            backgroundVisibilityStatus: quality.backgroundVisibilityStatus || 'CLEAR',
            avgLuma: quality.avgLuma,
            contrast: quality.contrast,
            sharpness: quality.sharpness,
            glareRatio: quality.glareRatio,
            backgroundSharpness: quality.backgroundSharpness,
            backgroundContrast: quality.backgroundContrast,
            cameraQualityScore
          }
        });
      }
    }

    if (motion.suddenMotion) {
      lastMotionBurstAt = nowMs;
    }

    const qualityReliable = !['OBSTRUCTED', 'EXCESSIVE_DARKNESS', 'OFFLINE'].includes(qualityStatus);
    const faceVerified = face.verified !== false && !face.presenceUnverified;

    // 2. Face Presence, Framing, Position & Multiple Persons
    const personObjectsCount = objects.filter(
      (o) => normalizeCategory(o.category || o.label) === 'other_person' && Number(o.confidence || 0) >= minConfidence
    ).length;

    const faceCount = faceVerified ? Number(face.faceCount ?? 0) : null;
    const effectivePersonCount = Math.max(faceCount ?? 0, personObjectsCount);

    const faceAbsent =
      qualityReliable &&
      faceVerified &&
      isDetectorEnabled(detectors, 'faceDetection') &&
      faceCount === 0;
    const faceAbsentRes = trackPersistence('face:absent', faceAbsent, nowMs);
    if (faceAbsent && !guidance) {
      guidance = 'Face not detected in frame. Please center yourself in front of the camera.';
    }
    if (faceAbsentRes.ready) {
      const recentlyMovedAway = lastMotionBurstAt > 0 && nowMs - lastMotionBurstAt <= 8000;
      events.push({
        eventType: recentlyMovedAway ? 'STUDENT_LEFT_FRAME' : 'FACE_ABSENT',
        confidence: 0.85,
        durationSeconds: faceAbsentRes.durationSec,
        occurrenceCount: faceAbsentRes.occurrenceCount,
        detectionSource: face.source || 'vision-pipeline',
        modelName: face.modelName || 'face_presence_detector',
        modelVersion: face.modelVersion || '3.0',
        metadata: { faceCount: 0, exitMotionCorrelated: recentlyMovedAway, cameraQualityScore }
      });
    }

    const faceOutOfFrame = qualityReliable && faceVerified && faceCount === 1 && Boolean(face.outOfFrame);
    const outRes = trackPersistence('face:outOfFrame', faceOutOfFrame, nowMs);
    if (outRes.ready) {
      events.push({
        eventType: 'FACE_OUT_OF_FRAME',
        confidence: Number(face.confidence || 0.8),
        durationSeconds: outRes.durationSec,
        occurrenceCount: outRes.occurrenceCount,
        detectionSource: face.source || 'vision-pipeline',
        modelName: face.modelName || 'face_presence_detector',
        modelVersion: face.modelVersion || '3.0',
        metadata: { outOfFrame: true, cameraQualityScore }
      });
    }

    const facePartial = qualityReliable && faceVerified && faceCount === 1 && Boolean(face.partial);
    const partialRes = trackPersistence('face:partial', facePartial, nowMs);
    if (partialRes.ready) {
      events.push({
        eventType: 'FACE_PARTIALLY_VISIBLE',
        confidence: Number(face.confidence || 0.8),
        durationSeconds: partialRes.durationSec,
        occurrenceCount: partialRes.occurrenceCount,
        detectionSource: face.source || 'vision-pipeline',
        modelName: face.modelName || 'face_geometry_analyzer',
        modelVersion: '3.0',
        metadata: { partial: true, cameraQualityScore }
      });
    }

    const faceTooClose = qualityReliable && faceVerified && faceCount === 1 && Boolean(face.tooClose);
    const closeRes = trackPersistence('face:tooClose', faceTooClose, nowMs);
    if (closeRes.ready) {
      events.push({
        eventType: 'FACE_TOO_CLOSE',
        confidence: 0.8,
        durationSeconds: closeRes.durationSec,
        occurrenceCount: closeRes.occurrenceCount,
        detectionSource: 'face-geometry-analyzer',
        modelName: 'face_geometry_analyzer',
        modelVersion: '3.0',
        metadata: { cameraQualityScore }
      });
    }

    const faceTooFar = qualityReliable && faceVerified && faceCount === 1 && Boolean(face.tooFar);
    const farRes = trackPersistence('face:tooFar', faceTooFar, nowMs);
    if (farRes.ready) {
      events.push({
        eventType: 'FACE_TOO_FAR',
        confidence: 0.8,
        durationSeconds: farRes.durationSec,
        occurrenceCount: farRes.occurrenceCount,
        detectionSource: 'face-geometry-analyzer',
        modelName: 'face_geometry_analyzer',
        modelVersion: '3.0',
        metadata: { cameraQualityScore }
      });
    }

    const multiPersonEnabled = isDetectorEnabled(detectors, 'multiplePerson', 'multipleFaceDetection');
    const multiFace = qualityReliable && multiPersonEnabled && effectivePersonCount > 1;
    const multiPersistenceMs = Math.min(minPersistenceMs, 4000);
    const multiRes = trackPersistence('face:multiple', multiFace, nowMs, multiPersistenceMs);

    if (multiFace) {
      if (prevEffectivePersonCount <= 1 || additionalPersonEnteredAt === null) {
        additionalPersonEnteredAt = nowMs;
        additionalPersonEpisodeEmitted = false;
      }
      const entryElapsedMs = nowMs - additionalPersonEnteredAt;
      if (multiRes.ready) {
        additionalPersonEpisodeEmitted = true;
        events.push({
          eventType: 'MULTIPLE_FACES_DETECTED',
          confidence: Math.max(0.84, Number(face.confidence || 0.86)),
          durationSeconds: multiRes.durationSec,
          occurrenceCount: multiRes.occurrenceCount,
          detectionSource: face.source || 'vision-pipeline',
          modelName: face.modelName || 'multi_face_detector',
          modelVersion: face.modelVersion || '3.0',
          evidenceRef: makeEvidenceRef('MULTIPLE_FACES_DETECTED', nowMs),
          metadata: {
            faceCount: effectivePersonCount,
            primaryFaceIndex: face.primaryFaceIndex ?? 0,
            additionalFacesCount: Math.max(1, effectivePersonCount - 1),
            personObjectsCount,
            cameraQualityScore
          }
        });
      } else if (
        !additionalPersonEpisodeEmitted &&
        entryElapsedMs >= 1200 &&
        entryElapsedMs < multiPersistenceMs &&
        canEmit('face:additional_entered', nowMs)
      ) {
        lastEmittedAt['face:additional_entered'] = nowMs;
        occurrenceCounts['face:additional_entered'] = (occurrenceCounts['face:additional_entered'] || 0) + 1;
        additionalPersonEpisodeEmitted = true;
        events.push({
          eventType: 'ADDITIONAL_PERSON_ENTERED_FRAME',
          confidence: Math.max(0.76, Number(face.confidence || 0.82)),
          durationSeconds: Number((entryElapsedMs / 1000).toFixed(1)),
          occurrenceCount: occurrenceCounts['face:additional_entered'],
          detectionSource: face.source || 'vision-pipeline',
          modelName: face.modelName || 'multi_face_detector',
          modelVersion: face.modelVersion || '3.0',
          evidenceRef: makeEvidenceRef('ADDITIONAL_PERSON_ENTERED_FRAME', nowMs),
          metadata: {
            faceCount: effectivePersonCount,
            additionalFacesCount: Math.max(1, effectivePersonCount - 1),
            personObjectsCount,
            trackingTransition: 'ENTERED_FRAME',
            cameraQualityScore
          }
        });
      }
    } else {
      // Another person entered and exited before hitting sustained multiple-faces threshold
      if (
        qualityReliable &&
        multiPersonEnabled &&
        prevEffectivePersonCount > 1 &&
        additionalPersonEnteredAt !== null &&
        !additionalPersonEpisodeEmitted &&
        nowMs - additionalPersonEnteredAt >= 500 &&
        canEmit('face:additional_entered', nowMs)
      ) {
        lastEmittedAt['face:additional_entered'] = nowMs;
        occurrenceCounts['face:additional_entered'] = (occurrenceCounts['face:additional_entered'] || 0) + 1;
        events.push({
          eventType: 'ADDITIONAL_PERSON_ENTERED_FRAME',
          confidence: 0.78,
          durationSeconds: Number(((nowMs - additionalPersonEnteredAt) / 1000).toFixed(1)),
          occurrenceCount: occurrenceCounts['face:additional_entered'],
          detectionSource: face.source || 'vision-pipeline',
          modelName: face.modelName || 'multi_face_detector',
          modelVersion: face.modelVersion || '3.0',
          evidenceRef: makeEvidenceRef('ADDITIONAL_PERSON_ENTERED_FRAME', nowMs),
          metadata: {
            previousFaceCount: prevEffectivePersonCount,
            currentFaceCount: effectivePersonCount,
            trackingTransition: 'ENTERED_AND_LEFT_FRAME',
            cameraQualityScore
          }
        });
      }
      additionalPersonEnteredAt = null;
      additionalPersonEpisodeEmitted = false;
    }
    prevEffectivePersonCount = effectivePersonCount;

    // 3. Head Rotation (Left/Right/Up/Down), Repeated Head Movements & Prolonged Looking Away
    const headOrient = headPose.available
      ? classifyHeadOrientation(headPose, {
          yawThreshold: headYawThreshold,
          pitchThreshold: headPitchThreshold,
          rollThreshold: headRollThreshold
        })
      : {
          yawDirection: 'CENTER',
          pitchDirection: 'CENTER',
          rollDirection: 'LEVEL',
          direction: 'CENTER',
          rotated: false
        };

    const headRotationEnabled = isDetectorEnabled(detectors, 'headPose', 'headPoseEstimation');
    const headDeviated =
      qualityReliable &&
      faceVerified &&
      faceCount === 1 &&
      headRotationEnabled &&
      Boolean(headPose.available) &&
      headOrient.rotated;

    // Track distinct head-turn transitions in a 25s rolling window (ordinary brief single glances do not trigger)
    headTurnEvents = headTurnEvents.filter((entry) => nowMs - entry.at <= 25000);
    if (headDeviated && prevHeadDirection === 'CENTER') {
      headTurnEvents.push({ direction: headOrient.direction, at: nowMs });
    }
    prevHeadDirection = headDeviated ? headOrient.direction : 'CENTER';

    const headRes = trackPersistence('head:rotation', headDeviated, nowMs);
    if (headRes.ready) {
      events.push({
        eventType: 'HEAD_ROTATION',
        confidence: Number(headPose.confidence || 0.84),
        durationSeconds: headRes.durationSec,
        occurrenceCount: headRes.occurrenceCount,
        detectionSource: headPose.source || 'mediapipe-face-landmarker',
        modelName: headPose.modelName || 'face_landmarker_3d_pose',
        modelVersion: headPose.modelVersion || '3.0',
        evidenceRef: makeEvidenceRef('HEAD_ROTATION', nowMs),
        metadata: {
          direction: headOrient.direction,
          yawDirection: headOrient.yawDirection,
          pitchDirection: headOrient.pitchDirection,
          rollDirection: headOrient.rollDirection,
          yaw: headPose.yaw,
          pitch: headPose.pitch,
          roll: headPose.roll,
          repeatedMovements: false,
          cameraQualityScore
        }
      });
    } else if (
      headDeviated &&
      headTurnEvents.length >= 3 &&
      canEmit('head:rotation', nowMs)
    ) {
      lastEmittedAt['head:rotation'] = nowMs;
      occurrenceCounts['head:rotation'] = (occurrenceCounts['head:rotation'] || 0) + 1;
      events.push({
        eventType: 'HEAD_ROTATION',
        confidence: Number(headPose.confidence || 0.8),
        durationSeconds: headRes.durationSec,
        occurrenceCount: occurrenceCounts['head:rotation'],
        detectionSource: headPose.source || 'mediapipe-face-landmarker',
        modelName: headPose.modelName || 'face_landmarker_3d_pose',
        modelVersion: headPose.modelVersion || '3.0',
        evidenceRef: makeEvidenceRef('HEAD_ROTATION', nowMs),
        metadata: {
          direction: headOrient.direction,
          yawDirection: headOrient.yawDirection,
          pitchDirection: headOrient.pitchDirection,
          yaw: headPose.yaw,
          pitch: headPose.pitch,
          roll: headPose.roll,
          repeatedMovements: true,
          turnCountInWindow: headTurnEvents.length,
          recentDirections: headTurnEvents.map((e) => e.direction),
          cameraQualityScore
        }
      });
    }

    // 4. Eye Gaze Deviation & Prolonged Looking Away
    const gazeDeviated =
      qualityReliable &&
      faceVerified &&
      faceCount === 1 &&
      isDetectorEnabled(detectors, 'eyeGaze', 'eyeGazeEstimation') &&
      Boolean(gaze.available && gaze.deviated);

    const lookingAwayActive =
      qualityReliable &&
      faceVerified &&
      faceCount === 1 &&
      (gazeDeviated ||
        (headDeviated &&
          ['LEFT', 'RIGHT', 'UP', 'DOWN'].includes(headOrient.direction)));
    const combinedLookingAway = headDeviated && gazeDeviated;
    const lookingAwayRes = trackPersistence(
      'attention:prolonged_away',
      lookingAwayActive,
      nowMs,
      combinedLookingAway ? minPersistenceMs : prolongedLookingAwayMs
    );

    if (lookingAwayRes.ready) {
      events.push({
        eventType: 'PROLONGED_LOOKING_AWAY',
        confidence: Number(Math.max(0.8, headPose.confidence || 0.8).toFixed(2)),
        durationSeconds: lookingAwayRes.durationSec,
        occurrenceCount: lookingAwayRes.occurrenceCount,
        detectionSource: gazeDeviated
          ? gaze.source || 'iris-and-blendshapes'
          : headPose.source || 'mediapipe-face-landmarker',
        modelName: 'head_gaze_attention_fusion',
        modelVersion: '3.0',
        evidenceRef: makeEvidenceRef('PROLONGED_LOOKING_AWAY', nowMs),
        metadata: {
          direction: headOrient.rotated ? headOrient.direction : gaze.direction || 'AWAY',
          gazeDirection: gaze.direction || 'CENTER',
          yaw: headPose.yaw,
          pitch: headPose.pitch,
          roll: headPose.roll,
          corroboratedHeadAndGaze: combinedLookingAway,
          cameraQualityScore
        }
      });
    }

    const gazeRes = trackPersistence('gaze:deviation', gazeDeviated, nowMs);
    if (gazeRes.ready) {
      events.push({
        eventType: 'GAZE_DEVIATION',
        confidence: 0.78,
        durationSeconds: gazeRes.durationSec,
        occurrenceCount: gazeRes.occurrenceCount,
        detectionSource: gaze.source || 'iris-and-blendshapes',
        modelName: gaze.modelName || 'face_landmarker_iris_gaze',
        modelVersion: gaze.modelVersion || '3.0',
        evidenceRef: makeEvidenceRef('GAZE_DEVIATION', nowMs),
        metadata: {
          direction: gaze.direction,
          gazeH: gaze.gazeH,
          gazeV: gaze.gazeV,
          cameraQualityScore
        }
      });
    }

    // 5. Biometrics: Mouth Speaking & Prolonged Eye Closure
    const speakingActive =
      qualityReliable &&
      faceVerified &&
      faceCount === 1 &&
      isDetectorEnabled(detectors, 'mouthTracking') &&
      Boolean(
        biometrics &&
          (biometrics.mouthStatus === 'SPEAKING' ||
            (biometrics.mouthOpen && Number(biometrics.mouthOpenDurationSec || 0) >= 3))
      );
    const speakingRes = trackPersistence('bio:speaking', speakingActive, nowMs, 3500);
    if (speakingRes.ready) {
      events.push({
        eventType: 'SUSTAINED_SPEAKING_INDICATOR',
        confidence: 0.76,
        durationSeconds: speakingRes.durationSec,
        occurrenceCount: speakingRes.occurrenceCount,
        detectionSource: 'facial-biometrics',
        modelName: 'mar_lip_tracker_v2',
        modelVersion: '2.0',
        metadata: {
          mar: biometrics.mar,
          mouthMovementsInWindow: biometrics.mouthMovementsInWindow,
          cameraQualityScore
        }
      });
    }

    const eyeClosureActive =
      qualityReliable &&
      faceVerified &&
      faceCount === 1 &&
      isDetectorEnabled(detectors, 'blinkDetection') &&
      Boolean(biometrics && biometrics.eyesClosed);
    const eyeClosureRes = trackPersistence('bio:eyesClosed', eyeClosureActive, nowMs, 3500);
    if (eyeClosureRes.ready) {
      events.push({
        eventType: 'PROLONGED_EYE_CLOSURE',
        confidence: 0.78,
        durationSeconds: eyeClosureRes.durationSec,
        occurrenceCount: eyeClosureRes.occurrenceCount,
        detectionSource: 'facial-biometrics',
        modelName: 'ear_blink_tracker_v2',
        modelVersion: '2.0',
        metadata: {
          ear: biometrics.ear,
          prolongedEyeClosureSec: biometrics.prolongedEyeClosureSec,
          cameraQualityScore
        }
      });
    }

    // 6. Motion Monitoring (Sustained & Repeated Bursts)
    const motionEnabled = isDetectorEnabled(detectors, 'motionAnalysis', 'motionDetection');
    const sustainedMotion = qualityReliable && motionEnabled && Boolean(motion.sustainedMotion);
    const motionRes = trackPersistence('motion:sustained', sustainedMotion, nowMs, 4000);
    if (motionRes.ready) {
      events.push({
        eventType: 'SUSTAINED_MOTION',
        confidence: 0.74,
        durationSeconds: motionRes.durationSec,
        occurrenceCount: motionRes.occurrenceCount,
        detectionSource: 'motion-analyzer',
        modelName: 'frame_diff_motion_v2',
        modelVersion: '2.0',
        metadata: {
          motionScore: motion.motionScore,
          burstCountInWindow: motion.burstCountInWindow,
          cameraQualityScore
        }
      });
    }

    const repeatedMotion =
      qualityReliable &&
      motionEnabled &&
      !sustainedMotion &&
      Number(motion.burstCountInWindow || 0) >= 3;
    if (repeatedMotion && canEmit('motion:repeated', nowMs)) {
      lastEmittedAt['motion:repeated'] = nowMs;
      occurrenceCounts['motion:repeated'] = (occurrenceCounts['motion:repeated'] || 0) + 1;
      events.push({
        eventType: 'REPEATED_MOTION',
        confidence: 0.72,
        durationSeconds: 0,
        occurrenceCount: occurrenceCounts['motion:repeated'],
        detectionSource: 'motion-analyzer',
        modelName: 'frame_diff_motion_v2',
        modelVersion: '2.0',
        metadata: {
          motionScore: motion.motionScore,
          burstCountInWindow: motion.burstCountInWindow,
          cameraQualityScore
        }
      });
    }

    // 7. Hand Landmarks & Upper-Body Posture (contextual indicators only)
    const poseHandEnabled = isDetectorEnabled(detectors, 'poseAndHand');
    const handActive =
      qualityReliable && poseHandEnabled && Boolean(handActivity?.available && handActivity.elevatedActivity);
    const handRes = trackPersistence('pose:hand', handActive, nowMs);
    if (handRes.ready) {
      events.push({
        eventType: 'HAND_ACTIVITY_INDICATOR',
        confidence: Number(handActivity.confidence || 0.74),
        durationSeconds: handRes.durationSec,
        occurrenceCount: handRes.occurrenceCount,
        detectionSource: 'hand-landmarker',
        modelName: 'hand_landmarker_21',
        modelVersion: '3.0',
        metadata: {
          handsDetected: handActivity.handsDetected,
          zone: handActivity.zone,
          cameraQualityScore
        }
      });
    }

    const postureActive =
      qualityReliable && poseHandEnabled && Boolean(posture?.available && posture.postureShifted);
    const postureRes = trackPersistence('pose:body', postureActive, nowMs);
    if (postureRes.ready) {
      events.push({
        eventType: 'POSTURE_SHIFT',
        confidence: Number(posture.confidence || 0.74),
        durationSeconds: postureRes.durationSec,
        occurrenceCount: postureRes.occurrenceCount,
        detectionSource: 'pose-landmarker',
        modelName: 'pose_landmarker_33',
        modelVersion: '3.0',
        metadata: {
          shoulderTiltDeg: posture.shoulderTiltDeg,
          lateralDelta: posture.lateralDelta,
          verticalDelta: posture.verticalDelta,
          cameraQualityScore
        }
      });
    }

    // 8. Policy-Filtered Object Detection (all required categories + permitted objects)
    let objectDetectedLabel = 'NONE';
    let unpermittedPhone = null;
    let unpermittedOther = null;

    if (qualityReliable && isDetectorEnabled(detectors, 'objectDetection') && objects.length > 0) {
      for (const obj of objects) {
        const rawLabel = String(obj.category || obj.label || '').trim().toLowerCase();
        const cat = normalizeCategory(rawLabel);
        const conf = Number(obj.confidence || 0);
        if (!cat || cat === 'other_person' || conf < minConfidence) continue;
        if (permittedSet.has(cat)) {
          if (objectDetectedLabel === 'NONE') {
            objectDetectedLabel = `PERMITTED:${rawLabel || cat}`;
          }
          continue;
        }
        if (cat === 'mobile_phone') {
          if (!unpermittedPhone || conf > unpermittedPhone.confidence) {
            unpermittedPhone = { category: cat, rawLabel, confidence: conf };
          }
          objectDetectedLabel = (rawLabel || cat).toUpperCase();
        } else if (MONITORED_OBJECT_CATEGORIES.has(cat)) {
          if (!unpermittedOther || conf > unpermittedOther.confidence) {
            unpermittedOther = { category: cat, rawLabel, confidence: conf };
          }
          if (objectDetectedLabel === 'NONE') {
            objectDetectedLabel = (rawLabel || cat).toUpperCase();
          }
        }
      }
    }

    const phoneRes = trackPersistence('obj:phone', Boolean(unpermittedPhone), nowMs);
    if (phoneRes.ready && unpermittedPhone) {
      events.push({
        eventType: 'MOBILE_PHONE_DETECTED',
        confidence: Number(unpermittedPhone.confidence.toFixed(2)),
        durationSeconds: phoneRes.durationSec,
        occurrenceCount: phoneRes.occurrenceCount,
        detectionSource: 'object-detector',
        modelName: 'efficientdet_coco_object',
        modelVersion: '3.0',
        metadata: {
          category: unpermittedPhone.rawLabel,
          objectCategory: unpermittedPhone.category,
          cameraQualityScore
        }
      });
    }

    const otherObjRes = trackPersistence('obj:other', Boolean(unpermittedOther), nowMs);
    if (otherObjRes.ready && unpermittedOther) {
      events.push({
        eventType: 'OBJECT_DETECTED',
        confidence: Number(unpermittedOther.confidence.toFixed(2)),
        durationSeconds: otherObjRes.durationSec,
        occurrenceCount: otherObjRes.occurrenceCount,
        detectionSource: 'object-detector',
        modelName: 'efficientdet_coco_object',
        modelVersion: '3.0',
        metadata: {
          category: unpermittedOther.rawLabel,
          objectCategory: unpermittedOther.category,
          cameraQualityScore
        }
      });
    }

    // 9. Opt-In Local Audio Monitoring (metadata only; never records/uploads audio)
    const audioResult = evaluateAudioSignal(audio, biometrics, nowMs, {
      emitCombinedSpeakingEvent: !isDetectorEnabled(detectors, 'mouthTracking')
    });
    events.push(...audioResult.events);
    if (audioResult.guidance && !guidance) {
      guidance = audioResult.guidance;
    }

    const liveIndicators = {
      facePresence: !faceVerified
        ? 'UNVERIFIED'
        : faceCount === 0
          ? 'ABSENT'
          : face.outOfFrame
            ? 'OUT_OF_FRAME'
            : face.partial
              ? 'PARTIAL'
              : 'PRESENT',
      faceCount: faceVerified ? faceCount : 0,
      additionalFacesCount: Math.max(0, effectivePersonCount - 1),
      multiplePersonActive: effectivePersonCount > 1,
      headPoseStatus: !faceVerified ? 'UNAVAILABLE' : headDeviated ? 'DEVIATED' : 'CENTERED',
      headDirection: !faceVerified ? 'UNAVAILABLE' : headOrient.direction || 'CENTER',
      headYaw: Number(headPose.yaw || 0),
      headPitch: Number(headPose.pitch || 0),
      headRoll: Number(headPose.roll || 0),
      attentionStatus: !faceVerified ? 'UNAVAILABLE' : gazeDeviated ? 'DEVIATED' : 'ALIGNED',
      gazeDirection: gaze.direction || 'CENTER',
      mouthStatus: biometrics?.mouthStatus || 'CLOSED',
      mar: Number(biometrics?.mar || 0),
      ear: Number(biometrics?.ear || 0.3),
      blinkRate: Number(biometrics?.blinksPerMinute || 0),
      motionStatus: motion.motionStatus || 'CALM',
      motionScore: Number(motion.motionScore || 0),
      objectDetectedLabel,
      cameraQualityStatus: qualityStatus,
      backgroundVisibilityStatus: quality.backgroundVisibilityStatus || 'CLEAR',
      cameraQualityScore,
      audioStatus: audioResult.audioStatus,
      microphoneStatus: audioResult.microphoneStatus,
      audioLevel: Number(audio?.levelPercent || 0),
      visionEngine: sample.visionEngine || 'BROWSER_LANDMARKER_PIPELINE',
      activeModels: Array.isArray(sample.activeModels) ? sample.activeModels : [],
      avgInferenceMs: Number(sample.inferenceMs || 0)
    };

    return {
      events,
      liveIndicators,
      guidance
    };
  }

  function evaluateAudioSignal(
    audio,
    biometrics = null,
    nowMs = Date.now(),
    { emitCombinedSpeakingEvent = true } = {}
  ) {
    const audioEvents = [];
    let audioGuidance = '';
    if (!detectors.audioMonitoring) {
      return {
        events: audioEvents,
        audioStatus: 'DISABLED',
        microphoneStatus: 'DISABLED',
        guidance: ''
      };
    }

    if (!audio) {
      return {
        events: audioEvents,
        audioStatus: 'MICROPHONE_PERMISSION_REQUIRED',
        microphoneStatus: 'MICROPHONE_PERMISSION_REQUIRED',
        guidance: ''
      };
    }

    const explicitMicStatus = audio.status || 'AUDIO_MONITORING_ACTIVE';

    if (
      audio.analysisUnavailable ||
      explicitMicStatus === 'AUDIO_ANALYSIS_UNAVAILABLE' ||
      explicitMicStatus === 'MICROPHONE_DENIED' ||
      explicitMicStatus === 'MICROPHONE_UNAVAILABLE'
    ) {
      const unavailRes = trackPersistence('audio:unavailable', true, nowMs, 2000);
      if (unavailRes.ready) {
        audioEvents.push({
          eventType: 'AUDIO_ANALYSIS_UNAVAILABLE',
          confidence: 0.95,
          durationSeconds: unavailRes.durationSec,
          occurrenceCount: unavailRes.occurrenceCount,
          detectionSource: 'web-audio-local',
          modelName: 'audio_pipeline_health',
          modelVersion: '3.0',
          metadata: {
            microphoneStatus: explicitMicStatus,
            audioContextState: audio.audioContextState || 'unknown',
            trackState: audio.trackState || 'unknown',
            reason: audio.reason || 'Local audio analysis is unavailable.'
          }
        });
      }
      audioGuidance =
        'Microphone audio monitoring is currently unavailable. Check microphone permissions or click Retry Mic.';
      return {
        events: audioEvents,
        audioStatus: explicitMicStatus,
        microphoneStatus: explicitMicStatus,
        guidance: audioGuidance
      };
    }

    // Clear unavailability persistence timer once healthy
    trackPersistence('audio:unavailable', false, nowMs, 2000);

    if (audio.muted || explicitMicStatus === 'MICROPHONE_MUTED') {
      trackPersistence('audio:speech', false, nowMs, 3500);
      trackPersistence('audio:anomaly', false, nowMs, 2000);
      return {
        events: audioEvents,
        audioStatus: 'MICROPHONE_MUTED',
        microphoneStatus: 'MICROPHONE_MUTED',
        guidance: 'Your microphone appears muted. Unmute your microphone for audio monitoring.'
      };
    }

    let audioStatus = 'ACTIVE_QUIET';
    if (audio.anomalyDetected) audioStatus = 'ANOMALY';
    else if (audio.voiceActive || audio.speechDetected) audioStatus = 'VOICE_DETECTED';

    const speechActive = Boolean(audio.voiceActive || audio.speechDetected);
    const mouthActive = Boolean(
      biometrics &&
        (biometrics.mouthStatus === 'SPEAKING' ||
          biometrics.mouthStatus === 'OPEN' ||
          biometrics.mouthOpen)
    );
    const speechRes = trackPersistence('audio:speech', speechActive, nowMs, 3500);
    if (speechRes.ready) {
      const audioEventType =
        emitCombinedSpeakingEvent && mouthActive
          ? 'SUSTAINED_SPEAKING_INDICATOR'
          : 'SUSTAINED_SPEECH_INDICATOR';
      audioEvents.push({
        eventType: audioEventType,
        confidence: mouthActive ? 0.8 : 0.74,
        durationSeconds: speechRes.durationSec,
        occurrenceCount: speechRes.occurrenceCount,
        detectionSource: 'web-audio-local',
        modelName: 'speech_band_vad_v3',
        modelVersion: '3.0',
        evidenceRef: makeEvidenceRef(audioEventType, nowMs),
        metadata: {
          levelPercent: audio.levelPercent,
          rms: audio.rms,
          noiseFloorRms: audio.noiseFloorRms,
          speechBandEnergy: audio.speechBandEnergy,
          vocalBandRatio: audio.vocalBandRatio,
          zeroCrossingRate: audio.zeroCrossingRate,
          mouthCorrelated: mouthActive,
          mar: biometrics?.mar ?? null
        }
      });
    }

    const anomalyRes = trackPersistence('audio:anomaly', Boolean(audio.anomalyDetected), nowMs, 2000);
    if (anomalyRes.ready) {
      audioEvents.push({
        eventType: 'AUDIO_ANOMALY',
        confidence: 0.75,
        durationSeconds: anomalyRes.durationSec,
        occurrenceCount: anomalyRes.occurrenceCount,
        detectionSource: 'web-audio-local',
        modelName: 'speech_band_vad_v3',
        modelVersion: '3.0',
        evidenceRef: makeEvidenceRef('AUDIO_ANOMALY', nowMs),
        metadata: {
          levelPercent: audio.levelPercent,
          rms: audio.rms,
          noiseFloorRms: audio.noiseFloorRms,
          speechBandEnergy: audio.speechBandEnergy,
          vocalBandRatio: audio.vocalBandRatio,
          zeroCrossingRate: audio.zeroCrossingRate
        }
      });
    }

    return {
      events: audioEvents,
      audioStatus,
      microphoneStatus: 'AUDIO_MONITORING_ACTIVE',
      guidance: audioGuidance
    };
  }

  function processAudioSample(audio, biometrics = null, nowMs = Date.now()) {
    return evaluateAudioSignal(audio, biometrics, nowMs);
  }

  return { processSample, processAudioSample };
}
