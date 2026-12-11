// Backward-compatible facade over the modular NSAFEE Vision Pipeline
import {
  analyzeVisionFrame,
  createPipelineRuntimeState,
  getVisionPipelineStatus,
  initializeVisionPipeline
} from './proctoring/visionPipeline.js';

const legacyRuntimeState = createPipelineRuntimeState();

export async function initializeFaceDetector(detectorsConfig = {}) {
  const status = await initializeVisionPipeline(detectorsConfig);
  return status.mode;
}

export function detectFacesInVideo(videoEl, proctoringConfig = {}) {
  const frame = analyzeVisionFrame(videoEl, proctoringConfig, legacyRuntimeState);
  if (!frame.ready) {
    return {
      ready: false,
      faceCount: 0,
      confidence: 0,
      outOfFrame: false,
      lookingAway: false,
      headMovement: false,
      lowLight: false,
      poorQuality: false,
      avgLuma: 0,
      mode: getVisionPipelineStatus().mode
    };
  }
  const yawAbs = Math.abs(frame.headPose?.yaw || 0);
  return {
    ready: true,
    faceCount: frame.face.faceCount,
    confidence: frame.face.confidence,
    outOfFrame: frame.face.outOfFrame,
    lookingAway: Boolean(frame.gaze?.deviated || yawAbs >= 24),
    headMovement: yawAbs >= 16 && yawAbs < 24,
    lowLight: Boolean(frame.quality.lowLight || frame.quality.excessiveDarkness),
    poorQuality: Boolean(frame.quality.poorQuality || frame.quality.cameraObstructed),
    avgLuma: frame.quality.avgLuma,
    mode: getVisionPipelineStatus().mode
  };
}
