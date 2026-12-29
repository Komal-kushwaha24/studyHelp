import test from "node:test";
import assert from "node:assert/strict";

import { createQuizRepository } from "../src/repositories/quiz.repository.js";
import {
  QuizContextError,
  resolveQuizContextTokenBudget,
  selectRepresentativeChunks,
} from "../src/services/quiz/contextSelection.service.js";
import {
  QuizGenerationError,
  createQuizGenerationService,
} from "../src/services/quiz/quizGeneration.service.js";

function makeChunk(idx, overrides = {}) {
  return {
    id: `11111111-1111-4111-8111-${String(idx + 1).padStart(12, "0")}`,
    chunkIndex: idx,
    pageStart: idx + 1,
    pageEnd: idx + 1,
    sectionHeading: null,
    tokenCount: 180,
    content: `Chunk ${idx + 1} explains core concept ${idx + 1} in distributed systems and networking with concrete details.`,
    ...overrides,
  };
}

test("resolveQuizContextTokenBudget reads valid env overrides and falls back safely", () => {
  assert.equal(resolveQuizContextTokenBudget({}), 4500);
  assert.equal(resolveQuizContextTokenBudget({ QUIZ_CONTEXT_TOKEN_BUDGET: "3000" }), 3000);
  assert.equal(resolveQuizContextTokenBudget({ QUIZ_CONTEXT_TOKEN_BUDGET: "-50" }), 4500);
  assert.equal(resolveQuizContextTokenBudget({ QUIZ_CONTEXT_TOKEN_BUDGET: "abc" }), 4500);
});

test("selectRepresentativeChunks covers multiple section headings within strict token budget", () => {
  const chunks = [
    makeChunk(0, { sectionHeading: "Chapter 1: Intro", tokenCount: 200 }),
    makeChunk(1, { sectionHeading: "Chapter 1: Intro", tokenCount: 200 }),
    makeChunk(2, { sectionHeading: "Chapter 1: Intro", tokenCount: 200 }),
    makeChunk(3, { sectionHeading: "Chapter 2: Transport", tokenCount: 200 }),
    makeChunk(4, { sectionHeading: "Chapter 2: Transport", tokenCount: 200 }),
    makeChunk(5, { sectionHeading: "Chapter 3: Routing", tokenCount: 200 }),
    makeChunk(6, { sectionHeading: "Chapter 3: Routing", tokenCount: 200 }),
    makeChunk(7, { sectionHeading: "Chapter 4: Security", tokenCount: 200 }),
    makeChunk(8, { sectionHeading: "Chapter 4: Security", tokenCount: 200 }),
  ];

  // Each chunk costs 200 + 16 wrapper tokens = 216 tokens.
  // Budget 900 allows at most 4 chunks -> round-robin guarantees 1 from each chapter!
  const result = selectRepresentativeChunks({
    chunks,
    maxContextTokens: 900,
  });

  assert.equal(result.summary.strategy, "section_heading");
  assert.equal(result.summary.totalSectionsDetected, 4);
  assert.equal(result.summary.sectionsCoveredCount, 4);
  assert.equal(result.selectedChunks.length, 4);
  assert.ok(result.summary.estimatedContextTokens <= 900);

  const coveredHeadings = new Set(result.selectedChunks.map((c) => c.sectionHeading));
  assert.deepEqual(coveredHeadings, new Set([
    "Chapter 1: Intro",
    "Chapter 2: Transport",
    "Chapter 3: Routing",
    "Chapter 4: Security",
  ]));

  // Preserves reading order
  for (let i = 1; i < result.selectedChunks.length; i += 1) {
    assert.ok(
      result.selectedChunks[i].chunkIndex > result.selectedChunks[i - 1].chunkIndex,
    );
  }
});

test("selectRepresentativeChunks falls back to page_range bands across large PDFs without headings", () => {
  const chunks = Array.from({ length: 18 }, (_, i) =>
    makeChunk(i, {
      pageStart: i + 1,
      pageEnd: i + 1,
      sectionHeading: null,
      tokenCount: 250,
    }),
  );

  const result = selectRepresentativeChunks({
    chunks,
    maxContextTokens: 1650, // fits 6 chunks (6 * 266 = 1596 <= 1650)
  });

  assert.equal(result.summary.strategy, "page_range");
  assert.equal(result.summary.totalAvailableChunks, 18);
  assert.equal(result.selectedChunks.length, 6);
  assert.equal(result.summary.sectionsCoveredCount, 6);
  assert.ok(result.summary.estimatedContextTokens <= 1650);

  // Early, middle, and late pages are represented instead of top-6 sequential chunks
  const pages = result.selectedChunks.map((c) => c.pageStart);
  assert.ok(pages.some((p) => p <= 3));
  assert.ok(pages.some((p) => p >= 7 && p <= 12));
  assert.ok(pages.some((p) => p >= 16));
});

