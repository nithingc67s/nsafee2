/**
 * NSAFEE Camera & Frame Quality Analyzer
 * Deterministic, canvas-based technical diagnostics strictly separated from behavioral integrity signals.
 * Detects: camera obstruction, frozen feed, low light, excessive darkness, excessive glare/brightness,
 * and low contrast / blurry frames.
 */

export function analyzeFrameQualityFromRgba(rgba, width, height, prevState = {}, options = {}) {
  const pixelCount = Math.max(1, width * height);
  const grayscale = new Uint8Array(pixelCount);

  // Center region (approximate student face zone: 25%..75% X, 15%..80% Y) vs outer background ring
  const cMinX = Math.floor(width * 0.25);
  const cMaxX = Math.ceil(width * 0.75);
  const cMinY = Math.floor(height * 0.15);
  const cMaxY = Math.ceil(height * 0.8);

  let sumLuma = 0;
  let sumSq = 0;
  let brightPixels = 0;
  let darkPixels = 0;

  let centerSum = 0;
  let centerSq = 0;
  let centerCount = 0;

  let bgSum = 0;
  let bgSq = 0;
  let bgCount = 0;

  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x += 1) {
      const p = rowOffset + x;
      const i = p * 4;
      const r = rgba[i] || 0;
      const g = rgba[i + 1] || 0;
      const b = rgba[i + 2] || 0;
      const luma = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
      grayscale[p] = luma;
      sumLuma += luma;
      sumSq += luma * luma;
      if (luma >= 238) brightPixels += 1;
      if (luma <= 18) darkPixels += 1;

      const inCenter = x >= cMinX && x < cMaxX && y >= cMinY && y < cMaxY;
      if (inCenter) {
        centerSum += luma;
        centerSq += luma * luma;
        centerCount += 1;
      } else {
        bgSum += luma;
        bgSq += luma * luma;
        bgCount += 1;
      }
    }
  }

  const avgLuma = sumLuma / pixelCount;
  const variance = Math.max(0, sumSq / pixelCount - avgLuma * avgLuma);
  const contrast = Math.sqrt(variance);

  const centerAvgLuma = centerCount > 0 ? centerSum / centerCount : avgLuma;
  const centerContrast =
    centerCount > 0 ? Math.sqrt(Math.max(0, centerSq / centerCount - centerAvgLuma * centerAvgLuma)) : contrast;

  const backgroundAvgLuma = bgCount > 0 ? bgSum / bgCount : avgLuma;
  const backgroundContrast =
    bgCount > 0 ? Math.sqrt(Math.max(0, bgSq / bgCount - backgroundAvgLuma * backgroundAvgLuma)) : contrast;

  // Spatial gradient sharpness across full frame, center face region, and surrounding background
  let edgeSum = 0;
  let edgeSamples = 0;
  let centerEdgeSum = 0;
  let centerEdgeSamples = 0;
  let bgEdgeSum = 0;
  let bgEdgeSamples = 0;

  for (let y = 0; y < height - 1; y += 1) {
    const rowOffset = y * width;
    for (let x = 0; x < width - 1; x += 1) {
      const idx = rowOffset + x;
      const cur = grayscale[idx];
      const grad = Math.abs(cur - grayscale[idx + 1]) + Math.abs(cur - grayscale[idx + width]);
      edgeSum += grad;
      edgeSamples += 2;

      const inCenter = x >= cMinX && x < cMaxX && y >= cMinY && y < cMaxY;
      if (inCenter) {
        centerEdgeSum += grad;
        centerEdgeSamples += 2;
      } else {
        bgEdgeSum += grad;
        bgEdgeSamples += 2;
      }
    }
  }
  const sharpness = edgeSamples > 0 ? edgeSum / edgeSamples : 0;
  const centerSharpness = centerEdgeSamples > 0 ? centerEdgeSum / centerEdgeSamples : sharpness;
  const backgroundSharpness = bgEdgeSamples > 0 ? bgEdgeSum / bgEdgeSamples : sharpness;

  // Frozen frame detection via frame-to-frame static delta
  let consecutiveStaticFrames = 0;
  if (prevState?.grayscale && prevState.grayscale.length === pixelCount) {
    let diffSum = 0;
    for (let p = 0; p < pixelCount; p += 1) {
      diffSum += Math.abs(grayscale[p] - prevState.grayscale[p]);
    }
    const meanDiff = diffSum / pixelCount;
    if (meanDiff < 0.8) {
      consecutiveStaticFrames = (Number(prevState.consecutiveStaticFrames) || 0) + 1;
    }
  }

  const darkRatio = darkPixels / pixelCount;
  const brightRatio = brightPixels / pixelCount;

  const cameraObstructed =
    (avgLuma < 14 && contrast < 6) || (contrast < 2.2 && sharpness < 1.2 && avgLuma < 220);
  const glareDetected = !cameraObstructed && (avgLuma > 235 || (brightRatio > 0.42 && contrast < 26));
  const excessiveBrightness = glareDetected || (brightRatio > 0.78 && contrast < 16);
  const excessiveDarkness = !cameraObstructed && (avgLuma < 28 || darkRatio > 0.82);
  const lowLight = !cameraObstructed && !excessiveDarkness && avgLuma < 52;
  const poorLighting = lowLight || excessiveDarkness || glareDetected;
  const frozenFrame = !cameraObstructed && consecutiveStaticFrames >= 4;

  // Distinguish blurred/unreliable surrounding background from whole-frame low image quality.
  // Does NOT require an empty background unless explicitly configured via options.requireEmptyBackground.
  const faceRegionVisible =
    !cameraObstructed && !excessiveDarkness && centerAvgLuma >= 38 && centerContrast >= 12 && centerSharpness >= 3.0;
  const backgroundVisibilityLow =
    !cameraObstructed &&
    !poorLighting &&
    faceRegionVisible &&
    (backgroundSharpness < 2.2 || (backgroundContrast < 8.5 && backgroundSharpness < 3.0) || backgroundAvgLuma < 26);

  const poorQuality =
    !cameraObstructed &&
    !excessiveDarkness &&
    !excessiveBrightness &&
    !backgroundVisibilityLow &&
    (contrast < 10 || sharpness < 2.5);

  let status = 'GOOD';
  if (cameraObstructed) status = 'OBSTRUCTED';
  else if (frozenFrame) status = 'FROZEN';
  else if (excessiveDarkness) status = 'EXCESSIVE_DARKNESS';
  else if (excessiveBrightness) status = 'EXCESSIVE_BRIGHTNESS';
  else if (lowLight) status = 'LOW_LIGHT';
  else if (backgroundVisibilityLow) status = 'BACKGROUND_LOW_VISIBILITY';
  else if (poorQuality) status = 'POOR_QUALITY';

  let backgroundVisibilityStatus = 'CLEAR';
  if (cameraObstructed) backgroundVisibilityStatus = 'OBSTRUCTED';
  else if (poorLighting) backgroundVisibilityStatus = 'POOR_LIGHTING';
  else if (backgroundVisibilityLow) backgroundVisibilityStatus = 'BLURRED_OR_LOW';
  else if (poorQuality) backgroundVisibilityStatus = 'LOW_IMAGE_QUALITY';

  // Normalized 0..1 technical quality score
  let score = 1.0;
  if (cameraObstructed) score = 0.05;
  else if (frozenFrame) score = 0.25;
  else {
    if (excessiveDarkness || excessiveBrightness) score -= 0.55;
    else if (lowLight) score -= 0.3;
    if (backgroundVisibilityLow) score -= 0.2;
    if (poorQuality) score -= 0.25;
    if (contrast < 18) score -= 0.1;
  }
  const cameraQualityScore = Number(Math.max(0, Math.min(1, score)).toFixed(2));

  return {
    status,
    cameraQualityScore,
    avgLuma: Number(avgLuma.toFixed(1)),
    contrast: Number(contrast.toFixed(1)),
    sharpness: Number(sharpness.toFixed(1)),
    glareRatio: Number(brightRatio.toFixed(3)),
    glareDetected,
    backgroundAvgLuma: Number(backgroundAvgLuma.toFixed(1)),
    backgroundContrast: Number(backgroundContrast.toFixed(1)),
    backgroundSharpness: Number(backgroundSharpness.toFixed(1)),
    centerSharpness: Number(centerSharpness.toFixed(1)),
    faceRegionVisible,
    backgroundVisibilityStatus,
    backgroundVisibilityLow,
    requireEmptyBackground: Boolean(options?.requireEmptyBackground),
    poorLighting,
    lowLight,
    excessiveDarkness,
    excessiveBrightness,
    poorQuality,
    imageQualityLow: poorQuality,
    cameraObstructed,
    frozenFrame,
    grayscale,
    consecutiveStaticFrames
  };
}
