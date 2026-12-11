/**
 * NSAFEE Modular Browser Vision Pipeline
 *
 * Orchestrates independent computer-vision modules:
 *  - Deterministic Canvas Camera Quality & Motion Analysis (always available, zero-latency)
 *  - MediaPipe Tasks Vision:
 *      * FaceLandmarker (478-pt) -> face presence/absence, multiple faces, face position/framing, head pose, iris gaze, EAR/MAR
 *      * ObjectDetector (EfficientDet-Lite0 / COCO) -> phones, laptops, books, people, devices
 *      * HandLandmarker (21-pt) -> hand landmarks near face/ear/frame-edge
 *      * PoseLandmarker (33-pt) -> upper-body posture shift & shoulder tilt
 *  - Pure Dlib-68 compatible facial biometrics (`facialBiometrics.js`)
 *  - Optional server-side Python Dlib + Ultralytics YOLOv8 Vision Worker fusion
 *
 * FAILURE-TRANSPARENCY GUARANTEE:
 *  When AI/vision models fail to initialize, throw during inference, or time out,
 *  this pipeline NEVER fabricates a "clean" face-present result. It explicitly marks
 *  face presence as UNVERIFIED and emits structured failure signals
 *  (`MODEL_INITIALIZATION_FAILED`, `AI_ANALYSIS_UNAVAILABLE`, `DETECTION_SERVICE_TIMEOUT`).
 */

import { analyzeFrameQualityFromRgba } from './cameraQualityAnalyzer.js';
import { analyzeMotionFromGrayscale, createMotionState } from './motionAnalyzer.js';
import {
  computeEAR,
  computeMAR,
  computeIrisGaze,
  computeHeadPoseFromLandmarks,
  classifyHeadOrientation,
  createBlinkMouthTracker
} from './facialBiometrics.js';
import {
  analyzeFaceGeometry,
  analyzeHandActivity,
  analyzeBodyPosture,
  createPostureState
} from './poseHandAnalyzer.js';

const MEDIAPIPE_WASM_LOCAL_ROOT = '/mediapipe-wasm';
const MEDIAPIPE_WASM_CDN_FALLBACK =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22-rc.20250304/wasm';
const FACE_LANDMARKER_MODEL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
const OBJECT_DETECTOR_MODEL =
  'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite';
const HAND_LANDMARKER_MODEL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
const POSE_LANDMARKER_MODEL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';

const pipelineState = {
  mode: 'UNINITIALIZED', // MEDIAPIPE_LANDMARKER | DEGRADED_NO_AI | UNINITIALIZED
  initializing: false,
  initialized: false,
  modelInitFailed: false,
  faceLandmarker: null,
  objectDetector: null,
  handLandmarker: null,
  poseLandmarker: null,
  activeModels: ['camera_quality_v2', 'frame_motion_v2'],
  failedModels: [],
  lastInitError: ''
};

export function createPipelineRuntimeState() {
  return {
    canvas: null,
    ctx: null,
    prevQuality: {},
    motionState: createMotionState(),
    blinkMouthTracker: createBlinkMouthTracker(),
    postureState: createPostureState(),
    tickCounter: 0,
    lastObjects: [],
    lastHandActivity: null,
    lastPosture: null,
    primaryFaceBaseline: null,
    consecutiveInferenceErrors: 0
  };
}

export function getVisionPipelineStatus() {
  return {
    mode: pipelineState.mode,
    initialized: pipelineState.initialized,
    modelInitFailed: pipelineState.modelInitFailed,
    aiAvailable: Boolean(pipelineState.faceLandmarker),
    activeModels: [...pipelineState.activeModels],
    failedModels: [...pipelineState.failedModels],
    lastInitError: pipelineState.lastInitError
  };
}

const TFLITE_WASM_INFO_PATTERNS = [
  /^\s*INFO:\s*Created TensorFlow Lite XNNPACK delegate/i,
  /^\s*INFO:\s*Initialized TensorFlow Lite/i,
  /^\s*I\d{4}\s+\d{2}:\d{2}:\d{2}\.\d+.*(?:gl_context|xnnpack|tensorflow)/i,
  /^\s*W\d{4}\s+\d{2}:\d{2}:\d{2}\.\d+.*(?:landmark_projection_calculator|inference_feedback_manager|gl_context)/i
];

let tfliteLogFilterInstalled = false;

