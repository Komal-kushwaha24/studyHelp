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

## 4. Automated Test Coverage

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

## 5. Manual Step Required

Run the additive migration in the Supabase SQL Editor before using `clientRequestId` against the live database:
- [20261231150000_add_study_session_client_request_id.sql](../supabase/migrations/20261231150000_add_study_session_client_request_id.sql)
