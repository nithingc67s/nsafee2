import { sanitizeChunkText } from '../../../utils/fileExtractor.js';
import {
  deduplicateContextBlocks,
  hashText,
  sanitizeUntrustedContext
} from '../../../services/ai/promptOptimizer.js';
import { getActiveAIConfig } from '../config/aiConfig.js';

/**
 * Formats ranked academic chunks into a deduplicated, token-budgeted, injection-hardened
 * context block with deterministic [S1], [S2], ... citation tags and a contextHash.
 */
export async function buildGroundedContext(chunks = [], { maxContextChars = null } = {}) {
  const cfg = await getActiveAIConfig();
  const budget = Math.max(1500, Number(maxContextChars || cfg.ragMaxContextChars || 12000));

  const dedupedChunks = deduplicateContextBlocks(chunks);
  const selected = [];
  const blocks = [];
  let usedChars = 0;

  for (let i = 0; i < dedupedChunks.length; i += 1) {
    const chunk = dedupedChunks[i];
    const sourceNum = selected.length + 1;
    const cleanText = sanitizeUntrustedContext(sanitizeChunkText(chunk.text || ''));
    if (!cleanText) continue;

    const header = `[S${sourceNum}] Document: "${chunk.resourceTitle}" | Page/Slide: ${chunk.pageNumber || 1}${
      chunk.sectionTitle ? ` | Section: ${chunk.sectionTitle}` : ''
    }${chunk.unitTitle ? ` | Unit: ${chunk.unitTitle}` : ''} | Chunk #${chunk.chunkIndex}`;

    const entry = `${header}\n${cleanText}`;
    if (usedChars + entry.length > budget && selected.length > 0) {
      break;
    }

    selected.push({
      ...chunk,
      sourceTag: `S${sourceNum}`,
      sourceIndex: sourceNum - 1,
      text: cleanText
    });
    blocks.push(entry);
    usedChars += entry.length + 2;
  }

  const contextText = blocks.join('\n\n---\n\n');
  const contextHash = selected.length
    ? hashText(
        selected
          .map((c) => `${c.resourceId || ''}:${c.chunkIndex ?? ''}:${c.text.slice(0, 160)}`)
          .join('|')
      )
    : '';

  return {
    selectedChunks: selected,
    contextText,
    contextHash,
    totalContextChars: usedChars
  };
}
