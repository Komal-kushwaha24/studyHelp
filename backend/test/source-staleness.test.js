import test from "node:test";
import assert from "node:assert/strict";

import { createFlashcardRepository } from "../src/repositories/flashcard.repository.js";
import { createQuizRepository } from "../src/repositories/quiz.repository.js";
import { createFlashcardService } from "../src/services/flashcards/flashcard.service.js";
import { createQuizService } from "../src/services/quiz/quiz.service.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const DOC_ID = "22222222-2222-4222-8222-222222222222";
const ING_V1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ING_V2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

test("quiz repository persists source_ingestion_id and detects fresh, stale, and legacy rows accurately", async () => {
  const insertedParams = [];
  const repo = createQuizRepository({
    runInTransaction: async (fn) =>
      fn(async (sql, params) => {
        if (sql.includes("INSERT INTO public.quizzes")) {
          insertedParams.push({ sql, params });
          return [
            {
              id: "quiz-1",
              user_id: params[0],
              document_id: params[1],
              study_session_id: params[2],
              source_ingestion_id: params[3],
              total_questions: 10,
              mcq_count: 5,
              true_false_count: 5,
              difficulty: "medium",
              status: "ready",
              generation_metadata: {},
              created_at: "2026-12-31T00:00:00.000Z",
            },
          ];
        }
        return [];
      }),
    executeQuery: async (sql) => {
      if (sql.includes("FROM public.quizzes AS q") && sql.includes("WHERE q.id = $1")) {
        return [
          {
            id: "quiz-stale",
            user_id: USER_ID,
            document_id: DOC_ID,
            study_session_id: null,
            source_ingestion_id: ING_V1,
            active_ingestion_id: ING_V2,
            total_questions: 10,
            mcq_count: 5,
            true_false_count: 5,
            difficulty: "medium",
            status: "ready",
            generation_metadata: {},
            attempt_count: 1,
            created_at: "2026-12-31T00:00:00.000Z",
            document_title: "OS Notes",
          },
        ];
      }
      if (sql.includes("FROM public.quizzes AS q") && sql.includes("WHERE q.user_id = $1")) {
        return [
          {
            id: "quiz-fresh",
            user_id: USER_ID,
            document_id: DOC_ID,
            study_session_id: null,
            source_ingestion_id: ING_V2,
            active_ingestion_id: ING_V2,
            total_questions: 10,
            mcq_count: 5,
            true_false_count: 5,
            difficulty: "easy",
            status: "ready",
            generation_metadata: {},
            created_at: "2026-12-31T01:00:00.000Z",
            document_title: "OS Notes",
          },
          {
            id: "quiz-legacy",
            user_id: USER_ID,
            document_id: DOC_ID,
            study_session_id: null,
            source_ingestion_id: null,
            active_ingestion_id: ING_V2,
            total_questions: 10,
            mcq_count: 5,
            true_false_count: 5,
            difficulty: "medium",
            status: "ready",
            generation_metadata: {},
            created_at: "2026-12-30T00:00:00.000Z",
            document_title: "OS Notes",
          },
        ];
      }
      return [];
    },
  });

  const created = await repo.createQuizWithQuestions({
    userId: USER_ID,
    documentId: DOC_ID,
    sourceIngestionId: ING_V1,
    totalQuestions: 10,
    mcqCount: 5,
    trueFalseCount: 5,
    difficulty: "medium",
    questions: [
      {
        questionIndex: 0,
        questionText: "Q?",
        questionType: "true_false",
        options: ["True", "False"],
        correctAnswer: "True",
        explanation: "Because.",
      },
    ],
  });

  assert.equal(insertedParams[0].params[3], ING_V1);
  assert.equal(created.quiz.sourceIngestionId, ING_V1);
  assert.equal(created.quiz.isLegacyUnknownSource, false);

  const stale = await repo.findOwnedQuizWithQuestions({ userId: USER_ID, quizId: "quiz-stale" });
  assert.equal(stale.quiz.sourceIngestionId, ING_V1);
  assert.equal(stale.quiz.isStale, true);
  assert.equal(stale.quiz.isLegacyUnknownSource, false);

  const history = await repo.listDocumentQuizHistory({ userId: USER_ID, documentId: DOC_ID });
  assert.equal(history[0].isStale, false);
  assert.equal(history[0].isLegacyUnknownSource, false);
  assert.equal(history[1].isStale, false);
  assert.equal(history[1].isLegacyUnknownSource, true);
});

