"""
NSAFEE Dedicated Computer Vision Microservice (Dlib + Ultralytics YOLOv8)
Provides server-side frame inference when PROCTORING_VISION_WORKER_URL is configured:
  1. Face Detection using Dlib HOG frontal face detector
  2. 68-Point Facial Landmarks (shape_predictor_68_face_landmarks.dat)
  3. Blink Detection (Eye Aspect Ratio - EAR)
  4. Mouth Tracking (Mouth Aspect Ratio - MAR)
  5. Eye Gaze Detection (Pupil/Iris centroid normalization inside Dlib eye contours)
  6. 3D Head Pose Estimation (OpenCV solvePnP -> Yaw, Pitch, Roll)
  7. Object Detection using Ultralytics YOLOv8 (yolov8n.pt)

Frames are decoded strictly in-memory and discarded immediately after inference.
Zero video or frame data is written to disk.
"""

import base64
import math
import os
from typing import Any, Dict, List

import cv2
import dlib
import numpy as np
from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel
from ultralytics import YOLO

app = FastAPI(title="NSAFEE Dlib + YOLOv8 Proctoring Vision Worker", version="3.0.0")

WORKER_SECRET = os.getenv("PROCTORING_VISION_WORKER_SECRET", "")
LANDMARK_MODEL_PATH = os.getenv(
    "DLIB_LANDMARK_MODEL_PATH", "shape_predictor_68_face_landmarks.dat"
)
YOLO_MODEL_PATH = os.getenv("YOLO_MODEL_PATH", "yolov8n.pt")

face_detector = dlib.get_frontal_face_detector()
landmark_predictor = (
    dlib.shape_predictor(LANDMARK_MODEL_PATH)
    if os.path.exists(LANDMARK_MODEL_PATH)
    else None
)
yolo_model = YOLO(YOLO_MODEL_PATH)

MONITORED_YOLO_CLASSES = {
    "cell phone",
    "laptop",
    "tv",
    "book",
    "remote",
    "keyboard",
    "person",
}

MODEL_3D_POINTS = np.array(
    [
        (0.0, 0.0, 0.0),          # Nose tip (30)
        (0.0, -330.0, -65.0),     # Chin (8)
        (-225.0, 170.0, -135.0),  # Left eye left corner (36)
        (225.0, 170.0, -135.0),   # Right eye right corner (45)
        (-150.0, -150.0, -125.0), # Left mouth corner (48)
        (150.0, -150.0, -125.0),  # Right mouth corner (54)
    ],
    dtype="double",
)


class AnalyzeRequest(BaseModel):
    imageBase64: str


def dist(p1, p2) -> float:
    return math.hypot(p1[0] - p2[0], p1[1] - p2[1])


def compute_ear(pts: List[tuple]) -> float:
    a = dist(pts[1], pts[5])
    b = dist(pts[2], pts[4])
    c = dist(pts[0], pts[3])
    return (a + b) / (2.0 * max(c, 1e-5))


def compute_mar(inner_pts: List[tuple]) -> float:
    # Inner lip landmarks 60..67 (8 points)
    v1 = dist(inner_pts[1], inner_pts[7])
    v2 = dist(inner_pts[2], inner_pts[6])
    v3 = dist(inner_pts[3], inner_pts[5])
    horiz = dist(inner_pts[0], inner_pts[4])
    return (v1 + v2 + v3) / (3.0 * max(horiz, 1e-5))


def estimate_eye_gaze(gray: np.ndarray, eye_pts: List[tuple]) -> float:
    xs = [p[0] for p in eye_pts]
    ys = [p[1] for p in eye_pts]
    min_x, max_x = max(0, min(xs)), min(gray.shape[1] - 1, max(xs))
    min_y, max_y = max(0, min(ys)), min(gray.shape[0] - 1, max(ys))
    if max_x - min_x < 6 or max_y - min_y < 4:
        return 0.5
    roi = gray[min_y:max_y, min_x:max_x]
    _, thresh = cv2.threshold(roi, 55, 255, cv2.THRESH_BINARY_INV)
    moments = cv2.moments(thresh)
    if moments["m00"] <= 1e-5:
        return 0.5
    cx = moments["m10"] / moments["m00"]
    return float(max(0.0, min(1.0, cx / max(1, (max_x - min_x)))))


def estimate_head_pose(landmarks: List[tuple], frame_shape) -> Dict[str, float]:
    h, w = frame_shape[:2]
    image_pts = np.array(
        [
            landmarks[30],
            landmarks[8],
            landmarks[36],
            landmarks[45],
            landmarks[48],
            landmarks[54],
        ],
        dtype="double",
    )
    focal = w
    center = (w / 2.0, h / 2.0)
    cam_matrix = np.array(
        [[focal, 0, center[0]], [0, focal, center[1]], [0, 0, 1]], dtype="double"
    )
    dist_coeffs = np.zeros((4, 1))
    ok, rot_vec, _ = cv2.solvePnP(
        MODEL_3D_POINTS, image_pts, cam_matrix, dist_coeffs, flags=cv2.SOLVEPNP_ITERATIVE
    )
    if not ok:
        return {"yaw": 0.0, "pitch": 0.0, "roll": 0.0}
    rot_mat, _ = cv2.Rodrigues(rot_vec)
    angles, _, _, _, _, _ = cv2.RQDecomp3x3(rot_mat)
    return {
        "pitch": round(float(angles[0]), 1),
        "yaw": round(float(angles[1]), 1),
        "roll": round(float(angles[2]), 1),
    }


