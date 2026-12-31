import test from "node:test";
import assert from "node:assert/strict";
import express from "express";

import { createQuizControllers } from "../src/controllers/quiz.controller.js";
import { createAuthenticateMiddleware } from "../src/middleware/authenticate.js";
import { errorHandler } from "../src/middleware/errorHandler.js";
import { validateRequest } from "../src/middleware/validate.js";
import { createQuizRepository } from "../src/repositories/quiz.repository.js";
import {
  createQuizService,
  scoreQuizQuestions,
} from "../src/services/quiz/quiz.service.js";
import { QuizGenerationError } from "../src/services/quiz/quizGeneration.service.js";
import { signAccessToken, verifyAccessToken } from "../src/utils/tokens.js";
import {
  documentIdParamForQuizSchema,
  generateQuizRequestSchema,
  quizIdParamSchema,
  submitQuizAnswersSchema,
} from "../src/validation/quiz.schema.js";

const JWT_SECRET = "quiz-api-test-secret";
const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const DOC_READY_A = "33333333-3333-4333-8333-333333333333";
const DOC_PROCESSING_A = "44444444-4444-4444-8444-444444444444";
const CHUNK_1 = "55555555-5555-4555-8555-555555555555";
const CHUNK_2 = "66666666-6666-4666-8666-666666666666";

function authHeader(userId = USER_A) {
  const token = signAccessToken(
    { userId, sessionId: "77777777-7777-4777-8777-777777777777" },
    { secret: JWT_SECRET },
  );
  return `Bearer ${token}`;
}

function makeUuid(prefix, index) {
  return `${prefix}-${String(index).padStart(12, "0")}`;
}

/**
 * Create an in-memory transactional PostgreSQL store implementing the subset of
 * SQL queries issued by `createQuizRepository` and `findDocumentStateById`.
 * Supports full rollback on thrown transaction errors and injectable failures.
 */
