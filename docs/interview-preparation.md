# StudyHelp – General Interview Preparation Guide

This is the project-wide interview guide for **StudyHelp**. It brings together
**concept questions** and **real-world scenario-based questions** across every
implemented feature in the repository, grounded strictly in actual code,
schemas, and architectural trade-offs.

> For deep-dive authentication-only scenarios, also see
> [Authentication Interview Preparation](authentication/12-interview-preparation.md)
> and [Central Troubleshooting Documentation](troubleshooting.md).

## Current Implementation Scope (Interview Boundary)

| Area | Implemented Today | Planned / Next |
| --- | --- | --- |
| **Backend & Reliability** | Express 5 server, hardened `pg` pool (`max: 10`, keep-alive, timeouts) + `withTransaction`, TLS verification (`prod-ca-2021.crt`), graceful shutdown (`SIGTERM`/`SIGINT`), `GET /api/health` (`SET LOCAL statement_timeout`), `TRUST_PROXY_HOPS`, per-IP & per-user rate limits, safe `23505`/`503` error mapping | Distributed locks / Redis queue (only when scaling to multiple instances) |
| **Authentication** | `register`, `login`, `refresh` (rotation + reuse detection), `logout`, `authenticate` middleware, `GET`/`PATCH /api/auth/me`, `forgot-password`, `reset-password`, `DELETE /api/auth/account` | Session listing / per-device UI, OAuth, RBAC |
| **Frontend** | React 19 + Vite 7 IPv4 `/api` proxy, route-level `React.lazy()` (`335.76 kB` main chunk), single-flight refresh, in-memory `AuthProvider`, `ProtectedRoute`, 5-tab Study Workspace, dark/light indigo tokens, removed standalone Progress page & dead files | Split `app-state.jsx`, `SummaryTab` API, component/E2E tests |
| **PDF & Study Sessions** | Private Supabase Storage (`study-materials`), Multer `memoryStorage` + `file-type` magic bytes, CRUD + signed URLs, PostgreSQL sessions, idempotent `client_request_id` recovery, orphan PDF cleanup | Backend `Paste Text` persistence |
| **RAG, AI Notes, Quizzes & Flashcards** | Page-aware `unpdf` extraction, chrome cleaning (prose-safe `pg.`/`page` guard), chunking, Gemini embeddings, exact cosine `pgvector` retrieval, MissT Tutor citations, chapter-wise AI Notes (`source_ingestion_id` + Markdown editor), Quizzes (MCQ/TF + scoring + in-flight lock), Flashcards (CRUD + study UI + in-flight lock), canonical Gemini provider contract, shared `neutralizeBoundaryTags()` | `source_ingestion_id` on Quizzes/Flashcards, `ai_usage_logs` metering, Flashcard mastery/SM-2, SSE streaming |

---

## 90-Second Master Project Pitch (Use in Interviews)

> "I built **StudyHelp**, a full-stack document-grounded AI learning platform powered by **MissT Tutor**. Instead of letting an LLM hallucinate general textbook answers, students upload PDFs into isolated Study Sessions backed by **Supabase PostgreSQL**, **pgvector**, and private **Supabase Storage**. Our Node.js + Express backend handles the entire pipeline safely: custom JWT auth with `HttpOnly` refresh rotation and reuse detection, PDF magic-byte validation, page-aware extraction, prose-safe header/footer cleaning, token-budgeted chunking, Gemini embeddings, and exact cosine similarity retrieval.
>
> On top of those active chunks, I shipped **chapter-wise AI Notes** (with fenced commits, DB-verified page numbers, and a Markdown Undo/Redo editor), **AI Quizzes** (Zod-validated MCQ/True-False with deterministic server-side scoring), and **AI Flashcards**.
>
> For production reliability, I unified the Gemini provider contract so both Tutor answers and structured JSON enforce `finishReason`, `MAX_TOKENS` retry, policy blocks, `thoughtsTokenCount`, and per-attempt `AbortSignal.timeout()`; added single-process in-flight concurrency guards, graceful shutdown with socket draining, `SET LOCAL statement_timeout` health checks, idempotent `client_request_id` session creation, and route-level React lazy-loading that cut our initial JS bundle by **52%** (`702 kB → 336 kB`). Currently **263 backend tests** and **6 frontend API client tests** pass."

