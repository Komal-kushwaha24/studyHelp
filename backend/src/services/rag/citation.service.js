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

const EXCERPT_STOPWORDS = new Set([
  "the", "and", "for", "that", "this", "with", "from", "are", "was", "were",
  "have", "has", "had", "not", "but", "what", "when", "where", "which", "who",
  "why", "how", "does", "did", "can", "could", "would", "should", "about",
  "into", "over", "under", "between", "explain", "detail", "describe", "tell",
  "give", "list", "notes", "pdf", "document", "using", "used", "your", "their",
]);

function extractQueryTerms(queryText) {
  if (typeof queryText !== "string" || queryText.trim().length === 0) return [];
  const raw = queryText.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  const seen = new Set();
  const terms = [];
  for (const word of raw) {
    if (word.length < 2 || EXCERPT_STOPWORDS.has(word) || seen.has(word)) continue;
    seen.add(word);
    terms.push(word);
  }
  return terms;
}

function trimToMaxChars(text, maxChars) {
  if (text.length <= maxChars) return text;
  const sliced = text.slice(0, maxChars);
  const lastSpace = sliced.lastIndexOf(" ");
  const cleanCut = lastSpace > Math.floor(maxChars * 0.6) ? sliced.slice(0, lastSpace) : sliced;
  return `${cleanCut.trim()}...`;
}

/**
 * Create a short, clean preview excerpt directly from PostgreSQL chunk text
 * (never from LLM-paraphrased text). When `queryText` is provided, selects the
 * sentence window with the highest query-term overlap so the preview reflects
 * the cited topic rather than always returning the chunk's opening line.
 */
export function buildSafeExcerpt(content, maxChars = 240, queryText = "") {
  const compact = String(content ?? "").replace(/\s+/g, " ").trim();
  if (compact.length <= maxChars) return compact;

  const terms = extractQueryTerms(queryText);
  if (terms.length > 0) {
    const sentences = compact
      .split(/(?<=[.!?•])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (sentences.length > 1) {
      let bestIdx = 0;
      let bestScore = 0;
      for (let i = 0; i < sentences.length; i += 1) {
        const lower = sentences[i].toLowerCase();
        const words = new Set(lower.match(/[a-z0-9]+/g) ?? []);
        let score = 0;
        for (const term of terms) {
          if (words.has(term)) score += 2;
          else if (term.length >= 4 && lower.includes(term)) score += 1;
        }
        if (score > bestScore) {
          bestScore = score;
          bestIdx = i;
        }
      }

      if (bestScore > 0) {
        let excerpt = sentences[bestIdx];
        let nextIdx = bestIdx + 1;
        while (nextIdx < sentences.length && excerpt.length + 1 + sentences[nextIdx].length <= maxChars) {
          excerpt = `${excerpt} ${sentences[nextIdx]}`;
          nextIdx += 1;
        }
        const prefix = bestIdx > 0 ? "..." : "";
        const suffix = nextIdx < sentences.length && !excerpt.endsWith("...") ? "..." : "";
        const body = trimToMaxChars(excerpt, Math.max(40, maxChars - prefix.length - suffix.length));
        return `${prefix}${body}${body.endsWith("...") ? "" : suffix}`;
      }
    }
  }

  return trimToMaxChars(compact, maxChars);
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
  question = "",
  truncated = false,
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
      excerpt: buildSafeExcerpt(chunk.content, maxExcerptChars, question),
      similarity: chunk.similarity,
    });
  }

  // Sort deterministically by citation number (`C1, C2, C3, ...`) for clean UI display.
  sources.sort((a, b) => Number(a.citationId.slice(1)) - Number(b.citationId.slice(1)));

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

  // Only when generation hit MAX_TOKENS, trim an unclosed trailing citation stub
  // (e.g. `[C` or `[C2` or `[C1, `) without ever altering valid closed citations.
  if (truncated) {
    cleanAnswer = cleanAnswer
      .replace(/[ \t]*\[(?:C\d*(?:\s*,\s*C?\d*)*)?$/i, "")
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
