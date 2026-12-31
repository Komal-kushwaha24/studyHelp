# Production Hardening & Reliability Engineering

This document explains every reliability, security, AI-provider, error-handling, and dependency-audit improvement made across commits `42380aa` → `2ae95ea` → `610341e` → `8a6297a` → `d4a3079` → `78477cb` and the **`fix/production-hardening`** branch. It is written both as an engineering reference and as interview preparation material.

---

## 1. Timeline of hardening changes

| Commit / Branch | Summary | Key Files |
| --- | --- | --- |
| `42380aa` | PostgreSQL pool resilience (`max: 10`, idle/connect timeouts, TCP `keepAlive`) + refresh-safe idempotent Study Session creation (`client_request_id` + draft recovery) | `backend/src/config/database.js`, `studySession.controller.js`, `welcome-session-hub.jsx`, `study-sessions-api.js`, `20261231150000_add_study_session_client_request_id.sql` |
| `2ae95ea` | Graceful shutdown (`SIGTERM`/`SIGINT` + `closeIdleConnections()` 100 ms sweep), `GET /api/health`, concurrent `23505` idempotency recovery, `/login` & `/register` rate limiters | `backend/src/utils/gracefulShutdown.js`, `server.js`, `auth.routes.js`, `studySession.controller.js` |
| `610341e` | Configurable `TRUST_PROXY_HOPS` (`1` default), IPv4 Vite proxy (`127.0.0.1:3000`), per-user `deleteAccountLimiter` & `uploadRateLimiter` | `backend/src/server.js`, `frontend/vite.config.js`, `auth.routes.js`, `document.routes.js` |
| `8a6297a` | Persistent display name via `PATCH /api/auth/me` (`.strict()` Zod) + indigo `.dark` theme tokens | `updateProfile.schema.js`, `auth.controller.js`, `auth-context.jsx`, `settings-page.jsx`, `globals.css` |
| `b2097df` / `d4a3079` | Removed standalone `Progress` (`/analytics`) page, deleted 4 dead files, added route-level `React.lazy()` code splitting (`702.43 kB → 335.76 kB`) | `App.jsx`, `shared.jsx`, `landing.jsx`, `premium-landing.jsx`, `summary-tab.jsx`, `defaults.js` |
| `78477cb` | Removed outdated `"stored in this browser only"` notice in `settings-page.jsx` after `PATCH /api/auth/me` merged | `frontend/src/components/notewise/settings-page.jsx` |
| `fix/production-hardening` | Unified Gemini provider contract + per-attempt `AbortSignal`, shared `ai/helpers.js`, `<document_context/>` escaping fix across all 4 generators, `inFlightGuard` concurrency lock, `23505`/`503` + `EAI_AGAIN` error mapping, `SET LOCAL statement_timeout` health check, prose-safe `pg.` footer cleaner, `PATCH /api/auth/me` rate limiter, `globals.css` cycle/dark-override cleanup, `.env.example` sync, lockfile CVE patches | See sections 2–6 below |

---

## 2. Unified Gemini provider & concurrency design

```mermaid
flowchart TD
    Q["Quiz / Flashcards / Notes / MissT Tutor"] --> G["createInFlightGuard()\n(userId:documentId:feature)"]
    G -->|"already active"| C409["HTTP 409\nGeneration already in progress"]
    G -->|"acquired"| P["buildPrompt()\n+ neutralizeBoundaryTags()"]
    P --> E["executeContentGeneration()\n(gemini.provider.js)"]
    E -->|"inside withRetry()"| SIG["Fresh AbortSignal.timeout(timeoutMs)\nUppercase thinkingLevel"]
    SIG --> API["client.models.generateContent()"]
    API --> CHK{"finishReason check"}
    CHK -->|"SAFETY / RECITATION / BLOCKLIST\nPROHIBITED_CONTENT / SPII"| ERR502["GeminiApiError 502\nGEMINI_BLOCKED_RESPONSE (no retry)"]
    CHK -->|"empty text"| EMP502["GeminiApiError 502\nGEMINI_EMPTY_RESPONSE (no retry)"]
    CHK -->|"STOP / MAX_TOKENS"| OUT["Canonical contract:\n{ text, model, finishReason,\ntruncated, usageMetadata }"]
    OUT -->|"MAX_TOKENS in Quiz/Flashcards"| RTRY["Retry once with 2x maxOutputTokens\n(ceiling: 16384)\nElse *_OUTPUT_TRUNCATED"]
    OUT -->|"finally"| REL["guard.release(key)"]
```