---

## 1. System Architecture & Infrastructure

### Concept Questions

#### C1. Explain StudyHelp's overall architecture and why the backend sits between React and Supabase.
- **Architecture:** A React 19 SPA (`frontend/`) communicates with a Node.js + Express 5 API (`backend/`), which owns direct TLS connections to Supabase PostgreSQL (`pg`) and private Supabase Storage (`@supabase/supabase-js`).
- **Why not connect React directly to Supabase?** StudyHelp implements custom authentication (`users`, `sessions`, `refresh_tokens`, `password_reset_tokens`), enforces server-side Zod validation, hashes passwords with `bcrypt`, inspects PDF magic bytes (`file-type`), and keeps `DATABASE_URL`, `JWT_SECRET`, `SMTP_PASS`, and `SUPABASE_SERVICE_ROLE_KEY` strictly server-side where browser bundles cannot expose them.

#### C2. What is Row Level Security (RLS), and why enable it with zero policies on StudyHelp's tables?
- RLS restricts row access for Supabase PostgREST browser roles (`anon`, `authenticated`). Enabling RLS with **no policies** creates default-deny protection against accidental direct PostgREST access, while StudyHelp's backend connects as the privileged PostgreSQL role and enforces authorization explicitly in Express (`WHERE user_id = $1`).

#### C3. Why does StudyHelp disable Supabase Auth session persistence in `backend/src/config/supabase.js`?
- `createSupabaseClient` sets `persistSession: false`, `autoRefreshToken: false`, and `detectSessionInUrl: false` because the backend uses the Supabase client solely for server-side Storage operations (`study-materials` bucket) and does not use Supabase Auth.

### Scenario-Based Questions

#### S1. Locally everything works via Vite proxy, but after deploying frontend to Vercel (`*.vercel.app`) and backend to Render (`*.onrender.com`), `/api/auth/refresh` keeps failing with `401 Refresh token is required.` Why?
- `vercel.app` and `onrender.com` are on the Public Suffix List (cross-site). Because `getRefreshCookieOptions` sets `sameSite: "lax"` ([tokens.js](../backend/src/utils/tokens.js)), browsers refuse to store or send the `HttpOnly` `refreshToken` cookie on cross-site `fetch` requests.
- **Solution:** The frontend uses relative `/api/...` paths. Locally, [vite.config.js](../frontend/vite.config.js) proxies `/api` to `http://127.0.0.1:3000` (explicit IPv4 avoids Windows `localhost` reset hiccups). In production, Vercel rewrites `/api/:path*` to the Render backend (or both share one custom parent domain), keeping cookies same-origin.

#### S2. Why do `database.js` and `supabase.js` initialize `pool` / `supabase` to `null` when env vars are missing instead of throwing at module import time?
- Throwing at top-level import would crash the entire Express server or unit-test runner before unrelated routes or tests can run. Instead, `getPostgresPool()` and `getSupabaseClient()` fail fast with credential-safe error messages (`"DATABASE_URL is not configured."`, `"SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not configured."`) when actually invoked.

---

## 2. Database Design & PostgreSQL Reliability

### Concept Questions

#### C4. Why store `users`, `sessions`, and `refresh_tokens` in three separate tables instead of one `users` row or a JSON array?
- Each entity has a distinct lifetime and cardinality: one user owns many device sessions (`sessions`), and each session rotates through multiple refresh tokens (`refresh_tokens`). Separate tables allow `ON DELETE CASCADE` cleanup, indexed `O(1)` `token_hash` lookup, `last_used_at` tracking, and foreign-key-enforced replacement chains (`replaced_by_token_id`).

#### C5. What is the difference between `query()` and `withTransaction()` in `backend/src/config/database.js`?
- `query()` runs a single statement via `pool.query()`, where each call may check out a different connection.
- `withTransaction()` checks out **one** client via `pool.connect()`, executes `BEGIN`, runs all `txQuery` statements on that same connection, executes `COMMIT` on success or `ROLLBACK` on thrown error, and always calls `client.release()` in `finally`.