function createInMemoryQuizDb({ failOnQuestionInsert = false, failOnAttemptInsert = false } = {}) {
  const state = {
    documents: [
      {
        id: DOC_READY_A,
        user_id: USER_A,
        title: "Distributed Systems Notes",
        status: "ready",
        active_ingestion_id: "88888888-8888-4888-8888-888888888888",
      },
      {
        id: DOC_PROCESSING_A,
        user_id: USER_A,
        title: "Uploading Draft",
        status: "processing",
        active_ingestion_id: null,
      },
    ],
    quizzes: [],
    questions: [],
    attempts: [],
  };

  let quizSeq = 0;
  let questionSeq = 0;
  let attemptSeq = 0;
  let clockMs = Date.parse("2026-12-30T10:00:00.000Z");

  const nextIso = () => {
    clockMs += 1000;
    return new Date(clockMs).toISOString();
  };

  function runSql(targetState, sql, params = []) {
    const normalized = sql.replace(/\s+/g, " ").trim();

    if (normalized.startsWith("INSERT INTO public.quizzes")) {
      const [
        user_id,
        document_id,
        study_session_id,
        source_ingestion_id,
        total_questions,
        mcq_count,
        true_false_count,
        difficulty,
        generation_metadata,
      ] = params;
      const row = {
        id: makeUuid("aaaaaaaa-aaaa-4aaa-8aaa", ++quizSeq),
        user_id,
        document_id,
        study_session_id,
        source_ingestion_id,
        total_questions,
        mcq_count,
        true_false_count,
        difficulty,
        status: "ready",
        generation_metadata: JSON.parse(generation_metadata),
        created_at: nextIso(),
      };
      targetState.quizzes.push(row);
      return [row];
    }

    if (normalized.startsWith("INSERT INTO public.quiz_questions")) {
      if (failOnQuestionInsert) {
        throw new Error("Simulated quiz_questions DB constraint failure");
      }
      const inserted = [];
      for (let i = 0; i < params.length; i += 10) {
        const row = {
          id: makeUuid("bbbbbbbb-bbbb-4bbb-8bbb", ++questionSeq),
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
          created_at: nextIso(),
        };
        targetState.questions.push(row);
        inserted.push(row);
      }
      return inserted;
    }

    if (normalized.includes("FROM public.quizzes AS q") && normalized.includes("WHERE q.id = $1")) {
      const [quizId, userId] = params;
      const quiz = targetState.quizzes.find((q) => q.id === quizId && q.user_id === userId);
      if (!quiz) return [];
      const doc = targetState.documents.find((d) => d.id === quiz.document_id && d.user_id === quiz.user_id);
      if (!doc) return [];
      const attempt_count = targetState.attempts.filter(
        (a) => a.quiz_id === quiz.id && a.user_id === quiz.user_id,
      ).length;
      return [{ ...quiz, document_title: doc.title, attempt_count }];
    }

    if (normalized.includes("FROM public.quiz_questions WHERE quiz_id = $1")) {
      const [quizId] = params;
      return targetState.questions
        .filter((q) => q.quiz_id === quizId)
        .sort((a, b) => a.question_index - b.question_index);
    }

    if (normalized.includes("FROM public.quizzes WHERE id = $1 AND user_id = $2 FOR UPDATE")) {
      const [quizId, userId] = params;
      const quiz = targetState.quizzes.find((q) => q.id === quizId && q.user_id === userId);
      return quiz ? [{ id: quiz.id }] : [];
    }

    if (normalized.includes("FROM public.quiz_attempts WHERE quiz_id = $1 AND user_id = $2 ORDER BY completed_at DESC, id DESC LIMIT 1")) {
      const [quizId, userId] = params;
      const matches = targetState.attempts
        .filter((a) => a.quiz_id === quizId && a.user_id === userId)
        .sort((a, b) => b.completed_at.localeCompare(a.completed_at) || b.id.localeCompare(a.id));
      return matches.slice(0, 1);
    }

    if (normalized.startsWith("INSERT INTO public.quiz_attempts")) {
      if (failOnAttemptInsert) {
        throw new Error("Simulated quiz_attempts DB failure");
      }
      const [
        quiz_id,
        user_id,
        answersJson,
        score,
        total_questions,
        correct_count,
        incorrect_count,
        unanswered_count,
        percentage,
      ] = params;
      const row = {
        id: makeUuid("cccccccc-cccc-4ccc-8ccc", ++attemptSeq),
        quiz_id,
        user_id,
        answers: JSON.parse(answersJson),
        score,
        total_questions,
        correct_count,
        incorrect_count,
        unanswered_count,
        percentage,
        completed_at: nextIso(),
      };
      targetState.attempts.push(row);
      return [row];
    }

    if (normalized.includes("FROM public.quiz_attempts WHERE quiz_id = $1 AND user_id = $2 ORDER BY completed_at DESC, id DESC")) {
      const [quizId, userId] = params;
      return targetState.attempts
        .filter((a) => a.quiz_id === quizId && a.user_id === userId)
        .sort((a, b) => b.completed_at.localeCompare(a.completed_at) || b.id.localeCompare(a.id));
    }

    if (normalized.includes("FROM public.quizzes AS q") && normalized.includes("q.document_id = $2")) {
      const [userId, documentId] = params;
      return targetState.quizzes
        .filter((q) => q.user_id === userId && q.document_id === documentId)
        .map((q) => {
          const doc = targetState.documents.find((d) => d.id === q.document_id);
          return { ...q, document_title: doc?.title ?? null };
        })
        .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
    }

    if (normalized.includes("FROM public.quiz_attempts AS a") && normalized.includes("q.document_id = $2")) {
      const [userId, documentId] = params;
      const quizIds = new Set(
        targetState.quizzes
          .filter((q) => q.user_id === userId && q.document_id === documentId)
          .map((q) => q.id),
      );
      return targetState.attempts
        .filter((a) => a.user_id === userId && quizIds.has(a.quiz_id))
        .sort((a, b) => b.completed_at.localeCompare(a.completed_at) || b.id.localeCompare(a.id));
    }

    throw new Error(`Unhandled SQL in test fake: ${normalized}`);
  }

  async function executeQuery(sql, params) {
    return runSql(state, sql, params);
  }

  async function runInTransaction(cb) {
    const snapshot = structuredClone(state);
    try {
      const result = await cb(async (sql, params) => runSql(snapshot, sql, params));
      state.quizzes = snapshot.quizzes;
      state.questions = snapshot.questions;
      state.attempts = snapshot.attempts;
      return result;
    } catch (error) {
      // Snapshot discarded on error, simulating ROLLBACK.
      throw error;
    }
  }

  return { state, executeQuery, runInTransaction };
}

