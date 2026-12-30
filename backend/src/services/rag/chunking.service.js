import {
  DEFAULT_CHARS_PER_TOKEN,
  DEFAULT_CHUNK_OVERLAP_TOKENS,
  DEFAULT_CHUNK_TARGET_TOKENS,
} from "../../config/rag.js";

const MARKDOWN_HEADING_REGEX = /^#{1,6}\s+(.+)$/;
const NUMBERED_HEADING_REGEX =
  /^(?:(?:chapter|section|unit|module)\s+\d+(?:\.\d+)*\s*[:.\-–—]?\s+\S.*|\d+(?:\.\d+)*\.?\s+[A-Z][^\n]{1,90})$/i;
const MAX_HEADING_LENGTH = 100;

/**
 * Fast, offline token estimate for English academic text (~4 characters/token).
 * Documented as a heuristic: code-heavy or symbol-dense text can drift slightly
 * from a model's exact tokenizer, so Phase 4 can swap in an exact counter via DI.
 */
export function estimateTokenCount(text, charsPerToken = DEFAULT_CHARS_PER_TOKEN) {
  if (typeof text !== "string") return 0;
  const trimmed = text.trim();
  if (trimmed.length === 0) return 0;
  return Math.max(1, Math.ceil(trimmed.length / charsPerToken));
}

/**
 * Detect common academic heading formats on a single short line without
 * accidentally treating full sentences or prose paragraphs as headings.
 */
export function detectSectionHeading(block) {
  if (typeof block !== "string") return null;
  const lines = block
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length === 0) return null;
  const firstLine = lines[0];
  if (firstLine.length < 3 || firstLine.length > MAX_HEADING_LENGTH) {
    return null;
  }

  const mdMatch = firstLine.match(MARKDOWN_HEADING_REGEX);
  if (mdMatch) {
    return mdMatch[1].trim();
  }

  // Skip lines ending with sentence punctuation (likely regular prose).
  if (/[.,;:!?]$/.test(firstLine)) {
    return null;
  }

  if (NUMBERED_HEADING_REGEX.test(firstLine) && firstLine.split(/\s+/).length <= 12) {
    return firstLine;
  }

  const isAllCaps =
    /[A-Z]/.test(firstLine) &&
    firstLine === firstLine.toUpperCase() &&
    firstLine.split(/\s+/).length <= 10 &&
    firstLine.length <= 80;

  return isAllCaps ? firstLine : null;
}

/**
 * Greedily pack ordered string pieces back together up to `maxTokens` using
 * `joiner` so recursive splitting never produces tiny needless fragments.
 */
function mergePieces(pieces, joiner, maxTokens, countTokens) {
  const merged = [];
  let current = "";

  for (const rawPiece of pieces) {
    const piece = rawPiece.trim();
    if (!piece) continue;

    if (!current) {
      current = piece;
      continue;
    }

    const candidate = `${current}${joiner}${piece}`;
    if (countTokens(candidate) <= maxTokens) {
      current = candidate;
    } else {
      merged.push(current);
      current = piece;
    }
  }

  if (current) {
    merged.push(current);
  }
  return merged;
}

/**
 * Recursively split an oversized text block along natural academic boundaries:
 * paragraphs (`\n\n`) -> lines (`\n`) -> sentences -> words -> hard char slices.
 */
function splitOversizedText(text, maxTokens, countTokens, charsPerToken) {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (countTokens(trimmed) <= maxTokens) return [trimmed];

  const strategies = [
    { split: (s) => s.split(/\n{2,}/), joiner: "\n\n" },
    { split: (s) => s.split(/\n/), joiner: "\n" },
    { split: (s) => s.split(/(?<=[.!?])\s+/), joiner: " " },
    { split: (s) => s.split(/\s+/), joiner: " " },
  ];

  for (const strategy of strategies) {
    const parts = strategy.split(trimmed).map((p) => p.trim()).filter(Boolean);
    if (parts.length <= 1) continue;

    const refined = [];
    for (const part of parts) {
      if (countTokens(part) <= maxTokens) {
        refined.push(part);
      } else {
        refined.push(...splitOversizedText(part, maxTokens, countTokens, charsPerToken));
      }
    }
    return mergePieces(refined, strategy.joiner, maxTokens, countTokens);
  }

  // Hard fallback for an unbroken string (e.g., long URL/hash/table token)
  // so chunking always terminates and respects the token ceiling.
  const maxChars = Math.max(1, maxTokens * charsPerToken);
  const slices = [];
  for (let start = 0; start < trimmed.length; start += maxChars) {
    slices.push(trimmed.slice(start, start + maxChars));
  }
  return slices;
}

