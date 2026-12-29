# Phase 8 — Persistent Chat History, Composite Ownership FKs & Frontend Wiring

**Status:** Done, live-DB verified (`4 / 4` checks), backend tested (`182 / 182`), frontend lint & build passed (`0` errors) (`2026-12-29`)

---

## 1. What this phase does (in plain English)

Before Phase 8, our RAG pipeline worked in the backend — but students couldn't click **Process PDF**, **MissT Tutor** only echoed a placeholder message, and refreshing the page wiped chat history.

Phase 8 connects everything end-to-end:

```text
React Frontend (MissT Tutor + PdfViewer)
  ├── PdfViewer       : Process PDF / Retry / Reprocess buttons + 3s status polling + #page=N jump
  ├── MissT Tutor     : Saved conversations list, new chat, delete chat, citations, honest refusals
  └── authFetch()     : Sends JWT Bearer token to:
                          ├── GET  /api/documents/:id/status
                          ├── POST /api/documents/:id/{process|retry|reprocess}
                          └── GET/POST/DELETE /api/tutor/conversations/*
                                  |
                                  v
PostgreSQL (composite-FK isolated per user)
  ├── tutor_conversations : UNIQUE (user_id, id) + FK (user_id, document_id) ON DELETE CASCADE
  └── tutor_messages      : FK (user_id, conversation_id) ON DELETE CASCADE + sources jsonb snapshot
```

The visible assistant name stays **`MissT Tutor`** everywhere, matching the existing UI (internal symbols like `MissTAIPanel` and `/misst-ai` were left unchanged to avoid needless churn).

---

## 2. Database design — why composite foreign keys?

| Table | Key constraints | Why it matters |
| --- | --- | --- |
| `public.tutor_conversations` | `UNIQUE (user_id, id)` (`tutor_conversations_user_id_id_unique`), `FOREIGN KEY (user_id, document_id) REFERENCES public.documents (user_id, id) ON DELETE CASCADE`, title length `1..120` | Guarantees a conversation can **only** belong to the PDF's real owner, and auto-cleans conversations when a PDF is deleted. |
| `public.tutor_messages` | `FOREIGN KEY (user_id, conversation_id) REFERENCES public.tutor_conversations (user_id, id) ON DELETE CASCADE`, `role IN ('user','assistant')`, non-blank `content`, `jsonb_typeof(sources) = 'array'` | Even if backend SQL ever had a bug (or runs under `rolbypassrls: true`), **PostgreSQL itself blocks** inserting User B's message inside User A's conversation. |

### Why `sources jsonb` instead of a `message_citations` join table referencing `document_chunks.id`?
- When a student clicks **Reprocess** on a PDF, Phase 6 swaps `active_ingestion_id` and **deletes the old chunk rows**.
- A foreign key pointing to `document_chunks.id` would either **block deletion** or **break/null out** old chat citations.
- Storing a small immutable `sources jsonb` snapshot (`chunkId`, `documentId`, `documentName`, `pageNumber`, `pageStart`, `pageEnd`, `sectionHeading`, `excerpt`, `similarity`) keeps past answers readable forever.
- Checking `jsonb_typeof(sources) = 'array'` prevents corrupted non-array writes.

### Why we did NOT add a standalone `FOREIGN KEY (conversation_id)` on `tutor_messages`
- A standalone `conversation_id` FK lets a buggy query insert `(user_id = B, conversation_id = A's chat)` as long as both IDs exist separately.
- The single composite FK `(user_id, conversation_id)` closes that hole at zero extra query cost.

### RLS status
- RLS is enabled (`relrowsecurity = true`) with **`0` policies** on both tables. Direct browser/anon Supabase access stays denied, while Express connects using the server-side `pg` pool (`req.user.id` verified by JWT middleware).

---

## 3. API & backend design choices

| Endpoint | Purpose | Safety details |
| --- | --- | --- |
| `GET /api/tutor/conversations?documentId=...` | List saved chats for one owned PDF | Reads `req.query?.documentId` directly (Express 5 makes `req.query` read-only!); returns `404` if User B asks for User A's PDF. |
| `POST /api/tutor/conversations` | Create a new chat thread | Strict Zod schema rejects injected fields (`userId`, fake `sources`); returns `409` if PDF is not yet `ready`. |
| `GET /api/tutor/conversations/:id/messages` | Load full message history | Filtered by both `user_id` and `conversation_id`. |
| `POST /api/tutor/conversations/:id/messages` | Ask MissT Tutor a question | Rate-limited (`20 req/min` per user), checks doc is `ready` (`409` otherwise), loads last `6` turns for context, runs `rag.answerDocumentQuestion()`, then saves **both** user & assistant messages atomically in one transaction and auto-titles a fresh `"New conversation"` (up to `72` chars). |
| `DELETE /api/tutor/conversations/:id` | Delete a chat thread | Cascades all its messages automatically; returns `404` for non-owners. |

