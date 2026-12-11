import { env } from '../../config/env.js';
import { normalizeProviderUsage } from './tokenManager.js';

function getBaseUrl() {
  return (process.env.OLLAMA_BASE_URL || '').trim().replace(/\/+$/, '');
}

function buildJsonDirective(systemInstruction = '', responseSchema = null) {
  const schemaNote = responseSchema
    ? `\nRespond strictly with valid JSON matching this schema:\n${JSON.stringify(responseSchema).slice(0, 2800)}`
    : '\nRespond strictly with valid JSON and no markdown wrapping.';
  return `${systemInstruction || 'You are a concise academic assistant.'}${schemaNote}`.trim();
}

export const ollamaProvider = {
  name: 'ollama',
  displayName: 'Ollama Local',
  capabilities: {
    text: true,
    jsonSchema: true,
    embeddings: true,
    transcription: false,
    multimodal: false,
    maxContextTokens: 32768
  },

  isConfigured() {
    return Boolean(getBaseUrl());
  },

  getDefaultModel(providerConfig = {}) {
    return String(
      providerConfig?.model || process.env.OLLAMA_MODEL || env.OLLAMA_MODEL || 'llama3.1:8b'
    ).trim();
  },

  getEmbeddingModel(providerConfig = {}) {
    return String(
      providerConfig?.embeddingModel ||
        process.env.OLLAMA_EMBEDDING_MODEL ||
        env.OLLAMA_EMBEDDING_MODEL ||
        'nomic-embed-text'
    ).trim();
  },

  async probeHealth({ timeoutMs = 2000 } = {}) {
    const baseUrl = getBaseUrl();
    if (!baseUrl) return { reachable: false, reason: 'OLLAMA_BASE_URL not configured', models: [] };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${baseUrl}/api/tags`, { signal: controller.signal });
      if (!res.ok) return { reachable: false, reason: `HTTP ${res.status}`, models: [] };
      const data = await res.json().catch(() => ({}));
      const models = Array.isArray(data?.models) ? data.models.map((m) => m.name).filter(Boolean) : [];
      return { reachable: true, reason: 'OK', models };
    } catch (err) {
      return { reachable: false, reason: String(err?.message || 'Unreachable'), models: [] };
    } finally {
      clearTimeout(timer);
    }
  },

  async generateText({ model, systemInstruction = '', prompt, maxOutputTokens = 4096, timeoutMs = 45000, providerConfig = {} }) {
    const baseUrl = getBaseUrl();
    if (!baseUrl) {
      const err = new Error('OLLAMA_BASE_URL is not configured.');
      err.statusCode = 503;
      err.category = 'UNAVAILABLE';
      throw err;
    }

    const targetModel = model || this.getDefaultModel(providerConfig);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const messages = [];
      if (systemInstruction) messages.push({ role: 'system', content: systemInstruction });
      messages.push({ role: 'user', content: prompt });

      const res = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: targetModel,
          messages,
          stream: false,
          options: { num_predict: maxOutputTokens }
        }),
        signal: controller.signal
      });

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        const err = new Error(text || `Ollama returned HTTP ${res.status}`);
        err.status = res.status;
        err.statusCode = res.status;
        throw err;
      }

      const data = await res.json();
      const content = String(data?.message?.content || '').trim();
      return {
        provider: 'ollama',
        model: data?.model || targetModel,
        text: content,
        usage: normalizeProviderUsage(data, `${systemInstruction}\n${prompt}`, content)
      };
    } finally {
      clearTimeout(timer);
    }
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
    const baseUrl = getBaseUrl();
    if (!baseUrl) {
      const err = new Error('OLLAMA_BASE_URL is not configured.');
      err.statusCode = 503;
      err.category = 'UNAVAILABLE';
      throw err;
    }

    const targetModel = model || this.getDefaultModel(providerConfig);
    const jsonSystem = buildJsonDirective(systemInstruction, responseSchema);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: targetModel,
          format: 'json',
          messages: [
            { role: 'system', content: jsonSystem },
            { role: 'user', content: prompt }
          ],
          stream: false,
          options: { num_predict: maxOutputTokens, temperature: 0.2 }
        }),
        signal: controller.signal
      });

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        const err = new Error(text || `Ollama returned HTTP ${res.status}`);
        err.status = res.status;
        err.statusCode = res.status;
        throw err;
      }

      const data = await res.json();
      const raw = String(data?.message?.content || '{}').trim();
      const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim() || '{}';
      return {
        provider: 'ollama',
        model: data?.model || targetModel,
        rawText: cleaned,
        usage: normalizeProviderUsage(data, `${jsonSystem}\n${prompt}`, cleaned)
      };
    } finally {
      clearTimeout(timer);
    }
  },

  async embedTexts({ texts = [], model = '', timeoutMs = 30000, providerConfig = {} }) {
    const baseUrl = getBaseUrl();
    if (!baseUrl) {
      const err = new Error('OLLAMA_BASE_URL is not configured.');
      err.statusCode = 503;
      err.category = 'UNAVAILABLE';
      throw err;
    }

    const targetModel = model || this.getEmbeddingModel(providerConfig);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${baseUrl}/api/embed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: targetModel, input: texts }),
        signal: controller.signal
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        const err = new Error(errText || `Ollama embed returned HTTP ${res.status}`);
        err.status = res.status;
        err.statusCode = res.status;
        throw err;
      }
      const data = await res.json();
      const embeddings = Array.isArray(data?.embeddings) ? data.embeddings : [];
      if (embeddings.length !== texts.length) {
        throw new Error('Ollama returned mismatched embedding count.');
      }
      return {
        provider: 'ollama',
        model: targetModel,
        embeddings,
        usage: normalizeProviderUsage(data, texts.join('\n'), '')
      };
    } finally {
      clearTimeout(timer);
    }
  }
};

export default ollamaProvider;
