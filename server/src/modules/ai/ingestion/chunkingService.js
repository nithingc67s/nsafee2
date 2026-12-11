import { RecursiveCharacterTextSplitter } from '@langchain/textsplitters';
import { Document } from '@langchain/core/documents';
import { getActiveAIConfig } from '../config/aiConfig.js';
import { estimateTokenCount } from '../services/aiTelemetryService.js';

/**
 * Splits parsed academic pages into LangChain Documents using RecursiveCharacterTextSplitter,
 * preserving page numbers, section titles, and institutional RBAC metadata on every chunk.
 */
export async function chunkAcademicPages({
  pages = [],
  baseMetadata = {},
  chunkSizeOverride = null,
  chunkOverlapOverride = null
}) {
  const cfg = await getActiveAIConfig();
  const chunkSize = Math.max(200, Math.min(2000, Number(chunkSizeOverride || cfg.ragChunkSize || 600)));
  const chunkOverlap = Math.max(
    20,
    Math.min(Math.floor(chunkSize / 2), Number(chunkOverlapOverride || cfg.ragChunkOverlap || 100))
  );

  const splitter = new RecursiveCharacterTextSplitter({
    chunkSize,
    chunkOverlap,
    separators: ['\n\n', '\n', '. ', '? ', '! ', '; ', ' ', '']
  });

  const langchainDocs = [];
  let globalChunkIndex = 0;

  for (const page of pages) {
    const text = String(page?.text || '').trim();
    if (!text) continue;

    const splitTexts = await splitter.splitText(text);
    for (const chunkText of splitTexts) {
      const trimmed = chunkText.trim();
      if (!trimmed) continue;

      const tokenCount = estimateTokenCount(trimmed);
      const metadata = {
        ...baseMetadata,
        pageNumber: Number(page.pageNumber) || 1,
        sectionTitle: String(page.sectionTitle || '').slice(0, 140),
        chunkIndex: globalChunkIndex,
        tokenCount
      };

      langchainDocs.push(
        new Document({
          pageContent: trimmed,
          metadata
        })
      );
      globalChunkIndex += 1;
    }
  }

  return langchainDocs;
}
