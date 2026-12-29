# Phase 3: Gemini Question Generation (Controlled Test Chunks)

**Status:** Phase 3 Implemented & Unit-Tested (with mocked Gemini SDK responses; zero live Gemini API calls in automated tests)

---

## 1. What Was Implemented

1. **Structured JSON Generation on Existing Gemini Provider ([gemini.provider.js](../../backend/src/providers/gemini.provider.js)):**
   - Added `generateStructuredJson(...)` alongside existing `generateGroundedAnswer`, `embedDocuments`, `embedQuery`, and `countTokens` (all RAG methods left untouched).
   - Uses `@google/genai`'s `responseMimeType: "application/json"` and `responseJsonSchema`, existing retry/timeout guards, and extracts `usageMetadata` (`promptTokenCount`, `candidatesTokenCount`, `totalTokenCount`) strictly when returned by the SDK (falling back to `null` instead of fabricating counts).
2. **Backend Quiz Prompt & Distribution Config ([promptConfig.js](../../backend/src/services/quiz/promptConfig.js)):**
   - Enforces valid question counts (`10, 15, 20, 25, 30`) and authoritative backend distribution (`7/3`, `10/5`, `14/6`, `18/7`, `21/9` when both MCQ and True/False are chosen; 100% when one type is chosen).
   - Implements Bloom's Taxonomy instructions for `easy` (Remembering/Definitions), `medium` (Conceptual/Relationships), and `hard` (Analysis/Multi-concept scenarios grounded in PDF text).
   - Defines `QUIZ_RESPONSE_JSON_SCHEMA` and `buildQuizGenerationPrompt(...)` with `</document_context>` prompt-injection neutralization and short symbolic chunk labels (`C1`, `C2`, ...).
3. **Quiz Generation Service ([quizGeneration.service.js](../../backend/src/services/quiz/quizGeneration.service.js)):**
   - Rejects empty chunk lists or blank chunk text with `422 QuizGenerationError`.
   - Calls `gemini.generateStructuredJson(...)`, measures generation latency, maps `C1` / `C2` symbolic references back to real PostgreSQL `chunkId` and `pageStart`/`pageEnd` values, and returns structured questions + telemetry.

---

## 2. Key Technical Decisions, Alternatives & Trade-Offs

### Decision 1: Symbolic chunk labels (`C1`, `C2`) in Gemini output instead of raw 36-character UUIDs
- **What we chose:** Label supplied chunks `[C1]`, `[C2]`, ... in the prompt and resolve `sourceChunkId` back to the real PostgreSQL UUID via `chunkMap` in Node.js.
- **Why:** LLMs frequently mistype characters in long random UUIDs, whereas sequential short tags are compact (fewer output tokens) and deterministic to validate against `chunkMap`.
- **Alternatives considered:** Asking Gemini to echo full `document_chunks.id` UUIDs directly.
- **Trade-offs & limitations:** If Gemini returns an unknown label (e.g. `C99`), `sourceChunkId` resolves to `null` (which Phase 4 strict Zod validation will catch and handle cleanly).

### Decision 2: Native Gemini JSON Schema (`generateStructuredJson`) instead of free-text regex parsing
- **What we chose:** Added `generateStructuredJson` using `responseMimeType: "application/json"` and `responseJsonSchema`.
- **Why:** Constrains output format at decoding time and avoids markdown-fence parsing fragility while still passing all parsed data through application-level validation (Phase 4).
- **Alternatives considered:** Reusing `generateGroundedAnswer` (`maxOutputTokens: 1024` plain text) and stripping ```json fences.
- **Trade-offs:** Adds one small helper method to shared `gemini.provider.js` while keeping all RAG behavior completely unchanged.

### Decision 3: Bloom's Taxonomy guidance via system instructions instead of a second LLM difficulty classifier
- **What we chose:** Concise difficulty-specific instructions (`DIFFICULTY_PROMPT_INSTRUCTIONS`) inside `systemInstruction`.
- **Why:** Keeps cost to a single Flash call per quiz without adding latency or a separate classifier.
- **Alternatives considered:** Generating extra candidate questions and scoring difficulty with a second Gemini pass.
- **Trade-offs & limitations:** Difficulty relies on prompt adherence and is not objectively calibrated per question; some variation is accepted in v1.

---

## 3. Automated Tests Verified

File: [quiz-generation.test.js](../../backend/test/quiz-generation.test.js) (executed via `node --test`, mocked Gemini client):
- Authoritative MCQ / True-False distributions across `10, 15, 20, 25, 30` and single-type overrides + invalid count rejections.
- Easy/Hard Bloom's Taxonomy instructions and `</document_context>` tag neutralization.
- `geminiProvider.generateStructuredJson` JSON schema parameters and non-fabricated `usageMetadata` extraction (`null` when absent).
- End-to-end `createQuizGenerationService` generation on controlled test chunks (`sourceChunkId` + `sourcePageStart` mapping + latency/token telemetry) and `422` / `502` handling on empty chunks and malformed JSON.
