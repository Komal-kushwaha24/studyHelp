import "./env.js";

export const DEFAULT_CHUNK_TARGET_TOKENS = 700;
export const DEFAULT_CHUNK_OVERLAP_TOKENS = 100;
export const DEFAULT_CHARS_PER_TOKEN = 4;
export const DEFAULT_MAX_PDF_PAGES = 200;

export const DEFAULT_EMBEDDING_MODEL = "gemini-embedding-001";
export const DEFAULT_EMBEDDING_DIMENSIONS = 1536;
export const DEFAULT_EMBEDDING_BATCH_SIZE = 16;
export const DEFAULT_EMBEDDING_TIMEOUT_MS = 30_000;
export const DEFAULT_EMBEDDING_MAX_RETRIES = 3;
export const DEFAULT_EMBEDDING_BASE_DELAY_MS = 500;
export const DEFAULT_LLM_MODEL = "gemini-flash-latest";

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
 * Parse a non-blank string environment variable safely.
 */
function parseNonEmptyString(rawValue, fallback) {
  if (typeof rawValue !== "string") return fallback;
  const trimmed = rawValue.trim();
  return trimmed.length > 0 ? trimmed : fallback;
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

/**
 * Build non-secret Gemini embedding and generation settings from env vars.
 * `GEMINI_API_KEY` is intentionally excluded so logging this config can never
 * leak credentials.
 */
export function resolveGeminiConfig(env = process.env) {
  return {
    embeddingModel: parseNonEmptyString(
      env.GEMINI_EMBEDDING_MODEL,
      DEFAULT_EMBEDDING_MODEL,
    ),
    embeddingDimensions: parsePositiveInt(
      env.GEMINI_EMBEDDING_DIMENSIONS,
      DEFAULT_EMBEDDING_DIMENSIONS,
    ),
    embeddingBatchSize: parsePositiveInt(
      env.GEMINI_EMBEDDING_BATCH_SIZE,
      DEFAULT_EMBEDDING_BATCH_SIZE,
    ),
    embeddingTimeoutMs: parsePositiveInt(
      env.GEMINI_EMBEDDING_TIMEOUT_MS,
      DEFAULT_EMBEDDING_TIMEOUT_MS,
    ),
    embeddingMaxRetries: parseNonNegativeInt(
      env.GEMINI_EMBEDDING_MAX_RETRIES,
      DEFAULT_EMBEDDING_MAX_RETRIES,
    ),
    embeddingBaseDelayMs: parsePositiveInt(
      env.GEMINI_EMBEDDING_BASE_DELAY_MS,
      DEFAULT_EMBEDDING_BASE_DELAY_MS,
    ),
    llmModel: parseNonEmptyString(env.GEMINI_LLM_MODEL, DEFAULT_LLM_MODEL),
  };
}

export const ragConfig = {
  maxPdfPages: parsePositiveInt(process.env.MAX_PDF_PAGES, DEFAULT_MAX_PDF_PAGES),
  chunking: resolveChunkingConfig(process.env),
  gemini: resolveGeminiConfig(process.env),
};
