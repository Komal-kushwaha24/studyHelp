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
export const DEFAULT_LLM_MODEL = "gemini-3-flash-preview";

export const DEFAULT_MAX_CONCURRENT_INGESTIONS = 2;
export const DEFAULT_MAX_PROCESSING_ATTEMPTS = 3;
export const DEFAULT_HEARTBEAT_INTERVAL_MS = 30_000;
export const DEFAULT_STALE_LEASE_MS = 5 * 60_000;
export const DEFAULT_RECOVERY_INTERVAL_MS = 5 * 60_000;
export const DEFAULT_CHUNK_INSERT_BATCH_SIZE = 50;

export const DEFAULT_RAG_TOP_K = 4;
// Left at 0 (no cutoff) intentionally until Phase 9 sweeps real textbook
// questions to calibrate an evidence-backed similarity threshold.
export const DEFAULT_RAG_MIN_SIMILARITY = 0;

export const DEFAULT_LLM_TEMPERATURE = 0.2;
// gemini-3-flash-preview shares maxOutputTokens between hidden thinking tokens
// and visible text (model limit: 65,536). 4096 + LOW thinking prevents mid-sentence
// truncation on multi-part academic answers without opening unbounded spend.
export const DEFAULT_LLM_MAX_OUTPUT_TOKENS = 4096;
export const DEFAULT_LLM_THINKING_LEVEL = "LOW";
export const ALLOWED_THINKING_LEVELS = new Set(["MINIMAL", "LOW", "MEDIUM", "HIGH"]);
export const DEFAULT_LLM_TIMEOUT_MS = 30_000;
export const DEFAULT_RAG_MAX_CONTEXT_TOKENS = 3200;
export const DEFAULT_RAG_MAX_HISTORY_TURNS = 6;
export const DEFAULT_CITATION_EXCERPT_MAX_CHARS = 240;

export const DEFAULT_NOTES_BATCH_INPUT_TOKENS = 2200;
export const DEFAULT_NOTES_FALLBACK_SECTION_TOKENS = 2200;
export const DEFAULT_NOTES_STALE_LEASE_MS = 3 * 60_000;
export const DEFAULT_NOTES_TIMEOUT_MS = 60_000;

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
 * Parse a bounded floating-point similarity value inside [0, 1].
 */
function parseUnitFloat(rawValue, fallback) {
  if (rawValue === undefined || rawValue === null || String(rawValue).trim() === "") {
    return fallback;
  }
  const parsed = Number.parseFloat(String(rawValue).trim());
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : fallback;
}

/**
 * Parse a non-blank string environment variable safely.
 */
