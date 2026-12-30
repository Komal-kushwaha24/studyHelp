# Phase 2: Database Migration & Gemini Flashcard Generation

**Status:** Phase 2 Implemented & Unit-Tested (mocked PostgreSQL + Gemini; live Supabase migration pending manual execution; awaiting approval for Phase 3)

---

## 1. Files Created

1. **[20261230122000_create_flashcard_tables.sql](../../supabase/migrations/20261230122000_create_flashcard_tables.sql):**
   - Additive PostgreSQL migration creating only `public.flashcard_decks` and `public.flashcards`.
   - Enforces `UNIQUE (user_id, id)` on `flashcard_decks`, composite FK `(user_id, document_id) REFERENCES public.documents (user_id, id) ON DELETE CASCADE`, `UNIQUE (deck_id, card_index)` on `flashcards`, `ON DELETE SET NULL` on `source_chunk_id` with `source_page_start`/`source_page_end` snapshots, non-blank `CHECK` constraints, indexes, and `ENABLE ROW LEVEL SECURITY`.
2. **[flashcard.repository.js](../../backend/src/repositories/flashcard.repository.js):**
   - Read-only `listActiveChunksForFlashcards({ userId, documentId })` joining `public.document_chunks` with `public.documents`, strictly isolating by `user_id`, `document_id`, `status = 'ready'`, and `c.ingestion_id = d.active_ingestion_id`.
3. **[flashcardGeneration.service.js](../../backend/src/services/flashcards/flashcardGeneration.service.js):**
   - Separate `FLASHCARD_CONTEXT_TOKEN_BUDGET` (`4500` default) independent from `QUIZ_CONTEXT_TOKEN_BUDGET`.
   - Reuses `documentRepository.findDocumentStateById`, `selectRepresentativeChunks` ([contextSelection.service.js](../../backend/src/services/quiz/contextSelection.service.js)), and `geminiProvider.generateStructuredJson` ([gemini.provider.js](../../backend/src/providers/gemini.provider.js)).
   - Maps `QuizContextError` into flashcard-specific `422` messages without modifying any Quiz files.
   - Uses symbolic chunk labels (`C1`, `C2`, ...), `</document_context>` prompt-injection neutralization, concise Q&A prompt instructions with zero difficulty labels, scaled output token ceilings (`2560`/`3584`/`4608`/`6144`), minimal `thinkingConfig` (`gemini-3*` / `gemini-2.5*`), `timeoutMs: 60_000`, `maxRetries: 1`, and non-fabricated nullable `usageMetadata`.
4. **[flashcard-generation.test.js](../../backend/test/flashcard-generation.test.js):**
   - Unit tests for budget/config/thinking/output-cap helpers, prompt sanitization, active-ingestion chunk isolation, ownership/readiness checks, provenance mapping, real telemetry, and invalid count / empty chunks / malformed JSON errors.

---

## 2. Notes & Remaining Steps

- **Live migration:** Run [20261230122000_create_flashcard_tables.sql](../../supabase/migrations/20261230122000_create_flashcard_tables.sql) against your Supabase PostgreSQL instance before live end-to-end API testing.
- **Next phase (Phase 3):** Add `flashcard.schema.js` strict Zod validation (supported counts, non-empty `front`/`back`, valid `sourceChunkId`, duplicate `front` stem detection, rejecting `difficulty`), bounded corrective retry on invalid LLM output, and `flashcard-validation.test.js`.
