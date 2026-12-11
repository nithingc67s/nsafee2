import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../../config/env.js';
import { geminiProvider, normalizeAudioMimeType } from '../ai/geminiProvider.js';

export const MAX_AUDIO_FILE_BYTES = 15 * 1024 * 1024; // 15 MB
export const MIN_AUDIO_FILE_BYTES = 100; // 100 bytes

export const ALLOWED_AUDIO_MIME_TYPES = new Set([
  'audio/webm',
  'audio/wav',
  'audio/x-wav',
  'audio/mpeg',
  'audio/mp3',
  'audio/ogg',
  'audio/mp4',
  'audio/x-m4a',
  'audio/m4a',
  'audio/flac',
  'video/webm'
]);

export const SUPPORTED_VOICE_LANGUAGES = new Set([
  'en-IN',
  'en-US',
  'en-GB',
  'en-AU',
  'en'
]);

const SILENCE_HALLUCINATION_PATTERNS = [
  /^\[?(silence|no speech|inaudible|background noise|music|blank_audio|static|none)\]?\.?$/i,
  /^(thank you for watching|thanks for watching|subscribe)\.?$/i,
  /^[\s.,!?;:\-_()[\]]*$/
];

export function getAudioStorageDir() {
  return path.resolve(process.cwd(), process.env.VIVA_AUDIO_DIR || env.VIVA_AUDIO_DIR || 'server/storage/viva-audio');
}

export function ensureAudioStorageDir() {
  const dir = getAudioStorageDir();
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

export function resolveConfinedAudioPath(relativeFileName) {
  const baseDir = getAudioStorageDir();
  const safeName = path.basename(String(relativeFileName || '').trim());
  if (!safeName || safeName === '.' || safeName === '..') {
    const err = new Error('Invalid audio file reference.');
    err.statusCode = 400;
    err.code = 'INVALID_AUDIO_PATH';
    throw err;
  }
  const resolved = path.resolve(baseDir, safeName);
  if (!resolved.startsWith(baseDir + path.sep)) {
    const err = new Error('Audio path escapes confined storage directory.');
    err.statusCode = 400;
    err.code = 'INVALID_AUDIO_PATH';
    throw err;
  }
  return resolved;
}

export function normalizeLanguageCode(lang) {
  const clean = String(lang || 'en-IN').trim();
  if (SUPPORTED_VOICE_LANGUAGES.has(clean)) return clean;
  if (/^en[-_][a-z]{2}$/i.test(clean)) {
    const [a, b] = clean.split(/[-_]/);
    return `${a.toLowerCase()}-${b.toUpperCase()}`;
  }
  return 'en-IN';
}

export function mimeToExtension(mimeType) {
  const base = normalizeAudioMimeType(mimeType);
  if (base.includes('wav')) return 'wav';
  if (base.includes('mpeg') || base.includes('mp3')) return 'mp3';
  if (base.includes('ogg')) return 'ogg';
  if (base.includes('mp4') || base.includes('m4a')) return 'm4a';
  if (base.includes('flac')) return 'flac';
  return 'webm';
}

/**
 * Validates audio buffer, MIME type, file size bounds, and basic container header sanity.
 */
export function validateAudioUpload({ buffer, mimeType, maxBytes = MAX_AUDIO_FILE_BYTES } = {}) {
  const rawMime = String(mimeType || '').toLowerCase().split(';')[0].trim();
  if (!rawMime || !ALLOWED_AUDIO_MIME_TYPES.has(rawMime)) {
    return {
      valid: false,
      code: 'UNSUPPORTED_AUDIO_TYPE',
      error: 'Unsupported audio format. Please record or upload WebM, WAV, MP3, OGG, FLAC, or M4A audio.'
    };
  }

  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []);
  if (buf.length < MIN_AUDIO_FILE_BYTES) {
    return {
      valid: false,
      code: 'EMPTY_AUDIO',
      error: 'Audio recording is empty or too short. Please speak clearly for at least 1 second.'
    };
  }
  if (buf.length > maxBytes) {
    return {
      valid: false,
      code: 'AUDIO_TOO_LARGE',
      error: `Audio file exceeds the maximum allowed size of ${Math.round(maxBytes / (1024 * 1024))} MB.`
    };
  }

  // Reject obviously non-audio text/HTML/JSON payloads masquerading as audio
  const headText = buf.subarray(0, 32).toString('utf8').trimStart();
  if (
    headText.startsWith('<!DOCTYPE') ||
    headText.startsWith('<html') ||
    headText.startsWith('<script') ||
    (headText.startsWith('{') && headText.includes('"'))
  ) {
    return {
      valid: false,
      code: 'INVALID_AUDIO_PAYLOAD',
      error: 'Uploaded file does not contain valid audio data.'
    };
  }

  return {
    valid: true,
    normalizedMimeType: normalizeAudioMimeType(rawMime),
    sizeBytes: buf.length,
    extension: mimeToExtension(rawMime)
  };
}

