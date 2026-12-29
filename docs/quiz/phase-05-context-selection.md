# Phase 5: Document-Wide Context Selection & RAG Integration

**Status:** Phase 5 Implemented & Unit-Tested (mocked PostgreSQL + Gemini; existing RAG pipeline left untouched)

---

## 1. What Was Implemented

1. **Read-Only Active Chunk Loader ([quiz.repository.js](../../backend/src/repositories/quiz.repository.js)):**
   - Added `createQuizRepository().listActiveChunksForQuiz({ userId, documentId })`.
   - Reuses the existing `public.document_chunks` and `public.documents` tables built by the RAG pipeline, joining on `(user_id, id)` and filtering strictly by:
     - `c.user_id = $1 AND c.document_id = $2`
     - `d.status = 'ready' AND d.active_ingestion_id IS NOT NULL`
     - `c.ingestion_id = d.active_ingestion_id`
     - `ORDER BY c.chunk_index ASC`
   - Never queries or exposes staged/orphaned chunks from in-progress reprocessing, and leaves `chunk.repository.js` untouched.
2. **Document-Wide Representative Context Selection ([contextSelection.service.js](../../backend/src/services/quiz/contextSelection.service.js)):**
   - Enforces configurable `QUIZ_CONTEXT_TOKEN_BUDGET` (`DEFAULT_QUIZ_CONTEXT_TOKEN_BUDGET = 4500`, overrideable via env var or function argument).
   - Uses stored RAG `token_count` (+ `16` tokens wrapper overhead for `[C1] (pages ...)`) with `estimateTokenCount` fallback from [chunking.service.js](../../backend/src/services/rag/chunking.service.js).
   - Rejects missing chunks (`422 MISSING_DOCUMENT_CHUNKS`), empty text (`422 EMPTY_DOCUMENT_CONTENT`), trivially tiny documents below `20` tokens (`422 INSUFFICIENT_DOCUMENT_CONTEXT`), and budgets too small for any single chunk (`422 TOKEN_BUDGET_TOO_SMALL`).
   - **Section grouping:**
     - Uses `section_heading` when at least 2 distinct headings exist in the document.
     - Otherwise partitions into up to `6` equal-width `page_range` bands using `page_start`, or equal sequential `chunk_sequence` slices on single-page PDFs.
   - **Round-robin sampling:** Orders each section by representative spread (first, middle, last, then remaining chunks) and picks one chunk per section across rounds until the token budget is filled, then re-sorts selected chunks in ascending `chunk_index` order.
3. **Quiz Generation Integration ([quizGeneration.service.js](../../backend/src/services/quiz/quizGeneration.service.js)):**
   - Added `generateQuizFromDocument({ userId, documentId, totalQuestions, questionTypes, difficulty, maxContextTokens })`.
   - Verifies document ownership (`404`) and readiness (`409` if `status !== 'ready' || !active_ingestion_id`) using existing [document.repository.js](../../backend/src/repositories/document.repository.js), loads active chunks, runs `selectRepresentativeChunks`, generates + Zod-validates questions with `chunkMap` provenance, and returns `contextSelection` + `telemetry`.

---

## 2. Token-Budget Calculation & Cost Optimization

- **Budget formula:** Each selected chunk contributes `(chunk.tokenCount ?? estimateTokenCount(chunk.content)) + 16` wrapper tokens.
- **Why `4500` tokens by default:**
  - MissT AI Q&A uses `3200` tokens (`rag.js`) for single-question Top-K retrieval (`topK = 4`).
  - A quiz needs up to `30` distinct questions spanning multiple chapters, so `4500` tokens (~6–7 average 700-token chunks) gives balanced section coverage while cutting prompt cost by ~15–25× vs. sending an entire 150-page PDF.
- **Single-request generation:** Sends the selected bounded context in one Gemini Flash request (at most 1 corrective validation retry), avoiding per-chunk LLM calls or extra summarization models.

---

## 3. Key Technical Decisions, Alternatives, Trade-Offs & Limitations

### Decision 1: Section-aware round-robin sampling instead of Top-K vector similarity search
- **What we chose:** Group chunks by `section_heading` (or `page_range` bands) and sample round-robin under a token budget.
- **Why:** Similarity search (`searchSimilarChunksExact`) requires a user query vector and clusters around one narrow topic. Quizzes should sample across the beginning, middle, and end of the uploaded PDF.
- **Alternatives considered:** Fixed Top-K cosine retrieval against the document title, or sending all chunks.
- **Trade-offs & limitations:** A bounded sample (~4500 tokens) cannot cover every detail of a 200-page textbook; some minor subtopics will be skipped when the PDF exceeds the token budget.

### Decision 2: Keeping `listActiveChunksForQuiz` in `quiz.repository.js` instead of modifying `chunk.repository.js`
- **What we chose:** Place the read-only `document_chunks` query inside `quiz.repository.js` while reusing `documentRepository.findDocumentStateById`.
- **Why:** Avoids modifying teammate-owned RAG files while strictly maintaining the `(user_id, document_id, status='ready', active_ingestion_id)` SQL isolation invariant.
- **Alternatives considered:** Adding a list method directly to `chunk.repository.js`.
- **Trade-offs:** If `document_chunks` columns change later, `quiz.repository.js` must stay aligned.

### Decision 3: Heuristic token counting instead of calling Gemini `countTokens` API before every quiz
- **What we chose:** Use stored `document_chunks.token_count` (+ `16` wrapper tokens) and `estimateTokenCount`.
- **Why:** Zero extra network round-trips before generation, keeping quiz generation fast and free of extra tokenizer API calls.
- **Trade-offs & limitations:** Character-based estimation (`~4 chars/token`) can drift slightly on code-heavy or symbol-dense PDFs.

---

## 4. Automated Tests Verified

File: [quiz-context-selection.test.js](../../backend/test/quiz-context-selection.test.js):
- `resolveQuizContextTokenBudget` env parsing and invalid-value fallback.
- Multi-section heading round-robin coverage within a strict token budget + ascending reading order.
- Page-range fallback across 18-page headingless PDFs (verifying early, middle, and late pages are included).
- Rejection (`422`) on empty chunks, blank text, insufficient content, and too-small budgets.
- `quizRepository.listActiveChunksForQuiz` SQL isolation across `user_id`, `ready` status, and `active_ingestion_id` (excluding stale and cross-user chunks).
- End-to-end `generateQuizFromDocument` (`404` wrong user, `409` non-ready PDF, `200`-equivalent generation with preserved `sourceChunkId`, `sourcePageStart`, `contextSelection`, and `telemetry`).
