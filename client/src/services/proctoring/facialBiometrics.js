/**
 * Pure Geometric & Blendshape Facial Biometrics Engine (Dlib-68 Compatible).
 *
 * Computes deterministic, unit-testable indicators from MediaPipe 478-point 3D
 * FaceLandmarker coordinates + ARKit blendshapes (mapped to Dlib-68 contours):
 *  - Eye Aspect Ratio (EAR) & Blink Detection (Soukupová & Čech, 2016)
 *  - Mouth Aspect Ratio (MAR) & Mouth Open / Speaking Movement Tracking
 *  - Iris + Eye-Corner Gaze Estimation fused with ARKit eyeLook* blendshapes
 *  - 3D Head Pose Estimation (yaw, pitch, roll) from 4x4 matrix or 6-point geometry
 */

// MediaPipe 478 landmark indices mapped to standard Dlib-68 eye & lip contours
const LEFT_EYE_IDX = [33, 160, 158, 133, 153, 144]; // [p1, p2, p3, p4, p5, p6]
const RIGHT_EYE_IDX = [362, 385, 387, 263, 373, 380];

// Iris centers (available on MediaPipe FaceLandmarker 478-landmark topology)
const LEFT_IRIS_IDX = 468;
const RIGHT_IRIS_IDX = 473;

// Inner lip contour landmarks for MAR
const MOUTH_LEFT_CORNER = 78;
const MOUTH_RIGHT_CORNER = 308;
const MOUTH_TOP_INNER = 13;
const MOUTH_BOTTOM_INNER = 14;
const MOUTH_TOP_LEFT = 82;
const MOUTH_BOTTOM_LEFT = 87;
const MOUTH_TOP_RIGHT = 312;
const MOUTH_BOTTOM_RIGHT = 317;

function dist2D(a, b) {
  if (!a || !b) return 0;
  const dx = (Number(a.x) || 0) - (Number(b.x) || 0);
  const dy = (Number(a.y) || 0) - (Number(b.y) || 0);
  return Math.hypot(dx, dy);
}

function blendshapeMap(blendshapes = []) {
  const map = {};
  if (!Array.isArray(blendshapes)) return map;
  for (const cat of blendshapes) {
    if (cat && cat.categoryName) {
      map[cat.categoryName] = Number(cat.score) || 0;
    }
  }
  return map;
}

function eyeAspectRatio6(landmarks, idx) {
  const p1 = landmarks[idx[0]];
  const p2 = landmarks[idx[1]];
  const p3 = landmarks[idx[2]];
  const p4 = landmarks[idx[3]];
  const p5 = landmarks[idx[4]];
  const p6 = landmarks[idx[5]];
  if (!p1 || !p2 || !p3 || !p4 || !p5 || !p6) return null;
  const horiz = dist2D(p1, p4);
  if (horiz < 1e-5) return null;
  const vert = dist2D(p2, p6) + dist2D(p3, p5);
  return vert / (2.0 * horiz);
}

/**
 * Compute Eye Aspect Ratio (EAR) and eye-closure state.
 */
export function computeEAR(landmarks = [], blendshapes = []) {
  const bs = blendshapeMap(blendshapes);
  const hasLandmarks = Array.isArray(landmarks) && landmarks.length > 387;

  const leftEar = hasLandmarks ? eyeAspectRatio6(landmarks, LEFT_EYE_IDX) : null;
  const rightEar = hasLandmarks ? eyeAspectRatio6(landmarks, RIGHT_EYE_IDX) : null;
  const bsBlinkLeft = bs.eyeBlinkLeft || 0;
  const bsBlinkRight = bs.eyeBlinkRight || 0;
  const bsBlinkMax = Math.max(bsBlinkLeft, bsBlinkRight);

  if (leftEar == null && rightEar == null && blendshapes.length === 0) {
    return { available: false, ear: 0, leftEar: 0, rightEar: 0, eyesClosed: false };
  }

  let ear = 0.28;
  if (leftEar != null && rightEar != null) {
    ear = (leftEar + rightEar) / 2;
  } else if (leftEar != null) {
    ear = leftEar;
  } else if (rightEar != null) {
    ear = rightEar;
  } else {
    // Derive approximate EAR from blendshape when only blendshapes are supplied
    ear = Math.max(0.05, 0.32 * (1 - bsBlinkMax * 0.8));
  }

  const eyesClosed = ear < 0.205 || bsBlinkMax > 0.62;

  return {
    available: true,
    ear: Number(ear.toFixed(3)),
    leftEar: Number((leftEar ?? ear).toFixed(3)),
    rightEar: Number((rightEar ?? ear).toFixed(3)),
    blinkScore: Number(bsBlinkMax.toFixed(2)),
    eyesClosed
  };
}