test("selectRepresentativeChunks rejects missing chunks, blank content, insufficient text, and tiny budgets", () => {
  assert.throws(
    () => selectRepresentativeChunks({ chunks: [] }),
    (err) => err instanceof QuizContextError && err.code === "MISSING_DOCUMENT_CHUNKS",
  );

  assert.throws(
    () => selectRepresentativeChunks({ chunks: [{ id: "c1", content: "   \n  " }] }),
    (err) => err instanceof QuizContextError && err.code === "EMPTY_DOCUMENT_CONTENT",
  );

  assert.throws(
    () =>
      selectRepresentativeChunks({
        chunks: [{ id: "c1", pageStart: 1, tokenCount: 3, content: "CS 101" }],
      }),
    (err) => err instanceof QuizContextError && err.code === "INSUFFICIENT_DOCUMENT_CONTEXT",
  );

  assert.throws(
    () =>
      selectRepresentativeChunks({
        chunks: [makeChunk(0, { tokenCount: 500 })],
        maxContextTokens: 100,
      }),
    (err) => err instanceof QuizContextError && err.code === "TOKEN_BUDGET_TOO_SMALL",
  );
});

test("quizRepository.listActiveChunksForQuiz isolates by user_id, ready status, and active_ingestion_id", async () => {
  const USER_A = "11111111-1111-4111-8111-111111111111";
  const USER_B = "99999999-9999-4999-8999-999999999999";
  const DOC_A = "22222222-2222-4222-8222-222222222222";
  const LIVE_INGESTION = "33333333-3333-4333-8333-333333333333";
  const STALE_INGESTION = "44444444-4444-4444-8444-444444444444";

  const fakeDb = {
    documents: [
      { id: DOC_A, user_id: USER_A, status: "ready", active_ingestion_id: LIVE_INGESTION },
    ],
    chunks: [
      {
        id: "old-chunk",
        user_id: USER_A,
        document_id: DOC_A,
        ingestion_id: STALE_INGESTION,
        chunk_index: 0,
        page_start: 1,
        page_end: 1,
        section_heading: "Old",
        token_count: 100,
        char_count: 400,
        content: "Stale chunk from previous ingestion.",
      },
      {
        id: "live-chunk-2",
        user_id: USER_A,
        document_id: DOC_A,
        ingestion_id: LIVE_INGESTION,
        chunk_index: 1,
        page_start: 2,
        page_end: 2,
        section_heading: "Live 2",
        token_count: 120,
        char_count: 480,
        content: "Active chunk two.",
      },
      {
        id: "live-chunk-1",
        user_id: USER_A,
        document_id: DOC_A,
        ingestion_id: LIVE_INGESTION,
        chunk_index: 0,
        page_start: 1,
        page_end: 1,
        section_heading: "Live 1",
        token_count: 110,
        char_count: 440,
        content: "Active chunk one.",
      },
      {
        id: "bob-chunk",
        user_id: USER_B,
        document_id: DOC_A,
        ingestion_id: LIVE_INGESTION,
        chunk_index: 0,
        page_start: 1,
        page_end: 1,
        section_heading: "Bob",
        token_count: 100,
        char_count: 400,
        content: "Another user's chunk.",
      },
    ],
  };

  let capturedSql = "";
  const repo = createQuizRepository({
    async executeQuery(sql, params) {
      capturedSql = sql;
      const [userId, documentId] = params;
      const liveDoc = fakeDb.documents.find(
        (d) =>
          d.user_id === userId &&
          d.id === documentId &&
          d.status === "ready" &&
          d.active_ingestion_id !== null,
      );
      if (!liveDoc) return [];
      return fakeDb.chunks
        .filter(
          (c) =>
            c.user_id === userId &&
            c.document_id === documentId &&
            c.ingestion_id === liveDoc.active_ingestion_id,
        )
        .sort((a, b) => a.chunk_index - b.chunk_index);
    },
  });

  assert.match(capturedSql || "d.active_ingestion_id", /active_ingestion_id/);
  const aliceChunks = await repo.listActiveChunksForQuiz({ userId: USER_A, documentId: DOC_A });
  assert.match(capturedSql, /c\.ingestion_id = d\.active_ingestion_id/);
  assert.match(capturedSql, /d\.status = 'ready'/);
  assert.deepEqual(
    aliceChunks.map((c) => c.id),
    ["live-chunk-1", "live-chunk-2"],
  );

  // Another user receives zero chunks
  const bobChunks = await repo.listActiveChunksForQuiz({ userId: USER_B, documentId: DOC_A });
  assert.deepEqual(bobChunks, []);
});