/**
 * Extract trailing overlap text up to `overlapTokens`, aligning on sentence or
 * word boundaries when possible so overlap never cuts awkwardly mid-word.
 */
function extractTailOverlap(text, overlapTokens, countTokens) {
  if (overlapTokens <= 0) return "";
  const trimmed = text.trim();
  if (!trimmed) return "";
  if (countTokens(trimmed) <= overlapTokens) return trimmed;

  const sentences = trimmed.split(/(?<=[.!?])\s+/).filter(Boolean);
  if (sentences.length > 1) {
    const picked = [];
    for (let i = sentences.length - 1; i >= 0; i -= 1) {
      const candidate = [sentences[i], ...picked].join(" ");
      if (countTokens(candidate) <= overlapTokens) {
        picked.unshift(sentences[i]);
      } else {
        break;
      }
    }
    if (picked.length > 0) {
      return picked.join(" ");
    }
  }

  const words = trimmed.split(/\s+/).filter(Boolean);
  const pickedWords = [];
  for (let i = words.length - 1; i >= 0; i -= 1) {
    const candidate = [words[i], ...pickedWords].join(" ");
    if (countTokens(candidate) <= overlapTokens) {
      pickedWords.unshift(words[i]);
    } else {
      break;
    }
  }

  return pickedWords.join(" ");
}

/**
 * Build ordered page-tagged segments from cleaned pages while tracking the
 * active academic heading across paragraphs and page boundaries.
 */
function buildPageSegments(pages, targetTokens, countTokens, charsPerToken) {
  const segments = [];
  let activeHeading = null;
  let nonEmptyPages = 0;

  for (let i = 0; i < pages.length; i += 1) {
    const page = pages[i];
    const pageNumber = page?.pageNumber ?? i + 1;
    const rawText = typeof page?.text === "string" ? page.text.trim() : "";
    if (!rawText) continue;

    nonEmptyPages += 1;
    const paragraphs = rawText.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);

    for (const paragraph of paragraphs) {
      const heading = detectSectionHeading(paragraph);
      if (heading) {
        activeHeading = heading;
      }

      const pieces = splitOversizedText(
        paragraph,
        targetTokens,
        countTokens,
        charsPerToken,
      );

      for (const piece of pieces) {
        segments.push({
          pageNumber,
          text: piece,
          sectionHeading: activeHeading,
        });
      }
    }
  }

  return { segments, nonEmptyPages };
}

/**
 * Carry trailing overlap pieces from the end of a flushed chunk into the start
 * of the next chunk while preserving exact page provenance.
 */
function buildOverlapCarry(chunkSegments, overlapTokens, countTokens) {
  if (overlapTokens <= 0 || chunkSegments.length === 0) return [];

  const carry = [];
  let usedTokens = 0;

  for (let i = chunkSegments.length - 1; i >= 0; i -= 1) {
    const seg = chunkSegments[i];
    const segTokens = countTokens(seg.text);

    if (usedTokens + segTokens <= overlapTokens) {
      carry.unshift({ ...seg, isOverlap: true });
      usedTokens += segTokens;
      continue;
    }

    const remainingTokens = overlapTokens - usedTokens;
    if (remainingTokens > 0) {
      const tail = extractTailOverlap(seg.text, remainingTokens, countTokens);
      if (tail) {
        carry.unshift({
          pageNumber: seg.pageNumber,
          text: tail,
          sectionHeading: seg.sectionHeading,
          isOverlap: true,
        });
      }
    }
    break;
  }

  return carry;
}

/**
 * Convert an accumulated list of page-tagged segments into one output chunk.
 * Uses primary (non-overlap) segments for `pageStart` and `pageEnd` so
 * carrying trailing overlap from page N into page N+1 never pulls `pageStart`
 * backwards by a page when a student clicks `View ->`.
 */
function finalizeChunk(segments, chunkIndex, countTokens) {
  const content = segments.map((s) => s.text).join("\n\n").trim();
  if (!content) return null;

  const primarySegments = segments.filter((s) => !s.isOverlap);
  const pageSource = primarySegments.length > 0 ? primarySegments : segments;
  let pageStart = pageSource[0].pageNumber;
  let pageEnd = pageSource[0].pageNumber;
  for (const seg of pageSource) {
    if (seg.pageNumber < pageStart) pageStart = seg.pageNumber;
    if (seg.pageNumber > pageEnd) pageEnd = seg.pageNumber;
  }

  // Prefer the first non-overlap segment's heading so a brand-new section
  // chunk reflects its own heading rather than the trailing previous section.
  const primarySegment = primarySegments[0] ?? segments[0];

  return {
    chunkIndex,
    pageStart,
    pageEnd,
    sectionHeading: primarySegment.sectionHeading ?? null,
    tokenCount: countTokens(content),
    charCount: content.length,
    content,
  };
}