/**
 * Compute Mouth Aspect Ratio (MAR) and mouth-open state.
 */
export function computeMAR(landmarks = [], blendshapes = []) {
  const bs = blendshapeMap(blendshapes);
  const jawOpen = bs.jawOpen || 0;
  const hasLandmarks = Array.isArray(landmarks) && landmarks.length > 317;

  let mar = null;
  if (hasLandmarks) {
    const leftCorner = landmarks[MOUTH_LEFT_CORNER];
    const rightCorner = landmarks[MOUTH_RIGHT_CORNER];
    const topInner = landmarks[MOUTH_TOP_INNER];
    const bottomInner = landmarks[MOUTH_BOTTOM_INNER];
    const topLeft = landmarks[MOUTH_TOP_LEFT];
    const bottomLeft = landmarks[MOUTH_BOTTOM_LEFT];
    const topRight = landmarks[MOUTH_TOP_RIGHT];
    const bottomRight = landmarks[MOUTH_BOTTOM_RIGHT];
    const width = dist2D(leftCorner, rightCorner);
    if (width > 1e-5 && topInner && bottomInner) {
      const vCenter = dist2D(topInner, bottomInner);
      const vLeft = topLeft && bottomLeft ? dist2D(topLeft, bottomLeft) : vCenter;
      const vRight = topRight && bottomRight ? dist2D(topRight, bottomRight) : vCenter;
      mar = (vCenter + vLeft + vRight) / (3.0 * width);
    }
  }

  if (mar == null && blendshapes.length === 0) {
    return { available: false, mar: 0, jawOpen: 0, mouthOpen: false };
  }

  const effectiveMar = mar != null ? mar : jawOpen * 0.6;
  // Inner-lip MAR > 0.24 or ARKit jawOpen > 0.26 reliably indicates open mouth / talking
  const mouthOpen = effectiveMar >= 0.24 || jawOpen >= 0.26;

  return {
    available: true,
    mar: Number(effectiveMar.toFixed(3)),
    jawOpen: Number(jawOpen.toFixed(2)),
    mouthOpen
  };
}

/**
 * Compute Eye Gaze direction by fusing 478-point iris positions inside eye corners
 * with ARKit eyeLook* blendshapes.
 */
