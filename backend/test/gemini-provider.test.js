import test from "node:test";
import assert from "node:assert/strict";

import { resolveGeminiConfig } from "../src/config/rag.js";
import {
  EMBEDDING_TASK_TYPES,
  EmbeddingValidationError,
  GeminiApiError,
  GeminiConfigError,
  computeRetryDelayMs,
  createGeminiProvider,
  isRetryableGeminiError,
  validateEmbeddingVector,
} from "../src/providers/gemini.provider.js";

function makeVector(length, value = 0.25) {
  return Array.from({ length }, () => value);
}

test("embedDocuments batches via ai.models.embedContent using RETRIEVAL_DOCUMENT and preserves order", async () => {
  const calls = [];
  const provider = createGeminiProvider({
    apiKey: "test-key",
    config: {
      embeddingModel: "gemini-embedding-001",
      embeddingDimensions: 4,
      embeddingBatchSize: 2,
      embeddingTimeoutMs: 5000,
      embeddingMaxRetries: 2,
      embeddingBaseDelayMs: 10,
      llmModel: "gemini-flash-latest",
    },
    createClient: () => ({
      models: {
        async embedContent(params) {
          calls.push(params);
          return {
            embeddings: params.contents.map((_, i) => ({
              values: [calls.length, i + 1, 0.5, 0.25],
            })),
          };
        },
      },
    }),
  });

  const result = await provider.embedDocuments(
    [" chunk 1 ", "chunk 2", "chunk 3"],
    { title: "OS Notes" },
  );

  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].contents, ["chunk 1", "chunk 2"]);
  assert.deepEqual(calls[1].contents, ["chunk 3"]);
  assert.equal(calls[0].model, "gemini-embedding-001");
  assert.equal(calls[0].config.outputDimensionality, 4);
  assert.equal(calls[0].config.taskType, EMBEDDING_TASK_TYPES.DOCUMENT);
  assert.equal(calls[0].config.title, "OS Notes");
  assert.ok(calls[0].config.abortSignal instanceof AbortSignal);

  assert.equal(result.batchCount, 2);
  assert.equal(result.dimensions, 4);
  assert.deepEqual(result.embeddings, [
    [1, 1, 0.5, 0.25],
    [1, 2, 0.5, 0.25],
    [2, 1, 0.5, 0.25],
  ]);
});

test("embedQuery uses RETRIEVAL_QUERY and returns a validated single vector", async () => {
  let received = null;
  const provider = createGeminiProvider({
    apiKey: "test-key",
    config: {
      embeddingModel: "gemini-embedding-001",
      embeddingDimensions: 3,
      embeddingBatchSize: 16,
      embeddingTimeoutMs: 5000,
      embeddingMaxRetries: 1,
      embeddingBaseDelayMs: 10,
      llmModel: "gemini-flash-latest",
    },
    createClient: () => ({
      models: {
        async embedContent(params) {
          received = params;
          return { embeddings: [{ values: [0.1, 0.2, 0.3] }] };
        },
      },
    }),
  });

  const res = await provider.embedQuery("  What is a deadlock? ");
  assert.equal(received.contents, "What is a deadlock?");
  assert.equal(received.config.taskType, EMBEDDING_TASK_TYPES.QUERY);
  assert.equal(received.config.outputDimensionality, 3);
  assert.deepEqual(res.embedding, [0.1, 0.2, 0.3]);
  assert.equal(res.model, "gemini-embedding-001");
});

test("validateEmbeddingVector rejects wrong length, non-finite numbers, and zero magnitude", () => {
  assert.deepEqual(validateEmbeddingVector([1, 2, 3], 3), [1, 2, 3]);
  assert.throws(() => validateEmbeddingVector("bad", 3), EmbeddingValidationError);
  assert.throws(() => validateEmbeddingVector([1, 2], 3), EmbeddingValidationError);
  assert.throws(() => validateEmbeddingVector([1, Number.NaN, 3], 3), EmbeddingValidationError);
  assert.throws(() => validateEmbeddingVector([1, Infinity, 3], 3), EmbeddingValidationError);
  assert.throws(() => validateEmbeddingVector([0, 0, 0], 3), EmbeddingValidationError);
});

