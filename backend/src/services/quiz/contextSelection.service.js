import "../../config/env.js";
import { estimateTokenCount } from "../rag/chunking.service.js";

export const DEFAULT_QUIZ_CONTEXT_TOKEN_BUDGET = 4500;
export const DEFAULT_MIN_QUIZ_CONTEXT_TOKENS = 20;
const CHUNK_WRAPPER_OVERHEAD_TOKENS = 16;
const MAX_PAGE_BUCKETS = 6;

export class QuizContextError extends Error {
  constructor(
    message,
    { code = "INSUFFICIENT_DOCUMENT_CONTEXT", statusCode = 422 } = {},
  ) {
    super(message);
    this.name = "QuizContextError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

/**
 * Resolve configured quiz context token budget from environment or default.
 */
export function resolveQuizContextTokenBudget(env = process.env) {
  const raw = env?.QUIZ_CONTEXT_TOKEN_BUDGET;
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return DEFAULT_QUIZ_CONTEXT_TOKEN_BUDGET;
  }
  const parsed = Number.parseInt(String(raw).trim(), 10);
  return Number.isInteger(parsed) && parsed > 0
    ? parsed
    : DEFAULT_QUIZ_CONTEXT_TOKEN_BUDGET;
}

/**
 * Compute per-chunk token cost using stored RAG `token_count` when present,
 * falling back to the repository's 4 chars/token heuristic.
 */
export function getChunkTokenCost(chunk) {
  const baseTokens =
    typeof chunk?.tokenCount === "number" &&
    Number.isFinite(chunk.tokenCount) &&
    chunk.tokenCount > 0
      ? Math.ceil(chunk.tokenCount)
      : estimateTokenCount(chunk?.content ?? "");

  return baseTokens + CHUNK_WRAPPER_OVERHEAD_TOKENS;
}

/**
 * Order chunks deterministically and partition into sections using either:
 * 1. Existing `section_heading` metadata when >= 2 distinct headings exist.
 * 2. Page-range bands (`page_start`..`page_end`) across the document when
 *    headings are missing or sparse (falling back to chunk-index slices if
 *    all chunks share a single page).
 */
function partitionChunksIntoSections(chunks) {
  const sorted = [...chunks].sort((a, b) => {
    const idxDiff = (a.chunkIndex ?? 0) - (b.chunkIndex ?? 0);
    if (idxDiff !== 0) return idxDiff;
    return (a.pageStart ?? 1) - (b.pageStart ?? 1);
  });

  const distinctHeadings = new Set(
    sorted
      .map((c) =>
        typeof c.sectionHeading === "string" ? c.sectionHeading.trim().toLowerCase() : "",
      )
      .filter(Boolean),
  );

  if (distinctHeadings.size >= 2) {
    const sections = [];
    let currentKey = null;
    let currentBucket = null;

    for (const chunk of sorted) {
      const heading =
        typeof chunk.sectionHeading === "string" && chunk.sectionHeading.trim() !== ""
          ? chunk.sectionHeading.trim()
          : null;

      const targetKey = heading ? heading.toLowerCase() : currentKey ?? "__intro__";
      if (!currentBucket || targetKey !== currentKey) {
        currentKey = targetKey;
        currentBucket = {
          label: heading ?? "Document Introduction",
          chunks: [],
        };
        sections.push(currentBucket);
      }
      currentBucket.chunks.push(chunk);
    }

    return {
      strategy: "section_heading",
      sections,
    };
  }

  const pageNumbers = sorted.map((c) =>
    Number.isInteger(c.pageStart) && c.pageStart >= 1 ? c.pageStart : 1,
  );
  const minPage = Math.min(...pageNumbers);
  const maxPage = Math.max(...pageNumbers);
  const pageSpan = maxPage - minPage + 1;

  if (pageSpan >= 2) {
    const bucketCount = Math.min(MAX_PAGE_BUCKETS, pageSpan, sorted.length);
    const buckets = Array.from({ length: bucketCount }, (_, i) => ({
      label: `Page band ${i + 1}`,
      chunks: [],
    }));

    for (const chunk of sorted) {
      const page = Number.isInteger(chunk.pageStart) && chunk.pageStart >= 1
        ? chunk.pageStart
        : minPage;
      const ratio = (page - minPage) / pageSpan;
      const bucketIndex = Math.min(bucketCount - 1, Math.floor(ratio * bucketCount));
      buckets[bucketIndex].chunks.push(chunk);
    }

    return {
      strategy: "page_range",
      sections: buckets.filter((b) => b.chunks.length > 0),
    };
  }

  // Single-page or unknown-page fallback: divide ordered chunks into even slices.
  const sliceCount = Math.min(MAX_PAGE_BUCKETS, sorted.length);
  const buckets = Array.from({ length: sliceCount }, (_, i) => ({
    label: `Segment ${i + 1}`,
    chunks: [],
  }));

  for (let i = 0; i < sorted.length; i += 1) {
    const idx = Math.min(sliceCount - 1, Math.floor((i * sliceCount) / sorted.length));
    buckets[idx].chunks.push(sorted[i]);
  }

  return {
    strategy: "chunk_sequence",
    sections: buckets.filter((b) => b.chunks.length > 0),
  };
}

/**
 * Build a balanced pick order within one section (first -> middle -> remaining
 * evenly spaced) so pass 1 hits representative content before deepening.
 */
function orderSectionRepresentatives(sectionChunks) {
  if (sectionChunks.length <= 2) return [...sectionChunks];

  const pickedIndices = [];
  const seen = new Set();
  const pushIdx = (idx) => {
    if (!seen.has(idx)) {
      seen.add(idx);
      pickedIndices.push(idx);
    }
  };

  pushIdx(0);
  pushIdx(Math.floor(sectionChunks.length / 2));
  pushIdx(sectionChunks.length - 1);

  for (let i = 1; i < sectionChunks.length - 1; i += 1) {
    pushIdx(i);
  }

  return pickedIndices.map((idx) => sectionChunks[idx]);
}

/**
 * Select document-wide representative chunks within a strict token budget.
 * Never defaults to sending all chunks or relying on similarity Top-K alone.
 *
 * @param {{
 *   chunks: Array<Object>,
 *   maxContextTokens?: number,
 *   minContextTokens?: number,
 * }} params
 */
export function selectRepresentativeChunks({
  chunks,
  maxContextTokens = resolveQuizContextTokenBudget(),
  minContextTokens = DEFAULT_MIN_QUIZ_CONTEXT_TOKENS,
}) {
  if (!Array.isArray(chunks) || chunks.length === 0) {
    throw new QuizContextError(
      "Document has no processed chunks available for quiz generation.",
      { code: "MISSING_DOCUMENT_CHUNKS", statusCode: 422 },
    );
  }

  const nonEmptyChunks = chunks.filter(
    (chunk) => typeof chunk?.content === "string" && chunk.content.trim().length > 0,
  );
  if (nonEmptyChunks.length === 0) {
    throw new QuizContextError(
      "Document chunks contain no readable text for quiz generation.",
      { code: "EMPTY_DOCUMENT_CONTENT", statusCode: 422 },
    );
  }

  const totalRawContentTokens = nonEmptyChunks.reduce(
    (sum, chunk) =>
      sum +
      (typeof chunk.tokenCount === "number" && chunk.tokenCount > 0
        ? chunk.tokenCount
        : estimateTokenCount(chunk.content)),
    0,
  );

  if (totalRawContentTokens < minContextTokens) {
    throw new QuizContextError(
      "Document does not contain enough readable content to generate grounded quiz questions.",
      { code: "INSUFFICIENT_DOCUMENT_CONTEXT", statusCode: 422 },
    );
  }

  const effectiveBudget = Math.max(1, Number(maxContextTokens) || DEFAULT_QUIZ_CONTEXT_TOKEN_BUDGET);
  const { strategy, sections } = partitionChunksIntoSections(nonEmptyChunks);
  const sectionQueues = sections.map((section) => ({
    label: section.label,
    ordered: orderSectionRepresentatives(section.chunks),
    cursor: 0,
  }));

  const selected = [];
  const selectedIds = new Set();
  const coveredSections = new Set();
  let usedTokens = 0;

  // Round-robin across every section so broad document coverage is prioritized
  // before adding extra depth from any single section.
  let progress = true;
  while (progress) {
    progress = false;

    for (const queue of sectionQueues) {
      while (queue.cursor < queue.ordered.length) {
        const candidate = queue.ordered[queue.cursor];
        queue.cursor += 1;

        const key = candidate.id ?? candidate.chunkId ?? `idx:${candidate.chunkIndex}`;
        if (selectedIds.has(key)) continue;

        const cost = getChunkTokenCost(candidate);
        if (usedTokens + cost > effectiveBudget) {
          // Try next chunk in queue in case an earlier chunk was oversized while a
          // smaller chunk in the same section fits within the remaining budget.
          continue;
        }

        selected.push(candidate);
        selectedIds.add(key);
        coveredSections.add(queue.label);
        usedTokens += cost;
        progress = true;
        break;
      }
    }
  }

  if (selected.length === 0) {
    throw new QuizContextError(
      "Context token budget is too small to include any processed document chunk.",
      { code: "TOKEN_BUDGET_TOO_SMALL", statusCode: 422 },
    );
  }

  // Restore original reading order so prompt context flows coherently.
  selected.sort((a, b) => (a.chunkIndex ?? 0) - (b.chunkIndex ?? 0));

  return {
    selectedChunks: selected,
    summary: {
      strategy,
      totalAvailableChunks: nonEmptyChunks.length,
      selectedChunkCount: selected.length,
      totalSectionsDetected: sections.length,
      sectionsCoveredCount: coveredSections.size,
      estimatedContextTokens: usedTokens,
      maxContextTokens: effectiveBudget,
    },
  };
}
