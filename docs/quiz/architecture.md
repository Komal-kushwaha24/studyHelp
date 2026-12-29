# StudyHelp — Quiz Generation Architecture & Complete Flow

This document describes the complete end-to-end architecture, data flow, security boundaries, cost/latency controls, database persistence, and UI behavior of the **StudyHelp Quiz Generation** feature.

For recorded runtime bugs and performance fixes encountered during development, see [Central Troubleshooting Documentation](../troubleshooting.md).

---

## 1. End-to-End Architecture Diagram

```mermaid
flowchart TD
    UI["Quizzes Studio UI (quizzes-page.jsx)"] -->|"POST /api/quizzes/generate via authFetch"| Proxy["Vite Proxy / Express Server (server.js)"]
    Proxy -->|"Bearer JWT Verify"| AuthMW["authenticate Middleware"]
    AuthMW -->|"10 req/min/user + Zod .strict()"| QuizCtrl["quiz.controller.js (generateQuiz)"]
    QuizCtrl --> QuizSvc["quiz.service.js (generateAndSaveQuiz)"]
    QuizSvc --> GenSvc["quizGeneration.service.js (generateQuizFromDocument)"]

    GenSvc -->|"Check ownership & status='ready'"| DocRepo["document.repository.js"]
    GenSvc -->|"Load active_ingestion_id chunks"| QuizRepo["quiz.repository.js (listActiveChunksForQuiz)"]
    QuizRepo -->|"Ordered chunks"| ContextSel["contextSelection.service.js (Section/Page Round-Robin)"]
    ContextSel -->|"Bounded context + C1..Ck labels"| PromptCfg["promptConfig.js (Bloom + Distribution)"]

    PromptCfg -->|"Minimal thinking + JSON Schema"| Gemini["gemini.provider.js (generateStructuredJson)"]
    Gemini -->|"Raw JSON + usageMetadata"| ZodVal["quiz.schema.js (validateGeneratedQuizPayload)"]
    ZodVal -->|"Invalid? At most 1 retry"| Gemini
    ZodVal -->|"Validated + Ck -> UUID"| PersistTx["quiz.repository.js (createQuizWithQuestions Tx)"]
    PersistTx -->|"Sanitize via toPublicQuizQuestion"| QuizCtrl
    QuizCtrl -->|"HTTP 201 { quizId, quiz }"| Runner["Quiz Runner UI (quiz-runner.jsx)"]

    Runner -->|"GET /api/quizzes/:quizId"| QuizCtrl
    Runner -->|"POST /api/quizzes/:quizId/submit"| Score["scoreQuizQuestions (1 / 0 marks)"]
    Score -->|"FOR UPDATE + 5s dup lock"| PersistAttempt["quiz_attempts Table"]
    Runner -->|"GET /api/quizzes/:quizId/result"| Review["Review + Explanations"]
    UI -->|"GET /api/documents/:documentId/quiz-history"| History["Past Quizzes & Attempts"]
```

---

## 2. Step-by-Step Request Lifecycle

### Stage 1: Frontend Quiz Configuration ([quizzes-page.jsx](../../frontend/src/components/notewise/quizzes-page.jsx) & [quiz-api.js](../../frontend/src/lib/quiz-api.js))

1. **Ready PDF discovery:** `QuizzesHub` reads the signed-in user's library via `useDocuments()` ([documents-context.jsx](../../frontend/src/components/notewise/documents-context.jsx)) and allows generation only on documents with `status === 'ready'`. When rendered inside a study session (`/courses/:courseId/quizzes`), candidate documents are scoped to that session.
2. **Configuration controls:**
   - **Document:** Owned `ready` PDF.
   - **Number of Questions:** `10`, `15`, `20`, `25`, or `30`.
   - **Question Format Checkboxes:** **Multiple Choice** (`mcq`) and **True / False** (`true_false`) — at least one must remain checked. Selecting one yields `100%` of that type; checking both sends `['mcq', 'true_false']`.
   - **Difficulty:** `easy`, `medium` (default), or `hard`.
3. **Request safety:** All API calls run through `authFetch` ([auth-context.jsx](../../frontend/src/components/notewise/auth-context.jsx)), which attaches the in-memory access JWT, transparently refreshes expired tokens via the single-flight HttpOnly cookie endpoint (`POST /api/auth/refresh`), and sends relative `/api/...` requests. A ref lock + `disabled` UI state prevent accidental double generation submits.

### Stage 2: Route Security, Rate Limiting & Input Validation ([quiz.routes.js](../../backend/src/routes/quiz.routes.js) & [quiz.schema.js](../../backend/src/validation/quiz.schema.js))

1. [authenticate](../../backend/src/middleware/authenticate.js) verifies the Bearer JWT and attaches `req.user = { id: decoded.sub, sessionId: decoded.sid }`. `userId` is never accepted from request bodies or query strings.
2. `quizGenerateRateLimiter` limits `POST /api/quizzes/generate` to `10` requests per minute per authenticated user to protect Gemini API quota.
3. `generateQuizRequestSchema` (`.strict()`) validates `documentId` (UUID), `totalQuestions` (`10|15|20|25|30`), `questionTypes` (`['mcq']`, `['true_false']`, or both), and `difficulty` (`easy|medium|hard`), rejecting any unknown keys with HTTP `400`.