export function saveVivaAudioFile({ sessionId, studentId, buffer, mimeType }) {
  const check = validateAudioUpload({ buffer, mimeType });
  if (!check.valid) {
    const err = new Error(check.error);
    err.statusCode = 400;
    err.code = check.code;
    throw err;
  }

  ensureAudioStorageDir();
  const safeSession = String(sessionId || 'session').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
  const safeStudent = String(studentId || 'student').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
  const uniqueId = `${Date.now().toString(36)}-${crypto.randomBytes(5).toString('hex')}`;
  const fileName = `viva-${safeSession}-${safeStudent}-${uniqueId}.${check.extension}`;
  const destPath = resolveConfinedAudioPath(fileName);
  fs.writeFileSync(destPath, buffer);

  return {
    fileName,
    storedPath: fileName,
    mimeType: check.normalizedMimeType,
    sizeBytes: check.sizeBytes
  };
}

export function readVivaAudioFile(storedPath) {
  const fullPath = resolveConfinedAudioPath(storedPath);
  if (!fs.existsSync(fullPath)) {
    const err = new Error('Stored audio recording could not be found.');
    err.statusCode = 404;
    err.code = 'AUDIO_NOT_FOUND';
    throw err;
  }
  return fs.readFileSync(fullPath);
}

export function deleteVivaAudioFile(storedPath) {
  if (!storedPath) return;
  try {
    const fullPath = resolveConfinedAudioPath(storedPath);
    if (fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
    }
  } catch {
    // ignore cleanup failures
  }
}

export function isTranscriptEffectivelyEmpty(text) {
  const clean = String(text || '').trim();
  if (clean.length < 2) return true;
  for (const rx of SILENCE_HALLUCINATION_PATTERNS) {
    if (rx.test(clean)) return true;
  }
  return false;
}

/**
 * Resolves ordered list of REAL configured Speech-to-Text providers based on environment credentials.
 * Never returns a fake or mock provider.
 */
export function resolveConfiguredSTTProviders(preferred = '') {
  const pref = String(preferred || process.env.STT_PROVIDER || env.STT_PROVIDER || 'auto')
    .trim()
    .toLowerCase();

  const openaiConfigured = Boolean((process.env.OPENAI_API_KEY || env.OPENAI_API_KEY || '').trim());
  const whisperUrlConfigured = Boolean((process.env.WHISPER_API_URL || env.WHISPER_API_URL || '').trim());
  const geminiConfigured = Boolean((process.env.GEMINI_API_KEY || env.GEMINI_API_KEY || '').trim());

  const available = [];
  const addIfConfigured = (name) => {
    if (name === 'openai' && openaiConfigured && !available.includes('openai')) available.push('openai');
    if (name === 'whisper' && whisperUrlConfigured && !available.includes('whisper')) available.push('whisper');
    if (name === 'gemini' && geminiConfigured && !available.includes('gemini')) available.push('gemini');
  };

  if (pref && pref !== 'auto') {
    addIfConfigured(pref);
  }
  // Auto-priority: OpenAI Whisper -> Self-Hosted Whisper -> Google Gemini Audio STT
  addIfConfigured('openai');
  addIfConfigured('whisper');
  addIfConfigured('gemini');

  return available;
}

