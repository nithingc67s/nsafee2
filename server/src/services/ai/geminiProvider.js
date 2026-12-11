import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { env } from '../../config/env.js';
import { sanitizeModelName } from '../../modules/ai/config/aiConfig.js';
import { normalizeProviderUsage } from './tokenManager.js';

const GEMINI_4_REASONING_REGEX = /^gemini-4-(hydrogen|neon|argon|carbon)$/i;

let cachedClient = null;
let cachedApiKey = '';
let cachedTtsClient = null;
let cachedTtsApiKey = '';

function getApiKey() {
  return (process.env.GEMINI_API_KEY || '').trim();
}

export function normalizeAudioMimeType(rawMime = 'audio/webm') {
  const base = String(rawMime || 'audio/webm').toLowerCase().split(';')[0].trim();
  const map = {
    'video/webm': 'audio/webm',
    'audio/x-wav': 'audio/wav',
    'audio/mp3': 'audio/mpeg',
    'audio/x-m4a': 'audio/mp4',
    'audio/m4a': 'audio/mp4'
  };
  return map[base] || base || 'audio/webm';
}

export function createGeminiClient() {
  const apiKey = getApiKey();
  if (!apiKey) {
    const err = new Error('GEMINI_API_KEY is not configured on the server.');
    err.statusCode = 401;
    err.category = 'AUTH_ERROR';
    throw err;
  }
  if (cachedClient && cachedApiKey === apiKey) {
    return cachedClient;
  }
  cachedApiKey = apiKey;
  cachedClient = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build'
      }
    }
  });
  return cachedClient;
}

export function createGeminiTtsClient() {
  const apiKey = getApiKey();
  if (!apiKey) {
    const err = new Error('GEMINI_API_KEY is not configured on the server.');
    err.statusCode = 401;
    err.category = 'AUTH_ERROR';
    throw err;
  }
  if (cachedTtsClient && cachedTtsApiKey === apiKey) {
    return cachedTtsClient;
  }
  cachedTtsApiKey = apiKey;
  cachedTtsClient = new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build'
      }
    }
  });
  return cachedTtsClient;
}

function buildThinkingConfig(model, reasoningLevel = 'LOW') {
  if (!GEMINI_4_REASONING_REGEX.test(String(model || '').trim())) return undefined;
  const levelMap = {
    LOW: ThinkingLevel.LOW,
    MEDIUM: ThinkingLevel.MEDIUM,
    HIGH: ThinkingLevel.HIGH
  };
  return { thinkingLevel: levelMap[String(reasoningLevel || 'LOW').toUpperCase()] || ThinkingLevel.LOW };
}

const GEMINI_MODEL_FALLBACK_CHAIN = ['gemini-3.5-flash-lite'];

export function buildGeminiModelChain(primaryModel) {
  const seen = new Set();
  const chain = [];
  for (const m of [primaryModel, ...GEMINI_MODEL_FALLBACK_CHAIN]) {
    const clean = String(m || '').trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      chain.push(clean);
    }
  }
  return chain;
}

function isModelLevelQuotaOrNotFoundError(err) {
  const status = Number(err?.status || err?.statusCode || 0);
  const msg = String(err?.message || '').toLowerCase();
  if (status === 429 || status === 404) return true;
  if (
    msg.includes('quota') ||
    msg.includes('resource_exhausted') ||
    msg.includes('rate limit') ||
    msg.includes('model not found') ||
    msg.includes('not supported') ||
    msg.includes('overloaded') ||
    msg.includes('unavailable')
  ) {
    return true;
  }
  return false;
}

