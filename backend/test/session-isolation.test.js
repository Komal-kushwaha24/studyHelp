import test from "node:test";
import assert from "node:assert/strict";
import express from "express";

import { createFlashcardControllers } from "../src/controllers/flashcard.controller.js";
import { createQuizControllers } from "../src/controllers/quiz.controller.js";
import { createAuthenticateMiddleware } from "../src/middleware/authenticate.js";
import { errorHandler } from "../src/middleware/errorHandler.js";
import { validateRequest } from "../src/middleware/validate.js";
import { createFlashcardRepository } from "../src/repositories/flashcard.repository.js";
import { createQuizRepository } from "../src/repositories/quiz.repository.js";
import { createFlashcardService } from "../src/services/flashcards/flashcard.service.js";
import { createQuizService } from "../src/services/quiz/quiz.service.js";
import { signAccessToken, verifyAccessToken } from "../src/utils/tokens.js";
import { generateFlashcardsRequestSchema } from "../src/validation/flashcard.schema.js";
import {
  documentIdParamForQuizSchema,
  generateQuizRequestSchema,
} from "../src/validation/quiz.schema.js";

const JWT_SECRET = "session-isolation-test-secret";
const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const SHARED_DOC = "33333333-3333-4333-8333-333333333333";
const UNLINKED_DOC = "44444444-4444-4444-8444-444444444444";
const SESSION_A = "55555555-5555-4555-8555-555555555555";
const SESSION_B = "66666666-6666-4666-8666-666666666666";
const SESSION_USER_B = "77777777-7777-4777-8777-777777777777";
const CHUNK_1 = "88888888-8888-4888-8888-888888888888";

function auth(userId) {
  return `Bearer ${signAccessToken({ userId, sessionId: "99999999-9999-4999-8999-999999999999" }, { secret: JWT_SECRET })}`;
}

function makeUuid(prefix, idx) {
  return `${prefix}-${String(idx).padStart(12, "0")}`;
}