test("generateQuizFromDocument enforces ownership/readiness and connects context selection to Zod-validated Gemini output", async () => {
  const USER_A = "11111111-1111-4111-8111-111111111111";
  const USER_B = "99999999-9999-4999-8999-999999999999";
  const DOC_READY = "22222222-2222-4222-8222-222222222222";
  const DOC_PROCESSING = "33333333-3333-4333-8333-333333333333";

  const selectedChunks = [
    makeChunk(0, { sectionHeading: "Chapter 1", pageStart: 1, tokenCount: 150 }),
    makeChunk(5, { sectionHeading: "Chapter 2", pageStart: 6, tokenCount: 150 }),
  ];

  const service = createQuizGenerationService({
    documentRepo: {
      async findDocumentStateById({ documentId, userId }) {
        if (userId === USER_A && documentId === DOC_READY) {
          return {
            id: DOC_READY,
            user_id: USER_A,
            title: "Networking Notes",
            status: "ready",
            active_ingestion_id: "ing-1",
            page_count: 10,
          };
        }
        if (userId === USER_A && documentId === DOC_PROCESSING) {
          return {
            id: DOC_PROCESSING,
            user_id: USER_A,
            title: "Pending PDF",
            status: "processing",
            active_ingestion_id: null,
            page_count: null,
          };
        }
        return null;
      },
    },
    quizRepo: {
      async listActiveChunksForQuiz() {
        return selectedChunks;
      },
    },
    gemini: {
      async generateStructuredJson() {
        const questions = [
          ...Array.from({ length: 7 }, (_, i) => ({
            questionText: `MCQ ${i + 1}: Explain concept ${i + 1}.`,
            questionType: "mcq",
            options: [`A${i}`, `B${i}`, `C${i}`, `D${i}`],
            correctAnswer: `A${i}`,
            explanation: `Grounded explanation ${i + 1}.`,
            sourceChunkId: i % 2 === 0 ? "C1" : "C2",
          })),
          ...Array.from({ length: 3 }, (_, j) => ({
            questionText: `TF ${j + 1}: Concept ${j + 1} holds.`,
            questionType: "true_false",
            options: ["True", "False"],
            correctAnswer: "True",
            explanation: `Grounded TF explanation ${j + 1}.`,
            sourceChunkId: "C2",
          })),
        ];
        return {
          model: "gemini-3-flash-preview",
          usageMetadata: { inputTokens: 350, outputTokens: 520, totalTokens: 870 },
          text: JSON.stringify({ questions }),
        };
      },
    },
  });

  // Cross-user document rejected with 404
  await assert.rejects(
    service.generateQuizFromDocument({ userId: USER_B, documentId: DOC_READY }),
    (err) => err instanceof QuizGenerationError && err.statusCode === 404,
  );

  // Unfinished ingestion rejected with 409
  await assert.rejects(
    service.generateQuizFromDocument({ userId: USER_A, documentId: DOC_PROCESSING }),
    (err) => err instanceof QuizGenerationError && err.statusCode === 409,
  );

  // Ready owned document succeeds with preserved real chunk UUIDs and telemetry
  const output = await service.generateQuizFromDocument({
    userId: USER_A,
    documentId: DOC_READY,
    totalQuestions: 10,
    difficulty: "medium",
    maxContextTokens: 1000,
  });

  assert.equal(output.document.title, "Networking Notes");
  assert.equal(output.questions.length, 10);
  assert.equal(output.questions[0].sourceChunkId, selectedChunks[0].id);
  assert.equal(output.questions[0].sourcePageStart, 1);
  assert.equal(output.questions[7].sourceChunkId, selectedChunks[1].id);
  assert.equal(output.questions[7].sourcePageStart, 6);
  assert.equal(output.contextSelection.sectionsCoveredCount, 2);
  assert.equal(output.telemetry.totalTokens, 870);
});
