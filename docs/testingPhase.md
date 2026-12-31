# StudyHelp — Testing Phase: Upload, Database Resilience & Refresh-Safe Session Recovery

This document records the reliability issues discovered during manual testing of PDF upload and Study Session creation, the root causes, the implemented fixes, and the automated test coverage.

---

## 1. Issue 1 — Intermittent `ECONNRESET` / `Database connection failed.`

### Symptoms
- `POST /api/documents` logged `code: 'ECONNRESET'` (`Database query failed.`).
- `GET /api/study-sessions` and `POST /api/study-sessions` logged `Database query failed.` / `Database connection failed.` with `code: undefined`.
- PDF font warnings (`Warning: TT: undefined function: 21`, `invalid function id: 136`) appeared during RAG extraction — these are harmless `pdfjs` font warnings and do not cause upload failures.

### Root Cause
`createPostgresPool` in [database.js](../backend/src/config/database.js) only configured `connectionString` and `ssl`. Without TCP keep-alive or idle/connect timeouts, idle sockets to Supabase PostgreSQL were dropped silently by NAT/firewall/pooler and then reused on subsequent requests.

### Fix
Hardened `poolConfig` in [database.js](../backend/src/config/database.js):
- `max: 10`
- `idleTimeoutMillis: 20_000`
- `connectionTimeoutMillis: 10_000`
- `keepAlive: true`
- `keepAliveInitialDelayMillis: 10_000`
- Preserved SSL certificate verification (`rejectUnauthorized: true`), credential-safe error masking, graceful shutdown (`closePostgresPool`), and **no blind write retries**.

---

## 2. Issue 2 — PDF Upload Succeeds, Study Session Creation Fails

### Symptoms
- After uploading a PDF in **Create New Study Session**, `POST /api/documents` succeeded (PDF appeared in **Documents** and worked for Notes/Quiz/Flashcards), but `POST /api/study-sessions` failed with `Database connection failed.`.
- No Study Session was created, and retrying re-uploaded the PDF.

### Root Cause
`POST /api/documents` and `POST /api/study-sessions` are separate HTTP requests. Previously, uploaded `documentId`s lived only inside a local array in `handleContinueToWorkspace` inside [welcome-session-hub.jsx](../frontend/src/components/notewise/welcome-session-hub.jsx).

### Fix
- Added `createSessionWithPendingUploads` in [study-sessions-api.js](../frontend/src/lib/study-sessions-api.js) to track each uploaded PDF in `uploadedByKey` (`key → documentId`), deduplicate `documentIds`, and verify `study_session_documents` linkage before navigating.
- Added `submittingRef` double-click guard, `"Saved in Documents"` badges, clear partial-failure banner, and **Retry Session Creation** button in [welcome-session-hub.jsx](../frontend/src/components/notewise/welcome-session-hub.jsx).

---

## 3. Issue 3 — Browser Refresh During Upload / Session Creation

### Symptoms
1. Open **Create New Study Session**.
2. Select and upload a PDF.
3. Refresh the browser while the workflow is in progress.
4. After refresh, the PDF appears in **Documents**, no Study Session is created, and no error or recovery message is shown.

### Root Cause
React component state (`uploadedByKey`, `sessionTitle`, `sessionCreationFailed`) and refs (`submittingRef`) are wiped on browser refresh. Additionally, `POST /api/study-sessions` had no idempotency key to prevent duplicate sessions if the backend succeeded right before the response was lost.

### Fix — Idempotent Backend + Persistent Recovery Draft

#### A. Backend Idempotency Migration & API
- Migration: [20261231150000_add_study_session_client_request_id.sql](../supabase/migrations/20261231150000_add_study_session_client_request_id.sql)
  - Adds nullable `client_request_id uuid` to `public.study_sessions`.
  - Adds partial unique index `study_sessions_user_client_request_id_unique` on `(user_id, client_request_id) WHERE client_request_id IS NOT NULL`.
  - Preserves all legacy sessions with `client_request_id = NULL`.
- Validation: [studySession.schema.js](../backend/src/validation/studySession.schema.js) accepts optional UUID `clientRequestId`.
- Controller: [studySession.controller.js](../backend/src/controllers/studySession.controller.js) checks for an existing session matching `(user_id, client_request_id)` inside the transaction. If found, it completes any missing `study_session_documents` links (`ON CONFLICT DO NOTHING`) and returns HTTP `200` with `deduplicated: true` instead of creating a duplicate session.

