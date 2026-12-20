# StudyHelp – General Interview Preparation Guide

This is the project-wide interview guide for **StudyHelp**. It brings together
**concept questions** and **real-world scenario-based questions** across every
implemented feature in the repository, grounded strictly in actual code,
schemas, and architectural trade-offs.

> For deep-dive authentication-only scenarios, also see
> [Authentication Interview Preparation](authentication/12-interview-preparation.md)
> and [Central Troubleshooting Documentation](troubleshooting.md).

## Current Implementation Scope (Interview Boundary)

| Area | Implemented Today | Not Yet Implemented |
| --- | --- | --- |
| **Backend & Database** | Express 5 server, `pg` pool + `withTransaction`, TLS verification (`prod-ca-2021.crt`), RLS-enabled tables | Automated migration runner CLI |
| **Authentication** | `register`, `login`, `refresh` (rotation + reuse detection), `logout`, `authenticate` middleware, `GET /api/auth/me`, `forgot-password`, `reset-password` | Session listing / per-device UI, OAuth, RBAC |
| **Frontend Auth** | React 19 + Vite `/api` proxy, native `fetch` single-flight refresh, in-memory `AuthProvider`, `ProtectedRoute`, `/login`, `/signup`, `/forgot-password`, `/reset-password`, `/dashboard` | Vercel production `vercel.json` rewrites (deferred until deploy) |
| **PDF Management** | `supabase.js` Storage client (`study-materials`), Multer `memoryStorage` + `file-type` signature check, `POST/GET/DELETE /api/documents`, `public.documents` migration | PDF text extraction, chunking, `pgvector` embeddings, RAG, AI Chat/Notes/Quiz |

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
- **Solution:** The frontend uses relative `/api/...` paths. Locally, [vite.config.js](../frontend/vite.config.js) proxies `/api` to `http://localhost:3000`. In production, Vercel rewrites `/api/:path*` to the Render backend (or both share one custom parent domain), keeping cookies same-origin.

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
