import { lexicalScore } from '../../../utils/fileExtractor.js';

/**
 * Re-ranks vector search candidates by combining semantic similarity, lexical match,
 * section/title alignment, and deduplicating overlapping near-identical chunks.
 */
export function rerankRetrievedChunks({
  query = '',
  candidates = [],
  topK = 5,
  minScore = 0.05
}) {
  if (!Array.isArray(candidates) || candidates.length === 0) {
    return [];
  }

  const scored = candidates.map((item) => {
    const hasVector = item.hasVector !== false && item.vectorScore > 0;
    const titleBoost = lexicalScore(query, `${item.resourceTitle} ${item.sectionTitle} ${item.unitTitle} ${item.topic}`) * 0.12;
    const baseScore = hasVector
      ? item.vectorScore * 0.75 + item.lexicalScore * 0.25
      : item.lexicalScore * 0.9;
    const finalScore = Math.min(1, Number((baseScore + titleBoost).toFixed(4)));

    return {
      ...item,
      score: finalScore
    };
  });

  scored.sort((a, b) => b.score - a.score);

  // Deduplicate identical/near-duplicate chunks by normalized prefix + resource
  const seenKeys = new Set();
  const deduped = [];
  for (const item of scored) {
    const fingerprint = `${item.resourceId}:${String(item.text || '').slice(0, 120).toLowerCase().replace(/\s+/g, ' ')}`;
    if (seenKeys.has(fingerprint)) continue;
    seenKeys.add(fingerprint);
    deduped.push(item);
  }

  // Apply score threshold, but if all candidates are below a strict vector threshold
  // yet have meaningful lexical overlap in fallback mode, keep the strongest relevant hits.
  const filtered = deduped.filter((item) => item.score >= minScore);
  if (filtered.length > 0) {
    return filtered.slice(0, topK);
  }

  const fallbackRelevant = deduped.filter((item) => item.score >= 0.05);
  if (fallbackRelevant.length > 0) {
    return fallbackRelevant.slice(0, topK);
  }

  return deduped.slice(0, Math.min(topK, 3));
}