#### B. Frontend Persistent Draft & Live Reconciliation
- Helpers in [study-sessions-api.js](../frontend/src/lib/study-sessions-api.js):
  - `getPendingSessionDraftKey(userId)` (`studyhelp-pending-session:<userId>`) — strictly scoped per user.
  - `loadPendingSessionDraft`, `savePendingSessionDraft`, `clearPendingSessionDraft`.
  - `reconcilePendingSessionDraft({ draft, documents, studySessions })` reconciles persisted drafts against **live PostgreSQL data** and distinguishes:
    - `uploading` — PDF upload was interrupted by refresh.
    - `uploaded_pending_session` — PDF(s) confirmed in Documents, session not created yet.
    - `association_incomplete` — session created, but some expected PDFs are not yet linked.
    - `completed` — session created and all PDFs linked.
    - `none` — no pending draft (global documents in `/documents` are **never** treated as pending session uploads).
- UI in [welcome-session-hub.jsx](../frontend/src/components/notewise/welcome-session-hub.jsx):
  - Emits draft updates via `onDraftChange` before each upload, after each uploaded PDF, and before session creation.
  - On refresh/reopen, renders a clear recovery banner with **Resume Session Creation** (reuses saved `documentId`s + `clientRequestId`), **Open Study Session** (when already completed), or **Dismiss**.

---

## 4. Issue 4 — Missing Rate Limiting on Login & Registration

### Symptoms
`POST /api/auth/forgot-password` and `POST /api/auth/reset-password` were rate-limited, but `POST /api/auth/login` and `POST /api/auth/register` had no rate-limiting middleware attached.

### Fix
Reused existing `createRateLimiter` middleware in [auth.routes.js](../backend/src/routes/auth.routes.js) before Zod validation and DB queries:
- **`POST /api/auth/register`:** `10` requests / `15` min per IP → HTTP `429` + `Retry-After` (`"Too many registration attempts. Please try again later."`).
- **`POST /api/auth/login`:** `10` requests / `15` min per IP → HTTP `429` + `Retry-After` (`"Too many login attempts. Please try again later."`).
- **Note:** Uses the existing in-memory fixed-window limiter suitable for single-instance development/small-scale deployments; production multi-instance setups should switch to a shared store (e.g., Redis).

---

## 5. Phase 1 Backend Reliability Improvements

### Implemented Changes
1. **Graceful Shutdown (`SIGTERM` / `SIGINT`):**
   - Added [gracefulShutdown.js](../backend/src/utils/gracefulShutdown.js) (`createGracefulShutdown`) and wired it in [server.js](../backend/src/server.js).
   - Single-flight guard prevents duplicate simultaneous shutdown executions.
   - Stops background timers (`recoveryTimer`), drains in-flight HTTP requests via `server.close()`, closes idle HTTP keep-alive sockets immediately with a `100 ms` re-sweep via `server.closeIdleConnections()` (so sockets becoming idle after active requests finish do not delay shutdown), closes the PostgreSQL pool via `closePostgresPool()`, and enforces a bounded `10_000 ms` timeout.
2. **Concurrent `23505` Idempotency Race Handling:**
   - Updated `createCreateStudySessionController` in [studySession.controller.js](../backend/src/controllers/studySession.controller.js) to catch PostgreSQL `23505` when `clientRequestId` is provided, open a fresh recovery transaction (since PostgreSQL aborts the original transaction on error), attach any missing `study_session_documents` rows, and return HTTP `200` with `deduplicated: true`.
   - Unrelated `23505` errors (where no matching `(user_id, client_request_id)` row exists) are rethrown rather than swallowed.
3. **Database Health Endpoint (`GET /api/health`):**
   - Added `createHealthController` in [gracefulShutdown.js](../backend/src/utils/gracefulShutdown.js) and mounted `GET /api/health` in [server.js](../backend/src/server.js).
   - Reuses `checkDatabaseHealth()`; returns `200` `{ success: true, status: "ok", database: "connected" }` or `503` `{ success: false, status: "degraded", database: "unavailable" }` with zero raw DB error leakage.
