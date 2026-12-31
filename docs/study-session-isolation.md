# StudyHelp — True Study Session Isolation (Quizzes & Flashcards)

**Status:** Implemented & Unit-Tested (live Supabase execution requires running the additive migration)

---

## 1. Problem Solved

Previously, `public.quizzes` and `public.flashcard_decks` referenced only `(user_id, document_id)` and sidebar links pointed to global `/quizzes` and `/flashcards`. Switching between two Study Sessions (especially when sharing the same PDF via `study_session_documents`) exposed quizzes and flashcard decks from other sessions.

---

## 2. Additive Database Migration

File: [20261230153000_add_study_session_isolation.sql](../supabase/migrations/20261230153000_add_study_session_isolation.sql)

- Adds `UNIQUE (user_id, id)` on `public.study_sessions` (required target for `BYPASSRLS`-safe composite ownership FKs).
- Adds nullable `study_session_id uuid` to `public.quizzes` and `public.flashcard_decks` — existing rows remain intact with `study_session_id = NULL`.
- Adds composite FKs `(user_id, study_session_id) REFERENCES public.study_sessions (user_id, id) ON DELETE CASCADE`, matching the existing cascade behavior of `study_session_documents`. Deleting a session removes only that session's quizzes/decks; legacy `NULL` rows stay untouched.
- Adds indexes:
  - `quizzes_user_session_doc_created_idx ON public.quizzes (user_id, study_session_id, document_id, created_at DESC)`
  - `flashcard_decks_user_session_created_idx ON public.flashcard_decks (user_id, study_session_id, created_at DESC)`

---

## 3. Backend API Changes

- **`POST /api/quizzes/generate` & `POST /api/flashcards/generate`:**
  - Accept optional `studySessionId` (UUID) in `.strict()` Zod schemas ([quiz.schema.js](../backend/src/validation/quiz.schema.js), [flashcard.schema.js](../backend/src/validation/flashcard.schema.js)).
  - Verify session ownership (`404 STUDY_SESSION_NOT_FOUND`) and verify the document is linked inside `study_session_documents` (`400 DOCUMENT_NOT_IN_SESSION`) before calling Gemini.
  - Persist `study_session_id` (or `NULL` on global routes).
- **`GET /api/flashcards` & `GET /api/documents/:documentId/quiz-history`:**
  - Accept optional `?studySessionId=<uuid>` query parameter (validated safely via `.safeParse` for Express 5).
  - Verify session ownership (`404`) and filter directly in SQL (`AND study_session_id = $studySessionId`).
  - Omitting `studySessionId` preserves backward-compatible global views including legacy `NULL` records.

---

## 4. Frontend Changes

- [shared.jsx](../frontend/src/components/notewise/shared.jsx): Inside a study session (`/courses/:courseId/...`), sidebar **Quizzes** routes to `/courses/:courseId/quizzes` and **Flashcards** routes to `/courses/:courseId/flashcards` (outside a session, global `/quizzes` and `/flashcards` remain unchanged).
- [quiz-api.js](../frontend/src/lib/quiz-api.js) & [quizzes-page.jsx](../frontend/src/components/notewise/quizzes-page.jsx): Forward `studySessionId` on `generateQuiz` and `getDocumentQuizHistory`.
- [flashcard-api.js](../frontend/src/lib/flashcard-api.js) & [flashcards-page.jsx](../frontend/src/components/notewise/flashcards-page.jsx): Forward `studySessionId` on `generateFlashcards` and `listFlashcardDecks`.
- [course-pages.jsx](../frontend/src/components/notewise/course-pages.jsx): Hides the session header, session CRUD buttons (`Edit`, `Delete`, `+ Add Material`), `Original Document / AI Notes` tabs, MissT Tutor sidebar, and duplicate `source-pills` on the `quizzes` and `flashcards` tabs so both studios render cleanly and full width.
- **Orphan PDF cleanup on `DELETE /api/study-sessions/:id`:**
  - Reuses the shared batched Storage helper [storageCleanup.js](../backend/src/utils/storageCleanup.js) (also used by `DELETE /api/auth/account`).
  - Inside a single PostgreSQL transaction: collects linked `document_id`s, deletes the owned study session (`ON DELETE CASCADE` removes `study_session_documents`, session-linked quizzes, and flashcard decks), identifies orphan documents owned by the user that are no longer linked to **any** study session, removes their objects from Supabase Storage (strict `<userId>/` prefix check), and deletes their `public.documents` rows (cascading `document_chunks` and dependent records).
  - Shared PDFs linked to another study session are preserved untouched.
  - If Supabase Storage removal fails, the transaction rolls back so the session and document metadata stay intact for a safe, idempotent retry (never silently reporting complete cleanup).
  - Returns `{ deletedOrphanDocumentCount, preservedSharedDocumentCount }`; the delete confirmation modal warns that session-specific quizzes, flashcards, and unshared PDFs will be permanently deleted while shared PDFs are preserved.

For troubleshooting entries covering these changes (including PostgreSQL `42703` before running the migration and the MissT sidebar fix), see [Central Troubleshooting Documentation](troubleshooting.md).

---

## 5. Verification

- [session-isolation.test.js](../backend/test/session-isolation.test.js): Shared PDF in two sessions, cross-session isolation for both quizzes and flashcards, cross-user session `404`, unlinked document `400`, legacy `NULL` visibility on global routes, and session delete cascade behavior.
- [study-sessions.test.js](../backend/test/study-sessions.test.js): Exclusive orphan PDF cleanup, shared PDF preservation, mixed shared/exclusive PDFs, quiz/flashcard cascade deletion, Storage failure rollback + retry, cross-user ownership isolation, and `GET /api/study-sessions/stats`.
- Manual step required: apply [20261230153000_add_study_session_isolation.sql](../supabase/migrations/20261230153000_add_study_session_isolation.sql) to Supabase PostgreSQL after `20261230122000_create_flashcard_tables.sql`.
