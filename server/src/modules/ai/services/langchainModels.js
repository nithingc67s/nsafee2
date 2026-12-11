import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { Embeddings } from '@langchain/core/embeddings';
import { AIMessage } from '@langchain/core/messages';
import {
  embedTextsWithGemini,
  generateTextWithGemini
} from './geminiClient.js';

function normalizeMessageText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : part?.text || ''))
      .filter(Boolean)
      .join('\n');
  }
  return String(content || '');
}

/**
 * LangChain.js BaseChatModel adapter backed by NSAFEE's @google/genai client.
 * Compatible with LCEL RunnableSequence, ChatPromptTemplate, and OutputParsers
 * while respecting Gemini 4 parameter constraints and telemetry logging.
 */
export class NSAFEEGeminiChatModel extends BaseChatModel {
  constructor(fields = {}) {
    super(fields);
    this.user = fields.user || null;
    this.feature = fields.feature || 'RAG_CHAT';
    this.modelOverride = fields.model || '';
    this.metadata = fields.metadata || {};
  }

  _llmType() {
    return 'nsafee-gemini-chat';
  }

  async _generate(messages) {
    const systemParts = [];
    const dialogueParts = [];

    for (const msg of messages) {
      const role = typeof msg._getType === 'function' ? msg._getType() : msg.role || 'human';
      const text = normalizeMessageText(msg.content);
      if (!text) continue;
      if (role === 'system') {
        systemParts.push(text);
      } else if (role === 'ai' || role === 'assistant') {
        dialogueParts.push(`Assistant: ${text}`);
      } else {
        dialogueParts.push(`User: ${text}`);
      }
    }

    const prompt = dialogueParts.join('\n\n') || systemParts.join('\n\n');
    const systemInstruction = systemParts.join('\n\n');

    const { text, model } = await generateTextWithGemini({
      user: this.user,
      feature: this.feature,
      systemInstruction,
      prompt,
      modelOverride: this.modelOverride,
      metadata: this.metadata
    });

    return {
      generations: [
        {
          text,
          message: new AIMessage({ content: text }),
          generationInfo: { model }
        }
      ],
      llmOutput: { model }
    };
  }
}

/**
 * LangChain.js Embeddings adapter backed by @google/genai (gemini-embedding-2).
 * Plugs directly into @langchain/mongodb MongoDBAtlasVectorSearch.
 */
export class NSAFEEGeminiEmbeddings extends Embeddings {
  constructor(fields = {}) {
    super(fields);
    this.user = fields.user || null;
    this.strict = fields.strict !== false;
    this.modelOverride = fields.model || '';
    this.metadata = fields.metadata || {};
  }

  async embedDocuments(documents) {
    const vectors = await embedTextsWithGemini({
      user: this.user,
      texts: documents,
      strict: this.strict,
      modelOverride: this.modelOverride,
      metadata: { ...this.metadata, kind: 'documents' }
    });
    return Array.isArray(vectors) ? vectors : [];
  }

  async embedQuery(document) {
    const vectors = await embedTextsWithGemini({
      user: this.user,
      texts: [document],
      strict: this.strict,
      modelOverride: this.modelOverride,
      metadata: { ...this.metadata, kind: 'query' }
    });
    return Array.isArray(vectors?.[0]) ? vectors[0] : [];
  }
}

export function createLangChainChatModel(options = {}) {
  return new NSAFEEGeminiChatModel(options);
}

export function createLangChainEmbeddings(options = {}) {
  return new NSAFEEGeminiEmbeddings(options);
}