### Canonical response contract
Both `generateGroundedAnswer()` and `generateStructuredJson()` delegate to `executeContentGeneration()` in [gemini.provider.js](../../backend/src/providers/gemini.provider.js):
- `text`: trimmed non-empty string
- `model`: model ID used
- `finishReason`: raw SDK finish reason (`"STOP"`, `"MAX_TOKENS"`, etc.) or `null`
- `truncated`: boolean (`finishReason === "MAX_TOKENS"`)
- `usageMetadata`: `{ promptTokenCount, candidatesTokenCount, thoughtsTokenCount, totalTokenCount }` (or `null` when omitted by SDK — never fabricated). `generateStructuredJson()` additionally preserves backward-compatible `inputTokens` / `outputTokens` / `totalTokens` aliases.

### Why `AbortSignal.timeout()` had to move inside `withRetry()`
Previously, `generateGroundedAnswer()` built `requestConfig` once **outside** `withRetry()`. If attempt 1 timed out, attempt 2 passed an already-aborted `AbortSignal` and failed instantly. Moving `abortSignal: AbortSignal.timeout(timeoutMs)` **inside** the retry callback guarantees every attempt receives a fresh timeout budget.

### Concurrency guard limitation & scaling path
`createInFlightGuard()` ([helpers.js](../../backend/src/services/ai/helpers.js)) uses an in-memory `Set` keyed by `${userId}:${documentId}:quiz` or `${userId}:${documentId}:flashcards`.
- **What it protects:** Double-clicks and simultaneous tabs hitting the **same Node.js process** cannot both invoke Gemini, and `finally` releases the lock on success, error, and timeout.
- **Limitation:** It protects **only one Node.js process**. Under multi-replica horizontal scaling, two replicas do not share memory; migrate the lock to a PostgreSQL lease column (matching `document_notes` / `documents` ingestion leases) or a shared store when adding replicas.

---

## 3. Database resilience, error mapping & health checks

### A. Real PostgreSQL timeout in `checkDatabaseHealth()`
A bare `Promise.race([pool.query("SELECT 1"), timer])` rejects the HTTP response after 5 s, **but leaves the underlying PostgreSQL query occupying a connection** inside the `max: 10` pool.

[database.js](../../backend/src/config/database.js) now uses a dedicated client transaction when `pool.connect` exists:
1. Check out one client with bounded connect timeout.
2. Execute `BEGIN` → `SET LOCAL statement_timeout = <safeTimeoutMs>` → `SELECT 1 AS connected` → `COMMIT` so PostgreSQL cancels the query server-side.
3. If a client-side safety timer still fires (e.g., dead TCP socket), call **`client.release(true)`** to destroy the socket immediately rather than returning a poisoned connection to the pool.
4. Keep query-only fallback for lightweight unit-test mock pools.

### B. Safe PostgreSQL `23505` & transient `503` mapping
Previously, [errorHandler.js](../../backend/src/middleware/errorHandler.js) mapped **every** `23505` unique violation to `"Email is already registered."` and returned generic `500`s for transient Supabase DNS/socket drops.
- `attachSafePgMetadata()` in `database.js` copies only `error.code` and a strictly validated `error.constraint` identifier (`/^[a-zA-Z0-9_]+$/`) — never raw SQL, values, or messages.
- `errorHandler.js` returns:
  - `409 EMAIL_EXISTS` (`"Email is already registered."`) **only** when `error.constraint === "users_email_unique_idx"` (explicitly set on both pre-check in [auth.controller.js](../../backend/src/controllers/auth.controller.js) and DB unique inserts).
  - `409 CONFLICT` (`"A record with this value already exists."`) for any other `23505`.
  - `503 SERVICE_UNAVAILABLE` (`"Database is temporarily unavailable. Please try again shortly."`) for `ENOTFOUND`, `EAI_AGAIN`, `ECONNRESET`, `ETIMEDOUT`, `ECONNREFUSED`, `57P01`–`57P03`, `08001`, `08003`, and `08006`.

### C. Proxy hops (`TRUST_PROXY_HOPS`) & rate limiters
Set `TRUST_PROXY_HOPS` explicitly per deployment topology so rate limiters read the real client IP instead of a proxy IP (or allowing header spoofing):

