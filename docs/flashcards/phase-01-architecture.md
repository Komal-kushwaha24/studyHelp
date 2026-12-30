# Phase 1: Flashcards Architecture, Database Design & Implementation Plan

**Status:** Phase 1 Documentation Complete (no application code or database migrations modified; awaiting approval for Phase 2)

For project-wide bugs and performance resolutions (including the Gemini latency lessons from `QUIZ-GEN-001`), see [Central Troubleshooting Documentation](../troubleshooting.md).

---

## 1. Feature Objective & Scope

The **StudyHelp Flashcards** feature lets students generate, study, organize, and revise question-and-answer flashcard decks grounded in their uploaded `ready` PDFs.

### In Scope
- Generate decks of **10, 15, 20, or 30** cards from an owned `ready` PDF (mixture of definitions, conceptual questions, and explanations).
- Study one card at a time using a flip-card interface (front = question/concept, back = answer/explanation).
- Navigate Previous/Next, track progress, **shuffle** cards client-side, and restart a deck after completion.
- Save, reopen, rename decks, edit individual cards (`front`/`back`), and delete individual cards or whole decks with confirmation.

### Explicitly Excluded (v1)
- Difficulty selection, labels, or classification.
- Spaced repetition (SM-2, FSRS), review scheduling, or reminders.
- Review-history, analytics, or adaptive-learning tables.
- Cross-deck duplicate detection.
- Redis, message queues, Python microservices, new vector DBs, or extra AI providers.

---

## 2. End-to-End Architecture

```mermaid
flowchart TD
    UI["Flashcards UI (flashcards-page.jsx)"] -->|"authFetch /api/flashcards/*"| Server["Express Server (server.js)"]
    Server -->|"Bearer JWT"| AuthMW["authenticate Middleware"]
    AuthMW -->|"Rate limit + Zod .strict()"| Ctrl["flashcard.controller.js"]
    Ctrl --> Svc["flashcard.service.js"]
    Svc --> GenSvc["flashcardGeneration.service.js"]

    GenSvc -->|"Ownership + status='ready'"| DocRepo["document.repository.js"]
    GenSvc -->|"active_ingestion_id chunks"| Repo["flashcard.repository.js"]
    Repo -->|"Ordered chunks"| ContextSel["contextSelection.service.js (Section/Page Round-Robin)"]
    ContextSel -->|"<= 4500 tokens + C1..Ck labels"| Gemini["gemini.provider.js (generateStructuredJson)"]
    Gemini -->|"JSON + usageMetadata"| ZodVal["flashcard.schema.js"]
    ZodVal -->|"Invalid? Max 1 retry"| Gemini
    ZodVal -->|"Validated + Ck -> UUID"| PersistTx["flashcard.repository.js (withTransaction)"]
    PersistTx -->|"HTTP 201 deck + cards"| UI
```

---

## 3. Existing Code Reused (Zero Duplication)

| Existing Asset | File | How Flashcards Reuses It |
|---|---|---|
| **Document ownership & status** | [document.repository.js](../../backend/src/repositories/document.repository.js) | `findDocumentStateById({ documentId, userId })` verifies ownership (`404`) and `status === 'ready'` + `active_ingestion_id` (`409`). |
| **Representative chunk selection** | [contextSelection.service.js](../../backend/src/services/quiz/contextSelection.service.js) | `selectRepresentativeChunks` groups by `section_heading` or `page_range` bands and samples round-robin within a token budget. No Quiz files need modification. |
| **RAG chunk storage** | [chunk.repository.js](../../backend/src/repositories/chunk.repository.js) | Read-only SQL pattern over `public.document_chunks` filtered by `(user_id, document_id, status='ready', active_ingestion_id)` is mirrored inside `flashcard.repository.js`. |
| **Token estimation** | [chunking.service.js](../../backend/src/services/rag/chunking.service.js) | Indirectly reused via `contextSelection.service.js` (`token_count` stored in DB with `estimateTokenCount` fallback). |
| **Gemini structured JSON** | [gemini.provider.js](../../backend/src/providers/gemini.provider.js) | Reuses `generateStructuredJson` (JSON Schema, `thinkingConfig`, `timeoutMs: 60_000`, `maxRetries: 1`, nullable `usageMetadata`). |
| **Auth & rate limiting** | [authenticate.js](../../backend/src/middleware/authenticate.js), [rateLimit.js](../../backend/src/middleware/rateLimit.js) | Reuses Bearer JWT verification (`req.user.id`) and per-user rate limiting (`10` req/min on `/generate`). |
| **Frontend auth & docs state** | [auth-context.jsx](../../frontend/src/components/notewise/auth-context.jsx), [documents-context.jsx](../../frontend/src/components/notewise/documents-context.jsx) | Uses `authFetch` (in-memory JWT + single-flight cookie refresh) and `useDocuments()`. |
| **Frontend routes & CSS** | [App.jsx](../../frontend/src/App.jsx), [flashcards-page.jsx](../../frontend/src/components/notewise/flashcards-page.jsx), [globals.css](../../frontend/src/styles/globals.css) | Routes `/flashcards`, `/flashcards/:deckId`, `/courses/:courseId/flashcards` and `.flip-card` / `.flip-card.flipped` styles already exist. |

