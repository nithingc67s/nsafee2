/**
 * Server-side HTTP client for the optional Python Dlib + Ultralytics YOLOv8 Vision Worker.
 * When PROCTORING_VISION_WORKER_URL is configured and reachable, NSAFEE delegates frame
 * inference to Dlib (68-point landmarks, EAR, MAR, gaze, PnP head pose) + YOLOv8.
 * When unset or unavailable, NSAFEE transparently reports BROWSER_LANDMARKER_PIPELINE so
 * the candidate browser executes its local 478-point FaceLandmarker + ObjectDetector pipeline.
 */

const WORKER_TIMEOUT_MS = 4500;

export function getVisionWorkerConfig() {
  const url = String(process.env.PROCTORING_VISION_WORKER_URL || '').trim().replace(/\/+$/, '');
  const secret = String(process.env.PROCTORING_VISION_WORKER_SECRET || '').trim();
  return { url, secret, configured: Boolean(url) };
}

export async function checkVisionWorkerHealth() {
  const { url, configured } = getVisionWorkerConfig();
  if (!configured) {
    return {
      workerConfigured: false,
      workerHealthy: false,
      activeEngine: 'BROWSER_LANDMARKER_PIPELINE',
      capabilities: {
        faceDetection: 'Browser BlazeFace + 478-Point FaceLandmarker (Dlib-68 compatible)',
        eyeGaze: 'Iris Centroid + ARKit Blendshape Gaze Vector',
        mouthTracking: 'Inner-Lip MAR + JawOpen Blendshape',
        blinkDetection: 'Soukupova-Cech EAR + EyeBlink Blendshape',
        headPose: '3D Transformation Matrix Euler (Yaw/Pitch/Roll)',
        objectDetection: 'MediaPipe EfficientDet-Lite0 (YOLO-compatible COCO classes)',
        audioDetection: 'Local Web Audio API Calibrated Voice-Band Detector'
      },
      externalWorkerHint:
        'Set PROCTORING_VISION_WORKER_URL to connect the Python Dlib + Ultralytics YOLOv8 microservice (services/vision_worker/app.py).'
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch(`${url}/health`, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    return {
      workerConfigured: true,
      workerHealthy: true,
      activeEngine: 'DLIB_YOLO_WORKER',
      workerInfo: body,
      capabilities: {
        faceDetection: 'Python Dlib HOG Frontal Face + 68-Point Shape Predictor',
        eyeGaze: 'Dlib Eye Contour Pupil Normalization',
        mouthTracking: 'Dlib 68-Point MAR (Landmarks 60-67)',
        blinkDetection: 'Dlib 68-Point EAR (Landmarks 36-47)',
        headPose: 'OpenCV solvePnP + RQDecomp3x3 (Yaw/Pitch/Roll)',
        objectDetection: `Ultralytics ${body.yoloModel || 'YOLOv8'}`,
        audioDetection: 'Local Web Audio API Calibrated Voice-Band Detector'
      }
    };
  } catch {
    return {
      workerConfigured: true,
      workerHealthy: false,
      activeEngine: 'BROWSER_LANDMARKER_PIPELINE',
      externalWorkerHint: 'Configured Dlib+YOLO worker is unreachable; using local browser pipeline.'
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function analyzeFrameWithVisionWorker(imageBase64) {
  const { url, secret, configured } = getVisionWorkerConfig();
  if (!configured) {
    return { workerAvailable: false, engine: 'BROWSER_LANDMARKER_PIPELINE' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), WORKER_TIMEOUT_MS);
  try {
    const res = await fetch(`${url}/analyze`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(secret ? { 'X-Worker-Secret': secret } : {})
      },
      body: JSON.stringify({ imageBase64 }),
      signal: controller.signal
    });
    if (!res.ok) {
      return {
        workerAvailable: false,
        failureReason: 'UNAVAILABLE',
        statusCode: res.status,
        errorMessage: `Vision worker responded with HTTP ${res.status}.`,
        engine: 'BROWSER_LANDMARKER_PIPELINE'
      };
    }
    const data = await res.json();
    return { workerAvailable: true, ...data };
  } catch (err) {
    const isTimeout = err?.name === 'AbortError';
    return {
      workerAvailable: false,
      failureReason: isTimeout ? 'TIMEOUT' : 'UNAVAILABLE',
      errorMessage: isTimeout
        ? `Vision worker timed out after ${WORKER_TIMEOUT_MS}ms.`
        : err?.message || 'Vision worker unreachable.',
      engine: 'BROWSER_LANDMARKER_PIPELINE'
    };
  } finally {
    clearTimeout(timer);
  }
}