function createSharedIsolationDb() {
  const state = {
    documents: [
      { id: SHARED_DOC, user_id: USER_A, title: "Shared CN Notes", status: "ready", active_ingestion_id: "ing-1" },
      { id: UNLINKED_DOC, user_id: USER_A, title: "Other PDF", status: "ready", active_ingestion_id: "ing-2" },
    ],
    study_sessions: [
      { id: SESSION_A, user_id: USER_A, title: "Session A" },
      { id: SESSION_B, user_id: USER_A, title: "Session B" },
      { id: SESSION_USER_B, user_id: USER_B, title: "Bob Session" },
    ],
    // Same PDF attached to BOTH Session A and Session B.
    study_session_documents: [
      { study_session_id: SESSION_A, document_id: SHARED_DOC },
      { study_session_id: SESSION_B, document_id: SHARED_DOC },
    ],
    quizzes: [
      {
        id: "aaaaaaaa-aaaa-4aaa-8aaa-000000000099",
        user_id: USER_A,
        document_id: SHARED_DOC,
        study_session_id: null, // legacy global quiz
        total_questions: 10,
        mcq_count: 7,
        true_false_count: 3,
        difficulty: "medium",
        status: "ready",
        generation_metadata: {},
        created_at: "2026-12-29T00:00:00.000Z",
      },
    ],
    quiz_questions: [],
    quiz_attempts: [],
    flashcard_decks: [
      {
        id: "bbbbbbbb-bbbb-4bbb-8bbb-000000000099",
        user_id: USER_A,
        document_id: SHARED_DOC,
        study_session_id: null, // legacy global deck
        title: "Legacy Global Deck",
        created_at: "2026-12-29T00:00:00.000Z",
        updated_at: "2026-12-29T00:00:00.000Z",
      },
    ],
    flashcards: [],
  };

  let seq = 0;
  const iso = () => new Date(Date.parse("2026-12-30T10:00:00.000Z") + ++seq * 1000).toISOString();

  function runSql(target, sql, params = []) {
    const q = sql.replace(/\s+/g, " ").trim();

    if (q.includes("FROM public.study_sessions WHERE id = $1 AND user_id = $2")) {
      const [id, userId] = params;
      return target.study_sessions.filter((s) => s.id === id && s.user_id === userId);
    }

    if (q.includes("FROM public.study_session_documents WHERE study_session_id = $1 AND document_id = $2")) {
      const [sessionId, docId] = params;
      return target.study_session_documents.some(
        (link) => link.study_session_id === sessionId && link.document_id === docId,
      )
        ? [{ 1: 1 }]
        : [];
    }

    if (q.startsWith("INSERT INTO public.quizzes")) {
      const [user_id, document_id, study_session_id, source_ingestion_id, total_questions, mcq_count, true_false_count, difficulty, meta] = params;
      const row = {
        id: makeUuid("aaaaaaaa-aaaa-4aaa-8aaa", ++seq),
        user_id,
        document_id,
        study_session_id,
        source_ingestion_id,
        total_questions,
        mcq_count,
        true_false_count,
        difficulty,
        status: "ready",
        generation_metadata: JSON.parse(meta),
        created_at: iso(),
      };
      target.quizzes.push(row);
      return [row];
    }

    if (q.startsWith("INSERT INTO public.quiz_questions")) {
      const inserted = [];
      for (let i = 0; i < params.length; i += 10) {
        const row = {
          id: makeUuid("cccccccc-cccc-4ccc-8ccc", ++seq),
          quiz_id: params[i],
          question_index: params[i + 1],
          question_text: params[i + 2],
          question_type: params[i + 3],
          options: JSON.parse(params[i + 4]),
          correct_answer: params[i + 5],
          explanation: params[i + 6],
          source_chunk_id: params[i + 7],
          source_page_start: params[i + 8],
          source_page_end: params[i + 9],
          created_at: iso(),
        };
        target.quiz_questions.push(row);
        inserted.push(row);
      }
      return inserted;
    }

    if (q.includes("FROM public.quizzes AS q") && q.includes("q.document_id = $2")) {
      const [userId, docId, sessionId] = params;
      return target.quizzes
        .filter(
          (row) =>
            row.user_id === userId &&
            row.document_id === docId &&
            (sessionId === undefined || row.study_session_id === sessionId),
        )
        .map((row) => ({ ...row, document_title: "Shared CN Notes" }))
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
    }

    if (q.includes("FROM public.quiz_attempts AS a") && q.includes("q.document_id = $2")) {
      return [];
    }

    if (q.startsWith("INSERT INTO public.flashcard_decks")) {
      const [user_id, document_id, study_session_id, source_ingestion_id, title] = params;
      const now = iso();
      const row = {
        id: makeUuid("bbbbbbbb-bbbb-4bbb-8bbb", ++seq),
        user_id,
        document_id,
        study_session_id,
        source_ingestion_id,
        title,
        created_at: now,
        updated_at: now,
      };
      target.flashcard_decks.push(row);
      return [row];
    }

    if (q.startsWith("INSERT INTO public.flashcards")) {
      const inserted = [];
      for (let i = 0; i < params.length; i += 7) {
        const now = iso();
        const row = {
          id: makeUuid("dddddddd-dddd-4ddd-8ddd", ++seq),
          deck_id: params[i],
          card_index: params[i + 1],
          front: params[i + 2],
          back: params[i + 3],
          source_chunk_id: params[i + 4],
          source_page_start: params[i + 5],
          source_page_end: params[i + 6],
          created_at: now,
          updated_at: now,
        };
        target.flashcards.push(row);
        inserted.push(row);
      }
      return inserted;
    }

    if (q.includes("FROM public.flashcard_decks AS d") && q.includes("GROUP BY d.id")) {
      const [userId, sessionId] = params;
      return target.flashcard_decks
        .filter((d) => d.user_id === userId && (sessionId === undefined || d.study_session_id === sessionId))
        .map((d) => ({
          ...d,
          document_title: "Shared CN Notes",
          card_count: target.flashcards.filter((c) => c.deck_id === d.id).length,
        }))
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
    }

    throw new Error(`Unhandled SQL in session-isolation test fake: ${q}`);
  }

  return {
    state,
    deleteStudySession(sessionId, userId) {
      const idx = state.study_sessions.findIndex((s) => s.id === sessionId && s.user_id === userId);
      if (idx === -1) return false;
      state.study_sessions.splice(idx, 1);
      // Simulate ON DELETE CASCADE on study_session_id foreign keys
      state.study_session_documents = state.study_session_documents.filter((l) => l.study_session_id !== sessionId);
      state.quizzes = state.quizzes.filter((qz) => qz.study_session_id !== sessionId);
      state.flashcard_decks = state.flashcard_decks.filter((dk) => dk.study_session_id !== sessionId);
      return true;
    },
    async executeQuery(sql, params) {
      return runSql(state, sql, params);
    },
    async runInTransaction(cb) {
      const snap = structuredClone(state);
      const res = await cb(async (sql, params) => runSql(snap, sql, params));
      Object.assign(state, snap);
      return res;
    },
  };
}