4. **Proxy, IP Resolution & Upload/Account Rate-Limit Hardening:**
   - Added configurable `app.set("trust proxy", trustProxyHops)` (`TRUST_PROXY_HOPS`, default `1`) in [server.js](../backend/src/server.js) so rate limiters identify real client IPs behind Vercel/Render reverse proxies.
   - Updated [vite.config.js](../frontend/vite.config.js) dev proxy target from `http://localhost:3000` to `http://127.0.0.1:3000` to prevent Windows IPv6/IPv4 first-request proxy resets.
   - Added per-user `deleteAccountLimiter` (`10` / `15m`) on `DELETE /api/auth/account` in [auth.routes.js](../backend/src/routes/auth.routes.js) and `uploadRateLimiter` (`20` / `15m`) on `POST /api/documents` in [document.routes.js](../backend/src/routes/document.routes.js).
5. **Persistent Profile Display Name (`PATCH /api/auth/me`) & Dark Theme Polish:**
   - Added strict Zod schema [updateProfile.schema.js](../backend/src/validation/updateProfile.schema.js) (`name` trimmed, `1–100` chars, `.strict()`).
   - Added `createUpdateMeController` / `updateMe` in [auth.controller.js](../backend/src/controllers/auth.controller.js) and mounted `PATCH /api/auth/me` in [auth.routes.js](../backend/src/routes/auth.routes.js).
   - Wired `updateProfileName` in [auth-context.jsx](../frontend/src/components/notewise/auth-context.jsx) and [settings-page.jsx](../frontend/src/components/notewise/settings-page.jsx) so name changes persist in PostgreSQL and update `user` context immediately across refresh/re-login.
   - Refined `.dark` CSS tokens in [globals.css](../frontend/src/styles/globals.css) to restore the cohesive indigo brand accent (`#7c73ff`), balanced dark surfaces (`#0f1019` / `#181a28`), readable muted text (`#9ea3be`), and replaced hardcoded `#b91c1c` danger colors in [settings-page.jsx](../frontend/src/components/notewise/settings-page.jsx) with `var(--red)`.

---

## 6. Automated Test Coverage

- [server-reliability.test.js](../backend/test/server-reliability.test.js): Verifies `SIGTERM` / `SIGINT` shutdown order, duplicate-call single-flight guard, timeout forced exit (`1`), active in-flight HTTP request draining + idle keep-alive socket cleanup + stopped timers, and `GET /api/health` (`200` available / `503` unavailable / `503` timeout without leaking secrets).
- [auth-rate-limit.test.js](../backend/test/auth-rate-limit.test.js): Verifies both `POST /api/auth/login` and `POST /api/auth/register` enforce `10` requests / `15` min per IP and return HTTP `429` with `Retry-After` on attempt #11.
- [database.test.js](../backend/test/database.test.js): Verifies SSL verification and pool resilience options (`max`, `idleTimeoutMillis`, `connectionTimeoutMillis`, `keepAlive`, `keepAliveInitialDelayMillis`).
- [study-sessions.test.js](../backend/test/study-sessions.test.js):
  - Idempotent `POST /api/study-sessions` by `clientRequestId` (returns `200` + `deduplicated: true`, no duplicate session, attaches missing document links).
  - Orphan PDF cleanup, shared PDF preservation, cascade delete, Storage failure rollback + retry, cross-user protection, and `GET /api/study-sessions/stats`.
- [session-upload-flow.test.js](../backend/test/session-upload-flow.test.js):
  - Successful upload + successful session creation with association verification.
  - Upload succeeds + session fails + retry without re-uploading.
  - Partial multi-PDF failure + deduplication.
  - Missing `study_session_documents` association rejected before navigation.
  - Refresh after upload before session creation (`uploaded_pending_session`).
  - Refresh while upload is in progress (`uploading`).
  - Session succeeded with lost response (`completed`).
  - Session created with incomplete document association (`association_incomplete`).
  - Existing global documents without a draft return `status: 'none'`.

---

## 7. Manual Step Required

Run the additive migration in the Supabase SQL Editor before using `clientRequestId` against the live database:
- [20261231150000_add_study_session_client_request_id.sql](../supabase/migrations/20261231150000_add_study_session_client_request_id.sql)

---

## 8. Follow-up Production Hardening

Later hardening fixes — `SET LOCAL statement_timeout` + `client.release(true)` in `/api/health`, unified Gemini response contract + per-attempt `AbortSignal`, `PATCH /api/auth/me` rate limiting, `23505`/`503` + `EAI_AGAIN` error mapping, concurrency guards, `<document_context/>` sanitization, prose-safe `pg.` footer cleaning, lockfile CVE patches, and frontend cleanup — are documented in [Production Hardening & Review Fixes](production-hardening/README.md) and [Frontend Architecture & Cleanup](frontend/architecture-and-cleanup.md).
