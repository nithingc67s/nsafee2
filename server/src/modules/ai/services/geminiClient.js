import {
  executeEmbeddings,
  executeStructuredAI,
  executeTextAI,
  executeTranscription,
  getGatewayTestOverride,
  setGatewayTestOverride
} from '../../../services/ai/aiGateway.js';
import {
  createGeminiClient as createProviderGeminiClient,
  geminiProvider
} from '../../../services/ai/geminiProvider.js';
import { executeWithRetryAndTimeout } from '../../../services/ai/retryManager.js';

export function setAIProviderOverride(overrideFn) {
  setGatewayTestOverride(overrideFn);
}

export function getAIProviderOverride() {
  return getGatewayTestOverride();
}

export function createGeminiClient() {
  return createProviderGeminiClient();
}

export async function withTimeoutAndRetry(taskFn, { timeoutMs = 45000, maxRetries = 1 } = {}) {
  return executeWithRetryAndTimeout(taskFn, {
    providerName: 'gemini',
    timeoutMs,
    maxRetries
  });
}

export async function generateTextWithGemini({
  user = null,
  feature = 'RAG_CHAT',
  systemInstruction = '',
  prompt,
  modelOverride = '',
  preferredProvider = '',
  timeoutMs = null,
  maxRetries = null,
  institutionId = '',
  subjectId = '',
  accessScope = 'SUBJECT',
  roleScope = '',
  contextHash = '',
  queryForSemanticCache = '',
  cacheable = undefined,
  containsPersonalData = false,
  isPrivateExamContent = false,
  responseLengthHint = '',
  maxOutputTokens = null,
  priority = null,
  metadata = {}
}) {
  const res = await executeTextAI({
    user,
    feature,
    systemInstruction,
    prompt,
    modelOverride,
    preferredProvider,
    timeoutMs,
    maxRetries,
    institutionId,
    subjectId,
    accessScope,
    roleScope,
    contextHash,
    queryForSemanticCache,
    cacheable,
    containsPersonalData,
    isPrivateExamContent,
    responseLengthHint,
    maxOutputTokens,
    priority,
    metadata
  });

  return {
    text: res.text,
    model: res.model,
    provider: res.provider,
    cacheStatus: res.cacheStatus
  };
}

export async function generateStructuredJSONWithGemini({
  user = null,
  feature,
  systemInstruction,
  prompt,
  responseSchema,
  zodSchema,
  modelOverride = '',
  preferredProvider = '',
  timeoutMs = null,
  maxRetries = null,
  institutionId = '',
  subjectId = '',
  accessScope = 'SUBJECT',
  roleScope = '',
  contextHash = '',
  queryForSemanticCache = '',
  cacheable = undefined,
  containsPersonalData = false,
  isPrivateExamContent = false,
  responseLengthHint = '',
  maxOutputTokens = null,
  priority = null,
  metadata = {}
}) {
  const res = await executeStructuredAI({
    user,
    feature,
    systemInstruction,
    prompt,
    responseSchema,
    zodSchema,
    modelOverride,
    preferredProvider,
    timeoutMs,
    maxRetries,
    institutionId,
    subjectId,
    accessScope,
    roleScope,
    contextHash,
    queryForSemanticCache,
    cacheable,
    containsPersonalData,
    isPrivateExamContent,
    responseLengthHint,
    maxOutputTokens,
    priority,
    metadata
  });

  return {
    data: res.data,
    model: res.model,
    provider: res.provider,
    cacheStatus: res.cacheStatus
  };
}

export async function embedTextsWithGemini({
  user = null,
  texts = [],
  strict = false,
  modelOverride = '',
  preferredProvider = '',
  metadata = {}
}) {
  const cleanTexts = texts.map((t) => String(t || '').trim());
  if (cleanTexts.length === 0) return [];

  const res = await executeEmbeddings({
    user,
    texts: cleanTexts,
    strict,
    modelOverride,
    preferredProvider,
    metadata
  });
  return res.embeddings;
}

export async function transcribeAudioWithGemini({
  user = null,
  audioBuffer,
  mimeType = 'audio/webm',
  prompt = 'Transcribe this academic oral examination response accurately. Output only the verbatim spoken transcript.',
  metadata = {}
}) {
  const res = await executeTranscription({
    user,
    audioBuffer,
    mimeType,
    prompt,
    metadata
  });
  return {
    transcript: res.transcript,
    model: res.model,
    provider: res.provider
  };
}

export async function synthesizeSpeechWithGemini({
  text,
  voiceName = 'Kore',
  style = '',
  metadata = {}
}) {
  const override = getGatewayTestOverride();
  if (override) {
    const raw = await override({
      feature: 'VIVA_TTS',
      text,
      voiceName,
      metadata
    });
    if (raw && raw.audioBase64) {
      return {
        audioBase64: raw.audioBase64,
        mimeType: raw.mimeType || 'audio/wav',
        model: raw.model || 'gemini-3.8-flash-lite-tts',
        provider: 'test-override'
      };
    }
  }

  return executeWithRetryAndTimeout(
    () =>
      geminiProvider.synthesizeSpeech({
        text,
        voiceName,
        ...(style ? { style } : {})
      }),
    {
      providerName: 'gemini',
      timeoutMs: 30000,
      maxRetries: 1
    }
  );
}
