/**
 * Validates and builds structured citations strictly from retrieved academic chunks
 * so the model can never invent non-existent references.
 */
export function buildVerifiedCitations(selectedChunks = [], citedIndices = [], answerText = '') {
  if (!Array.isArray(selectedChunks) || selectedChunks.length === 0) {
    return [];
  }

  const indexSet = new Set();

  if (Array.isArray(citedIndices)) {
    for (const raw of citedIndices) {
      const idx = Number(raw);
      if (Number.isInteger(idx) && idx >= 0 && idx < selectedChunks.length) {
        indexSet.add(idx);
      }
    }
  }

  // Also extract [S1], [S2], [Source 0] style inline citations from answerText
  const tagMatches = String(answerText || '').matchAll(/\[(?:S|Source\s*)(\d+)\]/gi);
  for (const match of tagMatches) {
    const num = Number(match[1]);
    if (Number.isInteger(num)) {
      // [S1] is 1-based, [Source 0] may be 0-based
      const zeroIdx = match[0].toLowerCase().startsWith('[s') && !match[0].toLowerCase().startsWith('[source')
        ? num - 1
        : num;
      if (zeroIdx >= 0 && zeroIdx < selectedChunks.length) {
        indexSet.add(zeroIdx);
      }
    }
  }

  // If the model answered with grounded chunks but omitted indices, attach top cited chunks
  if (indexSet.size === 0 && selectedChunks.length > 0) {
    const fallbackCount = Math.min(2, selectedChunks.length);
    for (let i = 0; i < fallbackCount; i += 1) {
      indexSet.add(i);
    }
  }

  return Array.from(indexSet)
    .sort((a, b) => a - b)
    .map((idx) => {
      const c = selectedChunks[idx];
      return {
        index: idx,
        sourceTag: c.sourceTag || `S${idx + 1}`,
        documentId: c.resourceId || '',
        resourceTitle: c.resourceTitle || 'Academic Document',
        originalFilename: c.originalFilename || '',
        documentType: c.documentType || 'LECTURE_NOTES',
        pageNumber: Number(c.pageNumber || 1),
        sectionTitle: c.sectionTitle || '',
        unitTitle: c.unitTitle || '',
        chunkIndex: Number(c.chunkIndex || 0),
        score: Number(c.score || 0),
        excerpt: String(c.text || '').slice(0, 260)
      };
    });
}
