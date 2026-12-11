# NSAFEE AI Proctoring & Examination Integrity Architecture

## 1. Philosophy & Ethical Guardrails
NSAFEE's AI proctoring subsystem is designed as a **modular, multi-signal, privacy-first, explainable decision-support engine**.
- **Probabilistic Indicators Only**: Computer vision, facial biometrics, motion, object, and local acoustic modules emit probabilistic indicators — never automatic proof of cheating, intent, or misconduct.
- **No Automated Punishment**: The platform never auto-fails, deducts marks, or invalidates an attempt solely from AI output. All integrity decisions require explicit human review by authorized Faculty or Administrators.
- **Technical vs. Behavioral Separation**: Camera obstructions, frozen feeds, poor lighting, excessive glare, framing distance, and network drops are classified as `TECHNICAL_WARNING` with neutral corrective guidance and never automatically increment security violation counts.
- **Privacy by Architecture**: Video frames and audio buffers are processed transiently in memory only. Raw video and raw audio are never recorded, stored to disk, or transcribed.

---

## 2. Dual-Engine Vision & Audio Architecture

NSAFEE implements a **Dual-Engine Architecture** covering all 7 required integrity capabilities:
1. **Face Detection (Dlib HOG / MediaPipe BlazeFace)**
2. **Eye Gaze Detection (Dlib Eye-Pupil / 478-Point Iris + ARKit Blendshapes)**
3. **Mouth Tracking (Mouth Aspect Ratio — MAR + Speaking Cadence)**
4. **Blink Detection (Soukupová & Čech Eye Aspect Ratio — EAR + Blinks/Min + Prolonged Eye Closure)**
5. **Head Pose Estimation (3D Yaw / Pitch / Roll via OpenCV `solvePnP` or 4x4 Transformation Matrix)**
6. **Object Detection (Ultralytics YOLOv8 COCO / MediaPipe EfficientDet-Lite0)**
7. **Calibrated Local Audio Detection (Web Audio API Adaptive Noise Floor + 300–3400 Hz Vocal Band + ZCR + 1.5s Hangover Buffer)**

### Engine A: Optional Python Dlib + Ultralytics YOLOv8 Microservice (`services/vision_worker/app.py`)
When deployed alongside a Python runtime with `dlib`, `opencv-python-headless`, and `ultralytics`:
- Runs `dlib.get_frontal_face_detector()` and `dlib.shape_predictor('shape_predictor_68_face_landmarks.dat')` for 68-point EAR blink, MAR mouth, pupil-centroid gaze, and `cv2.solvePnP` 3D head pose.
- Runs `ultralytics.YOLO('yolov8n.pt')` for COCO object detection (`cell phone`, `book`, `laptop`, `tv`, `remote`, `person`).
- Configured via `PROCTORING_VISION_WORKER_URL` and optional `PROCTORING_VISION_WORKER_SECRET` in `.env`.
- Checked automatically via `GET /api/proctoring/vision/status` and bridged via `POST /api/proctoring/vision/analyze`.

### Engine B: Zero-Config Browser-Native 478-Landmark Biometrics & EfficientDet Pipeline (Always Ready)
When `PROCTORING_VISION_WORKER_URL` is not configured, NSAFEE runs completely out-of-the-box in the browser:
```
Camera Feed (Local MediaStream) + Microphone (Local Web Audio API)
  -> Stage 1: Camera Quality & Environment Integrity (cameraQualityAnalyzer.js)
       Brightness, Glare, Contrast, Sharpness, Obstruction, Frozen Frame
  -> Stage 2: Dedicated Motion & Grid Optical Flow (motionAnalyzer.js)
       4x3 Spatial Grid Frame-Diff, Head/Edge Motion, Sudden Bursts, Sustained Motion
  -> Stage 3: Local Multi-Model Inference (visionPipeline.js + facialBiometrics.js)
       - BlazeFace Short Range: Face presence, framing, multiple faces
       - FaceLandmarker (478 3D Landmarks + 52 ARKit Blendshapes + 4x4 Matrix):
           * EAR Blink Detection (Dlib-68 mapped eye contours [33,160,158,133,153,144] & [362,385,387,263,373,380])
           * MAR Mouth Tracking (inner-lip landmarks [13,14,78,308,82,87,312,317] + jawOpen)
           * Iris Eye Gaze (iris centers 468/473 normalized inside eye corners + eyeLook*)
           * 3D Head Pose Estimation (yaw, pitch, roll in degrees)
       - EfficientDet-Lite0 (COCO classes): Policy-filtered object detection
       - HandLandmarker: Contextual hand/posture activity indicators
  -> Stage 4: Calibrated Local Audio Detection (audioAnalyzer.js, 400ms live loop)
       - Explicit AudioContext.resume() for Chromium autoplay compatibility
       - Adaptive ambient noise-floor calibration (EMA)
       - RMS energy + 300–3400 Hz vocal-band ratio + Zero-Crossing Rate (ZCR)
       - 1.5s hangover buffer so pauses between spoken words sustain detection
       - Live volume level meter in both Readiness Screen and Floating Proctor Panel
  -> Stage 5: Temporal Behavioral Engine (temporalEngine.js)
       Persistence timers, sliding repetition windows, mouth+audio corroboration, cooldowns, quality dampening
  -> Stage 6: Server-Authoritative Classification & Explainable Risk Engine (riskEngine.js)
       Confidence tiering, permitted-object silencing, signal-group breakdown, human-review queue
  -> Stage 7: Faculty Live Monitoring Dashboard & Event Timeline (ProctoringPages.jsx)
       Real-time WebSocket feed, search/filter/sort, biometric telemetry, per-event Review / Dismiss / Escalate
```

---

## 3. Running the Optional Python Dlib + YOLOv8 Worker
```bash
cd services/vision_worker
pip install -r requirements.txt
# Download shape_predictor_68_face_landmarks.dat into services/vision_worker/
export DLIB_LANDMARK_MODEL=./shape_predictor_68_face_landmarks.dat
export YOLO_MODEL_NAME=yolov8n.pt
export VISION_WORKER_SECRET=replace-with-shared-secret
uvicorn app:app --host 127.0.0.1 --port 8001
```
Then set in the NSAFEE root `.env`:
```env
PROCTORING_VISION_WORKER_URL=http://127.0.0.1:8001
PROCTORING_VISION_WORKER_SECRET=replace-with-shared-secret
```
Verify status at `GET /api/proctoring/vision/status`.

---

## 4. Configurable Policy, Explainable Risk & Governance
- **Material Presets**: `STRICT_CLOSED_BOOK`, `CALCULATOR_ALLOWED`, `OPEN_BOOK`, `PROGRAMMING_LAB`, or `CUSTOM` permitted objects.
- **Permitted Object Handling**: Allowed objects log silently with `effectiveWeight: 0`, `actionTaken: 'SILENT_LOG'`, and zero student interruption.
- **Camera Quality Dampening**: When `cameraQualityScore < 0.45`, visual detections are marked `uncertainDetection: true` and downgraded to advisory notices.
- **Live False-Positive Dismissal**: Faculty can mark any timeline event `REVIEWED`, `DISMISSED_FALSE_POSITIVE`, or `ESCALATED` with notes, immediately recalculating session risk and writing an immutable `AuditLog` record.
- **Browser vs. OS Security Boundary**: Standard browsers monitor fullscreen exits, tab switches, window blur, and clipboard events, but cannot enforce OS-level application lockdown without **Safe Exam Browser (SEB)** or an institutional kiosk.