#### C6. Why use `timestamptz` instead of `timestamp` across all authentication and document tables?
- `timestamptz` stores an absolute UTC instant regardless of server or client timezone, avoiding subtle expiration bugs across developer laptops and cloud regions.

### Scenario-Based Questions

#### S3. Two users register with `John@Example.com` and `john@example.com` concurrently and both pass the `SELECT id FROM users` pre-check. What happens?
- `registrationSchema` normalizes both emails to `"john@example.com"`. Both execute `bcrypt.hash` and attempt `INSERT INTO users`.
- PostgreSQL's `UNIQUE` index `users_email_unique_idx` on `lower(email)` lets the first succeed and rejects the second with PostgreSQL error code `23505`.
- **Real historical issue (`AUTH-REG-001`):** Originally `query()` swallowed the driver error and threw a plain `Error("Database query failed.")` without `error.code`, hiding `23505` from [errorHandler.js](../backend/src/middleware/errorHandler.js). Preserving only `typeof error?.code === "string"` allowed `errorHandler` to return HTTP `409` safely without leaking SQL or connection strings.

#### S4. What happens if `pool.connect()` fails or a query inside `withTransaction` fails with a database error containing the connection URL?
- Both `query()` and `withTransaction()` catch raw `pg` errors and throw sanitized `Error` objects (`"Database connection failed."`, `"Database query failed."`, `"Database transaction failed."`), copying only `error.code` when present so database hosts, SQL text, and credentials never reach API responses or logs.

---

## 3. Password Security & Input Validation

### Concept Questions

#### C7. What is the difference between hashing and encryption, and why does StudyHelp use `bcrypt` for passwords vs. `SHA-256` for tokens?
- **Encryption** is reversible with a key; **hashing** is one-way.
- Human passwords are low-entropy, so StudyHelp uses `bcrypt` (`cost = 12` default) with automatic per-password random salts to make brute-force guessing slow.
- Refresh tokens and reset tokens are generated from 256 bits of cryptographic randomness (`crypto.randomBytes(32)`), making guessing infeasible, and need deterministic $O(1)$ unique-index lookups (`token_hash`), which `SHA-256` supports and salted `bcrypt` does not.

#### C8. Why validate inputs on the backend with Zod if React already validates the form?
- Browser validation is purely for UX and can be bypassed with Postman, `curl`, or modified JS. Backend `validateRequest()` ([validate.js](../backend/src/middleware/validate.js)) enforces the trust boundary, normalizes inputs (trimming names, lower-casing emails), and rejects unknown fields via `.strict()`.

### Scenario-Based Questions

#### S5. A user enters a 30-emoji password (`"😀".repeat(30)`). `password.length` is `30`, so why could `bcrypt` silently accept wrong passwords if you don't check UTF-8 byte length?
- `bcrypt` processes at most **72 UTF-8 bytes** and silently truncates anything past byte 72. Because each emoji is 4 UTF-8 bytes (`120` bytes total), two different passwords sharing the first 18 emojis (`72` bytes) would produce the exact same bcrypt hash.
- StudyHelp checks `Buffer.byteLength(password, "utf8") <= 72` in [password.js](../backend/src/utils/password.js) and [password.rules.js](../backend/src/validation/password.rules.js), `new TextEncoder().encode(value).length <= 72` in [auth.jsx](../frontend/src/components/notewise/auth.jsx), and catches `RangeError` via `safeComparePassword` during login ([auth.controller.js](../backend/src/controllers/auth.controller.js)).

---

## 4. Login, Refresh Rotation, Logout & JWT Middleware

### Concept Questions

#### C9. Why return the access token in JSON and the refresh token in an `HttpOnly` cookie?
- Holding the short-lived (15-minute) `accessToken` in React memory lets the client send `Authorization: Bearer <token>` headers while avoiding `localStorage` XSS persistence.
- Placing the long-lived (7-day) `refreshToken` in an `HttpOnly`, `SameSite=Lax`, `Path=/api/auth` cookie prevents JavaScript (`document.cookie`) from reading it, limiting XSS token theft.

