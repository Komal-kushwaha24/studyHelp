import { GoogleGenAI } from "@google/genai";
import "../config/env.js";
import { resolveGeminiConfig } from "../config/rag.js";

export const EMBEDDING_TASK_TYPES = Object.freeze({
  DOCUMENT: "RETRIEVAL_DOCUMENT",
  QUERY: "RETRIEVAL_QUERY",
});

const MAX_RETRY_DELAY_MS = 10_000;
const RETRYABLE_STATUS_CODES = new Set([429, 500, 502, 503, 504]);
const NON_RETRYABLE_STATUS_CODES = new Set([400, 401, 403, 404]);

export class GeminiConfigError extends Error {
  constructor(message = "GEMINI_API_KEY is not configured.") {
    super(message);
    this.name = "GeminiConfigError";
    this.code = "GEMINI_CONFIG_ERROR";
  }
}

export class GeminiApiError extends Error {
  constructor(
    message,
    { code = "GEMINI_API_ERROR", statusCode, retryable = false } = {},
  ) {
    super(message);
    this.name = "GeminiApiError";
    this.code = code;
    this.retryable = Boolean(retryable);
    if (statusCode !== undefined) {
      this.statusCode = statusCode;
    }
  }
}

export class EmbeddingValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "EmbeddingValidationError";
    this.code = "INVALID_EMBEDDING";
  }
}

/**
 * Extract an HTTP-like numeric status code from SDK errors when available.
 */
function extractStatusCode(error) {
  const candidate = error?.status ?? error?.statusCode ?? error?.code;
  return typeof candidate === "number" && Number.isInteger(candidate)
    ? candidate
    : undefined;
}

/**
 * Classify whether a Gemini API error is safe to retry (rate limits, transient
 * 5xx server failures, timeouts, or temporary network drops). Client errors
 * like 400/401/403/404 fail fast immediately.
 */
export function isRetryableGeminiError(error) {
  if (error instanceof GeminiConfigError || error instanceof EmbeddingValidationError) {
    return false;
  }

  const statusCode = extractStatusCode(error);
  if (statusCode !== undefined) {
    if (NON_RETRYABLE_STATUS_CODES.has(statusCode)) return false;
    if (RETRYABLE_STATUS_CODES.has(statusCode)) return true;
  }

  const name = typeof error?.name === "string" ? error.name : "";
  const message = typeof error?.message === "string" ? error.message : "";
  if (name === "AbortError" || name === "TimeoutError") {
    return true;
  }
  if (/INVALID_ARGUMENT|PERMISSION_DENIED|UNAUTHENTICATED|NOT_FOUND/i.test(message)) {
    return false;
  }
  return /RESOURCE_EXHAUSTED|UNAVAILABLE|DEADLINE_EXCEEDED|ECONNRESET|ETIMEDOUT|fetch failed|rate limit/i.test(
    message,
  );
}

/**
 * Translate raw SDK failures into safe, credential-free error objects.
 */
function toSafeGeminiError(error, operationLabel) {
  if (
    error instanceof GeminiConfigError ||
    error instanceof EmbeddingValidationError ||
    error instanceof GeminiApiError
  ) {
    return error;
  }

  const statusCode = extractStatusCode(error);
  const retryable = isRetryableGeminiError(error);
  const name = typeof error?.name === "string" ? error.name : "";

  if (name === "AbortError" || name === "TimeoutError") {
    return new GeminiApiError(`${operationLabel} timed out.`, {
      code: "GEMINI_TIMEOUT",
      statusCode: 504,
      retryable: true,
    });
  }

  if (statusCode === 429) {
    return new GeminiApiError(`${operationLabel} hit API rate limits.`, {
      code: "GEMINI_RATE_LIMITED",
      statusCode: 429,
      retryable: true,
    });
  }

  return new GeminiApiError(`${operationLabel} failed.`, {
    code: "GEMINI_API_ERROR",
    statusCode,
    retryable,
  });
}

/**
 * Compute bounded exponential backoff delay with jitter to avoid synchronized
 * retry spikes against Gemini rate limits.
 */
export function computeRetryDelayMs(
  attempt,
  baseDelayMs = 500,
  randomFn = Math.random,
) {
  const exp = Math.min(MAX_RETRY_DELAY_MS, baseDelayMs * 2 ** Math.max(0, attempt));
  const jitterFactor = 0.75 + randomFn() * 0.5;
  return Math.min(MAX_RETRY_DELAY_MS, Math.round(exp * jitterFactor));
}

/**
 * Verify a returned embedding vector has the exact expected dimension count,
 * contains only finite numbers, and is not an all-zero vector (which makes
 * cosine similarity undefined).
 */
