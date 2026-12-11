import mammoth from 'mammoth';
import { extractText } from 'unpdf';
import JSZip from 'jszip';
import { sanitizeChunkText } from '../../../utils/fileExtractor.js';
import { createGeminiClient } from '../services/geminiClient.js';
import { getActiveAIConfig, isAIConfigured } from '../config/aiConfig.js';

function decodeXmlEntities(str = '') {
  return String(str)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)));
}

function detectSectionTitle(text = '', fallback = '') {
  const lines = String(text || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  for (const line of lines.slice(0, 5)) {
    const mdMatch = line.match(/^#{1,4}\s+(.{3,100})$/);
    if (mdMatch) return mdMatch[1].trim();
    if (/^(unit|chapter|module|section|part|slide)\s+[0-9ivx]+/i.test(line) && line.length <= 100) {
      return line;
    }
  }
  return fallback;
}

async function extractPptxPages(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const slideEntries = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => {
      const numA = Number(a.match(/slide(\d+)\.xml/i)?.[1] || 0);
      const numB = Number(b.match(/slide(\d+)\.xml/i)?.[1] || 0);
      return numA - numB;
    });

  const pages = [];
  for (let i = 0; i < slideEntries.length; i += 1) {
    const xml = await zip.files[slideEntries[i]].async('string');
    // Extract paragraphs (<a:p>) preserving line breaks between text runs
    const paragraphs = [];
    const pMatches = xml.match(/<a:p\b[^>]*>[\s\S]*?<\/a:p>/gi) || [];
    for (const pXml of pMatches) {
      const textParts = [];
      const tMatches = pXml.match(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/gi) || [];
      for (const tXml of tMatches) {
        const inner = tXml.replace(/<[^>]+>/g, '');
        if (inner) textParts.push(decodeXmlEntities(inner));
      }
      const line = textParts.join('').trim();
      if (line) paragraphs.push(line);
    }

    const cleaned = sanitizeChunkText(paragraphs.join('\n'));
    if (cleaned) {
      pages.push({
        pageNumber: i + 1,
        sectionTitle: paragraphs[0]?.slice(0, 100) || `Slide ${i + 1}`,
        text: cleaned
      });
    }
  }

  return pages;
}

async function attemptGeminiPdfOcr(buffer) {
  const cfg = await getActiveAIConfig();
  if (!cfg.aiEnabled || !isAIConfigured() || buffer.length > 8 * 1024 * 1024) {
    return null;
  }
  try {
    const ai = createGeminiClient();
    const res = await ai.models.generateContent({
      model: cfg.textModel,
      contents: [
        {
          role: 'user',
          parts: [
            { inlineData: { mimeType: 'application/pdf', data: buffer.toString('base64') } },
            {
              text: 'Extract all legible academic text from this scanned PDF verbatim, preserving headings and paragraph breaks. Do not summarize.'
            }
          ]
        }
      ]
    });
    const text = sanitizeChunkText(res?.text || '');
    return text.length >= 20 ? text : null;
  } catch {
    return null;
  }
}

export async function parseAcademicDocument({ buffer, mimeType = '', originalFilename = '', enableOcr = true }) {
  const lowerName = String(originalFilename || '').toLowerCase();
  const mime = String(mimeType || '').toLowerCase();

  // 1. PDF
  if (mime === 'application/pdf' || lowerName.endsWith('.pdf')) {
    const uint8 = new Uint8Array(buffer);
    const { text, totalPages } = await extractText(uint8, { mergePages: false });
    const rawPages = Array.isArray(text) ? text : [String(text || '')];
    const pages = rawPages
      .map((pageText, idx) => {
        const cleaned = sanitizeChunkText(pageText);
        return {
          pageNumber: idx + 1,
          sectionTitle: detectSectionTitle(cleaned, `Page ${idx + 1}`),
          text: cleaned
        };
      })
      .filter((p) => p.text.length > 0);

    const totalChars = pages.reduce((sum, p) => sum + p.text.length, 0);
    let ocrApplied = false;

    if (totalChars < 20 && enableOcr) {
      const ocrText = await attemptGeminiPdfOcr(buffer);
      if (ocrText) {
        ocrApplied = true;
        pages.push({
          pageNumber: 1,
          sectionTitle: detectSectionTitle(ocrText, 'OCR Extracted Content'),
          text: ocrText
        });
      }
    }

    const fullText = pages.map((p) => p.text).join('\n\n');
    return {
      fullText,
      pages,
      pageCount: Number(totalPages) || pages.length || 1,
      ocrApplied
    };
  }

  // 2. DOCX
  if (
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    lowerName.endsWith('.docx')
  ) {
    const result = await mammoth.extractRawText({ buffer });
    const cleaned = sanitizeChunkText(result.value || '');
    const sections = cleaned
      .split(/\n{3,}/)
      .map((s) => s.trim())
      .filter(Boolean);
    const pages = (sections.length > 0 ? sections : cleaned ? [cleaned] : []).map((sec, idx) => ({
      pageNumber: idx + 1,
      sectionTitle: detectSectionTitle(sec, `Section ${idx + 1}`),
      text: sec
    }));
    return {
      fullText: cleaned,
      pages,
      pageCount: Math.max(1, pages.length),
      ocrApplied: false
    };
  }

  // 3. PPTX
  if (
    mime === 'application/vnd.openxmlformats-officedocument.presentationml.presentation' ||
    lowerName.endsWith('.pptx')
  ) {
    const pages = await extractPptxPages(buffer);
    const fullText = pages.map((p) => p.text).join('\n\n');
    return {
      fullText,
      pages,
      pageCount: pages.length,
      ocrApplied: false
    };
  }

  // 4. Plain Text / Markdown
  if (mime.startsWith('text/') || lowerName.endsWith('.txt') || lowerName.endsWith('.md')) {
    const cleaned = sanitizeChunkText(buffer.toString('utf8'));
    const mdSections = cleaned
      .split(/(?=^#{1,3}\s+)/m)
      .map((s) => s.trim())
      .filter(Boolean);
    const pages = (mdSections.length > 0 ? mdSections : cleaned ? [cleaned] : []).map((sec, idx) => ({
      pageNumber: idx + 1,
      sectionTitle: detectSectionTitle(sec, `Section ${idx + 1}`),
      text: sec
    }));
    return {
      fullText: cleaned,
      pages,
      pageCount: Math.max(1, pages.length),
      ocrApplied: false
    };
  }

  const err = new Error('Unsupported file format. Only PDF, DOCX, PPTX, TXT, and MD files are allowed.');
  err.statusCode = 400;
  err.code = 'UNSUPPORTED_FILE_TYPE';
  throw err;
}