test("embedDocuments rejects batch count mismatch and bad inputs without calling API", async () => {
  let called = false;
  const provider = createGeminiProvider({
    apiKey: "test-key",
    config: {
      embeddingModel: "gemini-embedding-001",
      embeddingDimensions: 3,
      embeddingBatchSize: 4,
      embeddingTimeoutMs: 5000,
      embeddingMaxRetries: 0,
      embeddingBaseDelayMs: 10,
      llmModel: "gemini-flash-latest",
    },
    createClient: () => ({
      models: {
        async embedContent() {
          called = true;
          return { embeddings: [{ values: makeVector(3) }] };
        },
      },
    }),
  });

  await assert.rejects(() => provider.embedDocuments([]), TypeError);
  await assert.rejects(() => provider.embedDocuments(["valid", "   "]), TypeError);
  await assert.rejects(() => provider.embedQuery(""), TypeError);
  assert.equal(called, false);

  await assert.rejects(
    () => provider.embedDocuments(["a", "b"]),
    EmbeddingValidationError,
  );
});

test("retries transient 429/503 errors with backoff and fails fast on 400/401 without leaking API key", async () => {
  let transientCalls = 0;
  const delays = [];

  const retryProvider = createGeminiProvider({
    apiKey: "super-secret-gemini-key",
    config: {
      embeddingModel: "gemini-embedding-001",
      embeddingDimensions: 2,
      embeddingBatchSize: 2,
      embeddingTimeoutMs: 5000,
      embeddingMaxRetries: 2,
      embeddingBaseDelayMs: 100,
      llmModel: "gemini-flash-latest",
    },
    sleep: async (ms) => delays.push(ms),
    randomFn: () => 0.5,
    createClient: () => ({
      models: {
        async embedContent() {
          transientCalls += 1;
          if (transientCalls === 1) {
            const err = new Error("rate limit");
            err.status = 429;
            throw err;
          }
          if (transientCalls === 2) {
            const err = new Error("server down");
            err.status = 503;
            throw err;
          }
          return { embeddings: [{ values: [0.3, 0.4] }] };
        },
      },
    }),
  });

  const ok = await retryProvider.embedQuery("hello");
  assert.deepEqual(ok.embedding, [0.3, 0.4]);
  assert.equal(transientCalls, 3);
  assert.deepEqual(delays, [100, 200]);

  let clientErrorCalls = 0;
  const failFastProvider = createGeminiProvider({
    apiKey: "super-secret-gemini-key",
    config: {
      embeddingModel: "gemini-embedding-001",
      embeddingDimensions: 2,
      embeddingBatchSize: 2,
      embeddingTimeoutMs: 5000,
      embeddingMaxRetries: 3,
      embeddingBaseDelayMs: 50,
      llmModel: "gemini-flash-latest",
    },
    sleep: async () => {},
    createClient: () => ({
      models: {
        async embedContent() {
          clientErrorCalls += 1;
          const err = new Error("bad key super-secret-gemini-key");
          err.status = 401;
          throw err;
        },
      },
    }),
  });

  await assert.rejects(
    () => failFastProvider.embedQuery("hello"),
    (err) =>
      err instanceof GeminiApiError &&
      err.statusCode === 401 &&
      err.retryable === false &&
      !/super-secret-gemini-key/.test(err.message),
  );
  assert.equal(clientErrorCalls, 1);

  assert.equal(isRetryableGeminiError({ status: 429 }), true);
  assert.equal(isRetryableGeminiError({ status: 400 }), false);
  assert.equal(computeRetryDelayMs(0, 100, () => 0.5), 100);
});

test("maps TimeoutError safely and rejects missing GEMINI_API_KEY", async () => {
  const missingKey = createGeminiProvider({ apiKey: "   " });
  await assert.rejects(() => missingKey.embedQuery("test"), GeminiConfigError);

  const timeoutProvider = createGeminiProvider({
    apiKey: "test-key",
    config: {
      embeddingModel: "gemini-embedding-001",
      embeddingDimensions: 2,
      embeddingBatchSize: 2,
      embeddingTimeoutMs: 100,
      embeddingMaxRetries: 0,
      embeddingBaseDelayMs: 10,
      llmModel: "gemini-flash-latest",
    },
    createClient: () => ({
      models: {
        async embedContent() {
          const err = new Error("aborted");
          err.name = "TimeoutError";
          throw err;
        },
      },
    }),
  });

  await assert.rejects(
    () => timeoutProvider.embedQuery("test"),
    (err) => err instanceof GeminiApiError && err.code === "GEMINI_TIMEOUT" && err.statusCode === 504,
  );
});

test("countTokens wraps SDK cleanly and resolveGeminiConfig never exposes API key", async () => {
  const provider = createGeminiProvider({
    apiKey: "test-key",
    createClient: () => ({
      models: {
        async countTokens(params) {
          assert.equal(params.model, "gemini-embedding-001");
          return { totalTokens: 17 };
        },
      },
    }),
  });

  assert.equal(await provider.countTokens("sample academic text"), 17);
  assert.equal(await provider.countTokens("   "), 0);

  const cfg = resolveGeminiConfig({
    GEMINI_API_KEY: "should-not-appear",
    GEMINI_EMBEDDING_DIMENSIONS: "768",
  });
  assert.equal(cfg.embeddingDimensions, 768);
  assert.equal("apiKey" in cfg, false);
});

