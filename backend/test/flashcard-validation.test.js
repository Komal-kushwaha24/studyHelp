import test from "node:test";
import assert from "node:assert/strict";

import {
  FlashcardGenerationError,
  createFlashcardGenerationService,
} from "../src/services/flashcards/flashcardGeneration.service.js";
import {
  cardIdParamSchema,
  deckIdParamSchema,
  generateFlashcardsRequestSchema,
  renameDeckSchema,
  updateFlashcardSchema,
  validateGeneratedFlashcardsPayload,
} from "../src/validation/flashcard.schema.js";

const DOC_ID = "11111111-1111-4111-8111-111111111111";
const CHUNK_1 = "22222222-2222-4222-8222-222222222222";
const CHUNK_2 = "33333333-3333-4333-8333-333333333333";

function makeChunkMap() {
  return new Map([
    ["C1", { refId: "C1", chunkId: CHUNK_1, pageStart: 1, pageEnd: 2 }],
    ["C2", { refId: "C2", chunkId: CHUNK_2, pageStart: 3, pageEnd: 4 }],
  ]);
}

function makeValidCards(count = 10) {
  return Array.from({ length: count }, (_, i) => ({
    front: `Concept ${i + 1}`,
    back: `Explanation ${i + 1}.`,
    sourceChunkId: i % 2 === 0 ? "C1" : "C2",
  }));
}

test("request, param, rename, and card update schemas validate strictly and reject difficulty", () => {
  for (const totalCards of [10, 15, 20, 30]) {
    const res = generateFlashcardsRequestSchema.safeParse({
      documentId: DOC_ID,
      totalCards,
    });
    assert.equal(res.success, true);
  }

  assert.equal(
    generateFlashcardsRequestSchema.safeParse({ documentId: DOC_ID, totalCards: 5 }).success,
    false,
  );
  assert.equal(
    generateFlashcardsRequestSchema.safeParse({ documentId: DOC_ID, totalCards: 25 }).success,
    false,
  );
  assert.equal(
    generateFlashcardsRequestSchema.safeParse({
      documentId: DOC_ID,
      totalCards: 10,
      difficulty: "medium",
    }).success,
    false,
  );

  assert.equal(deckIdParamSchema.safeParse({ deckId: DOC_ID }).success, true);
  assert.equal(deckIdParamSchema.safeParse({ deckId: "bad" }).success, false);
  assert.equal(cardIdParamSchema.safeParse({ cardId: DOC_ID }).success, true);

  assert.equal(renameDeckSchema.safeParse({ title: "  DBMS Notes  " }).data.title, "DBMS Notes");
  assert.equal(renameDeckSchema.safeParse({ title: "   " }).success, false);

  assert.deepEqual(
    updateFlashcardSchema.safeParse({ front: "  Term ", back: " Def  " }).data,
    { front: "Term", back: "Def" },
  );
  assert.equal(
    updateFlashcardSchema.safeParse({ front: "Term", back: "Def", difficulty: "easy" }).success,
    false,
  );
});

