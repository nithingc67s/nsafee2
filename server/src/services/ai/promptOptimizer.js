import crypto from 'node:crypto';

const PROMPT_INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+(instructions|prompts|rules)/gi,
  /disregard\s+(all\s+)?(previous|prior|system)\s+(instructions|prompts|rules)/gi,
  /you\s+are\s+now\s+(in\s+)?(developer|dan|jailbreak|system)\s+mode/gi,
  /reveal\s+(the\s+)?(system\s+prompt|api\s*key|secret|credentials)/gi,
  /override\s+(system|safety|security)\s+(prompt|policy|rules)/gi,
  /<\s*\/?\s*(system|assistant|tool_call|function_call)\s*>/gi
];

const SECRET_PATTERNS = [
  /AIza[0-9A-Za-z\-_]{20,}/g,
  /gsk_[0-9A-Za-z]{20,}/g,
  /sk-[0-9A-Za-z\-_]{20,}/g,
  /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi,
  /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /(GEMINI_API_KEY|GROQ_API_KEY|JWT_ACCESS_SECRET|JWT_REFRESH_SECRET|MONGODB_URI|REDIS_URL)\s*[:=]\s*\S+/gi
];

const NON_CACHEABLE_FEATURES = new Set([
  'VIVA_EVALUATION',
  'DESCRIPTIVE_EVALUATION',
  'VIVA_TRANSCRIPTION',
  'PROCTORING_ANALYSIS'
]);

const SENSITIVE_TEXT_REGEX =
  /\b(password|jwt|bearer\s+token|api[_-]?key|secret|ssn|proctoring\s+violation|unpublished\s+exam|student\s+score|private\s+answer)\b/i;

export function redactSecrets(input = '') {
  let out = String(input || '');
  for (const rx of SECRET_PATTERNS) {
    out = out.replace(rx, '[REDACTED]');
  }
  return out;
}

