# Phase 1: Quiz Generation Requirements & RAG Integration Contract

**Status:** Phase 1 Approved (Repository inspection complete; baseline checks verified)

---

## 1. Problem & Feature Scope

StudyHelp students upload academic PDFs that are extracted, cleaned, chunked, and stored in PostgreSQL (`public.document_chunks`) by the existing RAG pipeline. **Quiz Generation** lets authenticated students generate on-demand MCQ and True/False quizzes grounded strictly in one of their own processed PDFs, attempt those questions, receive backend-calculated scores with concise explanations, and review past attempts.

### Supported Configuration
- **PDF Selection:** Any uploaded PDF owned by the authenticated user whose status is `'ready'` and has live chunks (`active_ingestion_id`).
- **Question Counts:** Strictly `10`, `15`, `20`, `25`, or `30`.
- **Question Types (`["mcq", "true_false"]`):**
  - When both types are requested (default), the backend enforces:
    - `10` -> `7` MCQ, `3` True/False
    - `15` -> `10` MCQ, `5` True/False
    - `20` -> `14` MCQ, `6` True/False
    - `25` -> `18` MCQ, `7` True/False
    - `30` -> `21` MCQ, `9` True/False
  - If a caller selects only one type (`["mcq"]` or `["true_false"]`), 100% of `totalQuestions` is allocated to that type on the backend.
- **Difficulty (`easy | medium | hard`, default `medium`):** Guided via Bloom's Taxonomy prompt rules (Remembering/Definitions for Easy, Conceptual/Relationships for Medium, Analysis/Scenario reasoning for Hard) without adaptive difficulty or a secondary classifier.

---

## 2. Existing Repository Assets Reused

| Concern | Existing Module / Migration | How Quiz Generation Reuses It |
| --- | --- | --- |
| Auth & JWT | [authenticate.js](../../backend/src/middleware/authenticate.js) | Protects all quiz endpoints; user ID comes strictly from `req.user.id`. |
| Validation & Rate Limit | [validate.js](../../backend/src/middleware/validate.js), [rateLimit.js](../../backend/src/middleware/rateLimit.js), [errorHandler.js](../../backend/src/middleware/errorHandler.js) | Validates payloads with `.strict()` Zod schemas and limits Gemini quota usage. |
| DB Pool & Transactions | [database.js](../../backend/src/config/database.js) | Runs parameterized SQL and atomic quiz + question persistence in `withTransaction`. |
| Document State & Chunks | [document.repository.js](../../backend/src/repositories/document.repository.js), [20261229125500_create_pgvector_document_chunks.sql](../../supabase/migrations/20261229125500_create_pgvector_document_chunks.sql) | Verifies ownership, `status = 'ready'`, and reads live chunks scoped by `active_ingestion_id`. |
| Gemini SDK Config | [gemini.provider.js](../../backend/src/providers/gemini.provider.js), [rag.js](../../backend/src/config/rag.js) | Reuses `@google/genai` client, `GEMINI_API_KEY`, retry/timeout logic, and `gemini-3-flash-preview` Flash model. |
| Frontend Shell & Auth | [quizzes-page.jsx](../../frontend/src/components/notewise/quizzes-page.jsx), [App.jsx](../../frontend/src/App.jsx), `useAuth().authFetch`, `useDocuments()` | Replaces placeholder `QuizzesUi` while preserving routes and StudyHelp components. |

---

## 3. RAG Integration Contract

The RAG pipeline already owns extraction, cleaning, chunking, embeddings, and staged chunk management. Quiz Generation **does not modify** RAG ingestion internals or `chunk.repository.js` and consumes processed chunks strictly through a read-only query contract:

- **Input:** `{ userId, documentId }`
- **Filter invariants:**
  1. `c.user_id = $1 AND c.document_id = $2` (ownership enforcement in SQL)
  2. `d.status = 'ready' AND d.active_ingestion_id IS NOT NULL` (rejects `'uploaded'`, `'processing'`, or `'failed'` documents with HTTP `409`)
  3. `c.ingestion_id = d.active_ingestion_id` (prevents mixing live chunks with orphaned or in-progress reprocessing chunks)
  4. `ORDER BY c.chunk_index ASC` (preserves document order for chapter/page-range sectioning)
- **Chunk columns consumed:** `id`, `chunk_index`, `page_start`, `page_end`, `section_heading`, `token_count`, `content`.

---

## 4. Technical Decisions & Trade-Offs

### Decision: Reusing existing RAG chunks instead of re-extracting PDFs
- **What we chose:** Query `public.document_chunks` filtered by `active_ingestion_id`.
- **Why:** PDFs are already downloaded, cleaned, chunked, and saved once during upload/ingestion.
- **Alternatives considered:** Downloading PDFs from Supabase Storage on every quiz click and extracting text again.
- **Trade-offs & limitations:** Quizzes require a document to reach `status = 'ready'` first; scanned/unprocessed PDFs return an explicit `409` message instead of generating guesses.

### Decision: Keeping `chunk.repository.js` untouched and placing read-only chunk queries in `quiz.repository.js`
- **What we chose:** Read `document_chunks` via `quiz.repository.js` using the exact `active_ingestion_id` invariant.
- **Why:** Preserves clean module isolation and avoids risking merge conflicts with teammate RAG files.
- **Alternatives considered:** Editing `chunk.repository.js` directly.
- **Trade-offs:** If the `document_chunks` table columns change later, `quiz.repository.js` must stay synchronized (documented here as the integration contract).

### Decision: Adding `generateStructuredJson` to `gemini.provider.js` (Planned for Phase 3)
- **What we chose:** Add an additive `generateStructuredJson` method in `gemini.provider.js` rather than altering `generateGroundedAnswer`.
- **Why:** `generateGroundedAnswer` defaults to plain text with `maxOutputTokens: 1024`, whereas up to 30 structured MCQ/True-False questions + explanations require `responseMimeType: "application/json"`, `responseJsonSchema`, higher token ceiling, and `usageMetadata` extraction.
- **Alternatives considered:** Creating a second `GoogleGenAI` client inside the quiz module.
- **Trade-offs:** Requires touching one shared file cleanly in Phase 3 while centralizing API key validation, retries, and timeouts in one provider.
