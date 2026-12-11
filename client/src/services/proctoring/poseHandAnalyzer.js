/**
 * NSAFEE Independent Face Geometry, Hand Landmark & Body Pose Analyzer
 *
 * Pure deterministic geometric estimators operating on:
 *  - FaceLandmarker (478-pt) normalized landmarks -> face position, bounding box size, partial/edge clipping
 *  - HandLandmarker (21-pt) normalized landmarks -> sustained hand near face/ear or frame edge
 *  - PoseLandmarker (33-pt) normalized landmarks -> shoulder baseline tilt & upper-body posture shift
 *
 * All outputs are probabilistic, contextual indicators intended strictly for temporal
 * aggregation and authorized human faculty review.
 */

export function analyzeFaceGeometry(faceLandmarks) {
  if (!Array.isArray(faceLandmarks) || faceLandmarks.length < 20) {
    return {
      available: false,
      outOfFrame: false,
      partial: false,
      tooClose: false,
      tooFar: false,
      boxWidth: 0,
      boxHeight: 0,
      centerX: 0.5,
      centerY: 0.5
    };
  }

  let minX = 1;
  let maxX = 0;
  let minY = 1;
  let maxY = 0;

  for (let i = 0; i < faceLandmarks.length; i += 1) {
    const pt = faceLandmarks[i];
    if (!pt || typeof pt.x !== 'number' || typeof pt.y !== 'number') continue;
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  }

  const boxWidth = Math.max(0, maxX - minX);
  const boxHeight = Math.max(0, maxY - minY);
  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;

  const outOfFrame = centerX < 0.14 || centerX > 0.86 || centerY < 0.12 || centerY > 0.88;
  const edgeClipped = minX < 0.02 || maxX > 0.98 || minY < 0.02 || maxY > 0.98;
  const partial = !outOfFrame && edgeClipped;
  const tooClose = boxWidth > 0.62 || boxHeight > 0.78;
  const tooFar = boxWidth > 0 && boxWidth < 0.11 && boxHeight < 0.14;

  return {
    available: true,
    outOfFrame,
    partial,
    tooClose,
    tooFar,
    boxWidth: Number(boxWidth.toFixed(3)),
    boxHeight: Number(boxHeight.toFixed(3)),
    centerX: Number(centerX.toFixed(3)),
    centerY: Number(centerY.toFixed(3))
  };
}

/**
 * Evaluates 21-point HandLandmarker outputs relative to the candidate's face region
 * (or frame edges where off-screen devices/notes are typically held).
 */
export function analyzeHandActivity(handLandmarksList = [], faceGeometry = null) {
  if (!Array.isArray(handLandmarksList) || handLandmarksList.length === 0) {
    return {
      available: true,
      handsDetected: 0,
      handNearFaceOrEar: false,
      handAtFrameEdge: false,
      elevatedActivity: false,
      zone: 'NONE',
      confidence: 0
    };
  }

  const faceCx = faceGeometry?.available ? faceGeometry.centerX : 0.5;
  const faceCy = faceGeometry?.available ? faceGeometry.centerY : 0.45;
  const faceHalfW = faceGeometry?.available ? Math.max(0.14, faceGeometry.boxWidth * 0.72) : 0.18;
  const faceHalfH = faceGeometry?.available ? Math.max(0.16, faceGeometry.boxHeight * 0.72) : 0.22;

  let handNearFaceOrEar = false;
  let handAtFrameEdge = false;

  for (const hand of handLandmarksList) {
    if (!Array.isArray(hand) || hand.length < 9) continue;
    // Keypoints: 0 (wrist), 8 (index tip), 9 (middle MCP), 12 (middle tip)
    const anchors = [hand[0], hand[8], hand[9], hand[12]].filter(Boolean);
    for (const pt of anchors) {
      if (Math.abs(pt.x - faceCx) <= faceHalfW && Math.abs(pt.y - faceCy) <= faceHalfH) {
        handNearFaceOrEar = true;
      }
      if (pt.x <= 0.08 || pt.x >= 0.92 || pt.y <= 0.08) {
        handAtFrameEdge = true;
      }
    }
  }

  const elevatedActivity = handNearFaceOrEar || handAtFrameEdge;
  const zone = handNearFaceOrEar ? 'NEAR_FACE_OR_EAR' : handAtFrameEdge ? 'FRAME_EDGE' : 'NEUTRAL';

  return {
    available: true,
    handsDetected: handLandmarksList.length,
    handNearFaceOrEar,
    handAtFrameEdge,
    elevatedActivity,
    zone,
    confidence: elevatedActivity ? 0.76 : 0.7
  };
}