@app.get("/health")
def health():
    return {
        "status": "ok",
        "engine": "DLIB_YOLO_WORKER",
        "dlibFaceDetector": True,
        "dlibLandmarks68": landmark_predictor is not None,
        "yoloModel": YOLO_MODEL_PATH,
    }


@app.post("/analyze")
def analyze_frame(
    payload: AnalyzeRequest, x_worker_secret: str = Header(default="")
) -> Dict[str, Any]:
    if WORKER_SECRET and x_worker_secret != WORKER_SECRET:
        raise HTTPException(status_code=401, detail="Unauthorized worker secret")

    raw_b64 = payload.imageBase64.split(",")[-1]
    img_bytes = base64.b64decode(raw_b64)
    np_arr = np.frombuffer(img_bytes, np.uint8)
    frame = cv2.imdecode(np_arr, cv2.IMREAD_COLOR)
    if frame is None:
        raise HTTPException(status_code=400, detail="Invalid image frame")

    h, w = frame.shape[:2]
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)

    # 1. Face Detection using Dlib
    faces = face_detector(gray, 0)
    face_count = len(faces)
    face_box = None
    ear = 0.3
    mar = 0.1
    mouth_open = False
    eyes_closed = False
    gaze_dir = "CENTER"
    gaze_deviated = False
    head_pose = {"available": False, "yaw": 0.0, "pitch": 0.0, "roll": 0.0}

    if face_count >= 1:
        f = faces[0]
        face_box = {
            "x": round(f.left() / w, 3),
            "y": round(f.top() / h, 3),
            "w": round(f.width() / w, 3),
            "h": round(f.height() / h, 3),
        }
        if landmark_predictor is not None:
            shape = landmark_predictor(gray, f)
            pts = [(shape.part(i).x, shape.part(i).y) for i in range(68)]
            left_ear = compute_ear(pts[36:42])
            right_ear = compute_ear(pts[42:48])
            ear = round((left_ear + right_ear) / 2.0, 3)
            eyes_closed = ear < 0.21

            mar = round(compute_mar(pts[60:68]), 3)
            mouth_open = mar > 0.36

            g_left = estimate_eye_gaze(gray, pts[36:42])
            g_right = estimate_eye_gaze(gray, pts[42:48])
            g_avg = (g_left + g_right) / 2.0
            if g_avg < 0.34:
                gaze_dir = "LEFT"
                gaze_deviated = True
            elif g_avg > 0.66:
                gaze_dir = "RIGHT"
                gaze_deviated = True

            pose = estimate_head_pose(pts, frame.shape)
            head_pose = {"available": True, **pose, "confidence": 0.88}

    # 2. Object Detection using YOLOv8
    yolo_results = yolo_model.predict(frame, verbose=False, conf=0.42)[0]
    objects = []
    for box in yolo_results.boxes:
        cls_id = int(box.cls[0])
        label = str(yolo_model.names.get(cls_id, "")).lower()
        if label not in MONITORED_YOLO_CLASSES:
            continue
        x1, y1, x2, y2 = box.xyxy[0].tolist()
        objects.append(
            {
                "category": label,
                "rawLabel": label,
                "confidence": round(float(box.conf[0]), 2),
                "boundingBox": {
                    "x": round(x1 / w, 3),
                    "y": round(y1 / h, 3),
                    "w": round((x2 - x1) / w, 3),
                    "h": round((y2 - y1) / h, 3),
                },
                "source": "python-ultralytics-yolo",
                "modelName": os.path.basename(YOLO_MODEL_PATH),
                "modelVersion": "yolov8",
            }
        )

    return {
        "engine": "DLIB_YOLO_WORKER",
        "face": {
            "faceCount": face_count,
            "confidence": 0.9 if face_count > 0 else 0.85,
            "boundingBox": face_box,
            "source": "python-dlib-hog",
            "modelName": "dlib_frontal_face_detector",
            "modelVersion": "19.24",
        },
        "biometrics": {
            "available": landmark_predictor is not None and face_count == 1,
            "ear": ear,
            "eyesClosed": eyes_closed,
            "mar": mar,
            "mouthOpen": mouth_open,
            "gazeDirection": gaze_dir,
            "gazeDeviated": gaze_deviated,
            "headPose": head_pose,
        },
        "objects": objects,
    }
