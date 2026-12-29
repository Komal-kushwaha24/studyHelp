# Phase 4: Zod Validation & Generation Reliability

**Status:** Phase 4 Implemented & Unit-Tested (mocked Gemini SDK responses)

---

## 1. What Was Implemented

1. **Request & Generated-Output Zod Schemas ([quiz.schema.js](../../backend/src/validation/quiz.schema.js)):**
   - **Request schemas (ready for Phase 6 routes):** `generateQuizRequestSchema`, `quizIdParamSchema`, `documentIdParamForQuizSchema`, `quizResultQuerySchema`, `submitQuizAnswersSchema` — all using `.strict()` to reject unexpected client fields such as `userId` or client-chosen question distributions.
   - **`validateGeneratedQuizPayload(rawPayload, { distribution, chunkMap })`:** Validates Gemini output after JSON parsing:
     - Exact total question count (`10, 15, 20, 25, or 30`).
     - Exact backend-computed `mcq` and `true_false` counts.
     - MCQ: exactly 4 distinct options and verbatim `correctAnswer` membership inside `options`.
     - True/False: normalizes `"true"` / `"false"` casing to `["True", "False"]` and requires `"True"` or `"False"` as `correctAnswer`.
     - Non-empty `explanation` (`>= 5` characters).
     - `sourceChunkId` provenance check against `chunkMap` (rejects fabricated chunk references such as `"C99"`).
     - Duplicate question stem detection within the same quiz.
2. **Bounded Validation Retries & Telemetry Accumulation ([quizGeneration.service.js](../../backend/src/services/quiz/quizGeneration.service.js)):**
   - Added `maxValidationRetries` (`DEFAULT_MAX_VALIDATION_RETRIES = 1`, i.e. at most 2 Gemini requests total).
   - Feeds exact validation error descriptions back into a single corrective retry when Gemini returns malformed JSON or violates schema constraints.
   - Accumulates real `inputTokens`, `outputTokens`, and `totalTokens` across attempts when returned by the SDK (preserving `null` when unavailable) and records exact retry count + total latency.
   - Rejects invalid output with `502 QuizGenerationError` so unvalidated questions are never persisted to PostgreSQL.

---

## 2. Key Technical Decisions, Alternatives & Trade-Offs

### Decision 1: Combining Gemini native `responseJsonSchema` with application-level Zod checks
- **What we chose:** Keep native JSON Schema on Gemini AND validate every semantic invariant in `validateGeneratedQuizPayload`.
- **Why:** Native JSON Schema enforces basic property types, but cannot enforce cross-field rules (such as `correctAnswer ∈ options`, 4 distinct choices, exact `7/3` MCQ/True-False split, or `sourceChunkId ∈ chunkMap`).
- **Alternatives considered:** Relying solely on Gemini JSON mode without Zod validation.
- **Trade-offs:** Slightly stricter failure path when the LLM slips, mitigated safely by 1 bounded corrective retry.

### Decision 2: Bounding retries to `1` corrective retry (`maxAttempts = 2`)
- **What we chose:** At most 1 validation retry with corrective feedback (`DEFAULT_MAX_VALIDATION_RETRIES = 1`).
- **Why:** Prevents runaway latency, API cost spikes, and infinite retry loops if a document or prompt consistently fails, while catching occasional single-pass formatting slips.
- **Alternatives considered:** Dropping invalid questions silently (producing 8 questions when 10 were promised) or retrying 3–5 times.
- **Trade-offs & limitations:** If 2 consecutive attempts fail validation, the user receives a safe HTTP `502` error and can retry explicitly rather than receiving incomplete quizzes.

---

## 3. Automated Tests Verified

File: [quiz-validation.test.js](../../backend/test/quiz-validation.test.js) (executed via `node --test`, mocked Gemini responses):
- `generateQuizRequestSchema` count restrictions, default `medium` difficulty, and `.strict()` extra-field rejection.
- Valid payload acceptance + True/False case normalization + `sourceChunkId` UUID mapping.
- Rejection of: wrong total count, MCQ/True-False distribution mismatch, `< 4` MCQ options, duplicate MCQ options, non-member MCQ `correctAnswer`, invalid True/False answer, blank explanation, unknown `sourceChunkId`, and duplicate question text within one quiz.
- Bounded retry recovery (`retries: 1` + summed real token usage) and strict cap (`2` max attempts) on persistent invalid output.
