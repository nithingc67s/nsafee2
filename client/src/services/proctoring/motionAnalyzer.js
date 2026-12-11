/**
 * NSAFEE Dedicated Frame Motion Analyzer
 * Computes temporal frame-difference energy and rolling sudden-motion bursts
 * on downsampled grayscale frames without mutating camera streams.
 */

export function createMotionState() {
  return {
    prevGrayscale: null,
    burstTimestamps: [],
    sustainedSinceMs: null,
    recentScores: []
  };
}

export function analyzeMotionFromGrayscale(
  grayscale,
  width,
  height,
  state = createMotionState(),
  options = {}
) {
  const nowMs = options.nowMs ?? Date.now();
  const motionThreshold = Number(options.motionThreshold ?? 0.16);
  const burstWindowMs = Number(options.burstWindowMs ?? 20000);
  const pixelCount = Math.max(1, width * height);

  if (!grayscale || grayscale.length === 0) {
    return {
      motionScore: 0,
      changedPixelRatio: 0,
      suddenMotion: false,
      sustainedMotion: false,
      burstCountInWindow: 0,
      motionStatus: 'CALM'
    };
  }

  if (!state.prevGrayscale || state.prevGrayscale.length !== grayscale.length) {
    state.prevGrayscale = new Uint8Array(grayscale);
    return {
      motionScore: 0,
      changedPixelRatio: 0,
      suddenMotion: false,
      sustainedMotion: false,
      burstCountInWindow: 0,
      motionStatus: 'CALM'
    };
  }

  let diffSum = 0;
  let changedPixels = 0;
  for (let i = 0; i < pixelCount; i += 1) {
    const diff = Math.abs(grayscale[i] - state.prevGrayscale[i]);
    diffSum += diff;
    if (diff >= 24) changedPixels += 1;
  }

  // Update previous frame snapshot
  state.prevGrayscale = new Uint8Array(grayscale);

  const normalizedDiff = diffSum / (pixelCount * 255);
  const changedPixelRatio = changedPixels / pixelCount;
  // Blend mean luminance delta with spatial coverage for stable sensitivity
  const motionScore = Number(
    Math.min(1, normalizedDiff * 1.35 + changedPixelRatio * 0.45).toFixed(3)
  );

  const suddenMotion = motionScore >= motionThreshold;
  if (suddenMotion) {
    state.burstTimestamps.push(nowMs);
  }
  state.burstTimestamps = state.burstTimestamps.filter((ts) => nowMs - ts <= burstWindowMs);

  state.recentScores.push({ nowMs, motionScore });
  state.recentScores = state.recentScores.filter((s) => nowMs - s.nowMs <= 12000);

  if (motionScore >= motionThreshold * 0.72) {
    if (!state.sustainedSinceMs) state.sustainedSinceMs = nowMs;
  } else {
    state.sustainedSinceMs = null;
  }

  const sustainedDurationSec = state.sustainedSinceMs
    ? Number(((nowMs - state.sustainedSinceMs) / 1000).toFixed(1))
    : 0;
  const sustainedMotion = sustainedDurationSec >= 5;
  const burstCountInWindow = state.burstTimestamps.length;

  let motionStatus = 'CALM';
  if (sustainedMotion) motionStatus = 'SUSTAINED';
  else if (suddenMotion || burstCountInWindow >= 3) motionStatus = 'ELEVATED';
  else if (motionScore >= motionThreshold * 0.5) motionStatus = 'MODERATE';

  return {
    motionScore,
    changedPixelRatio: Number(changedPixelRatio.toFixed(3)),
    suddenMotion,
    sustainedMotion,
    sustainedDurationSec,
    burstCountInWindow,
    motionStatus
  };
}