export function computeIrisGaze(landmarks = [], blendshapes = []) {
  const bs = blendshapeMap(blendshapes);
  const hasIris = Array.isArray(landmarks) && landmarks.length > RIGHT_IRIS_IDX;
  const hasBlendshapes = Array.isArray(blendshapes) && blendshapes.length > 0;

  let irisH = 0; // -1 (left) .. 0 (center) .. +1 (right)
  let irisV = 0; // -1 (up) .. 0 (center) .. +1 (down)
  let irisAvailable = false;

  if (hasIris) {
    const lOuter = landmarks[33];
    const lInner = landmarks[133];
    const lTop = landmarks[159];
    const lBot = landmarks[145];
    const lIris = landmarks[LEFT_IRIS_IDX];

    const rInner = landmarks[362];
    const rOuter = landmarks[263];
    const rTop = landmarks[386];
    const rBot = landmarks[374];
    const rIris = landmarks[RIGHT_IRIS_IDX];

    const hSamples = [];
    const vSamples = [];

    if (lOuter && lInner && lIris) {
      const spanX = lInner.x - lOuter.x;
      if (Math.abs(spanX) > 1e-4) {
        const ratio = (lIris.x - lOuter.x) / spanX; // 0.5 is center
        hSamples.push((ratio - 0.5) * 2);
      }
      if (lTop && lBot) {
        const spanY = lBot.y - lTop.y;
        if (Math.abs(spanY) > 1e-4) {
          const ratioY = (lIris.y - lTop.y) / spanY;
          vSamples.push((ratioY - 0.5) * 2);
        }
      }
    }

    if (rInner && rOuter && rIris) {
      const spanX = rOuter.x - rInner.x;
      if (Math.abs(spanX) > 1e-4) {
        const ratio = (rIris.x - rInner.x) / spanX;
        hSamples.push((ratio - 0.5) * 2);
      }
      if (rTop && rBot) {
        const spanY = rBot.y - rTop.y;
        if (Math.abs(spanY) > 1e-4) {
          const ratioY = (rIris.y - rTop.y) / spanY;
          vSamples.push((ratioY - 0.5) * 2);
        }
      }
    }

    if (hSamples.length > 0) {
      irisH = hSamples.reduce((a, b) => a + b, 0) / hSamples.length;
      irisAvailable = true;
    }
    if (vSamples.length > 0) {
      irisV = vSamples.reduce((a, b) => a + b, 0) / vSamples.length;
    }
  }

  if (!irisAvailable && !hasBlendshapes) {
    return {
      available: false,
      deviated: false,
      direction: 'UNAVAILABLE',
      gazeH: 0,
      gazeV: 0,
      eyeVisibility: 0,
      blinkDetected: false
    };
  }

  const lookLeft = Math.max(bs.eyeLookOutLeft || 0, bs.eyeLookInRight || 0);
  const lookRight = Math.max(bs.eyeLookInLeft || 0, bs.eyeLookOutRight || 0);
  const lookUp = Math.max(bs.eyeLookUpLeft || 0, bs.eyeLookUpRight || 0);
  const lookDown = Math.max(bs.eyeLookDownLeft || 0, bs.eyeLookDownRight || 0);
  const blink = Math.max(bs.eyeBlinkLeft || 0, bs.eyeBlinkRight || 0);

  // Fuse iris geometry and blendshape scores
  let gazeH = irisAvailable ? irisH : lookRight - lookLeft;
  let gazeV = irisAvailable ? irisV : lookDown - lookUp;
  if (irisAvailable && hasBlendshapes) {
    gazeH = irisH * 0.55 + (lookRight - lookLeft) * 0.45;
    gazeV = irisV * 0.45 + (lookDown - lookUp) * 0.55;
  }

  let direction = 'CENTER';
  let deviated = false;

  if (lookLeft > 0.52 || gazeH < -0.28) {
    direction = 'LEFT';
    deviated = true;
  } else if (lookRight > 0.52 || gazeH > 0.28) {
    direction = 'RIGHT';
    deviated = true;
  } else if (lookDown > 0.55 || gazeV > 0.34) {
    direction = 'DOWN';
    deviated = true;
  } else if (lookUp > 0.55 || gazeV < -0.34) {
    direction = 'UP';
    deviated = true;
  }

  return {
    available: true,
    deviated,
    direction,
    gazeH: Number(gazeH.toFixed(2)),
    gazeV: Number(gazeV.toFixed(2)),
    eyeVisibility: Number((1 - Math.min(1, blink * 0.7)).toFixed(2)),
    blinkDetected: blink > 0.62,
    source: irisAvailable ? 'iris-and-blendshapes' : 'mediapipe-face-landmarker',
    modelName: irisAvailable ? 'face_landmarker_iris_gaze' : 'face_landmarker_blendshapes',
    modelVersion: '2.0'
  };
}

/**
 * Classify 3D head orientation (yaw, pitch, roll) into explicit directional indicators
 * (LEFT, RIGHT, UP, DOWN, TILT, CENTER) using configurable thresholds.
 */
