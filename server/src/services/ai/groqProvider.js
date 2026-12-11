import { env } from '../../config/env.js';
import { normalizeProviderUsage } from './tokenManager.js';
import { parseRetryAfterMs } from './retryManager.js';

const GROQ_CHAT_URL = 'https://api.groq.com/openai/v1/chat/completions';

function getApiKey() {
  return (process.env.GROQ_API_KEY || '').trim();
}

function buildJsonFormatDirective(systemInstruction = '', responseSchema = null) {
  const schemaNote = responseSchema
    ? `\nReturn ONLY a strict valid JSON object matching these required fields and structure:\n${JSON.stringify(
        responseSchema
      ).slice(0, 3000)}`
    : '\nReturn ONLY a strict valid JSON object with no markdown code fences or extra commentary.';
  return `${systemInstruction || 'You are a helpful academic AI assistant.'}${schemaNote}`.trim();
}

async function callGroqChat({ model, messages, jsonMode = false, maxTokens = 4096, timeoutMs = 45000 }) {
  const apiKey = getApiKey();
  if (!apiKey) {
    const err = new Error('GROQ_API_KEY is not configured on the server.');
    err.statusCode = 401;
    err.category = 'AUTH_ERROR';
    throw err;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const body = {
      model,
      messages,
      max_tokens: maxTokens,
      temperature: jsonMode ? 0.2 : 0.4,
      ...(jsonMode ? { response_format: { type: 'json_object' } } : {})
    };

    const res = await fetch(GROQ_CHAT_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body),
      signal: controller.signal
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      const err = new Error(errText || `Groq API error (HTTP ${res.status})`);
      err.status = res.status;
      err.statusCode = res.status;
      err.retryAfterMs = parseRetryAfterMs(res);
      throw err;
    }

    const json = await res.json();
    const content = String(json?.choices?.[0]?.message?.content || '').trim();
    return {
      content,
      rawUsage: json?.usage || null,
      model: json?.model || model
    };
  } finally {
    clearTimeout(timer);
  }
}

export const groqProvider = {
  name: 'groq',
  displayName: 'Groq Cloud',
  capabilities: {
    text: true,
    jsonSchema: true,
    embeddings: false,
    transcription: false,
    multimodal: false,
    maxContextTokens: 128000
  },

  isConfigured() {
    return Boolean(getApiKey());
  },

  getDefaultModel(providerConfig = {}) {
    return String(
      providerConfig?.model || process.env.GROQ_MODEL || env.GROQ_MODEL || 'llama-3.3-70b-versatile'
    ).trim();
  },

  async generateText({ model, systemInstruction = '', prompt, maxOutputTokens = 4096, timeoutMs = 45000, providerConfig = {} }) {
    const targetModel = model || this.getDefaultModel(providerConfig);
    const messages = [];
    if (systemInstruction) messages.push({ role: 'system', content: systemInstruction });
    messages.push({ role: 'user', content: prompt });

    const out = await callGroqChat({
      model: targetModel,
      messages,
      jsonMode: false,
      maxTokens: maxOutputTokens,
      timeoutMs
    });

    return {
      provider: 'groq',
      model: out.model,
      text: out.content,
      usage: normalizeProviderUsage(out.rawUsage, `${systemInstruction}\n${prompt}`, out.content)
    };
  },

  async generateJSON({
    model,
    systemInstruction = '',
    prompt,
    responseSchema = null,
    maxOutputTokens = 4096,
    timeoutMs = 45000,
    providerConfig = {}
  }) {
    const targetModel = model || this.getDefaultModel(providerConfig);
    const jsonSystem = buildJsonFormatDirective(systemInstruction, responseSchema);
    const messages = [
      { role: 'system', content: jsonSystem },
      { role: 'user', content: prompt }
    ];

    const out = await callGroqChat({
      model: targetModel,
      messages,
      jsonMode: true,
      maxTokens: maxOutputTokens,
      timeoutMs
    });

    const cleaned = out.content.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim() || '{}';
    return {
      provider: 'groq',
      model: out.model,
      rawText: cleaned,
      usage: normalizeProviderUsage(out.rawUsage, `${jsonSystem}\n${prompt}`, cleaned)
    };
  }
};

export default groqProvider;