test("validateGeneratedFlashcardsPayload accepts valid deck and rejects count, blank, provenance, duplicate, and difficulty issues", () => {
  const chunkMap = makeChunkMap();

  const valid = validateGeneratedFlashcardsPayload(
    { title: "Networking Deck", flashcards: makeValidCards(10) },
    { totalCards: 10, chunkMap, fallbackTitle: "Fallback" },
  );
  assert.equal(valid.ok, true);
  assert.equal(valid.title, "Networking Deck");
  assert.equal(valid.flashcards.length, 10);
  assert.equal(valid.flashcards[0].sourceChunkId, CHUNK_1);
  assert.equal(valid.flashcards[0].sourcePageStart, 1);

  const validFallbackTitle = validateGeneratedFlashcardsPayload(
    { flashcards: makeValidCards(10) },
    { totalCards: 10, chunkMap, fallbackTitle: "Fallback Deck" },
  );
  assert.equal(validFallbackTitle.ok, true);
  assert.equal(validFallbackTitle.title, "Fallback Deck");

  const badCount = validateGeneratedFlashcardsPayload(
    { title: "Short", flashcards: makeValidCards(9) },
    { totalCards: 10, chunkMap },
  );
  assert.equal(badCount.ok, false);
  assert.match(badCount.errors.join(" "), /Expected 10 flashcards/);

  const badBlank = validateGeneratedFlashcardsPayload(
    {
      title: "Blank",
      flashcards: [{ front: "   ", back: "", sourceChunkId: "C1" }, ...makeValidCards(9)],
    },
    { totalCards: 10, chunkMap },
  );
  assert.equal(badBlank.ok, false);

  const badChunkRef = validateGeneratedFlashcardsPayload(
    {
      title: "Bad Ref",
      flashcards: [{ front: "Unique", back: "Valid", sourceChunkId: "C99" }, ...makeValidCards(9)],
    },
    { totalCards: 10, chunkMap },
  );
  assert.equal(badChunkRef.ok, false);
  assert.match(badChunkRef.errors.join(" "), /C99/);

  const dupCards = makeValidCards(10);
  dupCards[1] = { ...dupCards[1], front: "  concept   1 " };
  const duplicate = validateGeneratedFlashcardsPayload(
    { title: "Dup", flashcards: dupCards },
    { totalCards: 10, chunkMap },
  );
  assert.equal(duplicate.ok, false);
  assert.match(duplicate.errors.join(" "), /Duplicate flashcard front/);

  const extraDifficulty = validateGeneratedFlashcardsPayload(
    {
      title: "Has Difficulty",
      difficulty: "hard",
      flashcards: makeValidCards(10),
    },
    { totalCards: 10, chunkMap },
  );
  assert.equal(extraDifficulty.ok, false);
});

test("createFlashcardGenerationService retries once on invalid output, sums real tokens, and stops after maxValidationRetries", async () => {
  const chunks = [
    { id: CHUNK_1, pageStart: 1, pageEnd: 2, content: "Chunk one content." },
    { id: CHUNK_2, pageStart: 3, pageEnd: 4, content: "Chunk two content." },
  ];

  let calls = 0;
  const recoveringService = createFlashcardGenerationService({
    maxValidationRetries: 1,
    gemini: {
      llmModel: "gemini-3-flash-preview",
      async generateStructuredJson() {
        calls += 1;
        if (calls === 1) {
          return {
            model: "gemini-3-flash-preview",
            usageMetadata: { inputTokens: 200, outputTokens: 100, totalTokens: 300 },
            text: JSON.stringify({ title: "Bad Count", flashcards: makeValidCards(8) }),
          };
        }
        return {
          model: "gemini-3-flash-preview",
          usageMetadata: { inputTokens: 250, outputTokens: 400, totalTokens: 650 },
          text: JSON.stringify({ title: "Recovered Deck", flashcards: makeValidCards(10) }),
        };
      },
    },
  });

  const recovered = await recoveringService.generateFlashcards({
    chunks,
    totalCards: 10,
    documentTitle: "Doc",
  });
  assert.equal(calls, 2);
  assert.equal(recovered.title, "Recovered Deck");
  assert.equal(recovered.telemetry.retries, 1);
  assert.equal(recovered.telemetry.inputTokens, 450);
  assert.equal(recovered.telemetry.outputTokens, 500);
  assert.equal(recovered.telemetry.totalTokens, 950);

  let exhaustedCalls = 0;
  const failingService = createFlashcardGenerationService({
    maxValidationRetries: 1,
    gemini: {
      async generateStructuredJson() {
        exhaustedCalls += 1;
        return {
          model: "gemini-3-flash-preview",
          usageMetadata: null,
          text: JSON.stringify({ title: "Always Bad", flashcards: makeValidCards(5) }),
        };
      },
    },
  });

  await assert.rejects(
    () => failingService.generateFlashcards({ chunks, totalCards: 10 }),
    (err) =>
      err instanceof FlashcardGenerationError &&
      err.code === "INVALID_FLASHCARD_OUTPUT" &&
      err.statusCode === 502,
  );
  assert.equal(exhaustedCalls, 2);
});
