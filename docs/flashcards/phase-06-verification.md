# Phase 6: Flashcards Verification, Trade-Offs & Interview Preparation

**Status:** Phase 6 Documentation & Automated Verification Complete (live browser + Supabase run requires executing the Phase 2 migration manually)

---

## 1. Automated Verification Summary

*(Updated from the latest test runs executed in this phase.)*

- **Backend complete test suite (`npm --prefix studyHelp/backend test`):** Verified across Auth, Documents, RAG, Study Sessions, Tutor, Quizzes, and Flashcards (`flashcard-generation.test.js`, `flashcard-validation.test.js`, `flashcard-api.test.js`).
- **Frontend unit tests (`node --test studyHelp/frontend/test/flashcard-api.test.js studyHelp/frontend/test/quiz-api.test.js`):** Verified all 7 Flashcard endpoint wrappers, constants, non-mutating shuffle, error mapping, and Quiz API regression checks.
- **Frontend ESLint & Production Build:** Verified clean `eslint .` (0 errors) and `vite build` (`dist/` built cleanly) in Phase 5 with zero subsequent frontend edits.
- **Documentation link verification:** All relative Markdown links across `docs/flashcards/*.md` verified on disk.

---

## 2. Manual Pre-Launch Checklist

1. Apply [20261230122000_create_flashcard_tables.sql](../../supabase/migrations/20261230122000_create_flashcard_tables.sql) to Supabase PostgreSQL.
2. Restart the local backend server (`npm run dev` / `node src/server.js`) so `/api/flashcards` routes are active.
3. Optional: set `FLASHCARD_CONTEXT_TOKEN_BUDGET=4500` in `backend/.env` (defaults to `4500` if omitted).
4. Smoke-test live flow: upload/process a PDF → generate a 10-card deck → flip, shuffle, rename deck, edit card, delete card, reopen deck → delete deck.

---

## 3. Interview Preparation (Grounded in StudyHelp Implementation)

### Q1. Why did Flashcards reuse `contextSelection.service.js` instead of Top-K vector search?
Top-K vector similarity search answers one specific question by clustering chunks around a query embedding. Flashcard decks need broad coverage across the entire PDF, so we reuse `selectRepresentativeChunks` (section-heading / page-range round-robin sampling under `FLASHCARD_CONTEXT_TOKEN_BUDGET=4500`) without creating a duplicate chunking or embedding pipeline.

### Q2. Why use `ON DELETE SET NULL` on `flashcards.source_chunk_id` plus `source_page_start`/`source_page_end` snapshots?
When a user reprocesses a PDF, old `document_chunks` rows are replaced. `ON DELETE CASCADE` on `source_chunk_id` would silently destroy a student's saved/edited flashcards. `ON DELETE SET NULL` keeps the deck intact while the snapshotted page range preserves source citations.

### Q3. How do you prevent User B from editing or deleting User A's flashcard if they guess `cardId`?
Every mutation enforces ownership directly in PostgreSQL, not only in JavaScript. For `PATCH` and `DELETE /api/flashcards/cards/:cardId`, [flashcard.repository.js](../../backend/src/repositories/flashcard.repository.js) joins `public.flashcard_decks` (`WHERE f.id = $1 AND f.deck_id = d.id AND d.user_id = $2`). Unowned or missing IDs both return `404` so existence cannot be probed.

### Q4. Why are `/cards/:cardId` routes mounted before `/:deckId` in `flashcard.routes.js`?
Express matches routes top-to-bottom. Mounting `PATCH /cards/:cardId` and `DELETE /cards/:cardId` before `/:deckId` guarantees Express never interprets `"cards"` as a `:deckId` parameter.

### Q5. Why delete a card without renumbering `card_index`?
`flashcards` has `UNIQUE (deck_id, card_index)`. Renumbering rows during delete would risk unique-constraint conflicts or extra row updates. Querying `ORDER BY card_index ASC, id ASC` stays deterministic with gaps, and `COUNT(*)::int` keeps `cardCount` exact.

### Q6. How did you avoid slow Gemini generation latency and malformed JSON?
Drawing on `QUIZ-GEN-001`, [flashcardGeneration.service.js](../../backend/src/services/flashcards/flashcardGeneration.service.js) passes minimal `thinkingConfig` (`minimal` on `gemini-3*`, `0` on `gemini-2.5*`), scales `maxOutputTokens` by deck size (`2560`–`6144`), bounds transient retries (`maxRetries: 1`, `timeoutMs: 60_000`), uses native JSON Schema plus strict Zod validation (`flashcard.schema.js`), and performs at most `1` corrective retry before failing safely with `502`.

### Q7. Why are there no spaced-repetition or difficulty tables?
The v1 goal is simple, maintainable active-recall revision backed by just two tables (`flashcard_decks` and `flashcards`). Adding SM-2/FSRS review logs, scheduling jobs, or difficulty classification would introduce extra state machines and tables without a current product requirement.