### Stage 3: Document Ownership & Active RAG Chunk Selection ([quizGeneration.service.js](../../backend/src/services/quiz/quizGeneration.service.js) & [contextSelection.service.js](../../backend/src/services/quiz/contextSelection.service.js))

1. [document.repository.js](../../backend/src/repositories/document.repository.js) (`findDocumentStateById`) verifies `(documentId, userId)` ownership (`404 DOCUMENT_NOT_FOUND` otherwise) and confirms `status === 'ready' && active_ingestion_id != null` (`409 DOCUMENT_NOT_READY` otherwise).
2. `quizRepository.listActiveChunksForQuiz` loads ordered chunks directly from `public.document_chunks` joining `public.documents` on `(user_id, id)` and filtering strictly by `c.ingestion_id = d.active_ingestion_id` so staged/orphaned chunks from reprocessing are never read.
3. `selectRepresentativeChunks` optimizes context breadth and cost without similarity-search clustering:
   - Groups chunks by `section_heading` when `>= 2` distinct headings exist; otherwise partitions into up to `6` equal-width page-range bands (`page_start`), or sequential slices on single-page PDFs.
   - Picks chunks round-robin across sections (prioritizing first, middle, last within each section) until the context token budget is reached, then restores ascending `chunk_index` order.
   - Scales default context budget smoothly by quiz length when not overridden by `QUIZ_CONTEXT_TOKEN_BUDGET` (`2400` tokens for `10` questions, `3000` for `15`, `3600` for `20`, `4500` for `25`–`30`).
   - Rejects missing, blank, or below-minimum (`< 20` tokens) documents with HTTP `422`.

### Stage 4: Prompt Design, Gemini Flash Generation & Latency Control ([promptConfig.js](../../backend/src/services/quiz/promptConfig.js) & [gemini.provider.js](../../backend/src/providers/gemini.provider.js))

1. `computeQuestionDistribution` computes exact MCQ / True-False counts on the backend (`7/3`, `10/5`, `14/6`, `18/7`, `21/9` when both types are selected, or `100%` of the single selected type).
2. `buildQuizGenerationPrompt` assigns short symbolic references (`C1`, `C2`, ...) mapped via `chunkMap` to real PostgreSQL `document_chunks.id` UUIDs and page ranges, neutralizes `</document_context>` prompt-injection delimiters, and embeds Bloom's Taxonomy difficulty rules (`easy`, `medium`, `hard`) plus concise single-sentence explanation guidance.
3. `resolveQuizThinkingConfig` keeps structured quiz generation fast on reasoning models (`{ thinkingLevel: "minimal" }` / `"low"` on `gemini-3*`, `{ thinkingBudget: 0 }` / `512` on `gemini-2.5*`), using Native JSON Schema (`QUIZ_RESPONSE_JSON_SCHEMA`), `timeoutMs: 60_000`, and bounded transient retries (`maxRetries = 1`).
4. `validateGeneratedQuizPayload` verifies exact total count, exact MCQ/True-False split, 4 distinct MCQ options with verbatim `correctAnswer` membership, canonical `["True", "False"]` options/answers, non-empty explanations, no duplicate question stems inside the same quiz, and valid `sourceChunkId` keys in `chunkMap`. At most `1` bounded corrective retry runs on invalid JSON or validation mismatch.

### Stage 5: Transactional Persistence & Answer Security ([quiz.repository.js](../../backend/src/repositories/quiz.repository.js) & [quiz.service.js](../../backend/src/services/quiz/quiz.service.js))

1. **Tables ([20261230003000_create_quiz_tables.sql](../../supabase/migrations/20261230003000_create_quiz_tables.sql)):**
   - `public.quizzes` — quiz metadata (`user_id`, `document_id`, counts, `difficulty`, `generation_metadata` JSONB with token/latency telemetry). Composite `(user_id, id)` unique constraint prevents cross-tenant foreign-key references.
   - `public.quiz_questions` — ordered persisted questions (`question_index`, `question_text`, `question_type`, `options` JSONB, `correct_answer`, `explanation`, `source_chunk_id` `ON DELETE SET NULL`, `source_page_start`, `source_page_end`).
   - `public.quiz_attempts` — independent completed attempt records (`answers` JSONB, `score`, `total_questions`, `correct_count`, `incorrect_count`, `unanswered_count`, `percentage`, `completed_at`).
2. **Transaction atomicity:** `createQuizWithQuestions` inserts `quizzes` and batch-inserts `quiz_questions` inside `withTransaction`, rolling back cleanly on any failure.
3. **Solution hiding:** Both `POST /api/quizzes/generate` (`201`) and `GET /api/quizzes/:quizId` (`200`) map questions through `toPublicQuizQuestion`, stripping `correctAnswer` and `explanation` so solutions are never exposed in network payloads before submission.