test("generateGroundedAnswer handles STOP, MAX_TOKENS, SAFETY/RECITATION/BLOCKLIST, thinkingConfig, and usageMetadata", async () => {
  const seen = [];
  const makeMock = (payload) =>
    createGeminiProvider({
      apiKey: "test-key",
      createClient: () => ({
        models: {
          async generateContent(params) {
            seen.push(params);
            return payload;
          },
        },
      }),
    });

  const stopRes = await makeMock({
    text: "Complete answer [C1].",
    candidates: [{ finishReason: "STOP" }],
    usageMetadata: {
      promptTokenCount: 1200,
      candidatesTokenCount: 400,
      thoughtsTokenCount: 80,
      totalTokenCount: 1680,
    },
  }).generateGroundedAnswer({
    systemInstruction: "Be grounded.",
    contents: [{ role: "user", parts: [{ text: "Q" }] }],
    maxOutputTokens: 4096,
    thinkingLevel: "LOW",
  });

  assert.equal(seen[0].config.maxOutputTokens, 4096);
  assert.deepEqual(seen[0].config.thinkingConfig, { thinkingLevel: "LOW" });
  assert.equal(stopRes.finishReason, "STOP");
  assert.equal(stopRes.truncated, false);
  assert.deepEqual(stopRes.usageMetadata, {
    promptTokenCount: 1200,
    candidatesTokenCount: 400,
    thoughtsTokenCount: 80,
    totalTokenCount: 1680,
  });

  const maxTokRes = await makeMock({
    text: "Cut off mid sentence [C2",
    candidates: [{ finishReason: "MAX_TOKENS" }],
    usageMetadata: {
      promptTokenCount: 2000,
      candidatesTokenCount: 300,
      thoughtsTokenCount: 720,
      totalTokenCount: 3020,
    },
  }).generateGroundedAnswer({
    systemInstruction: "Be grounded.",
    contents: [{ role: "user", parts: [{ text: "Q" }] }],
  });

  assert.equal(maxTokRes.finishReason, "MAX_TOKENS");
  assert.equal(maxTokRes.truncated, true);
  assert.equal(maxTokRes.usageMetadata.thoughtsTokenCount, 720);

  for (const reason of ["SAFETY", "RECITATION", "BLOCKLIST"]) {
    await assert.rejects(
      () =>
        makeMock({
          text: "partial unsafe text",
          candidates: [{ finishReason: reason }],
        }).generateGroundedAnswer({
          systemInstruction: "Be grounded.",
          contents: [{ role: "user", parts: [{ text: "Q" }] }],
        }),
      (err) =>
        err instanceof GeminiApiError &&
        err.code === "GEMINI_BLOCKED_RESPONSE" &&
        err.statusCode === 502 &&
        err.retryable === false &&
        err.message.includes(reason),
    );
  }
});

test("generateStructuredJson forwards thinkingConfig and bounds transient retries with maxRetries", async () => {
  let attempts = 0;
  let capturedConfig = null;
  const provider = createGeminiProvider({
    apiKey: "test-key",
    config: {
      embeddingModel: "gemini-embedding-001",
      embeddingDimensions: 1536,
      embeddingBatchSize: 16,
      embeddingTimeoutMs: 5000,
      embeddingMaxRetries: 3,
      embeddingBaseDelayMs: 1,
      llmModel: "gemini-3-flash-preview",
    },
    sleep: async () => {},
    createClient: () => ({
      models: {
        async generateContent(params) {
          attempts += 1;
          capturedConfig = params.config;
          const err = new Error("timed out");
          err.name = "TimeoutError";
          throw err;
        },
      },
    }),
  });

  await assert.rejects(
    () =>
      provider.generateStructuredJson({
        systemInstruction: "Generate JSON.",
        contents: [{ role: "user", parts: [{ text: "Context" }] }],
        thinkingConfig: { thinkingLevel: "minimal" },
        maxRetries: 1,
      }),
    (err) => err instanceof GeminiApiError && err.code === "GEMINI_TIMEOUT",
  );

  // maxRetries = 1 means initial call + 1 retry = 2 attempts instead of 4;
  // thinkingLevel is normalized to uppercase to match @google/genai ThinkingLevel enum.
  assert.equal(attempts, 2);
  assert.deepEqual(capturedConfig.thinkingConfig, { thinkingLevel: "MINIMAL" });
});