| Environment | `TRUST_PROXY_HOPS` | Reason |
| --- | --- | --- |
| Local / direct exposure (no proxy) | `0` | Prevents clients from spoofing `X-Forwarded-For` |
| Render / single reverse proxy | `1` *(default)* | Trusts exactly one proxy hop |
| Cloudflare → Render (2 proxies) | `2` | Skips both CDN and platform proxies to reach real client IP |

---

## 4. Prompt security & prose-safe text cleaning

### Shared `neutralizeBoundaryTags()`
All four AI pipelines (`promptBuilder.service.js`, `notes.service.js`, `promptConfig.js`, `flashcardGeneration.service.js`) now reuse `neutralizeBoundaryTags()` from [helpers.js](../../backend/src/services/ai/helpers.js):
```js
const pattern = new RegExp(`<(\\/)?\\s*${safeTag}(?=[\\s/>])[^>]*>`, "gi");
```
Closes previously missed edge cases:
- Opening `<document_context>` and closing `</document_context>`
- Uppercase/mixed-case (`<DOCUMENT_CONTEXT>`, `</DoCuMeNt_CoNtExT>`)
- Attribute-bearing & multiline tags (`<document_context\nrole="fake">`)
- Trailing whitespace (`</document_context >`)
- **Self-closing tags** (`<document_context/>`, `<document_context/ >`) — caught during code review!

> **Important security boundary:** Delimiter escaping and `systemInstruction` separation reduce accidental boundary breaks, but do **not** guarantee complete prompt-injection immunity. True blast-radius containment comes from zero LLM tool access, strict Zod output validation, and server-verified chunk/page metadata.

### Prose-safe footer cleaning (`textCleaning.service.js`)
Added `\bpg\.?\s*\d+(\s*(of|\/)\s*\d+)?\b` → `pg #` inside `toChromeFingerprint()` so footers like `"pg. 23 | HIMANSHU KUMAR(LINKEDIN)"` and `"Notes - pg. 23 of 40"` are removed on 4+ page PDFs.

To prevent deleting real academic cross-references (caught during review), `looksLikeProseWithPageRef()` skips normalization when a line has no chrome separator (`|`, `–`, `—`) and either starts as a sentence (`See`, `Refer`, `Compare`, `Note`, `For`, `As shown`, `Shown on`, `Found on`, `cf.`) or exceeds 35 chars ending with a period — so `"See pg. 1 of 40 for the full proof of correctness."` is preserved.

---

## 5. Remaining P0: `source_ingestion_id` blueprint

Currently, only `document_notes` persists `source_ingestion_id`. Both `quizzes` and `flashcard_decks` silently lose `source_chunk_id` (`ON DELETE SET NULL`) when a PDF is reprocessed, with no stale warning.

**Planned additive migration (do not deploy code referencing these columns until applied in Supabase):**
```sql
ALTER TABLE public.quizzes
    ADD COLUMN IF NOT EXISTS source_ingestion_id uuid;

ALTER TABLE public.flashcard_decks
    ADD COLUMN IF NOT EXISTS source_ingestion_id uuid;

CREATE INDEX IF NOT EXISTS quizzes_user_doc_ingestion_idx
    ON public.quizzes (user_id, document_id, source_ingestion_id);

CREATE INDEX IF NOT EXISTS flashcard_decks_user_doc_ingestion_idx
    ON public.flashcard_decks (user_id, document_id, source_ingestion_id);
```
- **Write path:** Persist `doc.active_ingestion_id` in `createQuizWithQuestions()` and `createDeckWithCards()` (legacy rows stay `NULL` — `isLegacyUnknownSource: true`).
- **Read path:** Compare `source_ingestion_id` against `documents.active_ingestion_id` (`isStale = Boolean(source_ingestion_id && active_ingestion_id && source_ingestion_id !== active_ingestion_id)`).
- **UI:** Show a non-destructive stale banner/badge prompting regeneration while keeping past quiz attempts and flashcards intact.

---

## 6. Dependency audit & lockfile sync

| Side | Package | Before (Lockfile) | After (`npm audit fix --package-lock-only`) | Result |
| --- | --- | --- | --- | --- |
| Backend | `ws` *(via `@google/genai@1.52.0`)* | `8.23.2` (HIGH: GHSA-8862-65x6-997w, GHSA-25qv-j4h4-x525) | **`8.23.4`** | **`0 vulnerabilities`** |
| Frontend | `minimatch` *(via `shadcn` → `@ts-morph/common`)* | `11.0.13` (MODERATE: 3 advisories) | **`11.0.31`** | **`0 vulnerabilities`** |
| Frontend | `@isaacs/nonrecursive-glob-match` | `1.1.0` (MODERATE: GHSA-69rp-mmxg-f33g) | **`1.1.14`** | **`0 vulnerabilities`** |