---

## 4. Database Design (Two Tables Only)

Follows the additive migration and ownership-integrity conventions established in [20261230003000_create_quiz_tables.sql](../../supabase/migrations/20261230003000_create_quiz_tables.sql).

### `public.flashcard_decks`
| Column | Type | Constraints / Notes |
|---|---|---|
| `id` | `uuid` | `PRIMARY KEY DEFAULT gen_random_uuid()` |
| `user_id` | `uuid` | `NOT NULL` |
| `document_id` | `uuid` | `NOT NULL` |
| `title` | `text` | `NOT NULL`, `CHECK (length(btrim(title)) > 0)` |
| `created_at` | `timestamptz` | `NOT NULL DEFAULT CURRENT_TIMESTAMP` |
| `updated_at` | `timestamptz` | `NOT NULL DEFAULT CURRENT_TIMESTAMP` (updated explicitly in `PATCH` queries) |

- **Constraints:** `UNIQUE (user_id, id)` and composite FK `FOREIGN KEY (user_id, document_id) REFERENCES public.documents (user_id, id) ON DELETE CASCADE` (guarantees deck owner matches document owner even under a privileged `BYPASSRLS` connection pool).
- **Index:** `flashcard_decks_user_created_idx ON (user_id, created_at DESC)`.
- **Security:** `ALTER TABLE public.flashcard_decks ENABLE ROW LEVEL SECURITY;`.

### `public.flashcards`
| Column | Type | Constraints / Notes |
|---|---|---|
| `id` | `uuid` | `PRIMARY KEY DEFAULT gen_random_uuid()` |
| `deck_id` | `uuid` | `NOT NULL`, `FOREIGN KEY REFERENCES public.flashcard_decks (id) ON DELETE CASCADE` |
| `card_index` | `integer` | `NOT NULL`, `CHECK (card_index >= 0)`, `UNIQUE (deck_id, card_index)` |
| `front` | `text` | `NOT NULL`, `CHECK (length(btrim(front)) > 0)` |
| `back` | `text` | `NOT NULL`, `CHECK (length(btrim(back)) > 0)` |
| `source_chunk_id` | `uuid` | Nullable, `FOREIGN KEY REFERENCES public.document_chunks (id) ON DELETE SET NULL` |
| `source_page_start` | `integer` | Nullable page snapshot (`>= 1`) preserved if reprocessing nulls `source_chunk_id` |
| `source_page_end` | `integer` | Nullable (`>= source_page_start`) |
| `created_at` | `timestamptz` | `NOT NULL DEFAULT CURRENT_TIMESTAMP` |
| `updated_at` | `timestamptz` | `NOT NULL DEFAULT CURRENT_TIMESTAMP` |

- **Index:** `flashcards_deck_order_idx ON (deck_id, card_index ASC)`.
- **Security:** `ALTER TABLE public.flashcards ENABLE ROW LEVEL SECURITY;`.

---

## 5. RAG & Context Selection Strategy