test("flashcard repository persists source_ingestion_id and detects fresh, stale, and legacy decks accurately", async () => {
  const insertedParams = [];
  const repo = createFlashcardRepository({
    runInTransaction: async (fn) =>
      fn(async (sql, params) => {
        if (sql.includes("INSERT INTO public.flashcard_decks")) {
          insertedParams.push({ sql, params });
          return [
            {
              id: "deck-1",
              user_id: params[0],
              document_id: params[1],
              study_session_id: params[2],
              source_ingestion_id: params[3],
              title: "Networking",
              created_at: "2026-12-31T00:00:00.000Z",
              updated_at: "2026-12-31T00:00:00.000Z",
            },
          ];
        }
        return [];
      }),
    executeQuery: async (sql) => {
      if (sql.includes("GROUP BY d.id, doc.title, doc.active_ingestion_id")) {
        return [
          {
            id: "deck-stale",
            user_id: USER_ID,
            document_id: DOC_ID,
            study_session_id: null,
            source_ingestion_id: ING_V1,
            active_ingestion_id: ING_V2,
            title: "Old Deck",
            card_count: 10,
            created_at: "2026-12-30T00:00:00.000Z",
            updated_at: "2026-12-30T00:00:00.000Z",
            document_title: "CN Notes",
          },
          {
            id: "deck-legacy",
            user_id: USER_ID,
            document_id: DOC_ID,
            study_session_id: null,
            source_ingestion_id: null,
            active_ingestion_id: ING_V2,
            title: "Legacy Deck",
            card_count: 10,
            created_at: "2026-12-29T00:00:00.000Z",
            updated_at: "2026-12-29T00:00:00.000Z",
            document_title: "CN Notes",
          },
        ];
      }
      if (sql.includes("WHERE d.id = $1")) {
        return [
          {
            id: "deck-fresh",
            user_id: USER_ID,
            document_id: DOC_ID,
            study_session_id: null,
            source_ingestion_id: ING_V2,
            active_ingestion_id: ING_V2,
            title: "Fresh Deck",
            card_count: 0,
            created_at: "2026-12-31T00:00:00.000Z",
            updated_at: "2026-12-31T00:00:00.000Z",
            document_title: "CN Notes",
          },
        ];
      }
      return [];
    },
  });

  const created = await repo.createDeckWithCards({
    userId: USER_ID,
    documentId: DOC_ID,
    sourceIngestionId: ING_V1,
    title: "Networking",
    flashcards: [{ cardIndex: 0, front: "TCP?", back: "Reliable." }],
  });
  assert.equal(insertedParams[0].params[3], ING_V1);
  assert.equal(created.deck.sourceIngestionId, ING_V1);

  const decks = await repo.listDecksForUser({ userId: USER_ID });
  assert.equal(decks[0].isStale, true);
  assert.equal(decks[1].isStale, false);
  assert.equal(decks[1].isLegacyUnknownSource, true);

  const fresh = await repo.findOwnedDeckWithCards({ userId: USER_ID, deckId: "deck-fresh" });
  assert.equal(fresh.deck.isStale, false);
  assert.equal(fresh.deck.sourceIngestionId, ING_V2);
});

test("quiz and flashcard services propagate sourceIngestionId and staleness metadata", async () => {
  let savedQuizIngId = null;
  const quizSvc = createQuizService({
    generationSvc: {
      async generateQuizFromDocument() {
        return {
          document: { id: DOC_ID, title: "OS" },
          sourceIngestionId: ING_V1,
          totalQuestions: 10,
          distribution: { mcq: 5, true_false: 5 },
          difficulty: "medium",
          telemetry: {},
          contextSelection: {},
          questions: [],
        };
      },
    },
    quizRepo: {
      async createQuizWithQuestions(input) {
        savedQuizIngId = input.sourceIngestionId;
        return {
          quiz: {
            id: "q-1",
            documentId: DOC_ID,
            sourceIngestionId: input.sourceIngestionId,
            isStale: false,
            isLegacyUnknownSource: false,
            totalQuestions: 10,
            mcqCount: 5,
            trueFalseCount: 5,
            difficulty: "medium",
            status: "ready",
            createdAt: "2026-12-31T00:00:00.000Z",
          },
          questions: [],
        };
      },
      async findOwnedQuizWithQuestions() {
        return {
          quiz: {
            id: "q-1",
            documentId: DOC_ID,
            sourceIngestionId: ING_V1,
            isStale: true,
            isLegacyUnknownSource: false,
            documentTitle: "OS",
            totalQuestions: 10,
            mcqCount: 5,
            trueFalseCount: 5,
            difficulty: "medium",
            status: "ready",
            attemptCount: 0,
            createdAt: "2026-12-31T00:00:00.000Z",
          },
          questions: [],
        };
      },
    },
  });

  const qRes = await quizSvc.generateAndSaveQuiz({
    userId: USER_ID,
    documentId: DOC_ID,
    totalQuestions: 10,
    questionTypes: ["mcq", "true_false"],
    difficulty: "medium",
  });
  assert.equal(savedQuizIngId, ING_V1);
  assert.equal(qRes.quiz.sourceIngestionId, ING_V1);

  const fetchedQ = await quizSvc.getQuizForUser({ userId: USER_ID, quizId: "q-1" });
  assert.equal(fetchedQ.isStale, true);

  let savedDeckIngId = null;
  const flashSvc = createFlashcardService({
    generationSvc: {
      async generateFlashcardsFromDocument() {
        return {
          document: { id: DOC_ID, title: "CN" },
          sourceIngestionId: ING_V1,
          title: "Deck",
          flashcards: [],
        };
      },
    },
    flashcardRepo: {
      async createDeckWithCards(input) {
        savedDeckIngId = input.sourceIngestionId;
        return {
          deck: {
            id: "d-1",
            sourceIngestionId: input.sourceIngestionId,
            isStale: false,
            isLegacyUnknownSource: false,
          },
          flashcards: [],
        };
      },
    },
  });

  const fRes = await flashSvc.generateAndSaveDeck({
    userId: USER_ID,
    documentId: DOC_ID,
    totalCards: 10,
  });
  assert.equal(savedDeckIngId, ING_V1);
  assert.equal(fRes.deck.sourceIngestionId, ING_V1);
});