export function createPostureState() {
  return {
    baselineCenterX: null,
    baselineCenterY: null,
    baselineShoulderWidth: null,
    calibrationSamples: 0
  };
}

/**
 * Evaluates 33-point MediaPipe PoseLandmarker upper-body landmarks:
 *   0 = nose, 11 = left shoulder, 12 = right shoulder
 * Builds a rolling neutral baseline over the first 3 valid samples, then flags
 * sustained lateral lean, ducking, or severe shoulder tilt as a contextual indicator.
 */
export function analyzeBodyPosture(poseLandmarks, postureState = createPostureState()) {
  if (!Array.isArray(poseLandmarks) || poseLandmarks.length < 13) {
    return {
      available: false,
      postureShifted: false,
      shoulderTiltDeg: 0,
      lateralDelta: 0,
      verticalDelta: 0,
      postureStatus: 'UNAVAILABLE',
      confidence: 0
    };
  }

  const leftShoulder = poseLandmarks[11];
  const rightShoulder = poseLandmarks[12];
  if (!leftShoulder || !rightShoulder) {
    return {
      available: false,
      postureShifted: false,
      shoulderTiltDeg: 0,
      lateralDelta: 0,
      verticalDelta: 0,
      postureStatus: 'UNAVAILABLE',
      confidence: 0
    };
  }

  const centerX = (leftShoulder.x + rightShoulder.x) / 2;
  const centerY = (leftShoulder.y + rightShoulder.y) / 2;
  const dx = rightShoulder.x - leftShoulder.x;
  const dy = rightShoulder.y - leftShoulder.y;
  const shoulderWidth = Math.hypot(dx, dy);
  const shoulderTiltDeg = Number(
    Math.abs((Math.atan2(dy, Math.abs(dx) < 0.001 ? 0.001 : Math.abs(dx)) * 180) / Math.PI).toFixed(1)
  );

  if (postureState.calibrationSamples < 3) {
    const n = postureState.calibrationSamples;
    postureState.baselineCenterX =
      n === 0 ? centerX : (postureState.baselineCenterX * n + centerX) / (n + 1);
    postureState.baselineCenterY =
      n === 0 ? centerY : (postureState.baselineCenterY * n + centerY) / (n + 1);
    postureState.baselineShoulderWidth =
      n === 0 ? shoulderWidth : (postureState.baselineShoulderWidth * n + shoulderWidth) / (n + 1);
    postureState.calibrationSamples = n + 1;
    return {
      available: true,
      postureShifted: false,
      shoulderTiltDeg,
      lateralDelta: 0,
      verticalDelta: 0,
      postureStatus: 'CALIBRATING',
      confidence: 0.72
    };
  }

  const lateralDelta = Number(Math.abs(centerX - postureState.baselineCenterX).toFixed(3));
  const verticalDelta = Number(Math.abs(centerY - postureState.baselineCenterY).toFixed(3));
  const postureShifted = shoulderTiltDeg >= 18 || lateralDelta >= 0.14 || verticalDelta >= 0.14;

  return {
    available: true,
    postureShifted,
    shoulderTiltDeg,
    lateralDelta,
    verticalDelta,
    postureStatus: postureShifted ? 'SHIFTED' : 'STABLE',
    confidence: postureShifted ? 0.75 : 0.72
  };
}
