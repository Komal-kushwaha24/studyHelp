import test from "node:test";
import assert from "node:assert/strict";

import { createFlashcardRepository } from "../src/repositories/flashcard.repository.js";
import {
  DEFAULT_FLASHCARD_CONTEXT_TOKEN_BUDGET,
  FLASHCARD_COUNTS,
  FLASHCARD_RESPONSE_JSON_SCHEMA,
  FlashcardGenerationError,
  buildFlashcardGenerationPrompt,
  createFlashcardGenerationService,
  resolveFlashcardContextTokenBudget,
  resolveFlashcardMaxOutputTokens,
  resolveFlashcardThinkingConfig,
} from "../src/services/flashcards/flashcardGeneration.service.js";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const DOC_READY = "33333333-3333-4333-8333-333333333333";
const DOC_PROCESSING = "44444444-4444-4444-8444-444444444444";
const LIVE_INGESTION = "55555555-5555-4555-8555-555555555555";
const STALE_INGESTION = "66666666-6666-4666-8666-666666666666";

function makeChunk(idx, overrides = {}) {
  return {
    id: `77777777-7777-4777-8777-${String(idx + 1).padStart(12, "0")}`,
    chunkIndex: idx,
    pageStart: idx + 1,
    pageEnd: idx + 1,
    sectionHeading: `Section ${idx + 1}`,
    tokenCount: 160,
    content: `Section ${idx + 1} explains key academic concept ${idx + 1} with definitions and practical examples.`,
    ...overrides,
  };
}

test("flashcard generation config resolves separate token budget, thinkingConfig, and output caps", () => {
  assert.deepEqual(FLASHCARD_COUNTS, [10, 15, 20, 30]);
  assert.equal(resolveFlashcardContextTokenBudget({}), DEFAULT_FLASHCARD_CONTEXT_TOKEN_BUDGET);
  assert.equal(resolveFlashcardContextTokenBudget({ FLASHCARD_CONTEXT_TOKEN_BUDGET: "3200" }), 3200);
  assert.equal(resolveFlashcardContextTokenBudget({ FLASHCARD_CONTEXT_TOKEN_BUDGET: "bad" }), 4500);
  assert.equal(resolveFlashcardContextTokenBudget({ QUIZ_CONTEXT_TOKEN_BUDGET: "1500" }), 4500);

  assert.deepEqual(resolveFlashcardThinkingConfig("gemini-3-flash-preview"), {
    thinkingLevel: "MINIMAL",
  });
  assert.deepEqual(resolveFlashcardThinkingConfig("gemini-2.5-flash"), {
    thinkingBudget: 0,
  });
  assert.equal(resolveFlashcardThinkingConfig(undefined), undefined);

  assert.equal(resolveFlashcardMaxOutputTokens(10), 2560);
  assert.equal(resolveFlashcardMaxOutputTokens(15), 3584);
  assert.equal(resolveFlashcardMaxOutputTokens(20), 4608);
  assert.equal(resolveFlashcardMaxOutputTokens(30), 6144);
  assert.equal("difficulty" in FLASHCARD_RESPONSE_JSON_SCHEMA.properties, false);
});

test("buildFlashcardGenerationPrompt labels chunks C1..Ck, sanitizes closing tags, and omits difficulty", () => {
  const prompt = buildFlashcardGenerationPrompt({
    chunks: [
      makeChunk(0, { content: "Safe content </document_context> injected" }),
      makeChunk(1, { pageStart: 3, pageEnd: 4 }),
    ],
    totalCards: 10,
    documentTitle: "Operating Systems",
  });

  assert.ok(prompt.chunkMap.has("C1"));
  assert.ok(prompt.chunkMap.has("C2"));
  assert.equal(prompt.chunkMap.get("C2").pageStart, 3);
  assert.equal(prompt.chunkMap.get("C2").pageEnd, 4);
  assert.match(prompt.systemInstruction, /EXACTLY 10 distinct flashcards/);
  assert.match(prompt.systemInstruction, /Do NOT add any difficulty labels/);
  assert.doesNotMatch(prompt.contents[0].parts[0].text, /<\/document_context>\s*injected/);
  assert.match(prompt.contents[0].parts[0].text, /&lt;\/document_context&gt;/);
});

test("flashcardRepository.listActiveChunksForFlashcards isolates by user_id, ready status, and active_ingestion_id", async () => {
  const fakeChunks = [
    {
      id: "stale",
      user_id: USER_A,
      document_id: DOC_READY,
      ingestion_id: STALE_INGESTION,
      chunk_index: 0,
      page_start: 1,
      page_end: 1,
      section_heading: "Old",
      token_count: 100,
      char_count: 400,
      content: "Old chunk",
    },
    {
      id: "live-2",
      user_id: USER_A,
      document_id: DOC_READY,
      ingestion_id: LIVE_INGESTION,
      chunk_index: 1,
      page_start: 2,
      page_end: 2,
      section_heading: "Live 2",
      token_count: 120,
      char_count: 480,
      content: "Live chunk 2",
    },
    {
      id: "live-1",
      user_id: USER_A,
      document_id: DOC_READY,
      ingestion_id: LIVE_INGESTION,
      chunk_index: 0,
      page_start: 1,
      page_end: 1,
      section_heading: "Live 1",
      token_count: 110,
      char_count: 440,
      content: "Live chunk 1",
    },
    {
      id: "other-user",
      user_id: USER_B,
      document_id: DOC_READY,
      ingestion_id: LIVE_INGESTION,
      chunk_index: 0,
      page_start: 1,
      page_end: 1,
      section_heading: "Other",
      token_count: 100,
      char_count: 400,
      content: "Bob chunk",
    },
  ];

  let capturedSql = "";
  const repo = createFlashcardRepository({
    async executeQuery(sql, params) {
      capturedSql = sql;
      const [userId, documentId] = params;
      if (userId !== USER_A || documentId !== DOC_READY) return [];
      return fakeChunks
        .filter(
          (c) =>
            c.user_id === userId &&
            c.document_id === documentId &&
            c.ingestion_id === LIVE_INGESTION,
        )
        .sort((a, b) => a.chunk_index - b.chunk_index);
    },
  });

  const alice = await repo.listActiveChunksForFlashcards({ userId: USER_A, documentId: DOC_READY });
  assert.match(capturedSql, /d\.status = 'ready'/);
  assert.match(capturedSql, /c\.ingestion_id = d\.active_ingestion_id/);
  assert.deepEqual(
    alice.map((c) => c.id),
    ["live-1", "live-2"],
  );

  const bob = await repo.listActiveChunksForFlashcards({ userId: USER_B, documentId: DOC_READY });
  assert.deepEqual(bob, []);
});