export function classifyHeadOrientation(headPose = {}, thresholds = {}) {
  const yaw = Number(headPose?.yaw || 0);
  const pitch = Number(headPose?.pitch || 0);
  const roll = Number(headPose?.roll || 0);
  const yawThreshold = Number(thresholds?.yawThreshold ?? 24);
  const pitchThreshold = Number(thresholds?.pitchThreshold ?? 20);
  const rollThreshold = Number(thresholds?.rollThreshold ?? 22);

  const yawDirection =
    yaw <= -yawThreshold ? 'LEFT' : yaw >= yawThreshold ? 'RIGHT' : 'CENTER';
  const pitchDirection =
    pitch <= -pitchThreshold ? 'UP' : pitch >= pitchThreshold ? 'DOWN' : 'CENTER';
  const rollDirection =
    roll <= -rollThreshold ? 'TILT_LEFT' : roll >= rollThreshold ? 'TILT_RIGHT' : 'LEVEL';

  const yawNorm = Math.abs(yaw) / Math.max(1, yawThreshold);
  const pitchNorm = Math.abs(pitch) / Math.max(1, pitchThreshold);
  const rollNorm = Math.abs(roll) / Math.max(1, rollThreshold);

  let direction = 'CENTER';
  if (yawDirection !== 'CENTER' || pitchDirection !== 'CENTER') {
    direction = yawNorm >= pitchNorm ? yawDirection : pitchDirection;
  } else if (rollDirection !== 'LEVEL') {
    direction = rollDirection;
  }

  const rotated =
    yawDirection !== 'CENTER' || pitchDirection !== 'CENTER' || rollNorm >= 1;

  return {
    yawDirection,
    pitchDirection,
    rollDirection,
    direction,
    rotated
  };
}

/**
 * Extract 3D Head Pose (yaw, pitch, roll in degrees) from a 4x4 transformation matrix,
 * falling back to 6-point facial landmark geometry when the matrix is unavailable.
 */
export function computeHeadPoseFromLandmarks(matrixData = null, landmarks = [], thresholds = {}) {
  if (matrixData && matrixData.length >= 16) {
    const r00 = matrixData[0];
    const r10 = matrixData[1];
    const r20 = matrixData[2];
    const r21 = matrixData[6];
    const r22 = matrixData[10];

    const sy = Math.sqrt(r00 * r00 + r10 * r10);
    let pitchRad;
    let yawRad;
    let rollRad;
    if (sy > 1e-5) {
      pitchRad = Math.atan2(r21, r22);
      yawRad = Math.atan2(-r20, sy);
      rollRad = Math.atan2(r10, r00);
    } else {
      pitchRad = Math.atan2(-matrixData[9], matrixData[5]);
      yawRad = Math.atan2(-r20, sy);
      rollRad = 0;
    }
    const radToDeg = 180 / Math.PI;
    const yaw = Number((yawRad * radToDeg).toFixed(1));
    const pitch = Number((pitchRad * radToDeg).toFixed(1));
    const roll = Number((rollRad * radToDeg).toFixed(1));
    const orientation = classifyHeadOrientation({ yaw, pitch, roll }, thresholds);
    return {
      available: true,
      yaw,
      pitch,
      roll,
      ...orientation,
      confidence: 0.88,
      source: 'mediapipe-face-landmarker',
      modelName: 'face_landmarker_3d_pose',
      modelVersion: '2.0'
    };
  }

  // 6-point geometric fallback (nose tip 1, chin 152, left eye 33, right eye 263, mouth corners 61 & 291)
  if (Array.isArray(landmarks) && landmarks.length > 291) {
    const nose = landmarks[1];
    const chin = landmarks[152];
    const leftEye = landmarks[33];
    const rightEye = landmarks[263];
    if (nose && chin && leftEye && rightEye) {
      const eyeMidX = (leftEye.x + rightEye.x) / 2;
      const eyeMidY = (leftEye.y + rightEye.y) / 2;
      const eyeSpan = Math.max(0.02, Math.abs(rightEye.x - leftEye.x));
      const faceHeight = Math.max(0.03, Math.abs(chin.y - eyeMidY));
      const yaw = Number((((nose.x - eyeMidX) / eyeSpan) * 60).toFixed(1));
      const pitch = Number((((nose.y - eyeMidY) / faceHeight - 0.42) * 55).toFixed(1));
      const roll = Number(
        (Math.atan2(rightEye.y - leftEye.y, rightEye.x - leftEye.x) * (180 / Math.PI)).toFixed(1)
      );
      const orientation = classifyHeadOrientation({ yaw, pitch, roll }, thresholds);
      return {
        available: true,
        yaw,
        pitch,
        roll,
        ...orientation,
        confidence: 0.8,
        source: 'landmark-geometric-pose',
        modelName: '6pt_landmark_head_pose',
        modelVersion: '2.0'
      };
    }
  }

  return {
    available: false,
    yaw: 0,
    pitch: 0,
    roll: 0,
    yawDirection: 'CENTER',
    pitchDirection: 'CENTER',
    rollDirection: 'LEVEL',
    direction: 'CENTER',
    rotated: false,
    confidence: 0
  };
}

