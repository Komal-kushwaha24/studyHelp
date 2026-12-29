import { INSUFFICIENT_CONTEXT_PREFIX } from "./promptBuilder.service.js";

// Matches both single `[C1]` and grouped `[C1, C2]` / `[C3, C5]` citations.
const CITATION_GROUP_REGEX = /\[((?:C\d+\s*,\s*)*C\d+)\]/gi;
const CITATION_ID_REGEX = /C(\d+)/gi;

/**
 * Extract unique normalized citation labels (`C1`, `C2`, ...) from model output
 * in order of first appearance. Supports grouped citations such as `[C1, C2]`.
 */
export function extractCitationIds(text) {
  if (typeof text !== "string" || text.length === 0) {
    return [];
  }

  const seen = new Set();
  const ids = [];
  for (const groupMatch of text.matchAll(CITATION_GROUP_REGEX)) {
    for (const idMatch of groupMatch[1].matchAll(CITATION_ID_REGEX)) {
      const normalized = `C${idMatch[1]}`;
      if (!seen.has(normalized)) {
        seen.add(normalized);
        ids.push(normalized);
      }
    }
  }
  return ids;
}

/**
 * Create a short, clean preview excerpt directly from PostgreSQL chunk text
 * (never from LLM-paraphrased text).
 */
export function buildSafeExcerpt(content, maxChars = 240) {
  const compact = String(content ?? "").replace(/\s+/g, " ").trim();
  if (compact.length <= maxChars) return compact;
  const sliced = compact.slice(0, maxChars);
  const lastSpace = sliced.lastIndexOf(" ");
  const cleanCut = lastSpace > Math.floor(maxChars * 0.6) ? sliced.slice(0, lastSpace) : sliced;
  return `${cleanCut.trim()}...`;
}

/**
 * Check whether a retrieved chunk's page range is valid (1-indexed, monotonic,
 * and inside `pageCount` when known).
 */
function hasValidPageRange(chunk, pageCount) {
  if (!Number.isInteger(chunk?.pageStart) || !Number.isInteger(chunk?.pageEnd)) {
    return false;
  }
  if (chunk.pageStart < 1 || chunk.pageEnd < chunk.pageStart) {
    return false;
  }
  if (Number.isInteger(pageCount) && pageCount > 0 && chunk.pageEnd > pageCount) {
    return false;
  }
  return true;
}

/**
 * Verify **citation provenance** (NOT semantic answer faithfulness!).
 *
 * - Confirms each cited `[Ck]` exists inside the current turn's `chunkMap`.
 * - Copies `documentId`, `documentName`, `pageStart`, `pageEnd`, and `excerpt`
 *   strictly from PostgreSQL chunk metadata — never trusting LLM-printed names/pages.
 * - Drops & strips unknown/fabricated `[C99]` tokens from the returned text.
 *
 * Note: Passing provenance validation does NOT guarantee every factual claim in
 * `answer` is semantically entailed by the cited chunk. Answer faithfulness is
 * evaluated separately (see docs/rag/testing/retrieval-evaluation.md).
 */
export function validateAndFormatCitations({
  answerText,
  chunkMap,
  pageCount = null,
  maxExcerptChars = 240,
}) {
  const raw = typeof answerText === "string" ? answerText.trim() : "";

  if (raw.toUpperCase().startsWith(INSUFFICIENT_CONTEXT_PREFIX)) {
    const cleaned = raw.slice(INSUFFICIENT_CONTEXT_PREFIX.length).trim();
    return {
      answer:
        cleaned ||
        "I could not find enough information in this PDF to answer your question accurately.",
      insufficientContext: true,
      sources: [],
      droppedCitationIds: [],
      ungroundedWarning: false,
    };
  }

  const citedIds = extractCitationIds(raw);
  const sources = [];
  const droppedCitationIds = [];
  const droppedSet = new Set();

  for (const id of citedIds) {
    const chunk = chunkMap instanceof Map ? chunkMap.get(id) : undefined;
    if (!chunk || !hasValidPageRange(chunk, pageCount)) {
      droppedCitationIds.push(id);
      droppedSet.add(id);
      continue;
    }

    sources.push({
      citationId: id,
      chunkId: chunk.chunkId,
      documentId: chunk.documentId,
      documentName: chunk.documentName,
      // `pageNumber` matches the existing frontend `SourceCitations` contract.
      pageNumber: chunk.pageStart,
      pageStart: chunk.pageStart,
      pageEnd: chunk.pageEnd,
      sectionHeading: chunk.sectionHeading ?? null,
      excerpt: buildSafeExcerpt(chunk.content, maxExcerptChars),
      similarity: chunk.similarity,
    });
  }

  // Strip fabricated/invalid citation IDs (preserving valid siblings inside `[C1, C99]`).
  let cleanAnswer = raw;
  if (droppedSet.size > 0) {
    cleanAnswer = raw
      .replace(CITATION_GROUP_REGEX, (_fullMatch, inner) => {
        const kept = [];
        for (const idMatch of inner.matchAll(CITATION_ID_REGEX)) {
          const normalized = `C${idMatch[1]}`;
          if (!droppedSet.has(normalized)) kept.push(normalized);
        }
        return kept.length > 0 ? `[${kept.join(", ")}]` : "";
      })
      .replace(/[ \t]{2,}/g, " ")
      .replace(/\s+([.,;:!?])/g, "$1")
      .trim();
  }

  return {
    answer: cleanAnswer,
    insufficientContext: false,
    sources,
    droppedCitationIds,
    ungroundedWarning: sources.length === 0,
  };
}
