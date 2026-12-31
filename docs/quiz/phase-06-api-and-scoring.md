# Phase 6: Quiz APIs, Attempts & Deterministic Backend Scoring

**Status:** Phase 6 Implemented & Unit-Tested (mocked PostgreSQL + Gemini; existing RAG pipeline & frontend untouched; Phase 7 pending approval)

---

## 1. Endpoints Implemented

All five quiz endpoints sit behind [authenticate](../../backend/src/middleware/authenticate.js), so `userId` is derived exclusively from `req.user.id` inside verified JWT claims and never accepted from the request body or query string.

| Method | Endpoint | Middleware & Guardrails | Handler |
|---|---|---|---|
| `POST` | `/api/quizzes/generate` | `authenticate`, `quizGenerateRateLimiter` (10 req/min per user), `validateRequest(generateQuizRequestSchema)` | [quiz.controller.js](../../backend/src/controllers/quiz.controller.js) |
| `GET` | `/api/quizzes/:quizId` | `authenticate`, `validateRequest(quizIdParamSchema, "params")` | [quiz.controller.js](../../backend/src/controllers/quiz.controller.js) |
| `POST` | `/api/quizzes/:quizId/submit` | `authenticate`, `validateRequest(quizIdParamSchema, "params")`, `validateRequest(submitQuizAnswersSchema)` | [quiz.controller.js](../../backend/src/controllers/quiz.controller.js) |
| `GET` | `/api/quizzes/:quizId/result` | `authenticate`, `validateRequest(quizIdParamSchema, "params")`, controller `quizResultQuerySchema.safeParse(req.query ?? {})` | [quiz.controller.js](../../backend/src/controllers/quiz.controller.js) |
| `GET` | `/api/documents/:documentId/quiz-history` | Mounted on [document.routes.js](../../backend/src/routes/document.routes.js) behind router `authenticate`, `validateRequest(documentIdParamForQuizSchema, "params")` | [quiz.controller.js](../../backend/src/controllers/quiz.controller.js) |

Router mounting:
- `/api/quizzes` -> [quiz.routes.js](../../backend/src/routes/quiz.routes.js) mounted in [server.js](../../backend/src/server.js).
- `/api/documents/:documentId/quiz-history` -> mounted in [document.routes.js](../../backend/src/routes/document.routes.js) before `GET /:id`.

> **Express 5 compatibility note:** Express 5 exposes `req.query` as a read-only getter, so `getQuizResult` validates query parameters directly via `quizResultQuerySchema.safeParse(req.query ?? {})` instead of assigning `req.query = ...` inside `validateRequest`.

---

## 2. Request & Response Contracts

### A. `POST /api/quizzes/generate`

- **Request body** (`generateQuizRequestSchema`, `.strict()`):
  ```json
  {
    "documentId": "<uuid>",
    "totalQuestions": 10,
    "questionTypes": ["mcq", "true_false"],
    "difficulty": "medium"
  }
  ```
  - `totalQuestions` must be one of `10 | 15 | 20 | 25 | 30`.
  - `questionTypes` defaults to `["mcq", "true_false"]`.
  - `difficulty` defaults to `"medium"` (`"easy" | "medium" | "hard"`).
- **Success (`201 Created`):** Returns `{ success: true, quizId, quiz }` where `quiz.questions` is sanitized through `toPublicQuizQuestion` — **neither `correctAnswer` nor `explanation` is returned**.
- **Error codes:** `400` (invalid schema / extra keys), `401` (missing/invalid JWT), `404` (`DOCUMENT_NOT_FOUND`), `409` (`DOCUMENT_NOT_READY`), `422` (`MISSING_DOCUMENT_CHUNKS`, `EMPTY_DOCUMENT_CONTENT`, `INSUFFICIENT_DOCUMENT_CONTEXT`, `TOKEN_BUDGET_TOO_SMALL`), `429` (rate limit / Gemini rate limit), `502`/`503`/`504` (Gemini failure/config/timeout).

### B. `GET /api/quizzes/:quizId`

- Verifies composite `(quiz_id, user_id)` ownership via `findOwnedQuizWithQuestions`.
- **Success (`200 OK`):** Returns `{ success: true, quiz }` with ordered questions stripped via `toPublicQuizQuestion` (never exposes `correctAnswer` or `explanation`).
- **Missing or unowned quiz:** Returns `404` (`QUIZ_NOT_FOUND`) so another user cannot probe quiz existence.

### C. `POST /api/quizzes/:quizId/submit`

- **Request body** (`submitQuizAnswersSchema`, `.strict()`):
  ```json
  {
    "answers": {
      "<question-uuid>": "Option Beta"
    }
  }
  ```
- **Validation & Security:**
  - Rejects question IDs that do not belong to `:quizId` (`400 INVALID_QUESTION_ID`).
  - Rejects non-empty strings not present in that question's stored `options` array (`400 INVALID_ANSWER_OPTION`).
  - Treats omitted keys or whitespace-only strings as unanswered (`null`).
- **Success (`201 Created` on new attempt, `200 OK` with `duplicate: true` on rapid duplicate submit):**
  Returns `{ success: true, duplicate, quiz, attempt, questions }` with deterministic score, counts, 2-decimal percentage, and review questions containing `selectedAnswer`, `correctAnswer`, `isCorrect`, `isUnanswered`, and `explanation`.

