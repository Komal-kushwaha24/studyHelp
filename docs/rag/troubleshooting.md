# StudyHelp RAG — Audit Findings & Troubleshooting Log

Only real, verified findings are recorded here — strictly separated into **Existing Backend Maintenance (Non-RAG)** vs **RAG-Specific Audit Notes**.

---

## A. Existing Backend Maintenance Issues (Non-RAG — Track Separately)

### MAINT-001: `pg@8.23.1` strips custom `ssl.ca` when `DATABASE_URL` includes `?sslmode=require`
- **Status:** Open (separate maintenance fix — NOT modified during docs pass)
- **Location:** `backend/src/config/database.js` (`createPostgresPool`)
- **Verified Evidence (`2026-12-28`):** `new ConnectionParameters({ connectionString: '.../?sslmode=require', ssl: { ca: 'CA', rejectUnauthorized: true } }).ssl` returned `{}` (without `sslmode`, returned `{ ca: 'CA', rejectUnauthorized: true }`).

### MAINT-002: Global `23505` handler returns `"Email is already registered."` for every unique violation
- **Status:** Open (recommend fixing in a separate PR before Phase 5 live tests)
- **Location:** `backend/src/middleware/errorHandler.js` (L19–24)
- **Impact:** Any future unique constraint (e.g., `(document_id, ingestion_id, chunk_index)`) raising `23505` would mislead callers with `"Email is already registered."`.

### MAINT-003: `withTransaction()` masks `storageError.statusCode` in `deleteDocument`
- **Status:** Open (known tech debt)
- **Location:** `backend/src/config/database.js` (L143–149), `backend/src/controllers/document.controller.js` (`deleteDocument`)
- **Impact:** Holds a DB transaction open during external Storage HTTP delete and wraps thrown Storage errors as `"Database transaction failed."`.

### MAINT-004: Documentation drift in `docs/study-sessions/01-study-sessions-api.md` & `docs/setup.md`
- **Status:** Open (untouched during RAG docs revision)
- **Observed Drift:** `01-study-sessions-api.md` mentions `varchar(120)`, `position`, `attached_at`, and RLS policies, whereas `20261221115000_create_study_sessions_tables.sql` defines `text CHECK (... <= 120)`, `added_at` (no `position`), and `ENABLE ROW LEVEL SECURITY` with `0` policies. `docs/setup.md` still states `@supabase/supabase-js` is unused.

### MAINT-005: `study_session_documents` ownership checked in controller tx only (no composite FK)
- **Status:** Open (optional future hardening)
- **Location:** `supabase/migrations/20261221115000_create_study_sessions_tables.sql`

---

## B. RAG-Specific Findings & Prerequisites

### RAG-AUDIT-001: `batchEmbedContents` does not exist in `@google/genai@1.52.0`
- **Status:** Documented (avoided before implementation)
- **Location:** `backend/node_modules/@google/genai/dist/genai.d.ts` (L8116)
- **Verified Evidence (`2026-12-28`):** `hasBatchEmbedContents: false`. Use `ai.models.embedContent({ model, contents: [...], config })`.

### RAG-AUDIT-002: Live PostgreSQL check unreachable on `2026-12-28`
- **Status:** **Resolved (`2026-12-29`)** — live connection succeeded (`role: postgres`, `rolbypassrls: true`, `vector 0.8.2` installed, all 7 existing tables live incl. `study_sessions` & `study_session_documents`); Phase 5 migration applied & verified (`7/7` rolled-back checks).

### RAG-AUDIT-003: `GEMINI_API_KEY` empty in `backend/.env`
- **Status:** **Resolved (`2026-12-29`)** — key configured in local `backend/.env`; live smoke test passed (`gemini-embedding-001`, `1536` dims).

### RAG-AUDIT-005: `gemini-2.5-flash` & `gemini-2.5-flash-lite` returned `404` for new users
- **Status:** **Resolved (`2026-12-29`)**
- **Error Message:** `{"error":{"code":404,"message":"This model models/gemini-2.5-flash is no longer available to new users..."}}`
- **Fix:** Switched `DEFAULT_LLM_MODEL` to `gemini-flash-latest` in Phase 4, then updated to `gemini-3-flash-preview` in Phase 7 after `gemini-flash-latest` returned transient HTTP `503` (see `RAG-AUDIT-006`). `countTokens()` defaults to `gemini-embedding-001`.

