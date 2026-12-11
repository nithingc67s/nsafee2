export const DEFAULT_RISK_THRESHOLDS = {
  medium: 25,
  high: 50,
  critical: 75
};

export const DEFAULT_CONFIDENCE_THRESHOLDS = {
  medium: 0.55,
  high: 0.8
};

export const EVENT_CATEGORIES = Object.freeze({
  TECHNICAL_WARNING: 'TECHNICAL_WARNING',
  BEHAVIORAL_WARNING: 'BEHAVIORAL_WARNING',
  SECURITY_VIOLATION: 'SECURITY_VIOLATION'
});

export const SIGNAL_GROUP_LABELS = Object.freeze({
  IDENTITY_PRESENCE: 'Presence & Framing',
  FACE_VISIBILITY: 'Face Visibility',
  MULTIPLE_PERSON: 'Multiple Persons',
  HEAD_ORIENTATION: 'Head Orientation',
  ATTENTION_GAZE: 'Attention & Gaze',
  MOTION_PATTERN: 'Motion Pattern',
  BODY_HAND_POSE: 'Posture & Hands',
  OBJECT_DETECTION: 'Object Indicators',
  CAMERA_INTEGRITY: 'Camera & Environment',
  AUDIO_INDICATOR: 'Audio Indicators',
  BROWSER_INTEGRITY: 'Browser Lockdown',
  SECURE_BROWSER: 'Secure Browser / SEB',
  NETWORK_CONDITION: 'Network Condition'
});

export const MATERIAL_PRESETS = Object.freeze({
  STRICT_CLOSED_BOOK: {
    id: 'STRICT_CLOSED_BOOK',
    label: 'Strict Closed Book',
    description: 'No external devices, books, notebooks, or notes permitted.',
    permittedObjects: []
  },
  CALCULATOR_ALLOWED: {
    id: 'CALCULATOR_ALLOWED',
    label: 'Calculator & Scratch Paper Allowed',
    description: 'Permits a standalone calculator and blank scratch paper; electronics remain flagged.',
    permittedObjects: ['calculator', 'paper']
  },
  OPEN_BOOK: {
    id: 'OPEN_BOOK',
    label: 'Open Book / Open Notes',
    description: 'Permits textbooks, notebooks, and printed/written paper; phones remain flagged.',
    permittedObjects: ['book', 'notebook', 'paper', 'calculator']
  },
  PROGRAMMING_LAB: {
    id: 'PROGRAMMING_LAB',
    label: 'Programming Lab Assessment',
    description: 'Permits external keyboard, mouse, notebook, and reference books; phones remain flagged.',
    permittedObjects: ['book', 'notebook', 'paper', 'headphones']
  },
  CUSTOM: {
    id: 'CUSTOM',
    label: 'Custom Policy',
    description: 'Institution-defined list of permitted exam materials.',
    permittedObjects: []
  }
});

const OBJECT_CATEGORY_ALIASES = {
  'cell phone': 'mobile_phone',
  cellphone: 'mobile_phone',
  phone: 'mobile_phone',
  smartphone: 'mobile_phone',
  mobile: 'mobile_phone',
  mobile_phone: 'mobile_phone',
  laptop: 'laptop',
  'second_screen': 'second_screen',
  tv: 'second_screen',
  monitor: 'second_screen',
  tablet: 'tablet',
  ipad: 'tablet',
  book: 'book',
  textbook: 'book',
  notebook: 'notebook',
  notes: 'notes',
  paper: 'paper',
  sheet: 'paper',
  calculator: 'calculator',
  remote: 'additional_device',
  smartwatch: 'additional_device',
  keyboard: 'additional_device',
  additional_device: 'additional_device',
  headphones: 'headphones',
  earphones: 'headphones',
  earbuds: 'headphones',
  headset: 'headphones',
  person: 'other_person',
  other_person: 'other_person'
};