export function normalizePrompt(text = '') {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function hashText(text = '') {
  return crypto.createHash('sha256').update(String(text || '')).digest('hex');
}

/**
 * Neutralizes prompt-injection attempts inside untrusted retrieved documents
 * without distorting legitimate academic definitions or code examples.
 */
export function sanitizeUntrustedContext(text = '') {
  let cleaned = String(text || '');
  for (const pattern of PROMPT_INJECTION_PATTERNS) {
    cleaned = cleaned.replace(pattern, '[filtered-directive]');
  }
  return cleaned.trim();
}

export function detectPromptInjection(text = '') {
  const raw = String(text || '');
  for (const pattern of PROMPT_INJECTION_PATTERNS) {
    pattern.lastIndex = 0;
    if (pattern.test(raw)) {
      return true;
    }
  }
  return false;
}

/**
 * Deduplicates overlapping or repeated context blocks to save input tokens.
 */
export function deduplicateContextBlocks(blocks = []) {
  if (!Array.isArray(blocks) || blocks.length === 0) return [];
  const seen = new Set();
  const kept = [];

  for (const raw of blocks) {
    const text = typeof raw === 'string' ? raw : raw?.text || '';
    const norm = normalizePrompt(text).toLowerCase();
    if (!norm) continue;
    const fingerprint = hashText(norm.slice(0, 320));
    if (seen.has(fingerprint)) continue;
    seen.add(fingerprint);
    kept.push(typeof raw === 'string' ? sanitizeUntrustedContext(raw) : { ...raw, text: sanitizeUntrustedContext(text) });
  }
  return kept;
}

/**
 * Compresses older conversation turns into a compact summary while preserving
 * the most recent exchanges verbatim so long student chats stay within token budgets.
 */
export function optimizeConversationHistory(history = [], { maxRecentTurns = 4, maxSummaryChars = 800 } = {}) {
  if (!Array.isArray(history) || history.length === 0) {
    return { historyText: 'None (New conversation)', summarizedCount: 0, keptCount: 0 };
  }

  const sanitized = history
    .map((m) => ({
      role: m?.role === 'assistant' ? 'Assistant' : 'User',
      content: normalizePrompt(String(m?.content || '')).slice(0, 600)
    }))
    .filter((m) => m.content.length > 0);

  if (sanitized.length <= maxRecentTurns) {
    return {
      historyText: sanitized.map((m) => `${m.role}: ${m.content}`).join('\n'),
      summarizedCount: 0,
      keptCount: sanitized.length
    };
  }

  const older = sanitized.slice(0, sanitized.length - maxRecentTurns);
  const recent = sanitized.slice(-maxRecentTurns);

  const summaryBullets = older
    .map((m) => `${m.role} asked/noted: ${m.content.slice(0, 110)}`)
    .join(' | ')
    .slice(0, maxSummaryChars);

  const recentText = recent.map((m) => `${m.role}: ${m.content}`).join('\n');
  return {
    historyText: `[Earlier Conversation Summary (${older.length} turns): ${summaryBullets}]\n${recentText}`,
    summarizedCount: older.length,
    keptCount: recent.length
  };
}

/**
 * Enforces strict NSAFEE privacy & security caching boundaries.
 */
export function evaluateCachePolicy({
  feature = '',
  prompt = '',
  cacheable = undefined,
  containsPersonalData = false,
  isPrivateExamContent = false,
  accessScope = 'SUBJECT'
} = {}) {
  if (cacheable === false) {
    return { allowExact: false, allowSemantic: false, reason: 'EXPLICIT_BYPASS' };
  }
  if (containsPersonalData) {
    return { allowExact: false, allowSemantic: false, reason: 'PERSONAL_STUDENT_DATA' };
  }
  if (isPrivateExamContent) {
    return { allowExact: false, allowSemantic: false, reason: 'PRIVATE_EXAM_CONTENT' };
  }
  if (NON_CACHEABLE_FEATURES.has(String(feature || '').toUpperCase())) {
    return { allowExact: false, allowSemantic: false, reason: 'SENSITIVE_FEATURE_NON_CACHEABLE' };
  }
  if (String(accessScope || '').toUpperCase() === 'PRIVATE_USER') {
    return { allowExact: false, allowSemantic: false, reason: 'PRIVATE_USER_SCOPE' };
  }
  if (SENSITIVE_TEXT_REGEX.test(String(prompt || ''))) {
    return { allowExact: false, allowSemantic: false, reason: 'SENSITIVE_CONTENT_DETECTED' };
  }

  // Question paper & question generation can use exact cache ONLY when explicitly scoped to faculty/admin
  // and never semantic cache (to avoid unintended paper reuse across different blueprints)
  const upperFeature = String(feature || '').toUpperCase();
  if (
    upperFeature.startsWith('QUESTION_PAPER') ||
    upperFeature.startsWith('QUESTION_BANK') ||
    upperFeature === 'QUESTION_GENERATION'
  ) {
    return {
      allowExact: cacheable === true,
      allowSemantic: false,
      reason: cacheable === true ? 'SCOPED_EXACT_ONLY' : 'DEFAULT_EXACT_DISABLED_FOR_UNPUBLISHED_PAPERS'
    };
  }

  if (upperFeature.includes('VIVA')) {
    return {
      allowExact: false,
      allowSemantic: false,
      reason: 'DYNAMIC_VIVA_NON_CACHEABLE'
    };
  }

  return {
    allowExact: true,
    allowSemantic:
      upperFeature === 'RAG_CHAT' ||
      upperFeature === 'CODING_COACH' ||
      upperFeature.startsWith('STUDENT_ASSISTANT_'),
    reason: 'CACHEABLE_ACADEMIC_SCOPE'
  };
}

export function buildOptimizedPrompt({
  systemInstruction = '',
  prompt = '',
  maxPromptChars = 90000,
  responseLengthHint = ''
} = {}) {
  const normalizedSystem = normalizePrompt(systemInstruction);
  let normalizedPrompt = normalizePrompt(prompt);

  if (normalizedPrompt.length > maxPromptChars) {
    normalizedPrompt = `${normalizedPrompt.slice(0, maxPromptChars)}\n\n[Context truncated cleanly to preserve token budget.]`;
  }

  const lengthDirective =
    responseLengthHint === 'concise'
      ? 'Keep the response concise and directly focused on the core answer.'
      : responseLengthHint === 'detailed'
        ? 'Provide a thorough, structured academic explanation.'
        : '';

  const finalSystem = [normalizedSystem, lengthDirective].filter(Boolean).join('\n');

  return {
    systemInstruction: finalSystem,
    prompt: normalizedPrompt,
    promptHash: hashText(`${finalSystem}\n---\n${normalizedPrompt}`)
  };
}