1. No new PDF extraction, cleaning, chunking, embedding, or vector store is introduced.
2. `flashcard.repository.js` queries `public.document_chunks` joined with `public.documents` using:
   - `c.user_id = $1 AND c.document_id = $2`
   - `d.status = 'ready' AND d.active_ingestion_id IS NOT NULL`
   - `c.ingestion_id = d.active_ingestion_id`
   - `ORDER BY c.chunk_index ASC`
3. Context token budget uses a **separate** environment variable: `FLASHCARD_CONTEXT_TOKEN_BUDGET=4500` (default `4500`), leaving `QUIZ_CONTEXT_TOKEN_BUDGET` untouched.
4. `selectRepresentativeChunks` selects chunks across distinct headings or up to `6` page-range bands rather than Top-K similarity search, ensuring decks span the whole document while controlling prompt cost.
5. Note: `QuizContextError` messages contain quiz wording; the flashcard service/controller maps context error codes (`MISSING_DOCUMENT_CHUNKS`, `EMPTY_DOCUMENT_CONTENT`, `INSUFFICIENT_DOCUMENT_CONTEXT`, `TOKEN_BUDGET_TOO_SMALL`) cleanly to flashcard-appropriate `422` messages without altering Quiz code.

---

## 6. Gemini Integration & Validation Plan

- **Provider call:** Reuses `geminiProvider.generateStructuredJson` with native JSON Schema (`{ title, flashcards: [{ front, back, sourceChunkId }] }`).
- **Symbolic provenance:** Prompt labels chunks `[C1]`, `[C2]`, ... and neutralizes `</document_context>` delimiters to reduce prompt-injection risk and avoid UUID transcription errors. Node maps `C1`..`Ck` back to real `document_chunks.id` UUIDs and page numbers.
- **Latency control (from `QUIZ-GEN-001`):**
  - Pass minimal `thinkingConfig` (`{ thinkingLevel: "minimal" }` on `gemini-3*`, `{ thinkingBudget: 0 }` on `gemini-2.5*`) so decks avoid multi-second hidden reasoning delays.
  - Use `timeoutMs: 60_000` and `maxRetries: 1` for transient errors.
  - Instruct Gemini to write concise, clear `back` answers (1–2 short sentences) to keep output tokens compact.
- **Telemetry:** Record `usageMetadata` (`inputTokens`, `outputTokens`, `totalTokens`) only when returned by the SDK; leave fields `null` if unavailable (never fabricated).
- **Zod validation (`flashcard.schema.js`):**
  - Request `.strict()` schema: `documentId` (UUID), `totalCards` (`10 | 15 | 20 | 30`), rejects any `difficulty` or unexpected keys.
  - Model output schema: non-empty `title` (1–120 chars, fallback to document title if needed), exact `totalCards` length, non-empty `front` and `back`, valid `sourceChunkId` in `chunkMap`, and normalized duplicate `front` stem detection within the same deck.
  - At most `1` bounded corrective validation retry on invalid JSON or validation failures; invalid output is never persisted to PostgreSQL.

---

## 7. Backend API Plan

All endpoints sit behind `authenticate` (`userId = req.user.id`). Route order places `/cards/:cardId` **before** `/:deckId` to prevent Express param shadowing.

| Method | Endpoint | Purpose | Ownership & Safety |
|---|---|---|---|
| `POST` | `/api/flashcards/generate` | Generate and persist a deck (`totalCards`: `10|15|20|30`) | `10 req/min/user` rate limit, `.strict()` Zod, doc ownership (`404`), `ready` check (`409`), atomic transaction |
| `GET` | `/api/flashcards` | List user's saved decks with live `cardCount` (`COUNT(f.id)::int`) | `WHERE d.user_id = $1`, newest first |
| `GET` | `/api/flashcards/:deckId` | Fetch deck metadata and ordered `flashcards` | `(deckId, userId)` check (`404`) |
| `PATCH` | `/api/flashcards/:deckId` | Rename deck `title` | `.strict()` Zod (`1–120` chars), updates `updated_at`, `(deckId, userId)` check (`404`) |
| `PATCH` | `/api/flashcards/cards/:cardId` | Edit card `front` and `back` | `.strict()` Zod, ownership via `INNER JOIN flashcard_decks`, updates `updated_at` (`404`) |
| `DELETE` | `/api/flashcards/cards/:cardId` | Delete one card | Ownership via `INNER JOIN flashcard_decks` (`404`) |
| `DELETE` | `/api/flashcards/:deckId` | Delete deck and cascade-delete its cards | `(deckId, userId)` check (`404`) |