### Stage 6: Interactive Attempt, Deterministic Scoring & Retake History ([quiz-runner.jsx](../../frontend/src/components/notewise/quiz-runner.jsx))

1. **Attempt mode (`/quizzes/:quizId`):** Calls `GET /api/quizzes/:quizId`, displays one question at a time with `Previous`/`Next`, numbered step map, persisted selection map (`answers[questionId]`), optional clear selection, and a submission confirmation modal highlighting unanswered questions.
2. **Backend scoring (`POST /api/quizzes/:quizId/submit`):**
   - `scoreQuizQuestions` rejects unknown/foreign question IDs (`400 INVALID_QUESTION_ID`) and invalid option values (`400 INVALID_ANSWER_OPTION`).
   - Deterministic scoring awards `1` mark per exact match, `0` for wrong or blank/omitted answers, and computes `percentage` to 2 decimal places strictly on the backend.
   - `createQuizAttemptAtomic` locks the parent `quizzes` row `SELECT ... FOR UPDATE`, returns `{ duplicate: true }` (`HTTP 200`) if an identical canonicalized answer map arrives within `5000` ms, and otherwise inserts a new `quiz_attempts` row (`HTTP 201`) without overwriting older attempts.
3. **Results review (`/quizzes/:quizId?view=result` -> `GET /api/quizzes/:quizId/result`):**
   - Enforces ownership and completed state (`404 ATTEMPT_NOT_FOUND` if no attempt exists).
   - Displays backend score, percentage via `ProgressRing`, counts, saved-attempt switcher tabs, option correctness highlights, explanations, and PDF page citations.
4. **History (`GET /api/documents/:documentId/quiz-history`):**
   - Verifies document ownership (`404` otherwise) and returns quizzes newest-first with `difficulty`, question breakdown, `attemptCount`, `latestAttempt` (`score`, `percentage`, `completedAt`), and full `attempts` summaries.

---

## 3. Source File Map

| Layer | File | Responsibility |
|---|---|---|
| **Database** | [20261230003000_create_quiz_tables.sql](../../supabase/migrations/20261230003000_create_quiz_tables.sql) | Schema, composite ownership FKs, constraints, indexes |
| **Backend Routing** | [quiz.routes.js](../../backend/src/routes/quiz.routes.js), [document.routes.js](../../backend/src/routes/document.routes.js), [server.js](../../backend/src/server.js) | Auth guard, rate limiter, Zod middleware, endpoint mounting |
| **Controllers & Validation** | [quiz.controller.js](../../backend/src/controllers/quiz.controller.js), [quiz.schema.js](../../backend/src/validation/quiz.schema.js) | HTTP mapping, Express 5 safe query validation, LLM payload validation |
| **Services** | [quiz.service.js](../../backend/src/services/quiz/quiz.service.js), [quizGeneration.service.js](../../backend/src/services/quiz/quizGeneration.service.js), [contextSelection.service.js](../../backend/src/services/quiz/contextSelection.service.js), [promptConfig.js](../../backend/src/services/quiz/promptConfig.js) | Orchestration, scoring, answer hiding, section sampling, Bloom prompts |
| **Provider & Repository** | [gemini.provider.js](../../backend/src/providers/gemini.provider.js), [quiz.repository.js](../../backend/src/repositories/quiz.repository.js) | JSON-mode Gemini calls, parameterized SQL, transaction rollbacks, row locks |
| **Frontend API & UI** | [quiz-api.js](../../frontend/src/lib/quiz-api.js), [quizzes-page.jsx](../../frontend/src/components/notewise/quizzes-page.jsx), [quiz-runner.jsx](../../frontend/src/components/notewise/quiz-runner.jsx) | Fetch wrappers, error mapping, config studio, history, attempt & review UI |
| **Automated Tests** | [quiz-generation.test.js](../../backend/test/quiz-generation.test.js), [quiz-validation.test.js](../../backend/test/quiz-validation.test.js), [quiz-context-selection.test.js](../../backend/test/quiz-context-selection.test.js), [quiz-api.test.js](../../backend/test/quiz-api.test.js), [quiz-api.test.js (frontend)](../../frontend/test/quiz-api.test.js) | Unit & mocked API integration tests across all quiz behaviors |

---

## 4. Phase Documentation Index

- [Phase 1: Requirements & RAG Contract](phase-01-requirements.md)
- [Phase 2: Database Design](phase-02-database-design.md)
- [Phase 3: Gemini Question Generation](phase-03-question-generation.md)
- [Phase 4: Zod Validation & Reliability](phase-04-validation.md)
- [Phase 5: Context Selection & Cost Control](phase-05-context-selection.md)
- [Phase 6: Quiz APIs & Deterministic Scoring](phase-06-api-and-scoring.md)
- [Phase 7: Frontend Integration](phase-07-frontend-integration.md)