/**
 * Stateful tracker for blink frequency, prolonged eye closure, and mouth/speaking cadence.
 */
export function createBlinkMouthTracker() {
  let startedAtMs = null;
  let wasEyesClosed = false;
  let eyesClosedSinceMs = null;
  let blinkCount = 0;
  let blinkTimestamps = [];

  let wasMouthOpen = false;
  let mouthOpenSinceMs = null;
  let mouthTransitionTimestamps = [];

  function update({ earResult, marResult }, nowMs = Date.now()) {
    if (!startedAtMs) startedAtMs = nowMs;

    // 1. Blink & Prolonged Eye Closure Tracking
    const eyesClosed = Boolean(earResult?.available && earResult.eyesClosed);
    if (eyesClosed) {
      if (!eyesClosedSinceMs) eyesClosedSinceMs = nowMs;
      wasEyesClosed = true;
    } else {
      if (wasEyesClosed) {
        const closedDurMs = eyesClosedSinceMs ? nowMs - eyesClosedSinceMs : 0;
        // Normal blink is typically 80ms–1200ms (extended up to 2.8s for 2.5s sampled frames)
        if (closedDurMs <= 2800) {
          blinkCount += 1;
          blinkTimestamps.push(nowMs);
        }
      }
      wasEyesClosed = false;
      eyesClosedSinceMs = null;
    }
    blinkTimestamps = blinkTimestamps.filter((ts) => nowMs - ts <= 60000);
    const elapsedMin = Math.max(0.25, (nowMs - startedAtMs) / 60000);
    const blinksPerMinute = Number(
      (elapsedMin < 1 ? blinkTimestamps.length / elapsedMin : blinkTimestamps.length).toFixed(1)
    );
    const prolongedEyeClosureSec = eyesClosedSinceMs
      ? Number(((nowMs - eyesClosedSinceMs) / 1000).toFixed(1))
      : 0;

    // 2. Mouth Open & Speaking Movement Tracking
    const mouthOpen = Boolean(marResult?.available && marResult.mouthOpen);
    if (mouthOpen !== wasMouthOpen) {
      mouthTransitionTimestamps.push(nowMs);
      wasMouthOpen = mouthOpen;
    }
    mouthTransitionTimestamps = mouthTransitionTimestamps.filter((ts) => nowMs - ts <= 20000);

    if (mouthOpen) {
      if (!mouthOpenSinceMs) mouthOpenSinceMs = nowMs;
    } else {
      mouthOpenSinceMs = null;
    }

    const mouthOpenDurationSec = mouthOpenSinceMs
      ? Number(((nowMs - mouthOpenSinceMs) / 1000).toFixed(1))
      : 0;
    const mouthMovementsInWindow = mouthTransitionTimestamps.length;

    let mouthStatus = 'CLOSED';
    if (!marResult?.available) {
      mouthStatus = 'UNAVAILABLE';
    } else if (mouthMovementsInWindow >= 4 || (mouthOpen && mouthMovementsInWindow >= 2)) {
      mouthStatus = 'SPEAKING';
    } else if (mouthOpen) {
      mouthStatus = 'OPEN';
    }

    return {
      ear: earResult?.ear ?? 0,
      eyesClosed,
      blinkCount,
      blinksPerMinute,
      prolongedEyeClosureSec,
      mar: marResult?.mar ?? 0,
      mouthOpen,
      mouthStatus,
      mouthOpenDurationSec,
      mouthMovementsInWindow,
      calibratedMin: Number(elapsedMin.toFixed(2))
    };
  }

  return { update };
}