test("True session isolation keeps quizzes and flashcards strictly separated even for the same shared PDF", async () => {
  const db = createSharedIsolationDb();
  const quizRepo = createQuizRepository({
    executeQuery: db.executeQuery,
    runInTransaction: db.runInTransaction,
  });
  const flashcardRepo = createFlashcardRepository({
    executeQuery: db.executeQuery,
    runInTransaction: db.runInTransaction,
  });
  const documentRepo = {
    async findDocumentStateById({ documentId, userId }) {
      return db.state.documents.find((d) => d.id === documentId && d.user_id === userId) ?? null;
    },
  };

  const quizSvc = createQuizService({
    quizRepo,
    documentRepo,
    generationSvc: {
      async generateQuizFromDocument({ documentId, totalQuestions, difficulty }) {
        return {
          document: { id: documentId, title: "Shared CN Notes", status: "ready" },
          totalQuestions,
          distribution: { mcq: 7, true_false: 3 },
          difficulty,
          telemetry: {},
          contextSelection: {},
          questions: Array.from({ length: totalQuestions }, (_, i) => ({
            questionIndex: i,
            questionText: `Q${i + 1}`,
            questionType: i < 7 ? "mcq" : "true_false",
            options: i < 7 ? ["A", "B", "C", "D"] : ["True", "False"],
            correctAnswer: i < 7 ? "A" : "True",
            explanation: "Because.",
            sourceChunkId: CHUNK_1,
            sourcePageStart: 1,
            sourcePageEnd: 1,
          })),
        };
      },
    },
  });

  const flashcardSvc = createFlashcardService({
    flashcardRepo,
    generationSvc: {
      async generateFlashcardsFromDocument({ documentId, totalCards }) {
        return {
          document: { id: documentId, title: "Shared CN Notes", pageCount: 5 },
          title: `Deck ${Date.now()}`,
          totalCards,
          flashcards: Array.from({ length: totalCards }, (_, i) => ({
            cardIndex: i,
            front: `Front ${i + 1}`,
            back: `Back ${i + 1}`,
            sourceChunkId: CHUNK_1,
            sourcePageStart: 1,
            sourcePageEnd: 1,
          })),
        };
      },
    },
  });

  const quizCtrl = createQuizControllers({ quizSvc });
  const fcCtrl = createFlashcardControllers({ flashcardSvc });
  const authenticate = createAuthenticateMiddleware({
    verifyToken: (t) => verifyAccessToken(t, { secret: JWT_SECRET }),
  });

  const app = express();
  app.use(express.json());
  app.use("/api/quizzes", authenticate);
  app.post("/api/quizzes/generate", validateRequest(generateQuizRequestSchema), quizCtrl.generateQuiz);
  app.get("/api/documents/:documentId/quiz-history", authenticate, validateRequest(documentIdParamForQuizSchema, "params"), quizCtrl.getDocumentQuizHistory);
  app.use("/api/flashcards", authenticate);
  app.post("/api/flashcards/generate", validateRequest(generateFlashcardsRequestSchema), fcCtrl.generateFlashcards);
  app.get("/api/flashcards", fcCtrl.listDecks);
  app.use(errorHandler);

  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. Cross-user session rejected (404)
    assert.equal(
      (await fetch(`${baseUrl}/api/quizzes/generate`, {
        method: "POST",
        headers: { Authorization: auth(USER_A), "Content-Type": "application/json" },
        body: JSON.stringify({ documentId: SHARED_DOC, studySessionId: SESSION_USER_B, totalQuestions: 10 }),
      })).status,
      404,
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/flashcards?studySessionId=${SESSION_USER_B}`, {
        headers: { Authorization: auth(USER_A) },
      })).status,
      404,
    );

    // 2. Document NOT linked to session rejected (400)
    assert.equal(
      (await fetch(`${baseUrl}/api/quizzes/generate`, {
        method: "POST",
        headers: { Authorization: auth(USER_A), "Content-Type": "application/json" },
        body: JSON.stringify({ documentId: UNLINKED_DOC, studySessionId: SESSION_A, totalQuestions: 10 }),
      })).status,
      400,
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/flashcards/generate`, {
        method: "POST",
        headers: { Authorization: auth(USER_A), "Content-Type": "application/json" },
        body: JSON.stringify({ documentId: UNLINKED_DOC, studySessionId: SESSION_A, totalCards: 10 }),
      })).status,
      400,
    );

    // 3. Generate quiz & deck in Session A and Session B using the exact same PDF
    const quizA = await (await fetch(`${baseUrl}/api/quizzes/generate`, {
      method: "POST",
      headers: { Authorization: auth(USER_A), "Content-Type": "application/json" },
      body: JSON.stringify({ documentId: SHARED_DOC, studySessionId: SESSION_A, totalQuestions: 10 }),
    })).json();
    const quizB = await (await fetch(`${baseUrl}/api/quizzes/generate`, {
      method: "POST",
      headers: { Authorization: auth(USER_A), "Content-Type": "application/json" },
      body: JSON.stringify({ documentId: SHARED_DOC, studySessionId: SESSION_B, totalQuestions: 10 }),
    })).json();

    const deckA = await (await fetch(`${baseUrl}/api/flashcards/generate`, {
      method: "POST",
      headers: { Authorization: auth(USER_A), "Content-Type": "application/json" },
      body: JSON.stringify({ documentId: SHARED_DOC, studySessionId: SESSION_A, totalCards: 10 }),
    })).json();
    const deckB = await (await fetch(`${baseUrl}/api/flashcards/generate`, {
      method: "POST",
      headers: { Authorization: auth(USER_A), "Content-Type": "application/json" },
      body: JSON.stringify({ documentId: SHARED_DOC, studySessionId: SESSION_B, totalCards: 10 }),
    })).json();

    // 4. Session A sees only Session A items (never Session B or legacy NULL)
    const histA = await (await fetch(`${baseUrl}/api/documents/${SHARED_DOC}/quiz-history?studySessionId=${SESSION_A}`, {
      headers: { Authorization: auth(USER_A) },
    })).json();
    assert.deepEqual(histA.quizzes.map((q) => q.quizId), [quizA.quizId]);

    const decksA = await (await fetch(`${baseUrl}/api/flashcards?studySessionId=${SESSION_A}`, {
      headers: { Authorization: auth(USER_A) },
    })).json();
    assert.deepEqual(decksA.decks.map((d) => d.id), [deckA.deckId]);

    // 5. Session B sees only Session B items
    const histB = await (await fetch(`${baseUrl}/api/documents/${SHARED_DOC}/quiz-history?studySessionId=${SESSION_B}`, {
      headers: { Authorization: auth(USER_A) },
    })).json();
    assert.deepEqual(histB.quizzes.map((q) => q.quizId), [quizB.quizId]);

    const decksB = await (await fetch(`${baseUrl}/api/flashcards?studySessionId=${SESSION_B}`, {
      headers: { Authorization: auth(USER_A) },
    })).json();
    assert.deepEqual(decksB.decks.map((d) => d.id), [deckB.deckId]);

    // 6. Global views without studySessionId still include legacy NULL + both sessions
    const histAll = await (await fetch(`${baseUrl}/api/documents/${SHARED_DOC}/quiz-history`, {
      headers: { Authorization: auth(USER_A) },
    })).json();
    assert.equal(histAll.quizzes.length, 3);

    const decksAll = await (await fetch(`${baseUrl}/api/flashcards`, {
      headers: { Authorization: auth(USER_A) },
    })).json();
    assert.equal(decksAll.decks.length, 3);

    // 7. Deleting Session A cascades Session A's items while leaving Session B & legacy NULL intact
    db.deleteStudySession(SESSION_A, USER_A);
    assert.equal(db.state.quizzes.some((q) => q.id === quizA.quizId), false);
    assert.equal(db.state.quizzes.some((q) => q.id === quizB.quizId), true);
    assert.equal(db.state.quizzes.some((q) => q.study_session_id === null), true);
    assert.equal(db.state.flashcard_decks.some((d) => d.id === deckA.deckId), false);
    assert.equal(db.state.flashcard_decks.some((d) => d.id === deckB.deckId), true);
    assert.equal(db.state.flashcard_decks.some((d) => d.study_session_id === null), true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