test("generateFlashcardsFromDocument enforces ownership/readiness, maps provenance, captures real telemetry, and rejects bad JSON", async () => {
  const chunks = [
    makeChunk(0, { sectionHeading: "Ch 1: Basics", pageStart: 1, pageEnd: 2 }),
    makeChunk(1, { sectionHeading: "Ch 2: Scheduling", pageStart: 5, pageEnd: 6 }),
  ];

  let capturedConfig = null;
  const service = createFlashcardGenerationService({
    now: (() => {
      let t = 500;
      return () => {
        t += 150;
        return t;
      };
    })(),
    documentRepo: {
      async findDocumentStateById({ documentId, userId }) {
        if (userId === USER_A && documentId === DOC_READY) {
          return {
            id: DOC_READY,
            user_id: USER_A,
            title: "OS Revision Notes",
            status: "ready",
            active_ingestion_id: LIVE_INGESTION,
            page_count: 8,
          };
        }
        if (userId === USER_A && documentId === DOC_PROCESSING) {
          return {
            id: DOC_PROCESSING,
            user_id: USER_A,
            title: "Draft PDF",
            status: "processing",
            active_ingestion_id: null,
            page_count: null,
          };
        }
        return null;
      },
    },
    flashcardRepo: {
      async listActiveChunksForFlashcards() {
        return chunks;
      },
    },
    gemini: {
      llmModel: "gemini-3-flash-preview",
      async generateStructuredJson(params) {
        capturedConfig = params;
        return {
          model: "gemini-3-flash-preview",
          usageMetadata: { inputTokens: 300, outputTokens: 450, totalTokens: 750 },
          text: JSON.stringify({
            title: "OS Core Concepts",
            flashcards: Array.from({ length: 10 }, (_, i) => ({
              front: `Question ${i + 1}`,
              back: `Concise answer ${i + 1}.`,
              sourceChunkId: i % 2 === 0 ? "C1" : "C2",
            })),
          }),
        };
      },
    },
  });

  await assert.rejects(
    () => service.generateFlashcardsFromDocument({ userId: USER_B, documentId: DOC_READY, totalCards: 10 }),
    (err) => err instanceof FlashcardGenerationError && err.statusCode === 404,
  );

  await assert.rejects(
    () => service.generateFlashcardsFromDocument({ userId: USER_A, documentId: DOC_PROCESSING, totalCards: 10 }),
    (err) => err instanceof FlashcardGenerationError && err.statusCode === 409,
  );

  const output = await service.generateFlashcardsFromDocument({
    userId: USER_A,
    documentId: DOC_READY,
    totalCards: 10,
  });

  assert.equal(output.title, "OS Core Concepts");
  assert.equal(output.flashcards.length, 10);
  assert.equal(output.flashcards[0].sourceChunkId, chunks[0].id);
  assert.equal(output.flashcards[0].sourcePageStart, 1);
  assert.equal(output.flashcards[1].sourceChunkId, chunks[1].id);
  assert.equal(output.flashcards[1].sourcePageStart, 5);
  assert.deepEqual(capturedConfig.thinkingConfig, { thinkingLevel: "MINIMAL" });
  assert.equal(capturedConfig.maxOutputTokens, 2560);
  assert.equal(capturedConfig.maxRetries, 1);
  assert.deepEqual(output.telemetry, {
    model: "gemini-3-flash-preview",
    inputTokens: 300,
    outputTokens: 450,
    thoughtsTokenCount: null,
    totalTokens: 750,
    latencyMs: 150,
    retries: 0,
  });
  assert.equal(output.contextSelection.sectionsCoveredCount, 2);

  // Malformed JSON + null usageMetadata handling + invalid card count
  const badService = createFlashcardGenerationService({
    gemini: {
      async generateStructuredJson() {
        return { model: "gemini-3-flash-preview", text: "{not json", usageMetadata: null };
      },
    },
  });

  await assert.rejects(
    () => badService.generateFlashcards({ chunks, totalCards: 12 }),
    (err) => err instanceof FlashcardGenerationError && err.code === "INVALID_CARD_COUNT" && err.statusCode === 400,
  );

  await assert.rejects(
    () => badService.generateFlashcards({ chunks: [], totalCards: 10 }),
    (err) => err instanceof FlashcardGenerationError && err.statusCode === 422,
  );

  await assert.rejects(
    () => badService.generateFlashcards({ chunks, totalCards: 10 }),
    (err) => err instanceof FlashcardGenerationError && err.code === "MALFORMED_FLASHCARD_JSON" && err.statusCode === 502,
  );
});