function parseNonEmptyString(rawValue, fallback) {
  if (typeof rawValue !== "string") return fallback;
  const trimmed = rawValue.trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

function parseThinkingLevel(rawValue, fallback) {
  if (typeof rawValue !== "string") return fallback;
  const normalized = rawValue.trim().toUpperCase();
  return ALLOWED_THINKING_LEVELS.has(normalized) ? normalized : fallback;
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

/**
 * Build ingestion worker lease, retry, and concurrency configuration.
 */
export function resolveIngestionConfig(env = process.env) {
  return {
    maxConcurrentIngestions: parsePositiveInt(
      env.RAG_MAX_CONCURRENT_INGESTIONS,
      DEFAULT_MAX_CONCURRENT_INGESTIONS,
    ),
    maxProcessingAttempts: parsePositiveInt(
      env.RAG_MAX_PROCESSING_ATTEMPTS,
      DEFAULT_MAX_PROCESSING_ATTEMPTS,
    ),
    heartbeatIntervalMs: parsePositiveInt(
      env.RAG_HEARTBEAT_INTERVAL_MS,
      DEFAULT_HEARTBEAT_INTERVAL_MS,
    ),
    staleLeaseMs: parsePositiveInt(env.RAG_STALE_LEASE_MS, DEFAULT_STALE_LEASE_MS),
    recoveryIntervalMs: parsePositiveInt(
      env.RAG_RECOVERY_INTERVAL_MS,
      DEFAULT_RECOVERY_INTERVAL_MS,
    ),
    chunkInsertBatchSize: parsePositiveInt(
      env.RAG_CHUNK_INSERT_BATCH_SIZE,
      DEFAULT_CHUNK_INSERT_BATCH_SIZE,
    ),
  };
}

/**
 * Build exact cosine similarity retrieval settings.
 */
export function resolveRetrievalConfig(env = process.env) {
  return {
    topK: Math.min(20, parsePositiveInt(env.RAG_TOP_K, DEFAULT_RAG_TOP_K)),
    minSimilarity: parseUnitFloat(
      env.RAG_MIN_SIMILARITY,
      DEFAULT_RAG_MIN_SIMILARITY,
    ),
  };
}

/**
 * Build grounded Gemini generation and context-budget settings.
 */
export function resolveGenerationConfig(env = process.env) {
  return {
    temperature: parseUnitFloat(env.RAG_LLM_TEMPERATURE, DEFAULT_LLM_TEMPERATURE),
    maxOutputTokens: parsePositiveInt(
      env.RAG_LLM_MAX_OUTPUT_TOKENS,
      DEFAULT_LLM_MAX_OUTPUT_TOKENS,
    ),
    thinkingLevel: parseThinkingLevel(
      env.RAG_LLM_THINKING_LEVEL,
      DEFAULT_LLM_THINKING_LEVEL,
    ),
    timeoutMs: parsePositiveInt(env.RAG_LLM_TIMEOUT_MS, DEFAULT_LLM_TIMEOUT_MS),
    maxContextTokens: parsePositiveInt(
      env.RAG_MAX_CONTEXT_TOKENS,
      DEFAULT_RAG_MAX_CONTEXT_TOKENS,
    ),
    maxHistoryTurns: parseNonNegativeInt(
      env.RAG_MAX_HISTORY_TURNS,
      DEFAULT_RAG_MAX_HISTORY_TURNS,
    ),
    maxExcerptChars: parsePositiveInt(
      env.RAG_CITATION_EXCERPT_MAX_CHARS,
      DEFAULT_CITATION_EXCERPT_MAX_CHARS,
    ),
  };
}

/**
 * Build AI Notes v1 configuration.
 * Reuses `resolveGenerationConfig()` so `RAG-FIX-005` (`maxOutputTokens: 4096`,
 * `thinkingLevel: "LOW"`, `temperature: 0.2`) remains the single source of truth.
 */
export function resolveNotesConfig(env = process.env) {
  const generation = resolveGenerationConfig(env);
  return {
    batchInputTokens: parsePositiveInt(
      env.RAG_NOTES_BATCH_INPUT_TOKENS,
      DEFAULT_NOTES_BATCH_INPUT_TOKENS,
    ),
    fallbackSectionTokens: parsePositiveInt(
      env.RAG_NOTES_FALLBACK_SECTION_TOKENS,
      DEFAULT_NOTES_FALLBACK_SECTION_TOKENS,
    ),
    staleLeaseMs: parsePositiveInt(
      env.RAG_NOTES_STALE_LEASE_MS,
      DEFAULT_NOTES_STALE_LEASE_MS,
    ),
    temperature: generation.temperature,
    maxOutputTokens: generation.maxOutputTokens,
    thinkingLevel: generation.thinkingLevel,
    timeoutMs: parsePositiveInt(env.RAG_NOTES_TIMEOUT_MS, DEFAULT_NOTES_TIMEOUT_MS),
  };
}

export const ragConfig = {
  maxPdfPages: parsePositiveInt(process.env.MAX_PDF_PAGES, DEFAULT_MAX_PDF_PAGES),
  chunking: resolveChunkingConfig(process.env),
  gemini: resolveGeminiConfig(process.env),
  ingestion: resolveIngestionConfig(process.env),
  retrieval: resolveRetrievalConfig(process.env),
  generation: resolveGenerationConfig(process.env),
  notes: resolveNotesConfig(process.env),
};