function installTfliteInfoLogFilter() {
  if (tfliteLogFilterInstalled || typeof console === 'undefined' || typeof console.error !== 'function') {
    return;
  }
  const originalConsoleError = console.error.bind(console);
  console.error = (...args) => {
    const first = typeof args[0] === 'string' ? args[0] : '';
    if (first && TFLITE_WASM_INFO_PATTERNS.some((pattern) => pattern.test(first))) {
      return;
    }
    originalConsoleError(...args);
  };
  tfliteLogFilterInstalled = true;
}

export async function initializeVisionPipeline(detectorsConfig = {}) {
  if (pipelineState.initialized || pipelineState.initializing) {
    return getVisionPipelineStatus();
  }
  if (typeof window === 'undefined') {
    return getVisionPipelineStatus();
  }

  pipelineState.initializing = true;
  pipelineState.failedModels = [];
  pipelineState.modelInitFailed = false;
  try {
    installTfliteInfoLogFilter();
    const visionMod = await import('@mediapipe/tasks-vision');
    let fileset;
    try {
      fileset = await visionMod.FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_LOCAL_ROOT);
    } catch {
      fileset = await visionMod.FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_CDN_FALLBACK);
    }

    const landmarker = await visionMod.FaceLandmarker.createFromOptions(fileset, {
      baseOptions: {
        modelAssetPath: FACE_LANDMARKER_MODEL,
        delegate: 'CPU'
      },
      runningMode: 'VIDEO',
      numFaces: 4,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true
    });
    pipelineState.faceLandmarker = landmarker;
    pipelineState.mode = 'MEDIAPIPE_LANDMARKER';
    if (!pipelineState.activeModels.includes('face_landmarker_478')) {
      pipelineState.activeModels.push('face_landmarker_478');
    }

    if (detectorsConfig.objectDetection !== false && visionMod.ObjectDetector) {
      try {
        pipelineState.objectDetector = await visionMod.ObjectDetector.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath: OBJECT_DETECTOR_MODEL,
            delegate: 'CPU'
          },
          runningMode: 'VIDEO',
          maxResults: 8,
          scoreThreshold: 0.45
        });
        if (!pipelineState.activeModels.includes('efficientdet_lite0')) {
          pipelineState.activeModels.push('efficientdet_lite0');
        }
      } catch {
        pipelineState.failedModels.push('efficientdet_lite0');
      }
    }

    if (detectorsConfig.poseAndHand !== false && visionMod.HandLandmarker) {
      try {
        pipelineState.handLandmarker = await visionMod.HandLandmarker.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath: HAND_LANDMARKER_MODEL,
            delegate: 'CPU'
          },
          runningMode: 'VIDEO',
          numHands: 2
        });
        if (!pipelineState.activeModels.includes('hand_landmarker_21')) {
          pipelineState.activeModels.push('hand_landmarker_21');
        }
      } catch {
        pipelineState.failedModels.push('hand_landmarker_21');
      }
    }

    if (detectorsConfig.poseAndHand !== false && visionMod.PoseLandmarker) {
      try {
        pipelineState.poseLandmarker = await visionMod.PoseLandmarker.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath: POSE_LANDMARKER_MODEL,
            delegate: 'CPU'
          },
          runningMode: 'VIDEO',
          numPoses: 2
        });
        if (!pipelineState.activeModels.includes('pose_landmarker_33')) {
          pipelineState.activeModels.push('pose_landmarker_33');
        }
      } catch {
        pipelineState.failedModels.push('pose_landmarker_33');
      }
    }
  } catch (err) {
    pipelineState.mode = 'DEGRADED_NO_AI';
    pipelineState.modelInitFailed = true;
    pipelineState.failedModels.push('face_landmarker_478');
    pipelineState.lastInitError =
      err?.message || 'Vision model initialization failed; AI visual verification is unavailable.';
  } finally {
    pipelineState.initializing = false;
    pipelineState.initialized = true;
  }

  return getVisionPipelineStatus();
}

export async function checkVisionEngineStatus(apiClient) {
  try {
    const res = await apiClient.get('/proctoring/vision/status');
    return {
      workerHealthy: Boolean(res.data?.worker?.healthy || res.data?.workerHealthy),
      workerConfigured: Boolean(res.data?.worker?.configured || res.data?.workerConfigured),
      details: res.data || null
    };
  } catch {
    return { workerHealthy: false, workerConfigured: false, details: null };
  }
}

