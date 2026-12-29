import "./env.js";

export const DEFAULT_CHUNK_TARGET_TOKENS = 700;
export const DEFAULT_CHUNK_OVERLAP_TOKENS = 100;
export const DEFAULT_CHARS_PER_TOKEN = 4;
export const DEFAULT_MAX_PDF_PAGES = 200;

/**
 * Parse a positive integer environment variable safely, falling back to the
 * provided default when unset or invalid.
 */
function parsePositiveInt(rawValue, fallback) {
  if (rawValue === undefined || rawValue === null || String(rawValue).trim() === "") {
    return fallback;
  }
  const parsed = Number.parseInt(String(rawValue).trim(), 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * Parse a non-negative integer environment variable safely.
 */
function parseNonNegativeInt(rawValue, fallback) {
  if (rawValue === undefined || rawValue === null || String(rawValue).trim() === "") {
    return fallback;
  }
  const parsed = Number.parseInt(String(rawValue).trim(), 10);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

/**
 * Build validated chunking configuration from environment variables (or
 * explicit overrides for testing/evaluation).
 *
 * Chunk target (700) and overlap (100) are starting hypotheses inside the
 * 600-800 / 80-120 bands documented in ADR-003 — not fixed truths.
 */
export function resolveChunkingConfig(env = process.env) {
  const targetTokens = parsePositiveInt(
    env.RAG_CHUNK_TARGET_TOKENS,
    DEFAULT_CHUNK_TARGET_TOKENS,
  );
  const rawOverlap = parseNonNegativeInt(
    env.RAG_CHUNK_OVERLAP_TOKENS,
    DEFAULT_CHUNK_OVERLAP_TOKENS,
  );
  const overlapTokens = rawOverlap < targetTokens ? rawOverlap : 0;

  return {
    targetTokens,
    overlapTokens,
    charsPerToken: DEFAULT_CHARS_PER_TOKEN,
  };
}

export const ragConfig = {
  maxPdfPages: parsePositiveInt(process.env.MAX_PDF_PAGES, DEFAULT_MAX_PDF_PAGES),
  chunking: resolveChunkingConfig(process.env),
};