---

## 7. Interview Q&A & 60-second pitch

### Q1. Why wasn't `Promise.race()` alone enough for `/api/health` timeouts?
Because JavaScript rejects only the wrapper promise — the `pg` query keeps running on PostgreSQL and ties up a pool slot (10 max). Using `SET LOCAL statement_timeout` cancels it server-side, and `client.release(true)` destroys a hung TCP socket so it is never reused.

### Q2. Why did `generateGroundedAnswer()` fail instantly on retries after a timeout?
It created `AbortSignal.timeout(timeoutMs)` once before calling `withRetry()`. When attempt 1 expired, attempt 2 passed the already-aborted signal. Moving `AbortSignal.timeout()` inside the retry callback gives each attempt its own fresh deadline.

### Q3. Why distinguish `users_email_unique_idx` inside `errorHandler.js`?
PostgreSQL returns error code `23505` for *every* unique constraint across the schema (e.g., `study_sessions` idempotency, future tables). Returning `"Email is already registered."` globally misleads users and clients on unrelated conflicts. Validating `constraint` safely lets us return `EMAIL_EXISTS` only for emails and `CONFLICT` for everything else.

### Q4. Why use an in-memory `createInFlightGuard()` instead of Redis right now?
StudyHelp runs as a single Node.js instance today. An in-memory `Set` removes double-click duplicate Gemini calls with zero extra infrastructure cost or operational complexity. We explicitly document the single-process boundary and design it so a PostgreSQL lease column or Redis lock can swap in when running multiple replicas.

### Q5. What makes a prompt delimiter sanitizer actually safe against PDF prompt injection?
Nothing makes XML tags *100%* immune to prompt injection — they are defense-in-depth alongside separated `systemInstruction`, zero LLM tool access, strict Zod validation, and backend-computed page citations. Still, escaping opening, closing, uppercase, attribute-bearing, and self-closing (`<document_context/>`) tags prevents trivial delimiter breakouts.

### Q6. Why do you check `finishReason === "MAX_TOKENS"` even when JSON mode is enabled?
JSON mode guarantees token syntax *only up to the cutoff*. If thinking tokens or long outputs hit `maxOutputTokens`, Gemini returns truncated invalid JSON. Checking `finishReason` first lets us retry once with a doubled output budget (capped at `16384`) and surface an explicit `*_OUTPUT_TRUNCATED` error instead of blaming "malformed JSON."

### Q7. How did you shrink the frontend initial bundle by 52%?
By moving page imports in `App.jsx` to `React.lazy()` + `<Suspense>` (keeping sidebar/topbar mounted) and isolating `framer-motion` inside the `/` landing route chunk (`premium-landing-*.js`), dropping the main JS chunk from `702.43 kB` to `335.76 kB` and removing the Vite `>500 kB` chunk warning.

### Q8. How did you prevent a `pg.` footer regex from deleting real textbook sentences?
We paired normalized `pg. N` matching with `looksLikeProseWithPageRef()`, which leaves lines untouched if they lack chrome separators (`|`, `–`, `—`) and read like prose sentences (e.g., `"See pg. 1 of 40 for the full proof of correctness."`).

### 60-second "Production Hardening" pitch
> "After shipping RAG, AI Notes, Quizzes, and Flashcards, I ran a production-readiness review and hardened the whole stack. On the backend, I unified both Gemini entry points behind one canonical contract with per-attempt `AbortSignal.timeout()`, uppercase `ThinkingLevel`, policy-block handling, `thoughtsTokenCount` tracking, and `MAX_TOKENS` doubling retries. I fixed a real connection-leak risk in `/api/health` by replacing a bare `Promise.race()` timeout with `SET LOCAL statement_timeout` plus `client.release(true)`, added per-document in-flight concurrency guards, scoped `23505` email errors vs general conflicts, mapped transient DNS/pool codes including `EAI_AGAIN` to `503`, closed a self-closing `<document_context/>` escaping bypass across all four generators, and patched backend `ws` and frontend `minimatch` advisories down to zero vulnerabilities. On the frontend, I removed redundant dead code and added route-level `React.lazy()` splitting that cut the main JS bundle by 52%."