export function validateEmbeddingVector(values, expectedDimensions) {
  if (!Array.isArray(values)) {
    throw new EmbeddingValidationError("Embedding response values must be an array.");
  }

  if (values.length !== expectedDimensions) {
    throw new EmbeddingValidationError(
      `Embedding dimension mismatch: expected ${expectedDimensions}, received ${values.length}.`,
    );
  }

  let squaredNorm = 0;
  for (let i = 0; i < values.length; i += 1) {
    const num = values[i];
    if (typeof num !== "number" || !Number.isFinite(num)) {
      throw new EmbeddingValidationError(
        `Embedding contains a non-finite value at index ${i}.`,
      );
    }
    squaredNorm += num * num;
  }

  if (squaredNorm === 0) {
    throw new EmbeddingValidationError(
      "Embedding vector has zero magnitude and cannot be used for cosine similarity.",
    );
  }

  return values;
}

function defaultSleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Split an array into sequential sub-arrays of at most `size`.
 */
function chunkArray(items, size) {
  const batches = [];
  for (let i = 0; i < items.length; i += size) {
    batches.push(items.slice(i, i + size));
  }
  return batches;
}

/**
 * Create a Gemini provider adapter wrapping `@google/genai@1.52.0`.
 * Note: `@google/genai@1.52.0` has no `batchEmbedContents` method — batching
 * uses `ai.models.embedContent({ model, contents: [...], config })`.
 *
 * The client is created lazily so importing this module never crashes routes or
 * unit tests when `GEMINI_API_KEY` is absent.
 */
