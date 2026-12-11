import mammoth from 'mammoth';
import { extractText } from 'unpdf';

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions?/gi,
  /disregard\s+(all\s+)?(previous|system)\s+prompts?/gi,
  /you\s+are\s+now\s+in\s+developer\s+mode/gi,
  /system\s*:\s*override/gi
];

export function sanitizeChunkText(text = '') {
  let clean = String(text || '').replace(/\r\n/g, '\n').replace(/\u0000/g, '').trim();
  for (const pattern of INJECTION_PATTERNS) {
    clean = clean.replace(pattern, '[filtered-directive]');
  }
  return clean;
}

export async function extractDocumentText(buffer, mimeType, originalFilename = '') {
  const lowerName = originalFilename.toLowerCase();

  if (mimeType === 'application/pdf' || lowerName.endsWith('.pdf')) {
    const uint8 = new Uint8Array(buffer);
    const { text } = await extractText(uint8, { mergePages: true });
    return sanitizeChunkText(Array.isArray(text) ? text.join('\n') : text);
  }

  if (
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    lowerName.endsWith('.docx')
  ) {
    const result = await mammoth.extractRawText({ buffer });
    return sanitizeChunkText(result.value || '');
  }

  if (mimeType.startsWith('text/') || lowerName.endsWith('.txt') || lowerName.endsWith('.md')) {
    return sanitizeChunkText(buffer.toString('utf8'));
  }

  const err = new Error('Unsupported file format. Only PDF, DOCX, TXT, and MD files are allowed.');
  err.statusCode = 400;
  err.code = 'UNSUPPORTED_FILE_TYPE';
  throw err;
}

export function chunkTextWithOverlap(text, chunkSize = 900, overlap = 150) {
  const cleaned = sanitizeChunkText(text);
  if (!cleaned) return [];
  if (cleaned.length <= chunkSize) return [cleaned];

  const chunks = [];
  let start = 0;
  while (start < cleaned.length) {
    const end = Math.min(cleaned.length, start + chunkSize);
    const slice = cleaned.slice(start, end).trim();
    if (slice) chunks.push(slice);
    if (end >= cleaned.length) break;
    start = Math.max(0, end - overlap);
  }
  return chunks;
}

export function cosineSimilarity(vecA = [], vecB = []) {
  if (!vecA.length || vecA.length !== vecB.length) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < vecA.length; i += 1) {
    dot += vecA[i] * vecB[i];
    magA += vecA[i] * vecA[i];
    magB += vecB[i] * vecB[i];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom === 0 ? 0 : dot / denom;
}

export function lexicalScore(query, chunkText) {
  const tokens = String(query || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2);
  if (tokens.length === 0) return 0;
  const hay = String(chunkText || '').toLowerCase();
  let matches = 0;
  for (const token of tokens) {
    if (hay.includes(token)) matches += 1;
  }
  return matches / tokens.length;
}