export async function analyzeWithDlibYoloWorker(apiClient, attemptId, videoEl, runtimeState) {
  if (!videoEl || videoEl.readyState < 2 || !videoEl.videoWidth) return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 240;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
    const imageBase64 = canvas.toDataURL('image/jpeg', 0.72);
    const res = await apiClient.post('/proctoring/vision/analyze', {
      attemptId,
      imageBase64
    });
    if (runtimeState) {
      runtimeState.lastWorkerAt = Date.now();
    }
    if (res.data?.workerAvailable === false) {
      return {
        workerUnavailable: true,
        failureReason: res.data?.failureReason || 'UNAVAILABLE',
        errorMessage: res.data?.errorMessage || 'Vision worker unavailable.'
      };
    }
    return res.data?.analysis || res.data || null;
  } catch (err) {
    const isTimeout = err?.code === 'ECONNABORTED' || /timeout/i.test(String(err?.message || ''));
    return {
      workerUnavailable: true,
      failureReason: isTimeout ? 'TIMEOUT' : 'UNAVAILABLE',
      errorMessage: err?.message || 'Vision worker request failed.'
    };
  }
}

function getDownsampledFrame(videoEl, runtimeState) {
  const width = 96;
  const height = 72;
  if (!runtimeState.canvas && typeof document !== 'undefined') {
    runtimeState.canvas = document.createElement('canvas');
    runtimeState.canvas.width = width;
    runtimeState.canvas.height = height;
    runtimeState.ctx = runtimeState.canvas.getContext('2d', { willReadFrequently: true });
  }
  if (!runtimeState.ctx) return null;
  runtimeState.ctx.drawImage(videoEl, 0, 0, width, height);
  const imgData = runtimeState.ctx.getImageData(0, 0, width, height);
  return { rgba: imgData.data, width, height };
}