- **Safe Gemini error mapping (`rag.controller.js`):** Missing key → `503`, rate limit (`429`) → `429`, timeout → `504`, other upstream error → `502`. API keys and stack traces never reach the browser.
- **No failed-answer orphans:** `appendMessagePair()` only runs *after* `rag.answerDocumentQuestion()` returns, so a transient Gemini error never leaves half-saved chat pairs behind.

---

## 4. Frontend wiring (React JS/JSX only, same theme)

- **[documents-api.js](../../../frontend/src/lib/documents-api.js):** Added `getDocumentStatus`, `processDocument`, `retryDocument`, `reprocessDocument` and preserved status/error/page/chunk metadata inside `toSessionDocumentEntry`.
- **[documents-context.jsx](../../../frontend/src/components/notewise/documents-context.jsx):** Added `mergeDocumentStatus()` so slimmer `/status` DTO updates never wipe `file_size` or `original_filename` from cached document objects.
- **[tutor-api.js](../../../frontend/src/lib/tutor-api.js):** Thin `authFetch` wrapper around the five `/api/tutor/conversations*` routes.
- **[pdf-viewer.jsx](../../../frontend/src/components/notewise/pdf-viewer.jsx):**
  - Overlays live status from `DocumentsContext` so processing/reprocessing pills stay fresh everywhere.
  - Shows **Process PDF** (`uploaded`), **Retry** (`failed`), or **Reprocess** (`ready`) — never overlapping.
  - Polls `/api/documents/:id/status` every `3s` **only while** `status === 'processing'` or `isReprocessing === true` (zero idle network chatter).
  - Appends `#page=N` safely before any URL hash and sets an iframe `key` including `pageJumpNonce` so clicking a second citation reliably jumps the browser PDF viewer.
  - Shows persisted `error_message` (`failed`) or `last_processing_error` (`ready` after a failed reprocess) inside `.viewer-highlight-banner`.
- **[misst-ai-panel.jsx](../../../frontend/src/components/notewise/misst-ai-panel.jsx):**
  - Keeps **`MissT Tutor`** branding and existing CSS tokens.
  - Loads saved conversations & messages whenever `documentId` is a real backend PDF UUID (falls back to local placeholder only for non-uploaded text entries).
  - Disables composer with a clear instruction until `documentStatus === 'ready'`.
  - Auto-creates a DB conversation on first send when none is active, restores the user's typed question if sending fails, supports switching/deleting saved chats, and shows `insufficientContext` refusals in `.misst-bubble.refusal` plus a subtle warning icon if `ungroundedWarning` is `true`.
  - `SourceCitations` displays `[C1] Title · p. 3-4`, expandable excerpt from PostgreSQL, and **View →**.
- **[documents-pages.jsx](../../../frontend/src/components/notewise/documents-pages.jsx) & [course-pages.jsx](../../../frontend/src/components/notewise/course-pages.jsx):** Wired live status overlay, `documentId`, `documentStatus`, `isReprocessing`, and `onViewSource` → switch to `Original Document` tab + jump `PdfViewer` to `src.pageStart || src.pageNumber`.

---

## 5. Files created & modified

- **Added:** [20261229184000_create_tutor_tables.sql](../../../supabase/migrations/20261229184000_create_tutor_tables.sql)
- **Added:** [tutor.repository.js](../../../backend/src/repositories/tutor.repository.js), [tutor.schema.js](../../../backend/src/validation/tutor.schema.js), [rag.controller.js](../../../backend/src/controllers/rag.controller.js), [tutor.routes.js](../../../backend/src/routes/tutor.routes.js), [tutor-api.test.js](../../../backend/test/tutor-api.test.js)
- **Updated:** [server.js](../../../backend/src/server.js) (mounted `/api/tutor`)
- **Added:** [tutor-api.js](../../../frontend/src/lib/tutor-api.js)
- **Updated:** [documents-api.js](../../../frontend/src/lib/documents-api.js), [documents-context.jsx](../../../frontend/src/components/notewise/documents-context.jsx), [pdf-viewer.jsx](../../../frontend/src/components/notewise/pdf-viewer.jsx), [misst-ai-panel.jsx](../../../frontend/src/components/notewise/misst-ai-panel.jsx), [documents-pages.jsx](../../../frontend/src/components/notewise/documents-pages.jsx), [course-pages.jsx](../../../frontend/src/components/notewise/course-pages.jsx)