#### C10. What is the difference between authentication and authorization in StudyHelp?
- **Authentication** (`authenticate` middleware in [authenticate.js](../backend/src/middleware/authenticate.js)) verifies the `HS256` Bearer JWT and attaches `req.user = { id: decoded.sub, sessionId: decoded.sid }`.
- **Authorization** checks ownership or permissions after identity is known—for example, `WHERE id = $1 AND user_id = $2` in [document.controller.js](../backend/src/controllers/document.controller.js).

### Scenario-Based Questions

#### S6. An attacker probes `POST /api/auth/login` with random emails and times responses to see which emails exist. How does StudyHelp defend against this?
- When an email is not found, `createLoginController` still runs `safeComparePassword(comparePassword, password, DUMMY_BCRYPT_HASH)` (cost 12) before returning the identical generic `401` `"Invalid email or password."` message.

#### S7. Two concurrent `POST /api/auth/refresh` requests arrive simultaneously with the same `refreshToken` cookie. Walk through what happens.
- `createRefreshController` runs inside `withTransaction` and executes `SELECT ... FROM refresh_tokens AS rt INNER JOIN sessions AS s ... WHERE rt.token_hash = $1 FOR UPDATE OF rt, s`.
- Request 1 locks both rows, inserts token `T2`, marks `T1` (`used_at`, `revoked_at`, `replaced_by_token_id = T2.id`) guarded by `AND used_at IS NULL AND revoked_at IS NULL`, updates `sessions.last_used_at`, signs a new JWT, and **commits**.
- Request 2 wakes up under `READ COMMITTED`, sees `T1.used_at !== null`, triggers `revokeSessionAndTokens` to revoke the entire session and `T2`, **commits** (returning `{ status: 401 }` rather than throwing so `withTransaction` does not roll back the revocation!), and returns HTTP `401`.

#### S8. Why must `createRefreshController` insert the new refresh token *before* updating `replaced_by_token_id` on the old token?
- `public.refresh_tokens` enforces `refresh_tokens_replacement_same_session_fk` (`(session_id, replaced_by_token_id) -> (session_id, id)`), `refresh_tokens_replacement_requires_usage` (`used_at IS NOT NULL`), and the `validate_refresh_token_replacement` trigger. The successor row must already exist in the same session before the old row can reference it.