function buildControlledQuestions(totalQuestions = 10) {
  const mcqCount = Math.round(totalQuestions * 0.7);
  const questions = [];
  for (let i = 0; i < totalQuestions; i += 1) {
    if (i < mcqCount) {
      questions.push({
        questionIndex: i,
        questionText: `MCQ Question ${i + 1}: Which concept applies in section ${i + 1}?`,
        questionType: "mcq",
        options: ["Option Alpha", "Option Beta", "Option Gamma", "Option Delta"],
        correctAnswer: "Option Beta",
        explanation: `Option Beta matches section ${i + 1} in the PDF.`,
        sourceChunkId: i % 2 === 0 ? CHUNK_1 : CHUNK_2,
        sourcePageStart: 1,
        sourcePageEnd: 2,
      });
    } else {
      questions.push({
        questionIndex: i,
        questionText: `T/F Question ${i + 1}: Lamport clocks establish partial ordering.`,
        questionType: "true_false",
        options: ["True", "False"],
        correctAnswer: "True",
        explanation: "Lamport timestamps order causally related events.",
        sourceChunkId: CHUNK_2,
        sourcePageStart: 3,
        sourcePageEnd: 4,
      });
    }
  }
  return questions;
}

async function withQuizApp(
  {
    db = createInMemoryQuizDb(),
    currentTimeMs = () => Date.parse("2026-12-30T10:05:00.000Z"),
    duplicateWindowMs = 5000,
    generationOverride = null,
  } = {},
  fn,
) {
  const quizRepo = createQuizRepository({
    executeQuery: db.executeQuery,
    runInTransaction: db.runInTransaction,
  });

  const documentRepo = {
    async findDocumentStateById({ documentId, userId }) {
      return (
        db.state.documents.find((d) => d.id === documentId && d.user_id === userId) ??
        null
      );
    },
  };

  const generationSvc = generationOverride ?? {
    async generateQuizFromDocument({ userId, documentId, totalQuestions, difficulty }) {
      const doc = await documentRepo.findDocumentStateById({ documentId, userId });
      if (!doc) {
        throw new QuizGenerationError("Document not found.", {
          code: "DOCUMENT_NOT_FOUND",
          statusCode: 404,
        });
      }
      if (doc.status !== "ready" || !doc.active_ingestion_id) {
        throw new QuizGenerationError("Document not ready.", {
          code: "DOCUMENT_NOT_READY",
          statusCode: 409,
        });
      }
      const questions = buildControlledQuestions(totalQuestions);
      const mcq = questions.filter((q) => q.questionType === "mcq").length;
      return {
        document: { id: doc.id, title: doc.title, status: doc.status },
        questions,
        distribution: { mcq, true_false: questions.length - mcq },
        difficulty,
        totalQuestions,
        telemetry: { model: "gemini-2.5-flash", inputTokens: 400, outputTokens: 250, totalTokens: 650, latencyMs: 120, retries: 0 },
        contextSelection: { selectedChunkCount: 2, totalChunks: 4, totalSelectedTokens: 400, tokenBudget: 6000 },
      };
    },
  };

  const quizSvc = createQuizService({
    quizRepo,
    documentRepo,
    generationSvc,
    duplicateWindowMs,
    now: currentTimeMs,
  });
  const controllers = createQuizControllers({ quizSvc });
  const authenticate = createAuthenticateMiddleware({
    verifyToken: (token) => verifyAccessToken(token, { secret: JWT_SECRET }),
  });

  const app = express();
  app.use(express.json());

  const quizRouter = express.Router();
  quizRouter.use(authenticate);
  quizRouter.post("/generate", validateRequest(generateQuizRequestSchema), controllers.generateQuiz);
  quizRouter.get("/:quizId", validateRequest(quizIdParamSchema, "params"), controllers.getQuiz);
  quizRouter.post("/:quizId/submit", validateRequest(quizIdParamSchema, "params"), validateRequest(submitQuizAnswersSchema), controllers.submitQuiz);
  quizRouter.get("/:quizId/result", validateRequest(quizIdParamSchema, "params"), controllers.getQuizResult);

  const docRouter = express.Router();
  docRouter.use(authenticate);
  docRouter.get("/:documentId/quiz-history", validateRequest(documentIdParamForQuizSchema, "params"), controllers.getDocumentQuizHistory);

  app.use("/api/quizzes", quizRouter);
  app.use("/api/documents", docRouter);
  app.use(errorHandler);

  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const { port } = server.address();
  try {
    await fn(`http://127.0.0.1:${port}`, db);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("scoreQuizQuestions calculates deterministic marks and rejects invalid IDs or options", () => {
  const questions = [
    {
      id: "10000000-0000-4000-8000-000000000001",
      questionIndex: 0,
      questionText: "Q1",
      questionType: "mcq",
      options: ["A", "B", "C", "D"],
      correctAnswer: "B",
      explanation: "B is correct",
    },
    {
      id: "10000000-0000-4000-8000-000000000002",
      questionIndex: 1,
      questionText: "Q2",
      questionType: "mcq",
      options: ["A", "B", "C", "D"],
      correctAnswer: "C",
      explanation: "C is correct",
    },
    {
      id: "10000000-0000-4000-8000-000000000003",
      questionIndex: 2,
      questionText: "Q3",
      questionType: "true_false",
      options: ["True", "False"],
      correctAnswer: "True",
      explanation: "True is correct",
    },
  ];

  const scored = scoreQuizQuestions(questions, {
    "10000000-0000-4000-8000-000000000001": "B",
    "10000000-0000-4000-8000-000000000002": "A",
    "10000000-0000-4000-8000-000000000003": "   ",
  });

  assert.equal(scored.score, 1);
  assert.equal(scored.totalQuestions, 3);
  assert.equal(scored.correctCount, 1);
  assert.equal(scored.incorrectCount, 1);
  assert.equal(scored.unansweredCount, 1);
  assert.equal(scored.percentage, 33.33);

  assert.throws(
    () =>
      scoreQuizQuestions(questions, {
        "99999999-9999-4999-8999-999999999999": "A",
      }),
    (err) => err.code === "INVALID_QUESTION_ID" && err.statusCode === 400,
  );

  assert.throws(
    () =>
      scoreQuizQuestions(questions, {
        "10000000-0000-4000-8000-000000000001": "Z",
      }),
    (err) => err.code === "INVALID_ANSWER_OPTION" && err.statusCode === 400,
  );
});

test("Quiz endpoints reject unauthenticated requests with 401", async () => {
  await withQuizApp({}, async (baseUrl) => {
    const sampleId = "aaaaaaaa-aaaa-4aaa-8aaa-000000000001";
    const checks = [
      fetch(`${baseUrl}/api/quizzes/generate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ documentId: DOC_READY_A, totalQuestions: 10 }) }),
      fetch(`${baseUrl}/api/quizzes/${sampleId}`),
      fetch(`${baseUrl}/api/quizzes/${sampleId}/submit`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ answers: {} }) }),
      fetch(`${baseUrl}/api/quizzes/${sampleId}/result`),
      fetch(`${baseUrl}/api/documents/${DOC_READY_A}/quiz-history`),
    ];
    const responses = await Promise.all(checks);
    for (const res of responses) {
      assert.equal(res.status, 401);
    }
  });
});

test("Generate, Fetch, Submit, Result, Retake, History, Ownership, and Answer-Security end-to-end flow", async () => {
  let fakeNowMs = Date.parse("2026-12-30T10:10:00.000Z");

  await withQuizApp({ currentTimeMs: () => fakeNowMs, duplicateWindowMs: 5000 }, async (baseUrl, db) => {
    // 1. Validate strict payload and ownership/status rules on POST /generate
    const badCountRes = await fetch(`${baseUrl}/api/quizzes/generate`, {
      method: "POST",
      headers: { Authorization: authHeader(USER_A), "Content-Type": "application/json" },
      body: JSON.stringify({ documentId: DOC_READY_A, totalQuestions: 12, difficulty: "medium" }),
    });
    assert.equal(badCountRes.status, 400);

    const extraFieldRes = await fetch(`${baseUrl}/api/quizzes/generate`, {
      method: "POST",
      headers: { Authorization: authHeader(USER_A), "Content-Type": "application/json" },
      body: JSON.stringify({ documentId: DOC_READY_A, totalQuestions: 10, userId: USER_B }),
    });
    assert.equal(extraFieldRes.status, 400);

    const unownedDocRes = await fetch(`${baseUrl}/api/quizzes/generate`, {
      method: "POST",
      headers: { Authorization: authHeader(USER_B), "Content-Type": "application/json" },
      body: JSON.stringify({ documentId: DOC_READY_A, totalQuestions: 10 }),
    });
    assert.equal(unownedDocRes.status, 404);

    const processingDocRes = await fetch(`${baseUrl}/api/quizzes/generate`, {
      method: "POST",
      headers: { Authorization: authHeader(USER_A), "Content-Type": "application/json" },
      body: JSON.stringify({ documentId: DOC_PROCESSING_A, totalQuestions: 10 }),
    });
    assert.equal(processingDocRes.status, 409);

    // 2. Generate quiz for User A
    const genRes = await fetch(`${baseUrl}/api/quizzes/generate`, {
      method: "POST",
      headers: { Authorization: authHeader(USER_A), "Content-Type": "application/json" },
      body: JSON.stringify({ documentId: DOC_READY_A, totalQuestions: 10, difficulty: "hard" }),
    });
    assert.equal(genRes.status, 201);
    const genBody = await genRes.json();
    assert.equal(genBody.success, true);
    assert.ok(genBody.quizId);
    assert.equal(genBody.quiz.difficulty, "hard");
    assert.equal(genBody.quiz.totalQuestions, 10);
    assert.equal(genBody.quiz.questions.length, 10);
    for (const q of genBody.quiz.questions) {
      assert.equal("correctAnswer" in q, false);
      assert.equal("explanation" in q, false);
    }

    const quizId = genBody.quizId;

    // 3. GET /result before any submission -> 404 (cannot view incomplete/unattempted result)
    const preResultRes = await fetch(`${baseUrl}/api/quizzes/${quizId}/result`, {
      headers: { Authorization: authHeader(USER_A) },
    });
    assert.equal(preResultRes.status, 404);

    // 4. GET /quizzes/:quizId -> ownership check + no answer leaks
    const userBFetchRes = await fetch(`${baseUrl}/api/quizzes/${quizId}`, {
      headers: { Authorization: authHeader(USER_B) },
    });
    assert.equal(userBFetchRes.status, 404);

    const fetchRes = await fetch(`${baseUrl}/api/quizzes/${quizId}`, {
      headers: { Authorization: authHeader(USER_A) },
    });
    assert.equal(fetchRes.status, 200);
    const fetchBody = await fetchRes.json();
    assert.equal(fetchBody.quiz.id, quizId);
    assert.equal(fetchBody.quiz.questions.length, 10);
    for (const q of fetchBody.quiz.questions) {
      assert.equal("correctAnswer" in q, false);
      assert.equal("explanation" in q, false);
    }

    // 5. Reject foreign question ID and invalid answer option on submit
    const foreignQuestionSubmit = await fetch(`${baseUrl}/api/quizzes/${quizId}/submit`, {
      method: "POST",
      headers: { Authorization: authHeader(USER_A), "Content-Type": "application/json" },
      body: JSON.stringify({
        answers: { "99999999-9999-4999-8999-999999999999": "True" },
      }),
    });
    assert.equal(foreignQuestionSubmit.status, 400);

    const invalidOptionSubmit = await fetch(`${baseUrl}/api/quizzes/${quizId}/submit`, {
      method: "POST",
      headers: { Authorization: authHeader(USER_A), "Content-Type": "application/json" },
      body: JSON.stringify({
        answers: { [fetchBody.quiz.questions[0].id]: "Not A Real Option" },
      }),
    });
    assert.equal(invalidOptionSubmit.status, 400);

    // Unauthorized submit by User B
    const userBSubmit = await fetch(`${baseUrl}/api/quizzes/${quizId}/submit`, {
      method: "POST",
      headers: { Authorization: authHeader(USER_B), "Content-Type": "application/json" },
      body: JSON.stringify({ answers: {} }),
    });
    assert.equal(userBSubmit.status, 404);

    // 6. Attempt 1: 4 correct, 2 incorrect, 4 unanswered
    const q = fetchBody.quiz.questions;
    const answersAttempt1 = {
      [q[0].id]: "Option Beta", // correct
      [q[1].id]: "Option Beta", // correct
      [q[2].id]: "Option Alpha", // incorrect
      [q[3].id]: "Option Gamma", // incorrect
      [q[7].id]: "True", // correct
      [q[8].id]: "True", // correct
    };

    const submit1Res = await fetch(`${baseUrl}/api/quizzes/${quizId}/submit`, {
      method: "POST",
      headers: { Authorization: authHeader(USER_A), "Content-Type": "application/json" },
      body: JSON.stringify({ answers: answersAttempt1 }),
    });
    assert.equal(submit1Res.status, 201);
    const submit1Body = await submit1Res.json();
    assert.equal(submit1Body.duplicate, false);
    assert.equal(submit1Body.attempt.score, 4);
    assert.equal(submit1Body.attempt.correctCount, 4);
    assert.equal(submit1Body.attempt.incorrectCount, 2);
    assert.equal(submit1Body.attempt.unansweredCount, 4);
    assert.equal(submit1Body.attempt.percentage, 40);
    assert.equal(submit1Body.questions.length, 10);
    assert.equal(submit1Body.questions[0].correctAnswer, "Option Beta");
    assert.ok(submit1Body.questions[0].explanation);

    // Align clock with attempt1 completedAt + 1s so duplicate window triggers cleanly
    fakeNowMs = Date.parse(submit1Body.attempt.completedAt) + 1000;

    // 7. Immediate duplicate submit with identical answers returns 200 & duplicate: true without adding a row
    const dupSubmitRes = await fetch(`${baseUrl}/api/quizzes/${quizId}/submit`, {
      method: "POST",
      headers: { Authorization: authHeader(USER_A), "Content-Type": "application/json" },
      body: JSON.stringify({ answers: answersAttempt1 }),
    });
    assert.equal(dupSubmitRes.status, 200);
    const dupSubmitBody = await dupSubmitRes.json();
    assert.equal(dupSubmitBody.duplicate, true);
    assert.equal(dupSubmitBody.attempt.id, submit1Body.attempt.id);
    assert.equal(db.state.attempts.length, 1);

    // 8. Retake with full score -> creates a 2nd independent attempt without overwriting attempt 1
    fakeNowMs += 20_000;
    const answersAttempt2 = {};
    for (const item of q) {
      answersAttempt2[item.id] = item.questionType === "mcq" ? "Option Beta" : "True";
    }
    const submit2Res = await fetch(`${baseUrl}/api/quizzes/${quizId}/submit`, {
      method: "POST",
      headers: { Authorization: authHeader(USER_A), "Content-Type": "application/json" },
      body: JSON.stringify({ answers: answersAttempt2 }),
    });
    assert.equal(submit2Res.status, 201);
    const submit2Body = await submit2Res.json();
    assert.equal(submit2Body.duplicate, false);
    assert.notEqual(submit2Body.attempt.id, submit1Body.attempt.id);
    assert.equal(submit2Body.attempt.score, 10);
    assert.equal(submit2Body.attempt.percentage, 100);
    assert.equal(db.state.attempts.length, 2);

    // 9. GET /result: latest vs explicit ?attemptId=, unauthorized access, unknown query param
    const userBResultRes = await fetch(`${baseUrl}/api/quizzes/${quizId}/result`, {
      headers: { Authorization: authHeader(USER_B) },
    });
    assert.equal(userBResultRes.status, 404);

    const badQueryRes = await fetch(`${baseUrl}/api/quizzes/${quizId}/result?extra=1`, {
      headers: { Authorization: authHeader(USER_A) },
    });
    assert.equal(badQueryRes.status, 400);

    const latestResultRes = await fetch(`${baseUrl}/api/quizzes/${quizId}/result`, {
      headers: { Authorization: authHeader(USER_A) },
    });
    assert.equal(latestResultRes.status, 200);
    const latestResultBody = await latestResultRes.json();
    assert.equal(latestResultBody.attempt.id, submit2Body.attempt.id);
    assert.equal(latestResultBody.attempt.score, 10);
    assert.equal(latestResultBody.attempts.length, 2);

    const firstAttemptResultRes = await fetch(
      `${baseUrl}/api/quizzes/${quizId}/result?attemptId=${submit1Body.attempt.id}`,
      { headers: { Authorization: authHeader(USER_A) } },
    );
    assert.equal(firstAttemptResultRes.status, 200);
    const firstAttemptResultBody = await firstAttemptResultRes.json();
    assert.equal(firstAttemptResultBody.attempt.id, submit1Body.attempt.id);
    assert.equal(firstAttemptResultBody.attempt.score, 4);

    // 10. GET /api/documents/:documentId/quiz-history -> ownership + metadata + zero leaked answers
    const userBHistoryRes = await fetch(`${baseUrl}/api/documents/${DOC_READY_A}/quiz-history`, {
      headers: { Authorization: authHeader(USER_B) },
    });
    assert.equal(userBHistoryRes.status, 404);

    const historyRes = await fetch(`${baseUrl}/api/documents/${DOC_READY_A}/quiz-history`, {
      headers: { Authorization: authHeader(USER_A) },
    });
    assert.equal(historyRes.status, 200);
    const historyBody = await historyRes.json();
    assert.equal(historyBody.document.id, DOC_READY_A);
    assert.equal(historyBody.quizzes.length, 1);
    assert.equal(historyBody.quizzes[0].quizId, quizId);
    assert.equal(historyBody.quizzes[0].difficulty, "hard");
    assert.equal(historyBody.quizzes[0].totalQuestions, 10);
    assert.equal(historyBody.quizzes[0].attemptCount, 2);
    assert.equal(historyBody.quizzes[0].latestAttempt.score, 10);
    assert.equal(historyBody.quizzes[0].latestAttempt.percentage, 100);
    assert.ok(historyBody.quizzes[0].latestAttempt.completedAt);
  });
});

test("Quiz generation rolls back PostgreSQL quiz row if question insertion fails", async () => {
  const failingDb = createInMemoryQuizDb({ failOnQuestionInsert: true });

  await withQuizApp({ db: failingDb }, async (baseUrl, db) => {
    const res = await fetch(`${baseUrl}/api/quizzes/generate`, {
      method: "POST",
      headers: { Authorization: authHeader(USER_A), "Content-Type": "application/json" },
      body: JSON.stringify({ documentId: DOC_READY_A, totalQuestions: 10 }),
    });
    assert.equal(res.status, 500);
    assert.equal(db.state.quizzes.length, 0);
    assert.equal(db.state.questions.length, 0);
  });
});

test("Quiz attempt persistence rolls back cleanly if attempt insert fails", async () => {
  // First create a quiz using a healthy DB instance, then flip attempt inserts to fail
  const db = createInMemoryQuizDb();
  let createdQuizId = null;
  let firstQuestionId = null;

  await withQuizApp({ db }, async (baseUrl) => {
    const genRes = await fetch(`${baseUrl}/api/quizzes/generate`, {
      method: "POST",
      headers: { Authorization: authHeader(USER_A), "Content-Type": "application/json" },
      body: JSON.stringify({ documentId: DOC_READY_A, totalQuestions: 10 }),
    });
    assert.equal(genRes.status, 201);
    const body = await genRes.json();
    createdQuizId = body.quizId;
    firstQuestionId = body.quiz.questions[0].id;
  });

  // Wire a second app over a failing transaction wrapper backed by the same state
  const failingAttemptRepo = createQuizRepository({
    executeQuery: db.executeQuery,
    runInTransaction: async (cb) => {
      const snapshot = structuredClone(db.state);
      await cb(async (sql, params) => {
        if (sql.replace(/\s+/g, " ").trim().startsWith("INSERT INTO public.quiz_attempts")) {
          throw new Error("Simulated attempt insert rollback");
        }
        if (sql.includes("FROM public.quizzes") && sql.includes("FOR UPDATE")) {
          return [{ id: createdQuizId }];
        }
        return [];
      });
      db.state.attempts = snapshot.attempts;
    },
  });

  const quizSvc = createQuizService({ quizRepo: failingAttemptRepo });
  await assert.rejects(
    () =>
      quizSvc.submitQuizAttempt({
        userId: USER_A,
        quizId: createdQuizId,
        answers: { [firstQuestionId]: "Option Beta" },
      }),
    /Simulated attempt insert rollback/,
  );
  assert.equal(db.state.attempts.length, 0);
});