async function transcribeWithOpenAIWhisper({ audioBuffer, mimeType, language, timeoutMs }) {
  const apiKey = (process.env.OPENAI_API_KEY || env.OPENAI_API_KEY || '').trim();
  if (!apiKey) {
    const err = new Error('OPENAI_API_KEY is not configured.');
    err.statusCode = 401;
    err.code = 'STT_AUTH_ERROR';
    throw err;
  }
  const model = (process.env.OPENAI_WHISPER_MODEL || env.OPENAI_WHISPER_MODEL || 'whisper-1').trim();
  const ext = mimeToExtension(mimeType);
  const blob = new Blob([audioBuffer], { type: normalizeAudioMimeType(mimeType) });
  const formData = new FormData();
  formData.append('file', blob, `viva-answer.${ext}`);
  formData.append('model', model);
  formData.append('language', String(language || 'en').split('-')[0].toLowerCase());
  formData.append('response_format', 'json');

  const response = await fetch('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`
    },
    body: formData,
    signal: AbortSignal.timeout(timeoutMs)
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    const err = new Error(`OpenAI Whisper transcription failed (HTTP ${response.status}): ${errText.slice(0, 200)}`);
    err.statusCode = response.status >= 500 ? 502 : response.status;
    err.code = 'OPENAI_STT_ERROR';
    throw err;
  }

  const data = await response.json();
  return {
    provider: 'openai_whisper',
    model,
    transcript: String(data?.text || '').trim()
  };
}

async function transcribeWithSelfHostedWhisper({ audioBuffer, mimeType, language, timeoutMs }) {
  const baseUrl = (process.env.WHISPER_API_URL || env.WHISPER_API_URL || '').trim().replace(/\/+$/, '');
  if (!baseUrl) {
    const err = new Error('WHISPER_API_URL is not configured.');
    err.statusCode = 400;
    err.code = 'STT_CONFIG_ERROR';
    throw err;
  }

  const apiKey = (process.env.WHISPER_API_KEY || env.WHISPER_API_KEY || '').trim();
  const ext = mimeToExtension(mimeType);
  const blob = new Blob([audioBuffer], { type: normalizeAudioMimeType(mimeType) });
  const formData = new FormData();
  formData.append('file', blob, `viva-answer.${ext}`);
  formData.append('audio_file', blob, `viva-answer.${ext}`);
  formData.append('language', String(language || 'en').split('-')[0].toLowerCase());

  const endpoint = /\/(asr|transcriptions?)$/i.test(baseUrl)
    ? baseUrl
    : `${baseUrl}/v1/audio/transcriptions`;

  const headers = {};
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: formData,
    signal: AbortSignal.timeout(timeoutMs)
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    const err = new Error(`Whisper server transcription failed (HTTP ${response.status}): ${errText.slice(0, 200)}`);
    err.statusCode = response.status >= 500 ? 502 : response.status;
    err.code = 'WHISPER_STT_ERROR';
    throw err;
  }

  const contentType = response.headers.get('content-type') || '';
  let transcript = '';
  if (contentType.includes('application/json')) {
    const data = await response.json();
    transcript = String(data?.text || data?.transcript || '').trim();
  } else {
    transcript = String(await response.text()).trim();
  }

  return {
    provider: 'self_hosted_whisper',
    model: 'whisper-local',
    transcript
  };
}