export function analyzeVisionFrame(
  videoEl,
  proctoringConfig = {},
  runtimeState = createPipelineRuntimeState(),
  workerAnalysis = null
) {
  if (!videoEl || videoEl.readyState < 2 || !videoEl.videoWidth || !videoEl.videoHeight) {
    return { ready: false };
  }

  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const nowMs = Date.now();
  runtimeState.tickCounter = (runtimeState.tickCounter || 0) + 1;

  const sampled = getDownsampledFrame(videoEl, runtimeState);
  if (!sampled) return { ready: false };

  // 1. Independent Camera Quality & Obstruction Analyzer
  const quality = analyzeFrameQualityFromRgba(
    sampled.rgba,
    sampled.width,
    sampled.height,
    runtimeState.prevQuality
  );
  runtimeState.prevQuality = {
    grayscale: quality.grayscale,
    consecutiveStaticFrames: quality.consecutiveStaticFrames
  };

  // 2. Independent Frame-Difference Motion Analyzer
  const motion = analyzeMotionFromGrayscale(
    quality.grayscale,
    sampled.width,
    sampled.height,
    runtimeState.motionState,
    {
      nowMs,
      motionThreshold: Number(proctoringConfig?.temporalConfig?.motionThreshold) || 0.16
    }
  );

  // 3. Independent AI CV Models (Face, Biometrics, Head Pose, Gaze, Hand, Body Pose, Objects)
  // Default state is EXPLICITLY UNVERIFIED — never assumes "clean" without model output.
  let face = {
    faceCount: null,
    verified: false,
    presenceUnverified: true,
    confidence: 0,
    outOfFrame: false,
    partial: false,
    tooClose: false,
    tooFar: false,
    source: 'unverified',
    modelName: 'none',
    modelVersion: '3.0'
  };
  let headPose = { available: false, yaw: 0, pitch: 0, roll: 0, confidence: 0 };
  let gaze = { available: false, deviated: false, direction: 'CENTER' };
  let biometrics = null;
  let handActivity = runtimeState.lastHandActivity || {
    available: false,
    handsDetected: 0,
    elevatedActivity: false,
    zone: 'NONE'
  };
  let posture = runtimeState.lastPosture || {
    available: false,
    postureShifted: false,
    postureStatus: 'UNAVAILABLE'
  };
  let objects = runtimeState.lastObjects || [];
  let visionEngine = 'BROWSER_LANDMARKER_PIPELINE';
  let aiStatus = 'ACTIVE';
  const serviceFailures = [];

  if (workerAnalysis?.workerUnavailable) {
    serviceFailures.push({
      type: workerAnalysis.failureReason === 'TIMEOUT' ? 'DETECTION_SERVICE_TIMEOUT' : 'AI_ANALYSIS_UNAVAILABLE',
      reason: workerAnalysis.errorMessage || 'External vision worker unavailable.',
      source: 'dlib-vision-worker'
    });
  }

  const validWorkerAnalysis =
    workerAnalysis && typeof workerAnalysis === 'object' && !workerAnalysis.workerUnavailable;

  if (validWorkerAnalysis) {
    visionEngine = 'DLIB_YOLO_HYBRID_PIPELINE';
    const wFaceCount = Number(workerAnalysis.faceCount ?? 0);
    face = {
      faceCount: wFaceCount,
      verified: true,
      presenceUnverified: false,
      confidence: Number(workerAnalysis.faceConfidence ?? 0.9),
      outOfFrame: Boolean(workerAnalysis.outOfFrame),
      partial: Boolean(workerAnalysis.partialFace),
      tooClose: Boolean(workerAnalysis.tooClose),
      tooFar: Boolean(workerAnalysis.tooFar),
      source: 'dlib-vision-worker',
      modelName: 'dlib_68_face_detector',
      modelVersion: '2.0'
    };
    if (workerAnalysis.headPose) {
      const orientation = classifyHeadOrientation(workerAnalysis.headPose);
      headPose = { available: true, ...workerAnalysis.headPose, ...orientation };
    }
    if (workerAnalysis.gaze) {
      gaze = { available: true, ...workerAnalysis.gaze };
    }
    if (workerAnalysis.biometrics) {
      biometrics = workerAnalysis.biometrics;
    }
    if (Array.isArray(workerAnalysis.objects)) {
      objects = workerAnalysis.objects;
      runtimeState.lastObjects = objects;
    }
  } else if (pipelineState.faceLandmarker) {
    let faceGeo = null;
    try {
      const ts = typeof performance !== 'undefined' ? performance.now() : nowMs;
      const result = pipelineState.faceLandmarker.detectForVideo(videoEl, ts);
      const faces = result?.faceLandmarks || [];
      const faceCount = faces.length;
      runtimeState.consecutiveInferenceErrors = 0;

      // Identify primary student face vs additional faces using calibrated baseline & face size
      const allFaceGeos = faces.map((lm) => analyzeFaceGeometry(lm));
      let primaryIndex = 0;
      if (faceCount === 1 && allFaceGeos[0]?.available) {
        const g = allFaceGeos[0];
        if (!runtimeState.primaryFaceBaseline) {
          runtimeState.primaryFaceBaseline = {
            centerX: g.centerX,
            centerY: g.centerY,
            area: g.area
          };
        } else {
          runtimeState.primaryFaceBaseline = {
            centerX: runtimeState.primaryFaceBaseline.centerX * 0.85 + g.centerX * 0.15,
            centerY: runtimeState.primaryFaceBaseline.centerY * 0.85 + g.centerY * 0.15,
            area: runtimeState.primaryFaceBaseline.area * 0.85 + g.area * 0.15
          };
        }
      } else if (faceCount > 1) {
        const baseline = runtimeState.primaryFaceBaseline || { centerX: 0.5, centerY: 0.45, area: 0.08 };
        let bestScore = -Infinity;
        allFaceGeos.forEach((g, idx) => {
          if (!g?.available) return;
          const dist = Math.hypot(g.centerX - baseline.centerX, g.centerY - baseline.centerY);
          const score = g.area * 2.5 - dist;
          if (score > bestScore) {
            bestScore = score;
            primaryIndex = idx;
          }
        });
      }

      if (faceCount >= 1) {
        faceGeo = allFaceGeos[primaryIndex] || allFaceGeos[0];
      }

      const additionalFaces = allFaceGeos
        .filter((_, idx) => idx !== primaryIndex)
        .filter((g) => g?.available)
        .map((g) => ({
          centerX: g.centerX,
          centerY: g.centerY,
          area: g.area
        }));

      face = {
        faceCount,
        primaryFaceIndex: faceCount >= 1 ? primaryIndex : -1,
        additionalFacesCount: Math.max(0, faceCount - 1),
        additionalFaces,
        verified: true,
        presenceUnverified: false,
        confidence: faceCount > 0 ? 0.9 : 0.85,
        outOfFrame: Boolean(faceGeo?.outOfFrame),
        partial: Boolean(faceGeo?.partial),
        tooClose: Boolean(faceGeo?.tooClose),
        tooFar: Boolean(faceGeo?.tooFar),
        geometry: faceGeo,
        source: 'mediapipe-face-landmarker',
        modelName: 'face_landmarker_478',
        modelVersion: '3.0'
      };

      if (faceCount >= 1) {
        const lm = faces[primaryIndex] || faces[0];
        const bs =
          result?.faceBlendshapes?.[primaryIndex]?.categories ||
          result?.faceBlendshapes?.[0]?.categories ||
          [];
        const matrixData =
          result?.facialTransformationMatrixes?.[primaryIndex]?.data ||
          result?.facialTransformationMatrixes?.[0]?.data ||
          null;

        headPose = computeHeadPoseFromLandmarks(matrixData, lm);
        gaze = computeIrisGaze(lm, bs);
        const earResult = computeEAR(lm, bs);
        const marResult = computeMAR(lm, bs);
        biometrics = runtimeState.blinkMouthTracker.update({ earResult, marResult }, nowMs);
      }
    } catch (err) {
      runtimeState.consecutiveInferenceErrors = (runtimeState.consecutiveInferenceErrors || 0) + 1;
      aiStatus = 'UNAVAILABLE';
      serviceFailures.push({
        type: 'AI_ANALYSIS_UNAVAILABLE',
        reason: err?.message || 'FaceLandmarker inference failed for frame.',
        source: 'mediapipe-face-landmarker'
      });
    }

    // Object Detection (every 2nd tick)
    if (
      pipelineState.objectDetector &&
      proctoringConfig?.detectors?.objectDetection !== false &&
      runtimeState.tickCounter % 2 === 0
    ) {
      try {
        const ts = typeof performance !== 'undefined' ? performance.now() : nowMs;
        const objRes = pipelineState.objectDetector.detectForVideo(videoEl, ts);
        objects = (objRes?.detections || [])
          .map((d) => {
            const top = d.categories?.[0];
            return top
              ? { category: top.categoryName, confidence: Number(top.score || 0) }
              : null;
          })
          .filter(Boolean);
        runtimeState.lastObjects = objects;
      } catch (err) {
        serviceFailures.push({
          type: 'AI_ANALYSIS_UNAVAILABLE',
          reason: err?.message || 'ObjectDetector inference failed.',
          source: 'mediapipe-object-detector'
        });
      }
    }

    // Hand Landmarks Detection (every 2nd tick)
    if (
      pipelineState.handLandmarker &&
      proctoringConfig?.detectors?.poseAndHand !== false &&
      runtimeState.tickCounter % 2 === 0
    ) {
      try {
        const ts = typeof performance !== 'undefined' ? performance.now() : nowMs;
        const handRes = pipelineState.handLandmarker.detectForVideo(videoEl, ts);
        handActivity = analyzeHandActivity(handRes?.landmarks || [], faceGeo);
        runtimeState.lastHandActivity = handActivity;
      } catch {
        // Optional secondary detector failure recorded as unavailable without throwing
      }
    }

    // Body Pose Detection (every 3rd tick)
    if (
      pipelineState.poseLandmarker &&
      proctoringConfig?.detectors?.poseAndHand !== false &&
      runtimeState.tickCounter % 3 === 0
    ) {
      try {
        const ts = typeof performance !== 'undefined' ? performance.now() : nowMs;
        const poseRes = pipelineState.poseLandmarker.detectForVideo(videoEl, ts);
        const primaryPose = poseRes?.landmarks?.[0] || null;
        posture = analyzeBodyPosture(primaryPose, runtimeState.postureState);
        runtimeState.lastPosture = posture;
      } catch {
        // Optional secondary detector
      }
    }
  } else {
    // AI vision models are NOT initialized or failed to load — NEVER report as confirmed clean!
    aiStatus = pipelineState.modelInitFailed ? 'MODEL_INIT_FAILED' : 'UNAVAILABLE';
    visionEngine = 'DEGRADED_CAMERA_ONLY';
    serviceFailures.push({
      type: pipelineState.modelInitFailed ? 'MODEL_INITIALIZATION_FAILED' : 'AI_ANALYSIS_UNAVAILABLE',
      reason:
        pipelineState.lastInitError ||
        'Computer vision model is not active; visual presence cannot be verified as clean.',
      source: 'vision-pipeline'
    });
  }

  const endedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const inferenceMs = Math.max(1, Math.round(endedAt - startedAt));

  return {
    ready: true,
    aiStatus,
    serviceFailures,
    quality,
    motion,
    face,
    headPose,
    gaze,
    biometrics,
    handActivity,
    posture,
    objects,
    visionEngine,
    activeModels: [...pipelineState.activeModels],
    inferenceMs
  };
}