#### S9. A user logs out on Laptop (`POST /api/auth/logout`), then immediately replays their saved access token on `GET /api/auth/me`. What happens and why?
- `GET /api/auth/me` returns `200` until the access token's 15-minute `exp` expires, because [authenticate.js](../backend/src/middleware/authenticate.js) verifies the JWT statelessly without querying PostgreSQL or Redis on every request. Meanwhile, Laptop's `sessions` row and all its `refresh_tokens` are revoked immediately (leaving the user's Phone session intact), so Laptop cannot refresh once the 15 minutes end. Because `sid` is already in the JWT payload, per-request session lookup or a Redis denylist can be added later without changing token structure.

---

## 5. Password Reset (`forgot-password` & `reset-password`)

### Concept Questions

#### C11. Why store reset tokens hashed in `public.password_reset_tokens` instead of sending a 15-minute signed JWT in the email link?
- A stateless JWT cannot be marked single-use (`used_at`) or revoked when a user requests a newer reset link (`revoked_at`) without maintaining a separate denylist. Storing SHA-256 hashes of 32-byte random tokens in PostgreSQL makes single-use consumption and prior-token revocation atomic.

### Scenario-Based Questions

#### S10. In `POST /api/auth/forgot-password`, the database transaction commits the reset token, and then `nodemailer` throws `ECONNREFUSED`. What happens?
- `createForgotPasswordController` performs best-effort cleanup (`UPDATE password_reset_tokens SET revoked_at = CURRENT_TIMESTAMP WHERE id = $1 AND revoked_at IS NULL`) and forwards the error to `errorHandler` (`500`). An undelivered email never leaves an active unconsumed token, and DB connections are not held open during SMTP I/O.

#### S11. An attacker stole a 7-day `refreshToken` cookie before the user reset their password. How does `POST /api/auth/reset-password` lock the attacker out?
- Inside `withTransaction`, `createResetPasswordController` locks the `password_reset_tokens` row (`FOR UPDATE`), updates `users.password_hash`, marks `used_at`, and calls `revokeAllUserSessionsAndTokens` to revoke **every** active `sessions` and `refresh_tokens` row for that `user_id` across all devices.

#### S12. What breaks in StudyHelp's in-memory rate limiter (`backend/src/middleware/rateLimit.js`) if you deploy 4 backend instances behind a load balancer?
- Each instance keeps its own `Map`, effectively allowing up to `4 × maxRequests`, and `req.ip` may resolve to the proxy's IP unless `app.set('trust proxy', 1)` is enabled. At horizontal scale, the `Map` store should be replaced with a shared Redis store.

---

## 6. Frontend React Integration

### Concept Questions

#### C12. How does StudyHelp keep the user logged in across browser refreshes if `accessToken` is never saved in `localStorage`?
- On mount, `AuthProvider` ([auth-context.jsx](../frontend/src/components/notewise/auth-context.jsx)) sends `POST /api/auth/refresh` (the browser automatically attaches the `HttpOnly` `refreshToken` cookie), stores the returned `accessToken` in React state + ref, and loads the user profile via `GET /api/auth/me`.

### Scenario-Based Questions

#### S13. React 19 `StrictMode` double-mounts `useEffect`, or three dashboard widgets call `authFetch` simultaneously right as the 15-minute access token expires. What bug occurs without single-flight locking?
- Without locking, parallel `401` calls (or `StrictMode` double-mounts) send multiple concurrent `POST /api/auth/refresh` requests with the same cookie. The first rotates the token; the second hits backend reuse detection and **revokes the entire session**!
- `refreshSession()` in [auth-api.js](../frontend/src/lib/auth-api.js) shares one module-level `activeRefreshPromise` across concurrent callers, and `fetchWithAuth` retries each failed request **at most once**.

---

## 7. PDF Upload & Document Management (`/api/documents`)

### Concept Questions

#### C13. Why use `multer.memoryStorage()` and `file-type` instead of saving uploads to local disk and trusting `file.mimetype`?
- Cloud hosts like Render have ephemeral filesystems; holding `<= 20 MB` files briefly in memory lets us inspect bytes and stream straight to private Supabase Storage without leftover temp files.
- Clients control HTTP `Content-Type` headers and filenames (`.exe` renamed to `.pdf`), so [upload.js](../backend/src/middleware/upload.js) separates Multer's pre-buffer `fileFilter` (`application/pdf`) from `validatePdfBinarySignature()` (`fileTypeFromBuffer` checking actual `%PDF-` magic bytes).

#### C14. Why store files in a private `study-materials` Supabase bucket with `<userId>/<docId>/<filename>` paths?
- Disabling public bucket access prevents unauthenticated URL guessing, and server-generated `<userId>/<docId>/<sanitizedFilename>` paths prevent path-traversal (`../`) and filename collisions across users.

### Scenario-Based Questions

#### S14. Why must `authenticate` run *before* `uploadSinglePdf` on `POST /api/documents`, and why must `validateRequest(uploadDocumentSchema)` run *after* `uploadSinglePdf`?
- Putting `authenticate` first rejects unauthenticated callers (`401`) before Multer buffers up to 20 MB in server RAM (DoS protection).
- Putting `validateRequest` after `uploadSinglePdf` is necessary because `express.json()` does not parse `multipart/form-data`; `req.body` text fields (like `title`) are populated only after Multer parses the multipart stream.

#### S15. What happens if uploading to Supabase Storage succeeds on `POST /api/documents`, and then PostgreSQL `INSERT INTO documents` fails (or the JWT user was deleted)?
- **Two-system consistency:** Without a distributed two-phase commit across Storage and PostgreSQL, `createUploadDocumentController` ([document.controller.js](../backend/src/controllers/document.controller.js)) runs a compensating `storageBucket.remove([storagePath])` in its `catch` block so no orphaned PDF stays in Supabase Storage. If the error code is `23503` (missing `users` row), it returns HTTP `401`.

#### S16. What happens on `DELETE /api/documents/:id` if PostgreSQL deletes the metadata row, and then Supabase Storage fails to delete the PDF?
- `createDeleteDocumentController` runs `DELETE FROM documents WHERE id = $1 AND user_id = $2 RETURNING id, storage_path` inside `withTransaction` and calls `storageBucket.remove([target.storage_path])` **before** `COMMIT`. If Storage deletion fails, it throws, `withTransaction` rolls back the PostgreSQL `DELETE`, and the user can safely retry without losing track of the file.

#### S17. User A guesses a valid UUID belonging to User B and requests `GET /api/documents/<docId>` or `DELETE /api/documents/<docId>`. What happens?
- Both queries scope strictly by `WHERE id = $1 AND user_id = $2` (using `req.user.id` from the verified JWT). PostgreSQL returns `0` rows and the API responds with HTTP `404` (`"Document not found."`), avoiding leaking whether User B's document UUID exists.
#### s18.Question: Explain how you implemented PDF upload in StudyHelp.

You can eventually explain it like this:

"In StudyHelp, I implemented document uploads using Node.js, Express and Supabase Storage.

When a student uploads a PDF, the frontend sends it through a multipart/form-data request. Multer processes the uploaded file, and the backend validates its size, MIME type and file signature.

After validation, we generate a unique document ID and upload the PDF to a private Supabase Storage bucket. We use a user-specific object path to organize the files.

We store the document metadata, including its owner, original filename and storage path, in PostgreSQL.

For downloading, the backend verifies document ownership and generates a temporary signed URL. This allows the student to access their PDF without making the entire bucket public.

Since PostgreSQL and Storage are separate systems, we also handle failures using compensating cleanup operations."

---

## 5. RAG Pipeline, MissT Tutor & AI Notes

### Concept Questions

#### C11. Why does StudyHelp keep `MissT Tutor` strictly document-grounded instead of general-purpose chat?
- Students study specific syllabi and exam notes. Restricting retrieval strictly to the authenticated user's selected PDFs (`document_chunks` filtered by `user_id`, `document_id`, and `active_ingestion_id`) lets the app return page-cited evidence and explicitly admit insufficient context instead of fabricating textbook facts.

#### C12. Why exact cosine similarity over `pgvector` instead of jumping straight to HNSW or Pinecone?
- Keeping vectors in the existing Supabase PostgreSQL database avoids extra operational cost, keeps transactional consistency with document deletion (`ON DELETE CASCADE`), and supports strict `WHERE user_id = $1 AND document_id = $2` pre-filtering. For academic per-document chunk counts, exact cosine search guarantees 100% recall with zero index-maintenance overhead; HNSW can be added later once measured benchmarks justify it.

#### C13. Why distinguish citation provenance from answer faithfulness?
- **Provenance** proves a cited chunk ID (`C1`) actually came from the retrieved context and belongs to the right PDF/page range. **Faithfulness** checks whether the prose claim itself is logically supported by that chunk. Validating chunk IDs prevents invented citations, not subtle overstatements — which is why we also evaluate faithfulness separately.

### Scenario-Based Questions

#### S19. `MissT Tutor` stopped mid-sentence on a 7-layer OSI explanation even though all chunks were retrieved. What was the root cause and fix?
- Hidden reasoning (`thinking`) tokens plus output tokens hit a restrictive `maxOutputTokens` ceiling (`1024`), stopping generation with `finishReason: "MAX_TOKENS"`. Raising `maxOutputTokens` to `4096`, setting `thinkingLevel: "LOW"`, propagating `finishReason` + `truncated` + `thoughtsTokenCount` to the UI, and warning honestly on incomplete answers solved it cleanly without changing Top-K or retrieval.

#### S20. Why does `document_notes` use `UNIQUE (user_id, document_id, chapter_key)` instead of `UNIQUE (user_id, document_id)`?
- Each chapter needs an independent generation lifecycle, Markdown user-edit buffer, retry lock, and `source_ingestion_id` staleness check — regenerating Chapter 2 must never overwrite or wipe user edits in Chapter 1.

#### S21. How do AI Notes prevent Gemini from inventing wrong page numbers?
- Gemini only emits symbolic passage labels (`"C1"`, `"C2"`). The backend resolves those labels against the exact PostgreSQL `document_chunks` rows supplied in that batch and computes `pageNumbers` purely from `chunk.pageStart..chunk.pageEnd`.

---

## 6. Quizzes, Flashcards & Production Hardening

### Concept Questions

#### C14. Why score quiz attempts deterministically on the backend instead of trusting the browser?
- Active quiz fetches strip `correctAnswer` and `explanation` (`toPublicQuizQuestion()`). Scoring in Node.js guarantees tamper-proof scores, strict option validation, and duplicate-attempt protection.

#### C15. Why keep `source_ingestion_id` on generated artifacts?
- When a user reprocesses a PDF, `document_chunks` are replaced under a new `active_ingestion_id`. Storing `source_ingestion_id` lets the app warn that previously generated Notes (and planned: Quizzes/Flashcards) came from an older ingestion without destroying user study history.

### Scenario-Based Questions

#### S22. A user refreshes the browser right after uploading a PDF while `POST /api/study-sessions` is in flight. How do you prevent duplicates and lost PDFs?
- The frontend persists a per-user draft (`studyhelp-pending-session:<userId>`) containing uploaded `documentId`s and a UUID `clientRequestId`. On reload, it reconciles against live PostgreSQL data. `POST /api/study-sessions` enforces a partial unique index `(user_id, client_request_id) WHERE client_request_id IS NOT NULL`, catches concurrent `23505` races in a **fresh** transaction (since PostgreSQL aborts the errored transaction), links any missing PDFs, and returns `200` with `deduplicated: true`.

#### S23. What happens when a user double-clicks "Generate Quiz"?
- `createInFlightGuard()` synchronously acquires `${userId}:${documentId}:quiz` before awaiting DB/Gemini calls and rejects the second request with HTTP `409` (`QUIZ_GENERATION_IN_PROGRESS`). `finally` guarantees release on success, error, or timeout. (Documented as single-process; multi-replica deploys should swap in a DB lease.)

#### S24. How did you fix `/api/health` potentially exhausting the `pg` connection pool during a database hang?
- A bare `Promise.race()` only rejects the HTTP promise — the SQL query stays open on a connection out of `max: 10`. Checking out a dedicated client with `BEGIN` → `SET LOCAL statement_timeout` → `SELECT 1` → `COMMIT` cancels the query server-side, and the client-side safety timer calls `client.release(true)` to destroy hung sockets immediately.

#### S25. Walk through the `generateGroundedAnswer()` `AbortSignal` bug and `neutralizeBoundaryTags()` `<document_context/>` bypass you caught in review.
- `generateGroundedAnswer()` previously created `AbortSignal.timeout()` once outside `withRetry()`, so retries reused an already-aborted signal. Moving it inside the retry callback fixes retry deadlines.
- `neutralizeBoundaryTags()` previously required whitespace before attributes (`(?:\s[^>]*)?`), letting self-closing `<document_context/>` pass untouched. Updating to `<(\/?)\s*${safeTag}(?=[\s/>])[^>]*>` and sharing it across Tutor, Notes, Quiz, and Flashcards closes the gap in one place.

#### S26. How do you keep `globals.css` dark theme consistent with Tailwind v4?
- Replaced self-referencing `@theme inline` radius/shadow tokens with concrete radii (`6/8/12/16px`) and reactive `:root`/`.dark` shadows, aligned legacy white dark-mode hover/tab/focus overrides to `#7c73ff` indigo tokens, removed dead `.preview-*`/`.hero-book` CSS, and verified compiled CSS (`CSS_HAS_CYCLE=False`).

---

## 7. Quick Links

- [Production Hardening & Review Fixes](production-hardening/README.md)
- [Frontend Architecture & Cleanup](frontend/architecture-and-cleanup.md)
- [RAG & MissT Tutor Docs](rag/README.md) · [AI Notes Docs](ai-notes/README.md)
- [Quiz Architecture](quiz/architecture.md) · [Flashcards Architecture](flashcards/architecture.md)
- [Documentation Index](README.md)