export function normalizeObjectCategory(rawLabel = '') {
  const key = String(rawLabel || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  return OBJECT_CATEGORY_ALIASES[key] || key.replace(/\s+/g, '_') || 'unknown_object';
}

export function getEffectivePermittedObjects(proctoringConfig = null) {
  if (!proctoringConfig) return [];
  const explicit = Array.isArray(proctoringConfig.permittedObjects)
    ? proctoringConfig.permittedObjects.map((o) => normalizeObjectCategory(o))
    : [];
  const presetKey = proctoringConfig.materialPreset;
  if (explicit.length > 0 || presetKey === 'CUSTOM') {
    return Array.from(new Set(explicit));
  }
  const preset = MATERIAL_PRESETS[presetKey];
  return preset ? preset.permittedObjects.map((o) => normalizeObjectCategory(o)) : [];
}

export function isObjectPermitted(rawLabel, proctoringConfig = null) {
  const normalized = normalizeObjectCategory(rawLabel);
  const permitted = getEffectivePermittedObjects(proctoringConfig);
  return permitted.includes(normalized);
}

const SEVERITY_RANK = { LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 };

export const EVENT_WEIGHTS = {
  // ---- TECHNICAL WARNINGS (never auto-increment security violation count) ----
  LOW_LIGHT: {
    category: 'TECHNICAL_WARNING',
    signalGroup: 'CAMERA_INTEGRITY',
    weight: 0,
    severity: 'LOW',
    maxContribution: 0,
    cooldownMs: 18000,
    headerTitle: 'CAMERA ENVIRONMENT WARNING',
    categoryLabel: 'LOW LIGHT',
    explanation:
      'Lighting conditions are insufficient for reliable AI monitoring. Please improve the lighting and ensure your face is visible.',
    statusMessage:
      'This technical warning has been recorded. It does not automatically count as a cheating violation.'
  },
  EXCESSIVE_DARKNESS: {
    category: 'TECHNICAL_WARNING',
    signalGroup: 'CAMERA_INTEGRITY',
    weight: 0,
    severity: 'LOW',
    maxContribution: 0,
    cooldownMs: 18000,
    headerTitle: 'CAMERA ENVIRONMENT WARNING',
    categoryLabel: 'EXCESSIVE DARKNESS',
    explanation:
      'The camera image is too dark for reliable monitoring. Please turn on a nearby light source facing you.',
    statusMessage:
      'This technical warning has been recorded. It does not automatically count as a cheating violation.'
  },
  EXCESSIVE_BRIGHTNESS: {
    category: 'TECHNICAL_WARNING',
    signalGroup: 'CAMERA_INTEGRITY',
    weight: 0,
    severity: 'LOW',
    maxContribution: 0,
    cooldownMs: 20000,
    headerTitle: 'CAMERA ENVIRONMENT WARNING',
    categoryLabel: 'EXCESSIVE BRIGHTNESS / GLARE',
    explanation:
      'Strong backlight or glare is reducing camera clarity. Adjust lighting or camera angle to reduce glare.',
    statusMessage:
      'This technical warning has been recorded. It does not automatically count as a cheating violation.'
  },
  POOR_LIGHTING: {
    category: 'TECHNICAL_WARNING',
    signalGroup: 'CAMERA_INTEGRITY',
    weight: 0,
    severity: 'LOW',
    maxContribution: 0,
    cooldownMs: 18000,
    headerTitle: 'CAMERA ENVIRONMENT WARNING',
    categoryLabel: 'POOR LIGHTING',
    explanation:
      'Lighting or glare conditions are inadequate for reliable camera monitoring. Please adjust your front lighting and reduce glare.',
    statusMessage:
      'This technical warning has been recorded. It does not automatically increase misconduct risk or count as a cheating violation.'
  },
  BACKGROUND_VISIBILITY_LOW: {
    category: 'TECHNICAL_WARNING',
    signalGroup: 'CAMERA_INTEGRITY',
    weight: 0,
    severity: 'LOW',
    maxContribution: 0,
    cooldownMs: 18000,
    headerTitle: 'CAMERA ENVIRONMENT WARNING',
    categoryLabel: 'BACKGROUND VISIBILITY LOW',
    explanation:
      'The surrounding camera background appears heavily blurred, dark, or visually unclear. Please ensure your camera scene is clearly visible.',
    statusMessage:
      'This technical warning has been recorded separately from object detections and does not automatically increase misconduct risk.'
  },
  IMAGE_QUALITY_LOW: {
    category: 'TECHNICAL_WARNING',
    signalGroup: 'CAMERA_INTEGRITY',
    weight: 0,
    severity: 'LOW',
    maxContribution: 0,
    cooldownMs: 20000,
    headerTitle: 'CAMERA ENVIRONMENT WARNING',
    categoryLabel: 'IMAGE QUALITY LOW',
    explanation:
      'Overall camera sharpness or contrast is too low for reliable automated analysis. Please clean the camera lens or adjust focus.',
    statusMessage:
      'This technical warning has been recorded for transparency. It does not automatically increase misconduct risk.'
  },
  CAMERA_OBSTRUCTED: {
    category: 'TECHNICAL_WARNING',
    signalGroup: 'CAMERA_INTEGRITY',
    weight: 0,
    severity: 'HIGH',
    maxContribution: 0,
    cooldownMs: 14000,
    headerTitle: 'CAMERA ENVIRONMENT WARNING',
    categoryLabel: 'CAMERA OBSTRUCTED',
    explanation:
      'Your webcam view appears covered or blocked. Please remove any lens cover or obstruction so monitoring can continue.',
    statusMessage:
      'This technical warning has been recorded for review. It does not automatically increase misconduct risk or count as a cheating violation.'
  },
  FROZEN_FRAME: {
    category: 'TECHNICAL_WARNING',
    signalGroup: 'CAMERA_INTEGRITY',
    weight: 6,
    severity: 'MEDIUM',
    maxContribution: 12,
    cooldownMs: 18000,
    headerTitle: 'CAMERA ENVIRONMENT WARNING',
    categoryLabel: 'FROZEN CAMERA FEED',
    explanation:
      'Your camera video feed appears static or frozen. Please check your webcam connection or refresh the camera stream.',
    statusMessage:
      'This technical warning has been recorded. It does not automatically count as a cheating violation.'
  },
  POOR_CAMERA_QUALITY: {
    category: 'TECHNICAL_WARNING',
    signalGroup: 'CAMERA_INTEGRITY',
    weight: 0,
    severity: 'LOW',
    maxContribution: 0,
    cooldownMs: 20000,
    headerTitle: 'CAMERA ENVIRONMENT WARNING',
    categoryLabel: 'POOR CAMERA QUALITY',
    explanation:
      'Your webcam feed is currently blurry or low-contrast. Please clean the lens or adjust your camera framing.',
    statusMessage:
      'This technical warning has been recorded. It does not automatically count as a cheating violation.'
  },
  CAMERA_QUALITY_LOW: {
    category: 'TECHNICAL_WARNING',
    signalGroup: 'CAMERA_INTEGRITY',
    weight: 0,
    severity: 'LOW',
    maxContribution: 0,
    cooldownMs: 20000,
    headerTitle: 'CAMERA ENVIRONMENT WARNING',
    categoryLabel: 'CAMERA QUALITY LOW',
    explanation:
      'Camera clarity is currently degraded, which reduces automated confidence. Adjust lighting or camera focus when possible.',
    statusMessage:
      'This technical warning has been recorded. It does not automatically count as a cheating violation.'
  },
  LOW_CAMERA_QUALITY: {
    category: 'TECHNICAL_WARNING',
    signalGroup: 'CAMERA_INTEGRITY',
    weight: 0,
    severity: 'LOW',
    maxContribution: 0,
    cooldownMs: 20000,
    headerTitle: 'CAMERA ENVIRONMENT WARNING',
    categoryLabel: 'LOW CAMERA QUALITY',
    explanation:
      'Camera clarity is too low for reliable automated verification. Adjust lighting or camera focus; automated checks cannot confirm a clean frame until quality improves.',
    statusMessage:
      'This technical warning has been recorded for transparency. It does not automatically count as a cheating violation.'
  },
  AI_ANALYSIS_UNAVAILABLE: {
    category: 'TECHNICAL_WARNING',
    signalGroup: 'CAMERA_INTEGRITY',
    weight: 0,
    severity: 'MEDIUM',
    maxContribution: 0,
    cooldownMs: 20000,
    headerTitle: 'MONITORING SERVICE NOTICE',
    categoryLabel: 'AI ANALYSIS UNAVAILABLE',
    explanation:
      'Automated visual analysis was unavailable for this interval. Monitoring degradation is recorded transparently and is never treated as a confirmed clean verification.',
    statusMessage:
      'This technical service event has been recorded for faculty awareness. It does not count as a student violation.'
  },
  AUDIO_ANALYSIS_UNAVAILABLE: {
    category: 'TECHNICAL_WARNING',
    signalGroup: 'AUDIO_INDICATOR',
    weight: 0,
    severity: 'MEDIUM',
    maxContribution: 0,
    cooldownMs: 20000,
    headerTitle: 'AUDIO MONITORING NOTICE',
    categoryLabel: 'AUDIO ANALYSIS UNAVAILABLE',
    explanation:
      'Local microphone audio analysis could not process live audio samples (permission denied, device unavailable, muted, or suspended browser AudioContext).',
    statusMessage:
      'This technical audio event has been recorded for transparency. It does not count as a cheating violation.'
  },
  MODEL_INITIALIZATION_FAILED: {
    category: 'TECHNICAL_WARNING',
    signalGroup: 'CAMERA_INTEGRITY',
    weight: 0,
    severity: 'MEDIUM',
    maxContribution: 0,
    cooldownMs: 30000,
    headerTitle: 'MONITORING SERVICE NOTICE',
    categoryLabel: 'MODEL INITIALIZATION FAILED',
    explanation:
      'A computer-vision proctoring model failed to initialize in this environment. The session is marked as partially unverified for faculty awareness rather than clean.',
    statusMessage:
      'This technical service event has been recorded. It does not count as a student violation.'
  },
  DETECTION_SERVICE_TIMEOUT: {
    category: 'TECHNICAL_WARNING',
    signalGroup: 'CAMERA_INTEGRITY',
    weight: 0,
    severity: 'MEDIUM',
    maxContribution: 0,
    cooldownMs: 20000,
    headerTitle: 'MONITORING SERVICE NOTICE',
    categoryLabel: 'DETECTION SERVICE TIMEOUT',
    explanation:
      'The external computer-vision detection worker timed out before returning a result. Timeout intervals are recorded as monitoring gaps, never as confirmed clean frames.',
    statusMessage:
      'This technical timeout event has been recorded for faculty awareness. It does not count as a student violation.'
  },
  CAMERA_DISCONNECTED: {
    category: 'TECHNICAL_WARNING',
    signalGroup: 'CAMERA_INTEGRITY',
    weight: 10,
    severity: 'HIGH',
    maxContribution: 20,
    cooldownMs: 10000,
    headerTitle: 'CAMERA ENVIRONMENT WARNING',
    categoryLabel: 'CAMERA DISCONNECTED',
    explanation:
      'Your camera stream disconnected during the examination. Please reconnect your camera to restore monitoring.',
    statusMessage:
      'This technical warning has been recorded. It does not automatically count as a cheating violation.'
  },
  CAMERA_PERMISSION_DENIED: {
    category: 'TECHNICAL_WARNING',
    signalGroup: 'CAMERA_INTEGRITY',
    weight: 10,
    severity: 'HIGH',
    maxContribution: 20,
    cooldownMs: 12000,
    headerTitle: 'CAMERA ENVIRONMENT WARNING',
    categoryLabel: 'CAMERA PERMISSION DENIED',
    explanation:
      'Browser camera access was denied. Please enable webcam permissions if required by your examination policy.',
    statusMessage:
      'This technical warning has been recorded. It does not automatically count as a cheating violation.'
  },
  CAMERA_PERMISSION_REVOKED: {
    category: 'TECHNICAL_WARNING',
    signalGroup: 'CAMERA_INTEGRITY',
    weight: 12,
    severity: 'HIGH',
    maxContribution: 24,
    cooldownMs: 10000,
    headerTitle: 'CAMERA ENVIRONMENT WARNING',
    categoryLabel: 'CAMERA PERMISSION REVOKED',
    explanation:
      'Camera permission was revoked during the active session. Re-grant webcam access to resume continuous monitoring.',
    statusMessage:
      'This technical warning has been recorded. It does not automatically count as a cheating violation.'
  },
  FACE_NOT_VISIBLE: {
    category: 'TECHNICAL_WARNING',
    signalGroup: 'FACE_VISIBILITY',
    weight: 6,
    severity: 'MEDIUM',
    maxContribution: 18,
    cooldownMs: 12000,
    headerTitle: 'CAMERA ENVIRONMENT WARNING',
    categoryLabel: 'FACE NOT VISIBLE',
    explanation:
      'Your face is currently not clearly visible in the camera frame. Please center yourself in view of the webcam.',
    statusMessage:
      'This technical warning has been recorded. It does not automatically count as a cheating violation.'
  },
  FACE_ABSENT: {
    category: 'TECHNICAL_WARNING',
    signalGroup: 'IDENTITY_PRESENCE',
    weight: 8,
    severity: 'MEDIUM',
    maxContribution: 24,
    cooldownMs: 12000,
    headerTitle: 'CAMERA ENVIRONMENT WARNING',
    categoryLabel: 'FACE ABSENT FROM FRAME',
    explanation:
      'No face was persistently detected inside the camera view. Please return to the camera frame and ensure proper lighting.',
    statusMessage:
      'This technical warning has been recorded for review. It does not automatically count as a cheating violation.'
  },
  FACE_PARTIALLY_VISIBLE: {
    category: 'TECHNICAL_WARNING',
    signalGroup: 'FACE_VISIBILITY',
    weight: 4,
    severity: 'LOW',
    maxContribution: 12,
    cooldownMs: 14000,
    headerTitle: 'CAMERA ENVIRONMENT WARNING',
    categoryLabel: 'FACE PARTIALLY VISIBLE',
    explanation:
      'Only part of your face is visible near the edge of the camera frame. Please center your head within the webcam view.',
    statusMessage:
      'This technical warning has been recorded. It does not automatically count as a cheating violation.'
  },
  FACE_TOO_CLOSE: {
    category: 'TECHNICAL_WARNING',
    signalGroup: 'CAMERA_INTEGRITY',
    weight: 0,
    severity: 'LOW',
    maxContribution: 0,
    cooldownMs: 18000,
    headerTitle: 'CAMERA FRAMING GUIDANCE',
    categoryLabel: 'FACE TOO CLOSE',
    explanation:
      'Your face is very close to the camera lens. Please sit slightly further back so your full face and shoulders are framed.',
    statusMessage:
      'This framing guidance has been logged. It does not count as a cheating violation.'
  },
  FACE_TOO_FAR: {
    category: 'TECHNICAL_WARNING',
    signalGroup: 'CAMERA_INTEGRITY',
    weight: 0,
    severity: 'LOW',
    maxContribution: 0,
    cooldownMs: 18000,
    headerTitle: 'CAMERA FRAMING GUIDANCE',
    categoryLabel: 'FACE TOO FAR',
    explanation:
      'You appear far from the webcam, which lowers detection reliability. Please move slightly closer to the camera.',
    statusMessage:
      'This framing guidance has been logged. It does not count as a cheating violation.'
  },
  NO_FACE: {
    category: 'TECHNICAL_WARNING',
    signalGroup: 'IDENTITY_PRESENCE',
    weight: 8,
    severity: 'MEDIUM',
    maxContribution: 24,
    cooldownMs: 10000,
    headerTitle: 'CAMERA ENVIRONMENT WARNING',
    categoryLabel: 'FACE NOT VISIBLE',
    explanation:
      'No face was detected inside the camera frame. Please ensure your face remains visible and well-lit.',
    statusMessage:
      'This technical warning has been recorded. It does not automatically count as a cheating violation.'
  },
  NETWORK_INTERRUPTION: {
    category: 'TECHNICAL_WARNING',
    signalGroup: 'NETWORK_CONDITION',
    weight: 0,
    severity: 'LOW',
    maxContribution: 0,
    cooldownMs: 15000,
    headerTitle: 'CONNECTION ENVIRONMENT WARNING',
    categoryLabel: 'NETWORK INTERRUPTION',
    explanation:
      'Your network connection dropped momentarily. Your answers are backed up locally and will sync once reconnected.',
    statusMessage:
      'This technical warning has been recorded. It does not automatically count as a cheating violation.'
  },

  // ---- BEHAVIORAL EVENTS (evaluated using persistence, duration, repetition, and confidence) ----
  LOOKING_AWAY: {
    category: 'BEHAVIORAL_WARNING',
    signalGroup: 'ATTENTION_GAZE',
    weight: 6,
    severity: 'MEDIUM',
    maxContribution: 18,
    cooldownMs: 12000,
    headerTitle: 'ATTENTION WARNING',
    categoryLabel: 'ATTENTION DEVIATION INDICATOR',
    explanation:
      'Sustained attention deviation away from the screen was observed. Please keep your focus on the examination workspace.',
    statusMessage: 'An advisory behavioral indicator has been recorded for human review.'
  },
  PROLONGED_LOOKING_AWAY: {
    category: 'BEHAVIORAL_WARNING',
    signalGroup: 'ATTENTION_GAZE',
    weight: 8,
    severity: 'MEDIUM',
    maxContribution: 24,
    cooldownMs: 14000,
    headerTitle: 'ATTENTION WARNING',
    categoryLabel: 'PROLONGED LOOKING AWAY',
    explanation:
      'Sustained off-screen head orientation or eye gaze exceeded the configured persistence threshold. Please maintain focus on the examination screen.',
    statusMessage: 'An advisory behavioral indicator has been recorded for authorized faculty review.'
  },
  GAZE_DEVIATION: {
    category: 'BEHAVIORAL_WARNING',
    signalGroup: 'ATTENTION_GAZE',
    weight: 6,
    severity: 'MEDIUM',
    maxContribution: 18,
    cooldownMs: 14000,
    headerTitle: 'ATTENTION INDICATOR',
    categoryLabel: 'SUSTAINED GAZE DEVIATION',
    explanation:
      'Repeated or sustained off-screen gaze deviation was estimated alongside head orientation. Gaze estimation is probabilistic and reviewed by faculty.',
    statusMessage: 'An advisory attention indicator has been recorded for human review.'
  },
  HEAD_MOVEMENT: {
    category: 'BEHAVIORAL_WARNING',
    signalGroup: 'HEAD_ORIENTATION',
    weight: 4,
    severity: 'LOW',
    maxContribution: 12,
    cooldownMs: 14000,
    headerTitle: 'ATTENTION INDICATOR',
    categoryLabel: 'REPEATED HEAD MOVEMENT',
    explanation:
      'Repeated head orientation shifts were observed over a monitoring window. Please remain facing the examination screen.',
    statusMessage: 'An advisory behavioral indicator has been recorded.'
  },
  HEAD_ROTATION: {
    category: 'BEHAVIORAL_WARNING',
    signalGroup: 'HEAD_ORIENTATION',
    weight: 6,
    severity: 'MEDIUM',
    maxContribution: 18,
    cooldownMs: 14000,
    headerTitle: 'ATTENTION WARNING',
    categoryLabel: 'SUSTAINED HEAD ROTATION',
    explanation:
      'Sustained or repeated directional head rotation (yaw, pitch, or roll) away from the screen exceeded the configured threshold. Ordinary brief movements are not flagged.',
    statusMessage: 'An advisory head-pose indicator has been recorded for authorized faculty review.'
  },
  HEAD_ORIENTATION_DEVIATION: {
    category: 'BEHAVIORAL_WARNING',
    signalGroup: 'HEAD_ORIENTATION',
    weight: 6,
    severity: 'MEDIUM',
    maxContribution: 18,
    cooldownMs: 14000,
    headerTitle: 'ATTENTION INDICATOR',
    categoryLabel: 'SUSTAINED HEAD ORIENTATION DEVIATION',
    explanation:
      'Sustained head yaw or pitch away from the screen exceeded the configured persistence threshold.',
    statusMessage: 'An advisory behavioral indicator has been recorded for human review.'
  },
  ATTENTION_ANOMALY: {
    category: 'BEHAVIORAL_WARNING',
    signalGroup: 'ATTENTION_GAZE',
    weight: 7,
    severity: 'MEDIUM',
    maxContribution: 21,
    cooldownMs: 12000,
    headerTitle: 'ATTENTION INDICATOR',
    categoryLabel: 'ATTENTION DEVIATION INDICATOR',
    explanation:
      'Repeated attention deviations have been detected across combined head-pose and gaze indicators.',
    statusMessage: 'An advisory behavioral indicator has been recorded.'
  },
  MOUTH_OPEN_DETECTED: {
    category: 'BEHAVIORAL_WARNING',
    signalGroup: 'ATTENTION_GAZE',
    weight: 4,
    severity: 'LOW',
    maxContribution: 12,
    cooldownMs: 14000,
    headerTitle: 'MOUTH ACTIVITY INDICATOR',
    categoryLabel: 'SUSTAINED MOUTH MOVEMENT',
    explanation:
      'Sustained mouth opening or lip movement (MAR above threshold) was observed. Mouth movement alone is probabilistic and requires human review.',
    statusMessage: 'An advisory mouth-tracking indicator has been recorded for faculty review.'
  },
  SUSTAINED_SPEAKING_INDICATOR: {
    category: 'BEHAVIORAL_WARNING',
    signalGroup: 'AUDIO_INDICATOR',
    weight: 8,
    severity: 'MEDIUM',
    maxContribution: 20,
    cooldownMs: 15000,
    headerTitle: 'SPEAKING INDICATOR',
    categoryLabel: 'SUSTAINED SPEAKING ACTIVITY',
    explanation:
      'Corroborated mouth movement and local voice-band audio activity were detected without audio recording. Requires human faculty verification.',
    statusMessage: 'An advisory speaking indicator has been recorded for faculty review.'
  },
  PROLONGED_EYE_CLOSURE: {
    category: 'BEHAVIORAL_WARNING',
    signalGroup: 'ATTENTION_GAZE',
    weight: 3,
    severity: 'LOW',
    maxContribution: 9,
    cooldownMs: 18000,
    headerTitle: 'EYE BLINK INDICATOR',
    categoryLabel: 'PROLONGED EYE CLOSURE',
    explanation:
      'Eye Aspect Ratio (EAR) remained below blink threshold for an extended interval. Logged as a contextual indicator only.',
    statusMessage: 'A contextual eye-blink indicator has been logged.'
  },
  BLINK_RATE_ANOMALY: {
    category: 'BEHAVIORAL_WARNING',
    signalGroup: 'ATTENTION_GAZE',
    weight: 2,
    severity: 'LOW',
    maxContribution: 6,
    cooldownMs: 25000,
    headerTitle: 'EYE BLINK INDICATOR',
    categoryLabel: 'UNUSUAL BLINK CADENCE',
    explanation:
      'Observed blink cadence fell outside the typical baseline range (e.g., possible static screen or eye strain). Contextual indicator only.',
    statusMessage: 'A contextual blink-cadence indicator has been logged.'
  },
  FACE_OUT_OF_FRAME: {
    category: 'BEHAVIORAL_WARNING',
    signalGroup: 'IDENTITY_PRESENCE',
    weight: 6,
    severity: 'LOW',
    maxContribution: 18,
    cooldownMs: 12000,
    headerTitle: 'FRAMING INDICATOR',
    categoryLabel: 'FACE OUT OF FRAME',
    explanation:
      'Your face shifted outside the expected monitoring region. Please adjust your seating position.',
    statusMessage: 'An advisory behavioral indicator has been recorded.'
  },
  STUDENT_LEFT_FRAME: {
    category: 'BEHAVIORAL_WARNING',
    signalGroup: 'IDENTITY_PRESENCE',
    weight: 10,
    severity: 'HIGH',
    maxContribution: 25,
    cooldownMs: 15000,
    headerTitle: 'PRESENCE INDICATOR',
    categoryLabel: 'CANDIDATE LEFT CAMERA VIEW',
    explanation:
      'Sustained absence combined with preceding exit motion indicates the candidate stepped outside the camera frame.',
    statusMessage: 'An advisory presence indicator has been recorded for faculty review.'
  },
  REPEATED_MOTION: {
    category: 'BEHAVIORAL_WARNING',
    signalGroup: 'MOTION_PATTERN',
    weight: 5,
    severity: 'LOW',
    maxContribution: 15,
    cooldownMs: 15000,
    headerTitle: 'MOTION INDICATOR',
    categoryLabel: 'REPEATED MOTION DETECTED',
    explanation:
      'Repeated sudden movement bursts were detected in the camera view within the configured temporal window.',
    statusMessage: 'An advisory motion indicator has been logged for context.'
  },
  SUSTAINED_MOTION: {
    category: 'BEHAVIORAL_WARNING',
    signalGroup: 'MOTION_PATTERN',
    weight: 6,
    severity: 'MEDIUM',
    maxContribution: 18,
    cooldownMs: 15000,
    headerTitle: 'MOTION INDICATOR',
    categoryLabel: 'SUSTAINED MOTION DETECTED',
    explanation:
      'Elevated continuous movement was observed across consecutive monitoring frames.',
    statusMessage: 'An advisory motion indicator has been logged for human review.'
  },
  POSTURE_SHIFT: {
    category: 'BEHAVIORAL_WARNING',
    signalGroup: 'BODY_HAND_POSE',
    weight: 3,
    severity: 'LOW',
    maxContribution: 9,
    cooldownMs: 18000,
    headerTitle: 'POSTURE INDICATOR',
    categoryLabel: 'SIGNIFICANT POSTURE SHIFT',
    explanation:
      'A sustained leaning or repositioning shift was observed in upper-body posture landmarks. Posture shifts are contextual indicators only.',
    statusMessage: 'Contextual posture indicator recorded silently for faculty review.'
  },
  HAND_ACTIVITY_INDICATOR: {
    category: 'BEHAVIORAL_WARNING',
    signalGroup: 'BODY_HAND_POSE',
    weight: 4,
    severity: 'LOW',
    maxContribution: 12,
    cooldownMs: 18000,
    headerTitle: 'HAND ACTIVITY INDICATOR',
    categoryLabel: 'REPEATED HAND ACTIVITY',
    explanation:
      'Repeated hand movement near the face, ear, or edge of frame was detected. Hand indicators never independently imply misconduct.',
    statusMessage: 'Contextual hand activity indicator logged for human review.'
  },
  OBJECT_DETECTED: {
    category: 'BEHAVIORAL_WARNING',
    signalGroup: 'OBJECT_DETECTION',
    weight: 14,
    severity: 'HIGH',
    maxContribution: 35,
    cooldownMs: 14000,
    headerTitle: 'OBJECT DETECTION INDICATOR',
    categoryLabel: 'UNPERMITTED OBJECT INDICATOR',
    explanation:
      'A potentially unpermitted object was detected in the camera view with persistence above threshold. All object detections require human faculty verification.',
    statusMessage: 'An advisory object indicator has been recorded for faculty review.'
  },
  AUDIO_ANOMALY: {
    category: 'BEHAVIORAL_WARNING',
    signalGroup: 'AUDIO_INDICATOR',
    weight: 6,
    severity: 'MEDIUM',
    maxContribution: 18,
    cooldownMs: 16000,
    headerTitle: 'AUDIO ENVIRONMENT INDICATOR',
    categoryLabel: 'UNEXPECTED AUDIO ACTIVITY',
    explanation:
      'Sustained ambient sound energy exceeded the local acoustic threshold. No audio is recorded or transcribed; this indicator is uncertain and advisory only.',
    statusMessage: 'An advisory audio indicator has been recorded for human review.'
  },
  SUSTAINED_SPEECH_INDICATOR: {
    category: 'BEHAVIORAL_WARNING',
    signalGroup: 'AUDIO_INDICATOR',
    weight: 8,
    severity: 'MEDIUM',
    maxContribution: 20,
    cooldownMs: 18000,
    headerTitle: 'AUDIO ENVIRONMENT INDICATOR',
    categoryLabel: 'SUSTAINED VOICE-BAND ACTIVITY',
    explanation:
      'Sustained voice-frequency acoustic energy was detected locally without audio recording. This indicator is probabilistic and requires human context.',
    statusMessage: 'An advisory audio indicator has been recorded for human review.'
  },
  MULTIPLE_VOICES_INDICATOR: {
    category: 'BEHAVIORAL_WARNING',
    signalGroup: 'AUDIO_INDICATOR',
    weight: 10,
    severity: 'HIGH',
    maxContribution: 24,
    cooldownMs: 20000,
    headerTitle: 'AUDIO ENVIRONMENT INDICATOR',
    categoryLabel: 'OVERLAPPING AUDIO INDICATOR',
    explanation:
      'High-variance overlapping voice-band energy was detected locally without audio recording. Treated as an uncertain advisory indicator.',
    statusMessage: 'An advisory audio indicator has been recorded for faculty review.'
  },
  PERSON_ENTERED_FRAME: {
    category: 'BEHAVIORAL_WARNING',
    signalGroup: 'MULTIPLE_PERSON',
    weight: 12,
    severity: 'HIGH',
    maxContribution: 30,
    cooldownMs: 12000,
    headerTitle: 'PRESENCE INDICATOR',
    categoryLabel: 'PERSON ENTERED FRAME',
    explanation:
      'Another person appeared briefly in the camera background. Temporary background appearances are logged for context and reviewed by faculty.',
    statusMessage: 'A behavioral warning has been recorded for faculty review.'
  },
  ADDITIONAL_PERSON_ENTERED_FRAME: {
    category: 'BEHAVIORAL_WARNING',
    signalGroup: 'MULTIPLE_PERSON',
    weight: 12,
    severity: 'HIGH',
    maxContribution: 30,
    cooldownMs: 12000,
    headerTitle: 'ATTENTION WARNING',
    categoryLabel: 'ADDITIONAL PERSON ENTERED FRAME',
    explanation:
      'An additional person was tracked entering the camera view alongside the candidate. Brief background appearances remain subject to authorized faculty review.',
    statusMessage: 'An advisory multi-person indicator has been recorded for faculty review.'
  },
  WINDOW_BLUR: {
    category: 'BEHAVIORAL_WARNING',
    signalGroup: 'BROWSER_INTEGRITY',
    weight: 8,
    severity: 'MEDIUM',
    maxContribution: 24,
    cooldownMs: 6000,
    headerTitle: 'ATTENTION WARNING',
    categoryLabel: 'WINDOW FOCUS LOST',
    explanation:
      'The examination browser window lost focus. Please keep the examination window active until submission.',
    statusMessage: 'A behavioral warning has been recorded.'
  },
  BROWSER_FOCUS_LOST: {
    category: 'BEHAVIORAL_WARNING',
    signalGroup: 'BROWSER_INTEGRITY',
    weight: 8,
    severity: 'MEDIUM',
    maxContribution: 24,
    cooldownMs: 6000,
    headerTitle: 'ATTENTION WARNING',
    categoryLabel: 'BROWSER FOCUS LOST',
    explanation:
      'The examination browser window lost foreground focus. Please keep the examination window active.',
    statusMessage: 'A behavioral warning has been recorded.'
  },
  RIGHT_CLICK: {
    category: 'BEHAVIORAL_WARNING',
    signalGroup: 'BROWSER_INTEGRITY',
    weight: 4,
    severity: 'LOW',
    maxContribution: 12,
    cooldownMs: 5000,
    headerTitle: 'ATTENTION WARNING',
    categoryLabel: 'CONTEXT MENU BLOCKED',
    explanation: 'Right-click context menu access is disabled by your examination policy.',
    statusMessage: 'A behavioral warning has been recorded.'
  },
  PROCTOR_WARNING: {
    category: 'BEHAVIORAL_WARNING',
    signalGroup: 'BROWSER_INTEGRITY',
    weight: 0,
    severity: 'MEDIUM',
    maxContribution: 0,
    cooldownMs: 1000,
    headerTitle: 'INVIGILATOR NOTICE',
    categoryLabel: 'PROCTOR MESSAGE',
    explanation: 'Advisory warning issued by an authorized human invigilator.',
    statusMessage: 'Please follow the invigilator guidance immediately.'
  },

  // ---- SECURITY VIOLATIONS (policy-governed & high-confidence) ----
  MOBILE_PHONE_DETECTED: {
    category: 'SECURITY_VIOLATION',
    signalGroup: 'OBJECT_DETECTION',
    weight: 28,
    severity: 'CRITICAL',
    maxContribution: 56,
    cooldownMs: 12000,
    headerTitle: 'VIOLATION DETECTED',
    categoryLabel: 'MOBILE PHONE DETECTED',
    explanation:
      'An unauthorized mobile device was detected with sustained high confidence in the examination area. Subject to human faculty review.',
    statusMessage:
      'Your examination session has been flagged. Further violations may result in escalation according to examination policy.'
  },
  MULTIPLE_PERSONS_CONFIRMED: {
    category: 'SECURITY_VIOLATION',
    signalGroup: 'MULTIPLE_PERSON',
    weight: 25,
    severity: 'CRITICAL',
    maxContribution: 50,
    cooldownMs: 12000,
    headerTitle: 'VIOLATION DETECTED',
    categoryLabel: 'MULTIPLE PERSONS CONFIRMED',
    explanation:
      'Multiple individuals were persistently detected in the examination camera frame across multiple seconds.',
    statusMessage:
      'Your examination session has been flagged. Further violations may result in escalation according to examination policy.'
  },
  MULTIPLE_FACES_DETECTED: {
    category: 'SECURITY_VIOLATION',
    signalGroup: 'MULTIPLE_PERSON',
    weight: 25,
    severity: 'CRITICAL',
    maxContribution: 50,
    cooldownMs: 12000,
    headerTitle: 'VIOLATION DETECTED',
    categoryLabel: 'MULTIPLE FACES DETECTED',
    explanation:
      'More than one face was persistently detected inside the examination camera frame. All detections are probabilistic and subject to faculty review.',
    statusMessage:
      'Your examination session has been flagged for faculty review. Authorized faculty can inspect or dismiss false positives.'
  },
  MULTIPLE_FACES: {
    category: 'SECURITY_VIOLATION',
    signalGroup: 'MULTIPLE_PERSON',
    weight: 25,
    severity: 'CRITICAL',
    maxContribution: 50,
    cooldownMs: 8000,
    headerTitle: 'VIOLATION DETECTED',
    categoryLabel: 'MULTIPLE FACES DETECTED',
    explanation:
      'More than one face was detected inside the camera frame during a proctored examination.',
    statusMessage:
      'Your examination session has been flagged. Further violations may result in escalation according to examination policy.'
  },
  TAB_SWITCH: {
    category: 'SECURITY_VIOLATION',
    signalGroup: 'BROWSER_INTEGRITY',
    weight: 14,
    severity: 'HIGH',
    maxContribution: 42,
    cooldownMs: 4000,
    headerTitle: 'VIOLATION DETECTED',
    categoryLabel: 'TAB SWITCH DETECTED',
    explanation:
      'An unauthorized attempt to leave the examination environment was detected and recorded.',
    statusMessage:
      'Your examination session has been flagged. Further violations may result in escalation according to examination policy.'
  },
  FULLSCREEN_EXIT: {
    category: 'SECURITY_VIOLATION',
    signalGroup: 'BROWSER_INTEGRITY',
    weight: 15,
    severity: 'HIGH',
    maxContribution: 35,
    cooldownMs: 5000,
    headerTitle: 'VIOLATION DETECTED',
    categoryLabel: 'FULLSCREEN EXIT DETECTED',
    explanation:
      'You exited fullscreen examination mode while fullscreen monitoring was active. Please re-enter fullscreen immediately.',
    statusMessage:
      'Your examination session has been flagged. Further violations may result in escalation according to examination policy.'
  },
  UNAUTHORIZED_WINDOW_ACCESS: {
    category: 'SECURITY_VIOLATION',
    signalGroup: 'BROWSER_INTEGRITY',
    weight: 18,
    severity: 'HIGH',
    maxContribution: 40,
    cooldownMs: 6000,
    headerTitle: 'VIOLATION DETECTED',
    categoryLabel: 'UNAUTHORIZED WINDOW ACCESS',
    explanation:
      'Switching away to another application or external window was detected during the examination.',
    statusMessage:
      'Your examination session has been flagged. Further violations may result in escalation according to examination policy.'
  },
  PASTE_ATTEMPT: {
    category: 'SECURITY_VIOLATION',
    signalGroup: 'BROWSER_INTEGRITY',
    weight: 12,
    severity: 'MEDIUM',
    maxContribution: 30,
    cooldownMs: 4000,
    headerTitle: 'VIOLATION DETECTED',
    categoryLabel: 'PASTE ATTEMPT BLOCKED',
    explanation:
      'Clipboard paste was attempted while clipboard restrictions are enforced by examination policy.',
    statusMessage:
      'Your examination session has been flagged. Further violations may result in escalation according to examination policy.'
  },
  COPY_ATTEMPT: {
    category: 'SECURITY_VIOLATION',
    signalGroup: 'BROWSER_INTEGRITY',
    weight: 10,
    severity: 'MEDIUM',
    maxContribution: 25,
    cooldownMs: 4000,
    headerTitle: 'VIOLATION DETECTED',
    categoryLabel: 'COPY ATTEMPT BLOCKED',
    explanation:
      'Clipboard copy was attempted while clipboard restrictions are enforced by examination policy.',
    statusMessage:
      'Your examination session has been flagged. Further violations may result in escalation according to examination policy.'
  },
  CUT_ATTEMPT: {
    category: 'SECURITY_VIOLATION',
    signalGroup: 'BROWSER_INTEGRITY',
    weight: 10,
    severity: 'MEDIUM',
    maxContribution: 25,
    cooldownMs: 4000,
    headerTitle: 'VIOLATION DETECTED',
    categoryLabel: 'CUT ATTEMPT BLOCKED',
    explanation:
      'Clipboard cut was attempted while clipboard restrictions are enforced by examination policy.',
    statusMessage:
      'Your examination session has been flagged. Further violations may result in escalation according to examination policy.'
  },
  PRINT_ATTEMPT: {
    category: 'SECURITY_VIOLATION',
    signalGroup: 'BROWSER_INTEGRITY',
    weight: 12,
    severity: 'MEDIUM',
    maxContribution: 24,
    cooldownMs: 5000,
    headerTitle: 'VIOLATION DETECTED',
    categoryLabel: 'PRINT ATTEMPT BLOCKED',
    explanation:
      'Printing examination content is restricted by your institutional policy.',
    statusMessage:
      'Your examination session has been flagged. Further violations may result in escalation according to examination policy.'
  },
  SEB_VIOLATION: {
    category: 'SECURITY_VIOLATION',
    signalGroup: 'SECURE_BROWSER',
    weight: 25,
    severity: 'CRITICAL',
    maxContribution: 50,
    cooldownMs: 8000,
    headerTitle: 'VIOLATION DETECTED',
    categoryLabel: 'SAFE EXAM BROWSER POLICY MISMATCH',
    explanation:
      'Safe Exam Browser / kiosk lockdown verification reported a policy mismatch.',
    statusMessage:
      'Your examination session has been flagged. Further violations may result in escalation according to examination policy.'
  },
  SECURE_BROWSER_EVENT: {
    category: 'SECURITY_VIOLATION',
    signalGroup: 'SECURE_BROWSER',
    weight: 20,
    severity: 'HIGH',
    maxContribution: 40,
    cooldownMs: 8000,
    headerTitle: 'VIOLATION DETECTED',
    categoryLabel: 'SECURE BROWSER EVENT',
    explanation:
      'An integrity notification was reported by the secure examination browser environment.',
    statusMessage:
      'Your examination session has been flagged for faculty review.'
  },
  DEVTOOLS_OPEN: {
    category: 'SECURITY_VIOLATION',
    signalGroup: 'BROWSER_INTEGRITY',
    weight: 20,
    severity: 'CRITICAL',
    maxContribution: 40,
    cooldownMs: 10000,
    headerTitle: 'VIOLATION DETECTED',
    categoryLabel: 'DEVELOPER TOOLS DETECTED',
    explanation:
      'Browser developer tools interaction was detected during a locked examination.',
    statusMessage:
      'Your examination session has been flagged. Further violations may result in escalation according to examination policy.'
  }
};

export function getEventMeta(eventType, customWeights = null) {
  const base = EVENT_WEIGHTS[eventType] || {
    category: 'BEHAVIORAL_WARNING',
    signalGroup: 'BROWSER_INTEGRITY',
    weight: 5,
    severity: 'LOW',
    maxContribution: 15,
    cooldownMs: 5000,
    headerTitle: 'ATTENTION INDICATOR',
    categoryLabel: String(eventType || 'EVENT').replace(/_/g, ' '),
    explanation: `Behavioral integrity indicator: ${eventType}`,
    statusMessage: 'An advisory event has been recorded for faculty review.'
  };
  const override = customWeights && typeof customWeights === 'object' ? customWeights[eventType] : null;
  if (typeof override === 'number' && Number.isFinite(override) && override >= 0) {
    return {
      ...base,
      weight: override,
      maxContribution: Math.max(base.maxContribution, override * 3)
    };
  }
  if (override && typeof override === 'object') {
    return {
      ...base,
      ...override
    };
  }
  return base;
}

const VISUAL_SIGNAL_GROUPS = new Set([
  'IDENTITY_PRESENCE',
  'FACE_VISIBILITY',
  'MULTIPLE_PERSON',
  'HEAD_ORIENTATION',
  'ATTENTION_GAZE',
  'MOTION_PATTERN',
  'BODY_HAND_POSE',
  'OBJECT_DETECTION'
]);

const SILENT_CONTEXT_EVENTS = new Set([
  'POSTURE_SHIFT',
  'HAND_ACTIVITY_INDICATOR',
  'AUDIO_ANOMALY',
  'SUSTAINED_SPEECH_INDICATOR',
  'MULTIPLE_VOICES_INDICATOR',
  'MOUTH_OPEN_DETECTED',
  'PROLONGED_EYE_CLOSURE',
  'BLINK_RATE_ANOMALY'
]);

/**
 * Confidence-based, duration-aware, policy-aware proctoring event classifier.
 * - Technical warnings NEVER auto-increment the security violation count.
 * - Permitted objects (e.g. calculator/book in open-book exam) log silently with zero risk weight.
 * - Poor camera quality downgrades visual detections to uncertain/advisory so bad lighting never causes false violations.
 * - Low-confidence detections are recorded silently without accusatory popups.
 * - Medium-confidence detections show non-accusatory advisory warnings.
 * - High-confidence security violations increment the security violation count per policy.
 */
export function classifyProctoringEvent({
  eventType,
  confidence = 1,
  durationSeconds = 0,
  occurrenceCount = 1,
  priorCount = 0,
  customWeights = null,
  confidenceThresholds = null,
  proctoringConfig = null,
  metadata = {}
}) {
  const meta = getEventMeta(eventType, customWeights);
  const thresholds = { ...DEFAULT_CONFIDENCE_THRESHOLDS, ...(confidenceThresholds || {}) };
  const rawConf = Math.max(0, Math.min(1, Number.isFinite(Number(confidence)) ? Number(confidence) : 1));
  const dur = Math.max(0, Number(durationSeconds) || 0);
  const prev = Math.max(0, Number(priorCount) || 0);
  const occ = Math.max(1, Number(occurrenceCount) || 1);

  // Permitted object check (e.g., book/calculator in open-book or calculator-allowed exams)
  if (eventType === 'OBJECT_DETECTED' || eventType === 'MOBILE_PHONE_DETECTED') {
    const objectLabel =
      metadata?.objectCategory ||
      metadata?.objectLabel ||
      (eventType === 'MOBILE_PHONE_DETECTED' ? 'mobile_phone' : '');
    if (objectLabel && isObjectPermitted(objectLabel, proctoringConfig)) {
      const normalized = normalizeObjectCategory(objectLabel);
      return {
        category: EVENT_CATEGORIES.BEHAVIORAL_WARNING,
        signalGroup: meta.signalGroup,
        severity: 'LOW',
        confidence: rawConf,
        confidenceTier: 'LOW',
        uncertainDetection: false,
        permittedObject: true,
        actionTaken: 'SILENT_LOG',
        shouldShowModal: false,
        incrementsSecurityViolations: false,
        incrementsBehavioralWarnings: false,
        incrementsTechnicalWarnings: false,
        effectiveWeight: 0,
        headerTitle: 'PERMITTED MATERIAL',
        categoryLabel: `PERMITTED OBJECT (${normalized.toUpperCase()})`,
        explanation: `Detected "${normalized}" is permitted by this examination's material policy. Logged transparently with zero risk weight.`,
        statusMessage: 'Permitted assessment material detected; no penalty applied.'
      };
    }
  }

  // Camera quality uncertainty dampening for visual signals
  const cameraQualityScore =
    metadata && Number.isFinite(Number(metadata.cameraQualityScore))
      ? Number(metadata.cameraQualityScore)
      : 1;
  const degradedVisualContext = VISUAL_SIGNAL_GROUPS.has(meta.signalGroup) && cameraQualityScore < 0.45;
  const conf = degradedVisualContext ? Number((rawConf * 0.75).toFixed(2)) : rawConf;

  let confidenceTier = 'HIGH';
  if (conf < thresholds.medium) {
    confidenceTier = 'LOW';
  } else if (conf < thresholds.high) {
    confidenceTier = 'MEDIUM';
  }

  const uncertainDetection =
    degradedVisualContext ||
    confidenceTier !== 'HIGH' ||
    meta.signalGroup === 'AUDIO_INDICATOR' ||
    meta.signalGroup === 'BODY_HAND_POSE';

  // Low-confidence predictions always log silently to avoid false accusations
  if (confidenceTier === 'LOW') {
    return {
      category: meta.category,
      signalGroup: meta.signalGroup,
      severity: 'LOW',
      confidence: conf,
      confidenceTier: 'LOW',
      uncertainDetection: true,
      actionTaken: 'SILENT_LOG',
      shouldShowModal: false,
      incrementsSecurityViolations: false,
      incrementsBehavioralWarnings: false,
      incrementsTechnicalWarnings: false,
      effectiveWeight: 0,
      headerTitle: meta.headerTitle,
      categoryLabel: meta.categoryLabel,
      explanation: degradedVisualContext
        ? `${meta.explanation} (Recorded as an uncertain indicator due to low camera quality.)`
        : meta.explanation,
      statusMessage: 'Recorded silently for diagnostic verification.'
    };
  }

  // Technical warnings never automatically count as cheating violations
  if (meta.category === EVENT_CATEGORIES.TECHNICAL_WARNING) {
    const isServiceDegradation = [
      'AI_ANALYSIS_UNAVAILABLE',
      'AUDIO_ANALYSIS_UNAVAILABLE',
      'MODEL_INITIALIZATION_FAILED',
      'DETECTION_SERVICE_TIMEOUT'
    ].includes(eventType);
    return {
      category: EVENT_CATEGORIES.TECHNICAL_WARNING,
      signalGroup: meta.signalGroup,
      severity: meta.severity,
      confidence: conf,
      confidenceTier,
      uncertainDetection: isServiceDegradation,
      actionTaken: 'ADVISORY_WARNING',
      shouldShowModal: !isServiceDegradation,
      incrementsSecurityViolations: false,
      incrementsBehavioralWarnings: false,
      incrementsTechnicalWarnings: true,
      effectiveWeight: meta.weight,
      headerTitle: meta.headerTitle,
      categoryLabel: meta.categoryLabel,
      explanation: meta.explanation,
      statusMessage: meta.statusMessage
    };
  }

  // Behavioral events require persistence/repetition before showing a modal; posture/hand are silent context indicators
  if (meta.category === EVENT_CATEGORIES.BEHAVIORAL_WARNING) {
    const isTransientMinorMovement =
      [
        'LOOKING_AWAY',
        'PROLONGED_LOOKING_AWAY',
        'GAZE_DEVIATION',
        'HEAD_MOVEMENT',
        'HEAD_ROTATION',
        'HEAD_ORIENTATION_DEVIATION',
        'FACE_OUT_OF_FRAME',
        'REPEATED_MOTION'
      ].includes(
        eventType
      ) &&
      prev === 0 &&
      occ <= 1 &&
      dur < 4 &&
      conf < 0.85;

    if (isTransientMinorMovement) {
      return {
        category: EVENT_CATEGORIES.BEHAVIORAL_WARNING,
        signalGroup: meta.signalGroup,
        severity: 'LOW',
        confidence: conf,
        confidenceTier,
        uncertainDetection: true,
        actionTaken: 'SILENT_LOG',
        shouldShowModal: false,
        incrementsSecurityViolations: false,
        incrementsBehavioralWarnings: false,
        incrementsTechnicalWarnings: false,
        effectiveWeight: 0,
        headerTitle: meta.headerTitle,
        categoryLabel: meta.categoryLabel,
        explanation: meta.explanation,
        statusMessage: 'Brief movement logged silently without warning.'
      };
    }

    const isContextOnly = SILENT_CONTEXT_EVENTS.has(eventType);
    const objectTag =
      eventType === 'OBJECT_DETECTED' && metadata?.objectCategory
        ? ` (${String(metadata.objectCategory).replace(/_/g, ' ').toUpperCase()})`
        : '';

    return {
      category: EVENT_CATEGORIES.BEHAVIORAL_WARNING,
      signalGroup: meta.signalGroup,
      severity: degradedVisualContext && meta.severity === 'HIGH' ? 'MEDIUM' : meta.severity,
      confidence: conf,
      confidenceTier,
      uncertainDetection,
      actionTaken: 'ADVISORY_WARNING',
      shouldShowModal: !isContextOnly,
      incrementsSecurityViolations: false,
      incrementsBehavioralWarnings: true,
      incrementsTechnicalWarnings: false,
      effectiveWeight: degradedVisualContext ? Math.round(meta.weight * 0.5) : meta.weight,
      headerTitle: meta.headerTitle,
      categoryLabel: `${meta.categoryLabel}${objectTag}`,
      explanation: degradedVisualContext
        ? `${meta.explanation} (Camera quality was degraded — marked uncertain for faculty verification.)`
        : meta.explanation,
      statusMessage: meta.statusMessage
    };
  }

  // Security violations: medium confidence or degraded visual context downgrades to non-accusatory warning
  if (confidenceTier === 'MEDIUM' || degradedVisualContext) {
    return {
      category: EVENT_CATEGORIES.BEHAVIORAL_WARNING,
      signalGroup: meta.signalGroup,
      severity: 'MEDIUM',
      confidence: conf,
      confidenceTier: confidenceTier === 'HIGH' ? 'MEDIUM' : confidenceTier,
      uncertainDetection: true,
      actionTaken: 'ADVISORY_WARNING',
      shouldShowModal: true,
      incrementsSecurityViolations: false,
      incrementsBehavioralWarnings: true,
      incrementsTechnicalWarnings: false,
      effectiveWeight: Math.round(meta.weight * 0.5),
      headerTitle: 'ATTENTION WARNING',
      categoryLabel: meta.categoryLabel,
      explanation: `${meta.explanation} (Moderate confidence detection — flagged as an advisory warning rather than a confirmed violation.)`,
      statusMessage: 'An advisory warning has been recorded for human review.'
    };
  }

  return {
    category: EVENT_CATEGORIES.SECURITY_VIOLATION,
    signalGroup: meta.signalGroup,
    severity: meta.severity,
    confidence: conf,
    confidenceTier: 'HIGH',
    uncertainDetection: false,
    actionTaken: 'VIOLATION_RECORDED',
    shouldShowModal: true,
    incrementsSecurityViolations: true,
    incrementsBehavioralWarnings: false,
    incrementsTechnicalWarnings: false,
    effectiveWeight: meta.weight,
    headerTitle: meta.headerTitle,
    categoryLabel: meta.categoryLabel,
    explanation: meta.explanation,
    statusMessage: meta.statusMessage
  };
}

export function classifyRiskLevel(score, thresholds = DEFAULT_RISK_THRESHOLDS) {
  const t = { ...DEFAULT_RISK_THRESHOLDS, ...(thresholds || {}) };
  if (score >= t.critical) return 'CRITICAL';
  if (score >= t.high) return 'HIGH';
  if (score >= t.medium) return 'MEDIUM';
  return 'LOW';
}

/**
 * Explainable, configurable advisory risk engine.
 * Supports both legacy count maps and detailed event arrays (filtering out faculty-dismissed false positives).
 * Risk scores are strictly decision-support indicators for authorized faculty review —
 * never automatic proof of malpractice or automatic punishment.
 */
export function computeAdvisoryRisk(eventCountsInput, riskThreshold = 50, policy = null) {
  const customWeights = policy?.riskWeights || null;
  const thresholds = policy?.riskThresholds || DEFAULT_RISK_THRESHOLDS;
  const durationMap = { ...(policy?.durationByEvent || {}) };
  const policyVersion = policy?.policyVersion || 'v3.0';

  let counts = {};
  let dismissedCount = 0;
  let uncertainCount = 0;

  if (Array.isArray(eventCountsInput)) {
    for (const ev of eventCountsInput) {
      if (!ev) continue;
      if (ev.reviewStatus === 'DISMISSED_FALSE_POSITIVE') {
        dismissedCount += 1;
        continue;
      }
      if (ev.uncertainDetection) {
        uncertainCount += 1;
      }
      if (ev.actionTaken === 'SILENT_LOG') continue;
      const key = ev.eventType;
      if (!key) continue;
      counts[key] = (counts[key] || 0) + 1;
      if (Number(ev.durationSeconds) > 0) {
        durationMap[key] = Math.max(Number(durationMap[key] || 0), Number(ev.durationSeconds));
      }
    }
  } else {
    counts =
      eventCountsInput instanceof Map
        ? Object.fromEntries(eventCountsInput.entries())
        : { ...(eventCountsInput || {}) };
  }

  let total = 0;
  const breakdown = [];
  const signalGroupMap = new Map();

  for (const [eventType, rawCount] of Object.entries(counts)) {
    const count = Number(rawCount) || 0;
    if (count <= 0) continue;
    const meta = getEventMeta(eventType, customWeights);
    if (meta.weight <= 0) continue;

    // Diminishing weight after the first 2 occurrences prevents single-category inflation
    let points = 0;
    for (let i = 0; i < count; i += 1) {
      const factor = i < 2 ? 1 : 0.5;
      points += meta.weight * factor;
    }

    // Optional sustained duration bonus (e.g. prolonged face absence > 15s) capped safely
    const durationSec = Number(durationMap[eventType] || 0);
    if (durationSec >= 15) {
      points += Math.min(10, Math.floor(durationSec / 15) * 3);
    }

    points = Math.min(meta.maxContribution, Math.round(points));
    total += points;
    const signalGroup = meta.signalGroup || 'BROWSER_INTEGRITY';
    breakdown.push({
      eventType,
      category: meta.category,
      signalGroup,
      count,
      points,
      severity: meta.severity,
      explanation: meta.explanation
    });

    const existingGroup = signalGroupMap.get(signalGroup) || {
      signalGroup,
      label: SIGNAL_GROUP_LABELS[signalGroup] || signalGroup.replace(/_/g, ' '),
      eventCount: 0,
      points: 0,
      maxSeverity: 'LOW'
    };
    existingGroup.eventCount += count;
    existingGroup.points += points;
    if ((SEVERITY_RANK[meta.severity] || 1) > (SEVERITY_RANK[existingGroup.maxSeverity] || 1)) {
      existingGroup.maxSeverity = meta.severity;
    }
    signalGroupMap.set(signalGroup, existingGroup);
  }

  // Multi-signal event correlation (corroborates independent modalities with bounded advisory weight)
  const hasAny = (list) => list.some((t) => Number(counts[t] || 0) > 0);
  const correlationRules = [
    {
      id: 'HEAD_AND_GAZE_ALIGNMENT',
      label: 'Correlated Head Pose + Eye Gaze Deviation',
      requiredA: ['HEAD_ORIENTATION_DEVIATION', 'HEAD_ROTATION', 'HEAD_MOVEMENT'],
      requiredB: ['GAZE_DEVIATION', 'LOOKING_AWAY', 'PROLONGED_LOOKING_AWAY'],
      bonusPoints: 5,
      explanation: 'Both head orientation and eye-gaze indicators deviated away from the workspace.'
    },
    {
      id: 'ABSENCE_WITH_LOCKDOWN_BREACH',
      label: 'Correlated Face Absence + Browser Lockdown Event',
      requiredA: ['FACE_ABSENT', 'STUDENT_LEFT_FRAME'],
      requiredB: ['TAB_SWITCH', 'FULLSCREEN_EXIT', 'UNAUTHORIZED_WINDOW_ACCESS'],
      bonusPoints: 6,
      explanation: 'Sustained face absence coincided with an examination browser lockdown event.'
    },
    {
      id: 'DEVICE_WITH_ATTENTION_SHIFT',
      label: 'Correlated Unpermitted Object + Off-Screen Attention',
      requiredA: ['MOBILE_PHONE_DETECTED', 'OBJECT_DETECTED'],
      requiredB: ['HEAD_ORIENTATION_DEVIATION', 'HEAD_ROTATION', 'GAZE_DEVIATION', 'LOOKING_AWAY', 'PROLONGED_LOOKING_AWAY'],
      bonusPoints: 6,
      explanation: 'Unpermitted object indicator was corroborated by off-screen head or gaze direction.'
    },
    {
      id: 'MULTI_PERSON_WITH_SPEECH',
      label: 'Correlated Multiple Persons + Speaking Indicator',
      requiredA: [
        'MULTIPLE_PERSONS_CONFIRMED',
        'MULTIPLE_FACES_DETECTED',
        'MULTIPLE_FACES',
        'PERSON_ENTERED_FRAME',
        'ADDITIONAL_PERSON_ENTERED_FRAME'
      ],
      requiredB: ['SUSTAINED_SPEAKING_INDICATOR', 'SUSTAINED_SPEECH_INDICATOR', 'MULTIPLE_VOICES_INDICATOR'],
      bonusPoints: 8,
      explanation: 'Multiple people in frame coincided with sustained speaking or overlapping voice-band activity.'
    },
    {
      id: 'CLIPBOARD_WITH_WINDOW_SWITCH',
      label: 'Correlated Clipboard Attempt + Window/Tab Switch',
      requiredA: ['COPY_ATTEMPT', 'PASTE_ATTEMPT', 'CUT_ATTEMPT'],
      requiredB: ['TAB_SWITCH', 'WINDOW_BLUR', 'FULLSCREEN_EXIT'],
      bonusPoints: 5,
      explanation: 'Restricted clipboard activity occurred alongside a tab or window focus switch.'
    }
  ];

  const correlatedSignals = [];
  if (policy?.enableCorrelation !== false) {
    for (const rule of correlationRules) {
      if (hasAny(rule.requiredA) && hasAny(rule.requiredB)) {
        const matchedSignals = [
          ...rule.requiredA.filter((t) => Number(counts[t] || 0) > 0),
          ...rule.requiredB.filter((t) => Number(counts[t] || 0) > 0)
        ];
        total += rule.bonusPoints;
        correlatedSignals.push({
          id: rule.id,
          label: rule.label,
          bonusPoints: rule.bonusPoints,
          signals: matchedSignals,
          explanation: rule.explanation
        });
      }
    }
  }

  const monitoringGapTypes = [
    'AI_ANALYSIS_UNAVAILABLE',
    'AUDIO_ANALYSIS_UNAVAILABLE',
    'MODEL_INITIALIZATION_FAILED',
    'DETECTION_SERVICE_TIMEOUT',
    'CAMERA_DISCONNECTED',
    'CAMERA_OBSTRUCTED',
    'LOW_CAMERA_QUALITY',
    'IMAGE_QUALITY_LOW',
    'BACKGROUND_VISIBILITY_LOW',
    'POOR_LIGHTING'
  ];
  const monitoringGapsCount = monitoringGapTypes.reduce((acc, t) => acc + (Number(counts[t]) || 0), 0);
  const monitoringComplete = monitoringGapsCount === 0;

  const riskScore = Math.min(100, Math.round(total));
  const riskLevel = classifyRiskLevel(riskScore, thresholds);
  const requiresHumanReview = riskScore >= riskThreshold;
  const sortedBreakdown = breakdown.sort((a, b) => b.points - a.points);

  const summaryParts = [];
  if (sortedBreakdown.length === 0 && monitoringComplete) {
    summaryParts.push('No weighted integrity indicators recorded during verified monitoring.');
  } else if (sortedBreakdown.length === 0 && !monitoringComplete) {
    summaryParts.push(
      `No weighted behavioral violations recorded, however ${monitoringGapsCount} technical monitoring gap(s) occurred so continuous verification was incomplete.`
    );
  } else {
    const topFactors = sortedBreakdown
      .slice(0, 3)
      .map((item) => `${item.eventType.replace(/_/g, ' ')} (${item.count}x, +${item.points} pts)`)
      .join('; ');
    summaryParts.push(`Advisory risk score ${riskScore}/100 (${riskLevel}) driven by: ${topFactors}.`);
  }
  if (correlatedSignals.length > 0) {
    summaryParts.push(
      `Correlated multi-signal patterns: ${correlatedSignals.map((c) => `${c.label} (+${c.bonusPoints})`).join('; ')}.`
    );
  }
  if (!monitoringComplete && sortedBreakdown.length > 0) {
    summaryParts.push(`${monitoringGapsCount} technical/AI availability gap(s) logged separately.`);
  }
  summaryParts.push('Advisory indicator only; final academic decisions require authorized faculty review.');

  return {
    riskScore,
    riskLevel,
    policyVersion,
    advisoryOnly: true,
    dismissedCount,
    uncertainCount,
    monitoringGapsCount,
    monitoringComplete,
    correlatedSignals,
    riskSummaryExplanation: summaryParts.join(' '),
    riskBreakdown: sortedBreakdown,
    signalGroupScores: Array.from(signalGroupMap.values()).sort((a, b) => b.points - a.points),
    requiresHumanReview
  };
}

/**
 * Recomputes all session counters, eventCounts, riskScore, riskLevel, and signalGroupScores
 * directly from the session's ProctoringEvent records, automatically excluding any events
 * dismissed by Faculty as DISMISSED_FALSE_POSITIVE.
 */
export function recalculateSessionSummaryFromEvents(events = [], examProctoringConfig = null) {
  let technicalWarningsCount = 0;
  let behavioralWarningsCount = 0;
  let securityViolationsCount = 0;
  let dismissedEventsCount = 0;
  let uncertainEventsCount = 0;
  const activeCounts = {};

  for (const ev of events) {
    if (!ev) continue;
    if (ev.reviewStatus === 'DISMISSED_FALSE_POSITIVE') {
      dismissedEventsCount += 1;
      continue;
    }
    if (ev.uncertainDetection) {
      uncertainEventsCount += 1;
    }
    if (ev.actionTaken === 'SILENT_LOG') continue;

    activeCounts[ev.eventType] = (activeCounts[ev.eventType] || 0) + 1;
    if (ev.category === EVENT_CATEGORIES.TECHNICAL_WARNING) {
      technicalWarningsCount += 1;
    } else if (ev.category === EVENT_CATEGORIES.SECURITY_VIOLATION && ev.actionTaken === 'VIOLATION_RECORDED') {
      securityViolationsCount += 1;
    } else {
      behavioralWarningsCount += 1;
    }
  }

  const threshold =
    examProctoringConfig?.riskThreshold ??
    examProctoringConfig?.escalationPolicy?.flagForReviewThreshold ??
    50;
  const risk = computeAdvisoryRisk(events, threshold, {
    riskWeights: examProctoringConfig?.riskWeights || null,
    riskThresholds: examProctoringConfig?.riskThresholds || null,
    policyVersion: examProctoringConfig?.policyVersion || 'v3.0'
  });

  return {
    technicalWarningsCount,
    behavioralWarningsCount,
    securityViolationsCount,
    dismissedEventsCount,
    uncertainEventsCount,
    monitoringGapsCount: risk.monitoringGapsCount,
    monitoringComplete: risk.monitoringComplete,
    correlatedSignals: risk.correlatedSignals,
    riskSummaryExplanation: risk.riskSummaryExplanation,
    activeCounts,
    riskScore: risk.riskScore,
    riskLevel: risk.riskLevel,
    riskBreakdown: risk.riskBreakdown,
    signalGroupScores: risk.signalGroupScores,
    requiresHumanReview: risk.requiresHumanReview
  };
}