export function createGeminiProvider({
  apiKey = process.env.GEMINI_API_KEY,
  config = resolveGeminiConfig(),
  createClient = (key) => new GoogleGenAI({ apiKey: key }),
  sleep = defaultSleep,
  randomFn = Math.random,
} = {}) {
  const {
    embeddingModel,
    embeddingDimensions,
    embeddingBatchSize,
    embeddingTimeoutMs,
    embeddingMaxRetries,
    embeddingBaseDelayMs,
    llmModel,
  } = config;

  let cachedClient = null;

  function getClient() {
    if (cachedClient) return cachedClient;
    if (typeof apiKey !== "string" || apiKey.trim() === "") {
      throw new GeminiConfigError("GEMINI_API_KEY is not configured.");
    }
    cachedClient = createClient(apiKey.trim());
    return cachedClient;
  }

  async function withRetry(operationLabel, fn, maxRetries = embeddingMaxRetries) {
    let lastError = null;
    const boundedRetries = Math.max(0, maxRetries);
    for (let attempt = 0; attempt <= boundedRetries; attempt += 1) {
      try {
        return await fn();
      } catch (error) {
        const safeError = toSafeGeminiError(error, operationLabel);
        lastError = safeError;
        if (!safeError.retryable || attempt === boundedRetries) {
          throw safeError;
        }
        const delayMs = computeRetryDelayMs(attempt, embeddingBaseDelayMs, randomFn);
        await sleep(delayMs);
      }
    }
    throw lastError ?? new GeminiApiError(`${operationLabel} failed.`);
  }

  /**
   * Generate document-chunk embeddings in SDK-compatible batches using
   * `RETRIEVAL_DOCUMENT`. Validates every returned vector before returning.
   *
   * @param {string[]} texts
   * @param {{ title?: string }} [options]
   * @returns {Promise<{
   *   embeddings: number[][],
   *   model: string,
   *   dimensions: number,
   *   batchCount: number,
   * }>}
   */
  async function embedDocuments(texts, { title } = {}) {
    if (!Array.isArray(texts) || texts.length === 0) {
      throw new TypeError("texts must be a non-empty array of strings.");
    }

    const normalized = texts.map((item, idx) => {
      if (typeof item !== "string" || item.trim() === "") {
        throw new TypeError(`texts[${idx}] must be a non-empty string.`);
      }
      return item.trim();
    });

    const trimmedTitle =
      typeof title === "string" && title.trim() !== "" ? title.trim() : undefined;

    const client = getClient();
    const batches = chunkArray(normalized, embeddingBatchSize);
    const allEmbeddings = [];

    for (const batch of batches) {
      const response = await withRetry("Gemini embedding request", () =>
        client.models.embedContent({
          model: embeddingModel,
          contents: batch,
          config: {
            outputDimensionality: embeddingDimensions,
            taskType: EMBEDDING_TASK_TYPES.DOCUMENT,
            abortSignal: AbortSignal.timeout(embeddingTimeoutMs),
            ...(trimmedTitle ? { title: trimmedTitle } : {}),
          },
        }),
      );

      const returned = Array.isArray(response?.embeddings) ? response.embeddings : null;
      if (!returned || returned.length !== batch.length) {
        throw new EmbeddingValidationError(
          `Embedding batch count mismatch: expected ${batch.length}, received ${returned ? returned.length : 0}.`,
        );
      }

      for (const entry of returned) {
        allEmbeddings.push(
          validateEmbeddingVector(entry?.values, embeddingDimensions),
        );
      }
    }

    return {
      embeddings: allEmbeddings,
      model: embeddingModel,
      dimensions: embeddingDimensions,
      batchCount: batches.length,
    };
  }

  /**
   * Generate a single query embedding using `RETRIEVAL_QUERY` and the exact
   * same model & output dimensionality used for stored chunks.
   *
   * @param {string} text
   * @returns {Promise<{ embedding: number[], model: string, dimensions: number }>}
   */
  async function embedQuery(text) {
    if (typeof text !== "string" || text.trim() === "") {
      throw new TypeError("Query text must be a non-empty string.");
    }

    const client = getClient();
    const response = await withRetry("Gemini query embedding request", () =>
      client.models.embedContent({
        model: embeddingModel,
        contents: text.trim(),
        config: {
          outputDimensionality: embeddingDimensions,
          taskType: EMBEDDING_TASK_TYPES.QUERY,
          abortSignal: AbortSignal.timeout(embeddingTimeoutMs),
        },
      }),
    );

    const returned = Array.isArray(response?.embeddings) ? response.embeddings : null;
    if (!returned || returned.length !== 1) {
      throw new EmbeddingValidationError(
        `Query embedding count mismatch: expected 1, received ${returned ? returned.length : 0}.`,
      );
    }

    return {
      embedding: validateEmbeddingVector(returned[0]?.values, embeddingDimensions),
      model: embeddingModel,
      dimensions: embeddingDimensions,
    };
  }

  /**
   * Count tokens using the Gemini API tokenizer (defaults to `embeddingModel`
   * so chunk-size calibration matches the embedding model used in ingestion).
   */
  async function countTokens(text, model = embeddingModel) {
    if (typeof text !== "string" || text.trim() === "") {
      return 0;
    }

    const client = getClient();
    const response = await withRetry("Gemini token count request", () =>
      client.models.countTokens({
        model,
        contents: text,
        config: {
          abortSignal: AbortSignal.timeout(embeddingTimeoutMs),
        },
      }),
    );

    return Number(response?.totalTokens ?? 0);
  }

  const BLOCKED_FINISH_REASONS = new Set([
    "SAFETY",
    "RECITATION",
    "BLOCKLIST",
    "PROHIBITED_CONTENT",
    "SPII",
  ]);

  function normalizeUsageMetadata(rawUsage) {
    if (!rawUsage || typeof rawUsage !== "object") return null;
    const toCount = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
    return {
      promptTokenCount: toCount(rawUsage.promptTokenCount),
      candidatesTokenCount: toCount(rawUsage.candidatesTokenCount),
      thoughtsTokenCount: toCount(rawUsage.thoughtsTokenCount),
      totalTokenCount: toCount(rawUsage.totalTokenCount),
    };
  }

  /**
   * Shared execution helper enforcing the canonical Gemini response contract:
   * `{ text, model, finishReason, truncated, usageMetadata }`.
   * Creates a fresh `AbortSignal.timeout()` inside every retry attempt so
   * retries never inherit an already-aborted signal.
   */
  async function executeContentGeneration({
    operationLabel,
    systemInstruction,
    contents,
    model = llmModel,
    temperature = 0.2,
    maxOutputTokens = 4096,
    thinkingConfig = undefined,
    responseMimeType = null,
    responseJsonSchema = undefined,
    timeoutMs = embeddingTimeoutMs,
    maxRetries = embeddingMaxRetries,
    emptyMessage = "Gemini returned an empty response.",
    includeLegacyUsageAliases = false,
  }) {
    if (typeof systemInstruction !== "string" || systemInstruction.trim() === "") {
      throw new TypeError("systemInstruction must be a non-empty string.");
    }
    if (!Array.isArray(contents) || contents.length === 0) {
      throw new TypeError("contents must be a non-empty array.");
    }

    const normalizedThinkingConfig =
      thinkingConfig && typeof thinkingConfig === "object"
        ? {
            ...thinkingConfig,
            ...(typeof thinkingConfig.thinkingLevel === "string" &&
            thinkingConfig.thinkingLevel.trim() !== ""
              ? { thinkingLevel: thinkingConfig.thinkingLevel.trim().toUpperCase() }
              : {}),
          }
        : undefined;

    const client = getClient();
    const response = await withRetry(
      operationLabel,
      () => {
        const requestConfig = {
          systemInstruction,
          temperature,
          maxOutputTokens,
          abortSignal: AbortSignal.timeout(timeoutMs),
        };
        if (normalizedThinkingConfig) {
          requestConfig.thinkingConfig = normalizedThinkingConfig;
        }
        if (typeof responseMimeType === "string" && responseMimeType.trim() !== "") {
          requestConfig.responseMimeType = responseMimeType.trim();
        }
        if (responseJsonSchema) {
          requestConfig.responseJsonSchema = responseJsonSchema;
        }
        return client.models.generateContent({
          model,
          contents,
          config: requestConfig,
        });
      },
      maxRetries,
    );

    const candidate = response?.candidates?.[0] ?? null;
    const finishReason =
      typeof candidate?.finishReason === "string" && candidate.finishReason.trim() !== ""
        ? candidate.finishReason.trim()
        : null;
    const normalizedUsage = normalizeUsageMetadata(response?.usageMetadata);

    if (finishReason && BLOCKED_FINISH_REASONS.has(finishReason)) {
      throw new GeminiApiError(
        `Gemini stopped generating due to policy restriction (${finishReason}).`,
        {
          code: "GEMINI_BLOCKED_RESPONSE",
          statusCode: 502,
          retryable: false,
        },
      );
    }

    const text = typeof response?.text === "string" ? response.text.trim() : "";
    if (!text) {
      throw new GeminiApiError(emptyMessage, {
        code: "GEMINI_EMPTY_RESPONSE",
        statusCode: 502,
        retryable: false,
      });
    }

    const usageMetadata = normalizedUsage
      ? includeLegacyUsageAliases
        ? {
            inputTokens: normalizedUsage.promptTokenCount,
            outputTokens: normalizedUsage.candidatesTokenCount,
            thoughtsTokenCount: normalizedUsage.thoughtsTokenCount,
            totalTokens: normalizedUsage.totalTokenCount,
            promptTokenCount: normalizedUsage.promptTokenCount,
            candidatesTokenCount: normalizedUsage.candidatesTokenCount,
            totalTokenCount: normalizedUsage.totalTokenCount,
          }
        : normalizedUsage
      : null;

    return {
      text,
      model,
      finishReason,
      truncated: finishReason === "MAX_TOKENS",
      usageMetadata,
    };
  }

  /**
   * Generate a grounded answer via Gemini with explicit `systemInstruction`
   * separation, conservative temperature, per-attempt timeout, and zero tools.
   */
  async function generateGroundedAnswer({
    systemInstruction,
    contents,
    model = llmModel,
    temperature = 0.2,
    maxOutputTokens = 4096,
    thinkingLevel = null,
    responseMimeType = null,
    timeoutMs = embeddingTimeoutMs,
    maxRetries = embeddingMaxRetries,
  }) {
    const thinkingConfig =
      typeof thinkingLevel === "string" && thinkingLevel.trim() !== ""
        ? { thinkingLevel: thinkingLevel.trim().toUpperCase() }
        : undefined;

    return executeContentGeneration({
      operationLabel: "Gemini answer generation request",
      systemInstruction,
      contents,
      model,
      temperature,
      maxOutputTokens,
      thinkingConfig,
      responseMimeType,
      timeoutMs,
      maxRetries,
      emptyMessage: "Gemini returned an empty response.",
      includeLegacyUsageAliases: false,
    });
  }

  /**
   * Generate a structured JSON payload via Gemini using native JSON mode
   * (`responseMimeType: "application/json"`) and optional `responseJsonSchema`.
   * Preserves legacy `inputTokens`/`outputTokens`/`totalTokens` aliases alongside
   * the canonical SDK usage fields for backward compatibility.
   */
  async function generateStructuredJson({
    systemInstruction,
    contents,
    responseJsonSchema,
    model = llmModel,
    temperature = 0.2,
    maxOutputTokens = 8192,
    timeoutMs = Math.max(embeddingTimeoutMs, 60_000),
    maxRetries = 1,
    thinkingConfig,
  }) {
    return executeContentGeneration({
      operationLabel: "Gemini structured JSON generation request",
      systemInstruction,
      contents,
      model,
      temperature,
      maxOutputTokens,
      thinkingConfig,
      responseMimeType: "application/json",
      responseJsonSchema,
      timeoutMs,
      maxRetries,
      emptyMessage: "Gemini returned an empty structured response.",
      includeLegacyUsageAliases: true,
    });
  }

  return {
    embedDocuments,
    embedQuery,
    countTokens,
    generateGroundedAnswer,
    generateStructuredJson,
    embeddingModel,
    embeddingDimensions,
    llmModel,
  };
}

export const geminiProvider = createGeminiProvider();
export const embedDocuments = (texts, options) =>
  geminiProvider.embedDocuments(texts, options);
export const embedQuery = (text) => geminiProvider.embedQuery(text);