export const geminiProvider = {
  name: 'gemini',
  displayName: 'Google Gemini',
  capabilities: {
    text: true,
    jsonSchema: true,
    embeddings: true,
    transcription: true,
    tts: true,
    multimodal: true,
    maxContextTokens: 128000
  },

  isConfigured() {
    return Boolean(getApiKey());
  },

  getDefaultModel(providerConfig = {}) {
    return sanitizeModelName(
      providerConfig?.model || process.env.GEMINI_MODEL || env.GEMINI_MODEL || 'gemini-4-hydrogen',
      'textModel'
    );
  },

  getEmbeddingModel(providerConfig = {}) {
    return sanitizeModelName(
      providerConfig?.embeddingModel ||
        process.env.GEMINI_EMBEDDING_MODEL ||
        env.GEMINI_EMBEDDING_MODEL ||
        'gemini-embedding-2',
      'embeddingModel'
    );
  },

  async countTokens({ model, prompt }) {
    if (!this.isConfigured()) return null;
    try {
      const ai = createGeminiClient();
      const targetModel = sanitizeModelName(model || this.getDefaultModel(), 'textModel');
      const res = await ai.models.countTokens({
        model: targetModel,
        contents: String(prompt || '')
      });
      return Number(res?.totalTokens || 0) || null;
    } catch {
      return null;
    }
  },

  async generateText({
    model,
    systemInstruction = '',
    prompt,
    reasoningLevel = 'LOW',
    providerConfig = {}
  }) {
    const ai = createGeminiClient();
    const primaryModel = sanitizeModelName(model || this.getDefaultModel(providerConfig), 'textModel');
    const modelChain = buildGeminiModelChain(primaryModel);
    let lastError = null;

    for (let i = 0; i < modelChain.length; i += 1) {
      const targetModel = modelChain[i];
      const thinkingConfig = buildThinkingConfig(targetModel, reasoningLevel);
      const requestConfig = {
        ...(systemInstruction ? { systemInstruction } : {}),
        ...(thinkingConfig ? { thinkingConfig } : {})
      };
      try {
        const response = await ai.models.generateContent({
          model: targetModel,
          contents: prompt,
          config: Object.keys(requestConfig).length > 0 ? requestConfig : undefined
        });

        const text = String(response?.text || '').trim();
        const usage = normalizeProviderUsage(response?.usageMetadata, `${systemInstruction}\n${prompt}`, text);
        return {
          provider: 'gemini',
          model: targetModel,
          text,
          usage
        };
      } catch (err) {
        lastError = err;
        const hasNext = i + 1 < modelChain.length;
        if (!hasNext || !isModelLevelQuotaOrNotFoundError(err)) {
          throw err;
        }
      }
    }
    throw lastError || new Error('Gemini text generation failed.');
  },

  async generateJSON({
    model,
    systemInstruction = '',
    prompt,
    responseSchema = null,
    reasoningLevel = 'LOW',
    providerConfig = {}
  }) {
    const ai = createGeminiClient();
    const primaryModel = sanitizeModelName(model || this.getDefaultModel(providerConfig), 'textModel');
    const modelChain = buildGeminiModelChain(primaryModel);
    let lastError = null;

    for (let i = 0; i < modelChain.length; i += 1) {
      const targetModel = modelChain[i];
      const thinkingConfig = buildThinkingConfig(targetModel, reasoningLevel);
      const requestConfig = {
        ...(systemInstruction ? { systemInstruction } : {}),
        responseMimeType: 'application/json',
        ...(responseSchema ? { responseSchema } : {}),
        ...(thinkingConfig ? { thinkingConfig } : {})
      };
      try {
        const response = await ai.models.generateContent({
          model: targetModel,
          contents: prompt,
          config: requestConfig
        });

        const rawText = String(response?.text || '{}').trim();
        const cleaned = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim() || '{}';
        const usage = normalizeProviderUsage(response?.usageMetadata, `${systemInstruction}\n${prompt}`, cleaned);

        return {
          provider: 'gemini',
          model: targetModel,
          rawText: cleaned,
          usage
        };
      } catch (err) {
        lastError = err;
        const hasNext = i + 1 < modelChain.length;
        if (!hasNext || !isModelLevelQuotaOrNotFoundError(err)) {
          throw err;
        }
      }
    }
    throw lastError || new Error('Gemini structured JSON generation failed.');
  },

  async embedTexts({ texts = [], model = '', providerConfig = {} }) {
    const ai = createGeminiClient();
    const targetModel = sanitizeModelName(model || this.getEmbeddingModel(providerConfig), 'embeddingModel');
    const embeddings = [];
    for (const content of texts) {
      const res = await ai.models.embedContent({
        model: targetModel,
        contents: String(content || '').trim()
      });
      const values = res?.embeddings?.[0]?.values || res?.embedding?.values || [];
      if (!Array.isArray(values) || values.length === 0) {
        throw new Error('Gemini returned an empty embedding vector.');
      }
      embeddings.push(values);
    }
    const usage = normalizeProviderUsage(null, texts.join('\n'), '');
    return {
      provider: 'gemini',
      model: targetModel,
      embeddings,
      usage
    };
  },

  async transcribeAudio({ audioBuffer, mimeType = 'audio/webm', prompt = '', model = '', language = 'en-IN' }) {
    const buf = Buffer.isBuffer(audioBuffer) ? audioBuffer : Buffer.from(audioBuffer || []);
    if (buf.length < 100) {
      const err = new Error('Audio recording is empty or too short to transcribe. Please record at least 1 second of speech.');
      err.statusCode = 400;
      err.code = 'EMPTY_AUDIO';
      err.category = 'INVALID_REQUEST';
      throw err;
    }

    const ai = createGeminiClient();
    const primaryModel = sanitizeModelName(
      model || process.env.GEMINI_TRANSCRIBE_MODEL || env.GEMINI_TRANSCRIBE_MODEL || 'gemini-3.5-transcribe',
      'transcribeModel'
    );
    const modelChain = buildGeminiModelChain(primaryModel);
    const normalizedMime = normalizeAudioMimeType(mimeType);
    const base64Audio = buf.toString('base64');
    const langHint = language === 'en-IN' ? 'Indian English (en-IN)' : `English (${language || 'en-US'})`;
    const effectivePrompt =
      prompt ||
      `Transcribe this academic oral examination response accurately (${langHint}). Output only the verbatim spoken transcript without commentary. If there is only silence or no speech, output an empty string.`;

    let lastError = null;
    for (let i = 0; i < modelChain.length; i += 1) {
      const targetModel = modelChain[i];
      try {
        const response = await ai.models.generateContent({
          model: targetModel,
          contents: [
            {
              role: 'user',
              parts: [
                { inlineData: { mimeType: normalizedMime, data: base64Audio } },
                { text: effectivePrompt }
              ]
            }
          ]
        });
        const transcript = String(response?.text || '').trim();
        const usage = normalizeProviderUsage(response?.usageMetadata, effectivePrompt, transcript);
        return {
          provider: 'gemini',
          model: targetModel,
          transcript,
          usage
        };
      } catch (err) {
        lastError = err;
        const hasNext = i + 1 < modelChain.length;
        if (!hasNext || !isModelLevelQuotaOrNotFoundError(err)) {
          throw err;
        }
      }
    }
    throw lastError || new Error('Gemini audio transcription failed.');
  },

  async synthesizeSpeech({
    text,
    voiceName = 'Kore',
    style = 'Speak clearly and calmly like a supportive university professor conducting an oral viva examination.',
    model = ''
  }) {
    const cleanText = String(text || '').trim().slice(0, 1800);
    if (!cleanText) {
      const err = new Error('Text is required for speech synthesis.');
      err.statusCode = 400;
      err.code = 'VALIDATION_ERROR';
      err.category = 'INVALID_REQUEST';
      throw err;
    }

    const ttsAi = createGeminiTtsClient();
    const targetModel = sanitizeModelName(
      model || process.env.GEMINI_TTS_MODEL || env.GEMINI_TTS_MODEL || 'gemini-3.8-flash-lite-tts',
      'ttsModel'
    );
    const part = {
      text: cleanText,
      ...(style ? { speechMetadata: { style } } : {})
    };
    const response = await ttsAi.models.generateContent({
      model: targetModel,
      contents: [{ role: 'user', parts: [part] }],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName }
          }
        }
      }
    });

    const audioPart = response?.candidates?.[0]?.content?.parts?.find((p) => p?.inlineData?.data);
    if (!audioPart?.inlineData?.data) {
      const err = new Error('Gemini TTS returned no audio payload.');
      err.statusCode = 502;
      err.category = 'SERVER_ERROR';
      throw err;
    }

    return {
      provider: 'gemini',
      model: targetModel,
      audioBase64: audioPart.inlineData.data,
      mimeType: audioPart.inlineData.mimeType || 'audio/wav'
    };
  }
};

export default geminiProvider;