### RAG-AUDIT-006: `gemini-flash-latest` returned transient HTTP `503` during Phase 7 smoke test
- **Status:** **Mitigated (`2026-12-29`)**
- **Observation:** `gemini-flash-latest` hit `statusCode: 503` (retried cleanly by `withRetry`, safe `GeminiApiError` thrown); `gemini-flash-lite-latest` replied in `12.89s`; `gemini-3-flash-preview` replied in `2.73s`.
- **Fix:** Set `DEFAULT_LLM_MODEL = "gemini-3-flash-preview"` in `backend/src/config/rag.js` and `.env.example` (remains overridable via `GEMINI_LLM_MODEL`).

### RAG-AUDIT-004: Assistant visible label (`MissT Tutor` vs `MissT AI`) & `workspace-api.js` stale path
- **Status:** **Resolved (`2026-12-29`, Phase 8)** — visible assistant label locked to **`MissT Tutor`** across `misst-ai-panel.jsx` and `course-pages.jsx`; internal identifiers (`MissTAIPanel`, `/misst-ai`) left intact to avoid needless churn. *(`workspace-api.js` remains separate non-RAG tech debt.)*

---

## C. Live Browser Bugs Fixed During Phase 8 Review (`2026-12-29`)

These 3 real bugs surfaced during live testing on `http://localhost:5173/documents/:id` and were fixed before closing Phase 8 (full walkthrough + trade-offs in [phases/phase-08-chat-and-citations.md](phases/phase-08-chat-and-citations.md#9-live-browser-fixes-2026-12-29)).

### RAG-FIX-001: PDF iframe showed `InvalidJWT: "exp" claim timestamp check failed` on page jump
- **Symptom:** Clicking `View →` on a citation (`Jumped to cited page p. 4.`) displayed raw JSON `{"statusCode":"400","error":"InvalidJWT","message":"\"exp\" claim timestamp check failed","code":"InvalidJWT"}` inside the PDF viewer.
- **Root cause:** `SIGNED_URL_EXPIRES_SECONDS` in `backend/src/controllers/document.controller.js` was only **`60` seconds**, and `PdfViewer`'s `useEffect` only fetched on `[backendDocId, getSignedFileUrl]` — never re-checking expiry when `pageJumpNonce` remounted the iframe.
- **Fix:** Raised `SIGNED_URL_EXPIRES_SECONDS` from `60` → **`900` (15 min)** to match the access JWT TTL, and added `expiresAt` tracking (`signedCacheRef`) in `frontend/src/components/notewise/pdf-viewer.jsx` so citation jumps and **Open PDF in new tab** automatically fetch a fresh signed URL whenever the cached link is expired or within `60s` of expiring.
- **Why not make the Supabase bucket public?** Public URLs leak private student PDFs forever. Short-lived signed URLs + automatic refresh keep private Storage protected without breaking reading.
- **Action needed:** Restart the backend server so `SIGNED_URL_EXPIRES_SECONDS = 900` takes effect.

### RAG-FIX-002: Toolbar & Documents cards showed **`0 KB`** for real PDFs
- **Symptom:** Uploaded PDFs displayed `0 KB` right beside the file controls even though PostgreSQL enforces `file_size > 0`.
- **Root cause:** `public.documents.file_size` is PostgreSQL **`BIGINT` (`int8`)**, and `node-pg` returns `BIGINT` columns as JavaScript **strings** (e.g. `"248192"`) to prevent precision loss above `2^53 - 1`. `formatDocumentSize(bytes)` in `frontend/src/lib/documents-api.js` checked `typeof bytes !== 'number'` and returned `'0 KB'`.
- **Fix:** Coerced string inputs via `Number(bytes)` with `Number.isFinite(numeric) && numeric > 0` in `formatDocumentSize()`, normalized `sizeBytes` in `toSessionDocumentEntry()`, and removed the `typeof doc.file_size === 'number'` guard inside `pdf-viewer.jsx`.

### RAG-FIX-003: Console showed `401 (Unauthorized)` on `/file` and `/tutor/conversations` after idle tabs
- **Symptom:** Opening a document after the 15-minute access JWT expired printed `401 (Unauthorized)` for parallel mount calls before the app refreshed and recovered.
- **Root cause:** `fetchWithAuth()` in `frontend/src/lib/auth-api.js` only triggered single-flight `refreshSession()` *reactively* after the server returned HTTP `401`.
- **Fix:** Added a lightweight client-side `isJwtExpiringSoon(token, 10)` decode hint (`exp * 1000 <= Date.now() + 10_000`) so `fetchWithAuth()` proactively refreshes via the existing single-flight lock before sending a doomed expired Bearer token. Server-side JWT verification remains the sole security authority.

### Non-bugs noted from the same screenshot
- `Failed to update QuickPro worker preference: PageWorldBridgeErr` — third-party Chrome extension script, not StudyHelp.
- `MissT Tutor` panel off-screen — DevTools narrowed the viewport below `1080px`, triggering `@media (max-width: 1080px)` to stack `.course-split` below the PDF card.

---

## D. Phase 9 Evaluation Findings (`2026-12-29`)

### RAG-FIX-004: Grouped citations (`[C1, C2]`, `[C3, C5]`) silently dropped by single-token regex
- **Symptom:** On evaluation question `Q12` (`TCP vs UDP`), Gemini printed `[C1, C2]` and `[C3, C5]`, yet `sources` returned **only `C2:p9-10`** — even while automated `validProvenance` reported `1.0`!
- **Root cause:** `citation.service.js` used `/\[C(\d+)\]/gi`, which matches single `[C2]` brackets only, ignoring comma-grouped lists.
- **Fix:** Switched to `/\[((?:C\d+\s*,\s*)*C\d+)\]/gi`, iterating every `C(\d+)` inside each bracket and preserving valid siblings when stripping invalid IDs (`[C1, C99]` → `[C1]`). Added regression test in `backend/test/rag-generation.test.js` (`183 / 183` backend tests passing).

### RAG-AUDIT-007: First GCP project hit Gemini free-tier `429` daily quota during Phase 9 eval
- **Status:** **Resolved (`2026-12-29`)** — configured a fresh `GEMINI_API_KEY` from a separate Google Cloud project (never logged or committed); verified `models/gemini-3-flash-preview` metadata (`available: true`) and completed **`INJ-2`** (`13,125 ms`) and **`INJ-3`** (`7,040 ms`) with zero errors.
- **Prevention:** Space live evaluation runs with `--delay-ms 15000` (built into `backend/scripts/evaluate-rag.mjs`).

---

## E. UI, Citation & RAG Accuracy Fixes (`2026-12-30`, Branch `fix/rag-ui-accuracy`)

Full walkthrough (why, alternatives rejected, trade-offs, and verification): [fixes/ui-and-rag-accuracy.md](fixes/ui-and-rag-accuracy.md).

- **`FIX-01` Raw Markdown in chat:** Added pure React `MarkdownMessage` (`zero` `dangerouslySetInnerHTML`, clickable `[C1]` pills, tables, code, lists, `---` horizontal rules).
- **`FIX-02` Clipped page numbers & unsorted sources:** Separated truncated filename from fixed `flex-shrink: 0` page badge and sorted `C1, C2, ...` numerically.
- **`FIX-03` Delayed first-message bubble:** Pushed optimistic `pendingDraft` user bubble before awaiting `createTutorConversation()`.
- **`FIX-04` Manual post-upload click:** Auto-triggered `POST /api/documents/:id/process` non-blockingly right after upload (keeps manual `Process` fallback on error).
- **`FIX-05` Scroll jumping to bottom:** Scrolled to `block: 'start'` of the newest assistant reply instead of `endRef`.
- **`FIX-06` Irrelevant opening-line excerpts:** Upgraded `buildSafeExcerpt()` to pick the sentence window with highest query-term overlap.
- **`FIX-07` Off-by-one page jumps from 2-page chunks:** Flushed at page boundaries once a page reaches `35%` of `targetTokens` and derived `pageStart`/`pageEnd` strictly from non-overlap segments *(click **Reprocess** once on older PDFs to refresh stored chunks)*.
- **`FIX-08` Cluttered double toolbar:** Compacted `PdfViewer` toolbar to a single desktop row (responsive wrap `< 680px`).
- **`FIX-09` Spinner flashes on tab switches:** Added per-user in-memory caches for conversations, messages, and signed URLs; skipped chat fetch on brand-new `uploaded` PDFs.
- **`FIX-10` Label drift & `/misst-ai` switcher:** Aligned all visible UI copy to **`MissT Tutor`** and exposed all uploaded PDFs in `/misst-ai`.

### RAG-FIX-005: Mid-sentence truncation caused by thinking tokens exhausting `maxOutputTokens: 1024`
- **Symptom:** Multi-part questions on `Computer_Network_Exclusive_Notes_` stopped mid-sentence (e.g., Data Link layer cut at `[C`, OSI model cut after Physical Layer at `[C2`, all 7 OSI layers cut at `**Examples:**`), even though all `4 / 4` relevant chunks were retrieved and passed into the prompt.
- **Root cause:** `gemini-3-flash-preview` (thinking model, `outputTokenLimit: 65,536`) shares `maxOutputTokens` between hidden `thoughtsTokenCount` and visible `candidatesTokenCount`. At the old `1024` cap with default thinking, thinking consumed `64%–92%` of the output budget (`659`, `939`, and `786` tokens), hitting `finishReason: "MAX_TOKENS"` while `gemini.provider.js` ignored `finishReason` and returned truncated text as success.
- **Fix (branch `fix/rag-ui-accuracy`, zero retrieval/Top-K changes):**
  - Centralized `DEFAULT_LLM_MAX_OUTPUT_TOKENS = 4096` and `DEFAULT_LLM_THINKING_LEVEL = "LOW"` in [rag.js](../../backend/src/config/rag.js) (`RAG_LLM_MAX_OUTPUT_TOKENS`, `RAG_LLM_THINKING_LEVEL`).
  - Updated [gemini.provider.js](../../backend/src/providers/gemini.provider.js) to pass `thinkingConfig: { thinkingLevel }`, normalize `usageMetadata`, return `finishReason` + `truncated: finishReason === "MAX_TOKENS"`, and reject `SAFETY` / `RECITATION` / `BLOCKLIST` / `PROHIBITED_CONTENT` / `SPII` with `GEMINI_BLOCKED_RESPONSE` (`502`, non-retryable).
  - Updated [citation.service.js](../../backend/src/services/rag/citation.service.js) to trim trailing dangling stubs (`[`, `[C`, `[C2`) **only** when `truncated === true`, leaving valid closed citations untouched.
  - Propagated `finishReason`, `truncated`, and `usageMetadata` through [rag.service.js](../../backend/src/services/rag/rag.service.js) and [rag.controller.js](../../backend/src/controllers/rag.controller.js) (safe `console.warn` on truncation), and added an honest amber warning banner in [misst-ai-panel.jsx](../../frontend/src/components/notewise/misst-ai-panel.jsx) when `msg.truncated === true`.
- **Live Before vs. After (`Computer_Network_Exclusive_Notes_`, `topK: 4`):**

| Question | Before (`1024`, default thinking) | After (`4096`, `LOW` thinking) |
| --- | --- | --- |
| DLL functions | `MAX_TOKENS`, `thoughts=659`, `candidates=361`, `len=1564`, cut at `[C` | `STOP`, `thoughts=null`, `candidates=407`, `len=1784`, `11,098 ms`, **`5/5` functions**, `dropped=[]` |
| OSI model | `MAX_TOKENS`, `thoughts=939`, `candidates=81`, `len=406`, cut at `[C2` | `STOP`, `thoughts=null`, `candidates=805`, `len=3196`, `28,077 ms`, **`7/7` layers**, `dropped=[]` |
| 7 OSI layers + examples | `MAX_TOKENS`, `thoughts=786`, `candidates=234`, `len=1004`, cut at `**Examples:**` | `STOP`, `thoughts=null`, `candidates=710`, `len=3002`, `12,060 ms`, **`7/7` layers**, `dropped=[]` |

- **Watch-items:** Q2 OSI took `28,077 ms` (close to `DEFAULT_LLM_TIMEOUT_MS = 30,000 ms`). `truncated` / `finishReason` are returned live on `POST .../messages` and are not persisted in `tutor_messages` (avoids an unnecessary schema migration). Existing uploaded PDFs still need one manual **Reprocess** click to get `FIX-07` single-page chunks.