---

## 6. Actual verification (`2026-12-29`)

### Live Supabase PostgreSQL migration & rolled-back checks
- Migration `20261229184000_create_tutor_tables.sql` committed (`TUTOR_MIGRATION_COMMITTED`).
- Rolled-back constraint & cascade checks (`4 / 4` passed, `0` fake rows left):
  - `crossUserConvBlocked: true` — composite FK blocked User B conversation on User A's PDF.
  - `crossUserMessageBlocked: true` — composite FK blocked User B message inside User A's conversation.
  - `nonArraySourcesBlocked: true` — `CHECK (jsonb_typeof(sources) = 'array')` blocked invalid JSONB shape.
  - `cascadeDeleteDocToChat: true` — deleting a document removed both conversations and messages.
- RLS check: `tutor_conversations` (`relrowsecurity: true, policies: 0`), `tutor_messages` (`relrowsecurity: true, policies: 0`).
- Live row counts after test rollback: `conversations: 0, messages: 0`.

### Backend unit/API tests (`Push-Location backend; npm test; Pop-Location`)
- **`182 / 182` passed, `0` failed (`5.27s`)** — including `tutor-api.test.js` (`401` unauth, `400` invalid query UUID under Express 5, `400` strict Zod injected `userId`, `409` unprocessed PDF, `201` create, `404` cross-user list/read/message/delete, `200` send + auto-title + citation page, reload persistence, `504` timeout mapping, `200` delete).

### Frontend lint & build (`Push-Location frontend; npm run lint; npm run build; Pop-Location`)
- **`eslint .`**: exited **`0`** (`0` errors, `0` warnings; caught and fixed `Date.now()` `react-hooks/purity` error in `misst-ai-panel.jsx` by reusing `tempUserMsg`).
- **`vite build`**: exited **`0`** (`2726 modules`, built in `5.09s`, `dist/assets/index-BnoF_W-f.js 626.10 kB | gzip: 196.21 kB`).

*(Note: A full live browser click-through + multi-PDF evaluation dataset + exact-vs-HNSW benchmark belong to **Phase 9**.)*

---

## 7. Trade-offs & honest limitations

- **Browser `#page=N` support:** Works reliably in Chrome/Edge's built-in PDF viewer via iframe key remount, though some mobile browsers ignore `#page=` fragments inside embedded PDF iframes.
- **Per-document chat scope:** Each MissT Tutor conversation targets one uploaded PDF (`document_id`). Multi-PDF study-session chat is left for a later additive extension.
- **In-memory rate limiter (`20 req/min`):** Protects single-instance Gemini quota nicely today; resets on restart.
- **Small excerpt snapshot duplication:** `sources jsonb` stores up to `240` chars per citation so chat history survives reprocessing — tiny bounded storage trade-off.
- **Pre-existing non-RAG frontend warning:** Vite still notes the `> 500 kB` single JS chunk (code-splitting is outside RAG scope), and ESLint prints a repo-wide note that React version isn't declared in `eslint-plugin-react` settings.

---

## 8. Quick interview recap (60–90 seconds)

> *"In Phase 8, I persisted MissT Tutor chat history and wired the full React workflow without redesigning the UI. On PostgreSQL, I used composite ownership foreign keys—`UNIQUE (user_id, id)` on `tutor_conversations` and `FOREIGN KEY (user_id, conversation_id)` on `tutor_messages`—so even a buggy query running under `BYPASSRLS` cannot insert User B's message into User A's chat. Instead of linking citations to `document_chunks.id` (which breaks when reprocessing deletes old chunks), each assistant message saves an immutable `sources jsonb` snapshot validated as an array. The `/api/tutor/*` endpoints enforce JWT auth, strict Zod schemas, `20 req/min` rate limiting, `409` guards until a PDF is `ready`, atomic user+assistant message writes, and safe Gemini error mapping. On the frontend, `PdfViewer` exposes state-specific Process/Retry/Reprocess buttons, polls `/status` every 3 seconds only while active, and jumps directly to `#page=N` when a student clicks `View →` on any verified citation. All 182 backend tests, 4/4 live DB constraint checks, ESLint, and Vite build pass."*