async function transcribeWithGeminiSTT({ audioBuffer, mimeType, language, timeoutMs }) {
  const langLabel = language === 'en-IN' ? 'Indian English (en-IN)' : `English (${language})`;
  const prompt = [
    `Transcribe this university viva voce examination spoken response accurately in ${langLabel}.`,
    'Preserve technical terms, mathematical notation, algorithm names, and code identifiers accurately.',
    'Do not penalize accent or minor pauses. Output ONLY the verbatim spoken transcript without commentary.',
    'If the recording contains only silence or unintelligible noise with no spoken words, output an empty string.'
  ].join(' ');

  const controllerPromise = geminiProvider.transcribeAudio({
    audioBuffer,
    mimeType,
    prompt,
    language
  });

  const timeoutPromise = new Promise((_, reject) => {
    const t = setTimeout(() => {
      const err = new Error('Speech transcription request timed out. Please retry.');
      err.statusCode = 504;
      err.code = 'STT_TIMEOUT';
      reject(err);
    }, timeoutMs);
    controllerPromise.finally(() => clearTimeout(t));
  });

  const res = await Promise.race([controllerPromise, timeoutPromise]);
  return {
    provider: 'gemini',
    model: res.model || 'gemini-3.5-transcribe',
    transcript: String(res.transcript || '').trim()
  };
}

/**
 * Genuine configurable Speech-to-Text entry point.
 * Validates audio, resolves real configured providers, executes transcription with timeout,
 * and rejects empty/silent transcripts cleanly.
 */
export async function transcribeAudioBuffer({
  audioBuffer,
  mimeType = 'audio/webm',
  language = 'en-IN',
  preferredProvider = '',
  timeoutMs = env.STT_TIMEOUT_MS || 45000
}) {
  const check = validateAudioUpload({ buffer: audioBuffer, mimeType });
  if (!check.valid) {
    const err = new Error(check.error);
    err.statusCode = 400;
    err.code = check.code;
    throw err;
  }

  const normalizedLang = normalizeLanguageCode(language);
  const providers = resolveConfiguredSTTProviders(preferredProvider);
  if (providers.length === 0) {
    const err = new Error(
      'No Speech-to-Text provider is configured on the server. Configure OPENAI_API_KEY, WHISPER_API_URL, or GEMINI_API_KEY.'
    );
    err.statusCode = 503;
    err.code = 'STT_NOT_CONFIGURED';
    throw err;
  }

  let lastError = null;
  for (const providerName of providers) {
    try {
      let result;
      if (providerName === 'openai') {
        result = await transcribeWithOpenAIWhisper({
          audioBuffer,
          mimeType: check.normalizedMimeType,
          language: normalizedLang,
          timeoutMs
        });
      } else if (providerName === 'whisper') {
        result = await transcribeWithSelfHostedWhisper({
          audioBuffer,
          mimeType: check.normalizedMimeType,
          language: normalizedLang,
          timeoutMs
        });
      } else {
        result = await transcribeWithGeminiSTT({
          audioBuffer,
          mimeType: check.normalizedMimeType,
          language: normalizedLang,
          timeoutMs
        });
      }

      if (isTranscriptEffectivelyEmpty(result.transcript)) {
        const emptyErr = new Error(
          'No clear speech was detected in the recording. Please speak closer to your microphone and try again.'
        );
        emptyErr.statusCode = 422;
        emptyErr.code = 'EMPTY_TRANSCRIPTION';
        throw emptyErr;
      }

      return {
        provider: result.provider,
        model: result.model,
        language: normalizedLang,
        transcript: result.transcript.trim()
      };
    } catch (err) {
      // Do not fail over on EMPTY_TRANSCRIPTION — silence is silence!
      if (err?.code === 'EMPTY_TRANSCRIPTION') {
        throw err;
      }
      lastError = err;
    }
  }

  const finalErr = new Error(
    lastError?.message || 'Speech transcription service failed. Please retry or check STT credentials.'
  );
  finalErr.statusCode = lastError?.statusCode || 503;
  finalErr.code = lastError?.code || 'STT_PROVIDER_FAILED';
  throw finalErr;
}