/**
 * Create a configurable structure-aware recursive chunker.
 * Accepts an optional `countTokens` function so exact model tokenizers can be
 * plugged in later without changing chunking logic.
 */
export function createChunker({
  targetTokens = DEFAULT_CHUNK_TARGET_TOKENS,
  overlapTokens = DEFAULT_CHUNK_OVERLAP_TOKENS,
  charsPerToken = DEFAULT_CHARS_PER_TOKEN,
  preferPageBoundaries = true,
  minPageFlushRatio = 0.35,
  countTokens = (text) => estimateTokenCount(text, charsPerToken),
} = {}) {
  if (!Number.isInteger(targetTokens) || targetTokens <= 0) {
    throw new RangeError("targetTokens must be a positive integer.");
  }
  if (!Number.isInteger(overlapTokens) || overlapTokens < 0) {
    throw new RangeError("overlapTokens must be a non-negative integer.");
  }
  if (overlapTokens >= targetTokens) {
    throw new RangeError("overlapTokens must be strictly less than targetTokens.");
  }
  const minPageFlushTokens = Math.max(1, Math.floor(targetTokens * minPageFlushRatio));

  /**
   * Split cleaned pages from `textCleaning.service.js` into overlapping chunks
   * with page spans, section headings, token estimates, and monotonic indices.
   *
   * @param {Array<{ pageNumber: number, text: string }>} pages
   */
  function chunkCleanedPages(pages) {
    if (!Array.isArray(pages)) {
      throw new TypeError("pages must be an array.");
    }

    const { segments, nonEmptyPages } = buildPageSegments(
      pages,
      targetTokens,
      countTokens,
      charsPerToken,
    );

    const chunks = [];
    let current = [];
    let hasNewContent = false;

    const flushCurrent = () => {
      if (!hasNewContent || current.length === 0) return;
      const finalized = finalizeChunk(current, chunks.length, countTokens);
      if (finalized) {
        chunks.push(finalized);
      }
      current = buildOverlapCarry(current, overlapTokens, countTokens);
      hasNewContent = false;
    };

    for (const seg of segments) {
      const lastPrimary = [...current].reverse().find((s) => !s.isOverlap) ?? null;
      const crossedPage =
        preferPageBoundaries &&
        hasNewContent &&
        lastPrimary &&
        seg.pageNumber !== lastPrimary.pageNumber;

      if (crossedPage) {
        const primaryText = current
          .filter((s) => !s.isOverlap)
          .map((s) => s.text)
          .join("\n\n");
        if (countTokens(primaryText) >= minPageFlushTokens) {
          // Flush at the page break so normal textbook pages keep exact
          // single-page provenance (`pageStart === pageEnd`). Overlap is
          // still carried inside `content` for LLM context continuity.
          flushCurrent();
        }
      }

      const candidateText = [...current, seg].map((s) => s.text).join("\n\n");
      if (current.length > 0 && countTokens(candidateText) > targetTokens) {
        // Guard against an overlap-only buffer exceeding target before new content fits:
        // flush only if real new content was accumulated; otherwise drop overlap so
        // the new full-size segment always makes forward progress.
        if (hasNewContent) {
          flushCurrent();
          const retryText = [...current, seg].map((s) => s.text).join("\n\n");
          if (countTokens(retryText) > targetTokens) {
            current = [];
          }
        } else {
          current = [];
        }
      }

      current.push({ ...seg, isOverlap: false });
      hasNewContent = true;
    }

    // Never emit a trailing chunk containing only overlap from the previous chunk.
    flushCurrent();

    const tokenCounts = chunks.map((c) => c.tokenCount);
    const totalTokens = tokenCounts.reduce((sum, n) => sum + n, 0);

    return {
      chunks,
      stats: {
        totalChunks: chunks.length,
        avgTokenCount: chunks.length > 0 ? Math.round(totalTokens / chunks.length) : 0,
        minTokenCount: chunks.length > 0 ? Math.min(...tokenCounts) : 0,
        maxTokenCount: chunks.length > 0 ? Math.max(...tokenCounts) : 0,
        totalInputPages: pages.length,
        nonEmptyPages,
        targetTokens,
        overlapTokens,
      },
    };
  }

  return { chunkCleanedPages };
}

export const defaultChunker = createChunker();
export const chunkCleanedPages = (pages) => defaultChunker.chunkCleanedPages(pages);