---

## 8. Frontend Plan

Reuse existing StudyHelp components, routes, and `.flip-card` CSS while keeping the UI clean and free of unnecessary muted filler captions:

- **`frontend/src/lib/flashcard-api.js`:** Centralized Fetch wrappers reusing `authFetch` and relative `/api/flashcards` paths, plus safe HTTP error mapping (`401`, `404`, `409`, `422`, `429`, `5xx`).
- **`frontend/src/components/notewise/flashcards-page.jsx`:**
  - **Library view (`/flashcards` and `/courses/:courseId/flashcards`):** Saved decks grid showing title, source PDF name, live card count, creation date, `Study` link, and `Delete` button with confirmation modal.
  - **Generate screen/modal:** Select `ready` PDF, card count pills (`10`, `15`, `20`, `30` — replaces placeholder `[5, 10, 15, 20]`), no difficulty selector, request-locked loading state, error alert recovery, and navigation to `/flashcards/:deckId` on success.
  - **Study view (`/flashcards/:deckId`):** One `.flip-card` at a time (click/keyboard to flip front ↔ back), Previous/Next, **Shuffle** (client-side Fisher-Yates copy, never mutating DB `card_index`), progress bar + card counter, rename deck / edit card / delete card controls with confirm modal, empty state if the last card is deleted, and completion screen with **Study Again**.

---

## 9. Planned File Map (Phases 2–6)

**Backend (new):**
- `supabase/migrations/<timestamp>_create_flashcard_tables.sql`
- `backend/src/validation/flashcard.schema.js`
- `backend/src/repositories/flashcard.repository.js`
- `backend/src/services/flashcards/flashcardGeneration.service.js`
- `backend/src/services/flashcards/flashcard.service.js`
- `backend/src/controllers/flashcard.controller.js`
- `backend/src/routes/flashcard.routes.js`
- `backend/test/flashcard-generation.test.js`, `backend/test/flashcard-validation.test.js`, `backend/test/flashcard-api.test.js`

**Backend (minimal edit):**
- `backend/src/server.js` (mount `/api/flashcards`)

**Frontend:**
- `frontend/src/lib/flashcard-api.js` (new)
- `frontend/src/components/notewise/flashcards-page.jsx` (replace placeholder UI)
- `frontend/test/flashcard-api.test.js` (new)

---

## 10. Key Trade-Offs & Limitations

| Decision | Trade-Off / Limitation |
|---|---|
| **Two tables only (`flashcard_decks`, `flashcards`)** | Simple to query, explain, and cascade-delete, but does not track per-card recall mastery or review streaks (intentionally excluded in v1). |
| **Bounded `4500`-token representative sampling** | Keeps latency and Gemini cost predictable on 100+ page PDFs, but cannot guarantee every minor subtopic appears in a single deck. |
| **`ON DELETE SET NULL` + page snapshot on `flashcards`** | Reprocessing a PDF preserves saved flashcards and page references, though the exact historical chunk link becomes `NULL`. |
| **No cross-deck duplicate tracking** | Avoids extra hashing/vector-search infrastructure; generating multiple decks from the same PDF may repeat key definitions. |
| **Client-side shuffle only** | Instant UX with zero DB writes; reloading a deck returns to its persisted `card_index` order. |
| **Minimal `thinkingConfig` on Gemini 3 / 2.5** | Dramatically reduces generation time on structured JSON output; slightly less deep internal reasoning (well-suited to clear Q&A revision cards). |
| **Uncommitted change notice** | Repo is currently on `feature/quiz-generation` with an uncommitted edit in `backend/src/services/quiz/promptConfig.js`; settle branch/working tree before Phase 2 edits. |