### D. `GET /api/quizzes/:quizId/result`

- **Optional query parameter:** `?attemptId=<uuid>` to inspect a specific attempt; defaults to the newest completed attempt.
- Rejects unattempted quizzes or incomplete attempts (`completedAt == null`) with `404 ATTEMPT_NOT_FOUND`.
- Rejects unknown query keys with `400`.
- **Success (`200 OK`):** Returns `{ success: true, quiz, attempt, questions, attempts }` where `questions` contains full solution review and `attempts` lists all completed attempts (newest first) for retake history.

### E. `GET /api/documents/:documentId/quiz-history`

- Verifies document ownership (`findDocumentStateById`); returns `404` (`DOCUMENT_NOT_FOUND`) for missing or unowned documents.
- **Success (`200 OK`):** Returns `{ success: true, document, quizzes }` ordered newest first. Each quiz includes `quizId`, `totalQuestions`, `mcqCount`, `trueFalseCount`, `difficulty`, `status`, `createdAt`, `attemptCount`, `latestAttempt` (`id`, `score`, `totalQuestions`, `correctCount`, `incorrectCount`, `unansweredCount`, `percentage`, `completedAt`), and `attempts`.

---

## 3. Deterministic Backend Scoring Logic

Implemented in `scoreQuizQuestions` inside [quiz.service.js](../../backend/src/services/quiz/quiz.service.js):

- **Correct answer** (`selectedAnswer === question.correctAnswer`): `1` mark (`correctCount += 1`).
- **Incorrect answer** (`selectedAnswer !== null && selectedAnswer !== question.correctAnswer`): `0` marks (`incorrectCount += 1`).
- **Unanswered / blank** (missing key or empty/whitespace string): `0` marks (`unansweredCount += 1`).
- **Total score:** `score = correctCount`.
- **Percentage:** `totalQuestions > 0 ? Number(((score / totalQuestions) * 100).toFixed(2)) : 0`.

Frontend-supplied scores, percentages, or correctness flags are never accepted.

---

## 4. Database Transactions, Duplicate Handling & Retakes

Handled in [quiz.repository.js](../../backend/src/repositories/quiz.repository.js) using PostgreSQL `withTransaction`:

1. **Atomic quiz creation (`createQuizWithQuestions`):**
   - Inserts into `public.quizzes` and batch-inserts all rows into `public.quiz_questions` inside one transaction.
   - Any failure (e.g., check constraint violation or DB connection error) rolls back the entire transaction so zero orphan `quizzes` rows remain without questions.
2. **Row-locked attempt submission (`createQuizAttemptAtomic`):**
   - Locks the owned parent row (`SELECT id FROM public.quizzes WHERE id = $1 AND user_id = $2 FOR UPDATE`) to serialize concurrent submit requests for the same quiz.
   - Checks the latest attempt inside the transaction: if an identical canonicalized `answers` payload arrives within `duplicateWindowMs` (`5000` ms by default), returns `{ attempt: latest, duplicate: true }` with HTTP `200` without inserting a duplicate row.
   - Otherwise inserts a brand-new row into `public.quiz_attempts`, leaving every earlier attempt intact so retakes accumulate cleanly in history.

---

## 5. Key Architectural Decisions & Trade-Offs

| Decision | Chosen Approach | Alternatives Not Chosen | Trade-Offs & Limitations |
|---|---|---|---|
| **Pre-submission answer hiding** | Strip `correctAnswer` & `explanation` in `toPublicQuizQuestion` on `/generate` & `GET /:quizId` | Send answers to frontend and hide in UI | Eliminates trivial DevTools inspection cheats; instant client-side feedback isn't possible until submit (acceptable for summative quiz UX). |
| **Duplicate-submit protection** | `SELECT ... FOR UPDATE` on `quizzes` + `5s` identical-answer window inside transaction | External Redis lock / unique idempotency key header | Zero new infrastructure and simple to explain; if the exact same answers are resubmitted after >5s as an intentional retake, a new attempt row is recorded as expected. |
| **Score recalculation on result read** | Store canonical summary (`score`, counts, `percentage`, `answers`) in `quiz_attempts` and re-derive per-question `reviewQuestions` from `answers` + `quiz_questions` on `/result` | Duplicate full `reviewQuestions` JSONB per attempt | Avoids duplicating question text/options/explanations on every retake while keeping `/history` fast via precomputed attempt summary columns. |

---

## 6. Verification Scope

- Added automated tests in [quiz-api.test.js](../../backend/test/quiz-api.test.js) using an in-memory transactional PostgreSQL test fake and mocked Gemini generation service (`QuizGenerationService` contract).
- Tested `scoreQuizQuestions`, JWT authentication (`401`), strict Zod validation (`400`), document ownership (`404`) & readiness (`409`), solution-safe `/generate` and `GET /:quizId` responses, foreign question ID & invalid option rejection, independent retakes, `5s` duplicate-submit idempotency, `?attemptId=` & unauthorized `/result`, `/quiz-history` ordering & ownership, and PostgreSQL transaction rollback on both `quiz_questions` and `quiz_attempts` failures.
- **Note:** Automated tests run against an in-memory PostgreSQL transaction fake; live execution against PostgreSQL/Supabase requires applying [20261230003000_create_quiz_tables.sql](../../supabase/migrations/20261230003000_create_quiz_tables.sql) first.
