# Study Sessions API & PostgreSQL Integration

**Status:** IMPLEMENTED (Backend tests verified with mocked PostgreSQL client; frontend ESLint & Vite build verified; live end-to-end testing requires applying the SQL migration `20261221115000_create_study_sessions_tables.sql` in Supabase PostgreSQL)

This document describes the PostgreSQL-backed **Study Sessions** feature (`/api/study-sessions`) and its integration across StudyHelp's React workspace so every user sees their own study sessions, optional descriptions, and attached PDFs on any device or browser.

---

## Purpose & Why It Is Required

Previously, StudyHelp stored study sessions only in browser `localStorage` (`studyhelp-workspace-v2:<userId>`), while uploaded PDFs were stored in PostgreSQL (`public.documents`) and Supabase Storage. That caused two real issues:
1. Logging in on a second device or browser showed uploaded PDFs in **Documents** without any study sessions on **Dashboard** or **Recents**.
2. Existing users who had already uploaded PDFs before creating a study session had no way to attach existing library PDFs into a study session without re-uploading.

Moving Study Sessions into PostgreSQL (`public.study_sessions` + `public.study_session_documents`) resolves cross-device persistence while preserving strict user ownership.

---

## Architecture & Important Decisions

### 1. Dedicated `public.study_sessions` Table (Not `public.sessions`)
- `public.sessions` already stores authentication login/refresh sessions (user ID, active/revoked state, expiration).
- Therefore, learning workspaces live in two new tables in [20261221115000_create_study_sessions_tables.sql](../../supabase/migrations/20261221115000_create_study_sessions_tables.sql):
  - `public.study_sessions`: `id` (UUID PK), `user_id` (FK -> `public.users(id)` `ON DELETE CASCADE`), `title` (`varchar(120)`), `description` (`text` nullable), `created_at`, `updated_at` (maintained by trigger `set_study_sessions_updated_at()`), with composite index `(user_id, updated_at DESC)`.
  - `public.study_session_documents`: join table (`study_session_id` `ON DELETE CASCADE`, `document_id` `ON DELETE CASCADE`, `position`, `attached_at`) with composite PK `(study_session_id, document_id)` and RLS enabled on both tables.
- **Why many-to-many?** The same uploaded PDF can be referenced across multiple study sessions without duplicating Storage objects, and deleting a study session removes only the `study_sessions` row and join rows — uploaded PDFs remain safe in the user's **Documents** library.

### 2. Optional `description` Field & Representation
- **Backend normalization:** Trimmed blank strings (`""` or whitespace-only) are normalized to SQL `NULL` (`null` in JSON) in [studySession.schema.js](../../backend/src/validation/studySession.schema.js) and [studySession.controller.js](../../backend/src/controllers/studySession.controller.js), capped at `240` characters (`STUDY_SESSION_DESCRIPTION_MAX_LENGTH = 240`), with `title` capped at `120` characters (`STUDY_SESSION_TITLE_MAX_LENGTH = 120`).
- **Frontend UI representation:**
  - **Create / Edit forms** ([welcome-session-hub.jsx](../../frontend/src/components/notewise/welcome-session-hub.jsx), [course-pages.jsx](../../frontend/src/components/notewise/course-pages.jsx)): Optional `Description (optional)` input (`maxLength={240}`). Leaving it blank sends `null`.
  - **Dashboard cards (`CourseCard`)** ([workspace-pages.jsx](../../frontend/src/components/notewise/workspace-pages.jsx)): Displays `description` clamped to 2 lines when non-null; omits fake placeholder copy when `null` so metadata (`X PDFs · Updated ...`) renders cleanly.
  - **Workspace header (`CourseShell`)** ([course-pages.jsx](../../frontend/src/components/notewise/course-pages.jsx)): Renders `description` as a muted subtitle directly beneath the `<h1>{course.title}</h1>` heading when non-null, alongside **Edit** and **Delete** controls.
  - **Sidebar `Recents`** ([shared.jsx](../../frontend/src/components/notewise/shared.jsx)): Displays `session.title` cleanly in the compact list and includes `description` inside the native hover `title` tooltip when present.

### 3. Multi-User Data Isolation & Transactional Ownership
- Every route in [studySession.routes.js](../../backend/src/routes/studySession.routes.js) requires `authenticate`, extracting `req.user.id` from the verified JWT.
- Queries filter by `user_id = $2` (ownership enforced in SQL, never trusting client-supplied IDs).
- Creating a study session with `documentIds` runs inside `withTransaction(...)` so attaching documents verifies every `documentId` is owned by the same `req.user.id` before committing; unowned or missing IDs roll back with HTTP `404`.
- Attaching a PDF via `POST /api/study-sessions/:id/documents` is idempotent (`ON CONFLICT (study_session_id, document_id) DO NOTHING`).
- Frontend state in [study-sessions-context.jsx](../../frontend/src/components/notewise/study-sessions-context.jsx) binds cached sessions to `user.id` inside `StudySessionsProvider` (mounted inside `DocumentsProvider` and `AuthProvider` in [App.jsx](../../frontend/src/App.jsx)).

---

## Implementation Workflow & File Responsibilities

### Database & Backend
- [20261221115000_create_study_sessions_tables.sql](../../supabase/migrations/20261221115000_create_study_sessions_tables.sql) — Creates `study_sessions`, `study_session_documents`, indexes, update trigger, and RLS policies.
- [studySession.schema.js](../../backend/src/validation/studySession.schema.js) — Strict Zod validation schemas (`createStudySessionSchema`, `updateStudySessionSchema`, `studySessionIdParamSchema`, `studySessionDocumentParamsSchema`, `attachStudySessionDocumentSchema`).
- [studySession.controller.js](../../backend/src/controllers/studySession.controller.js) — Implements list, create, get, update, delete, attach PDF, and detach PDF handlers with transaction safety and ownership checks.
- [studySession.routes.js](../../backend/src/routes/studySession.routes.js) — Express router protected by `authenticate`.
- [server.js](../../backend/src/server.js) — Mounts `/api/study-sessions`.
- [study-sessions.test.js](../../backend/test/study-sessions.test.js) — Unit & integration-style HTTP tests using mocked database pool/client.

### Frontend
- [study-sessions-api.js](../../frontend/src/lib/study-sessions-api.js) — API client wrapping all 7 `/api/study-sessions` endpoints through `authFetch`, plus `normalizeSessionDescription` and `formatStudySessionDate`.
- [study-sessions-context.jsx](../../frontend/src/components/notewise/study-sessions-context.jsx) — `StudySessionsProvider` and `useStudySessions` hook scoped by `user.id`.
- [App.jsx](../../frontend/src/App.jsx) — Wraps protected workspace routes inside `StudySessionsProvider`.
- [workspace-pages.jsx](../../frontend/src/components/notewise/workspace-pages.jsx) — Hydrates `Dashboard` and `CourseCard` from `useStudySessions()` with loading/retry states.
- [shared.jsx](../../frontend/src/components/notewise/shared.jsx) — Hydrates command palette items and sidebar `Recents` from `useStudySessions()`.
- [welcome-session-hub.jsx](../../frontend/src/components/notewise/welcome-session-hub.jsx) — Adds **From Library** selection alongside Upload PDF and Paste Text, creating PostgreSQL study sessions via `createStudySession()`.
- [course-pages.jsx](../../frontend/src/components/notewise/course-pages.jsx) — Hydrates `CourseShell` and `CourseNotesTab` from `useStudySessions()`, displays optional subtitle description, and provides Edit/Delete modals.
- [documents-pages.jsx](../../frontend/src/components/notewise/documents-pages.jsx) — Updates `AddSourcesModal` to attach PDFs via `attachDocumentToSession()`, shows real session names in `DocumentLibrary`, and syncs sessions after document deletion.

---

## API Reference (`/api/study-sessions`)

All endpoints require `Authorization: Bearer <accessToken>`.

| Method | Path | Body / Params | Success Response | Notes |
| --- | --- | --- | --- | --- |
| `GET` | `/api/study-sessions` | — | `200 { success: true, studySessions }` | Ordered by `updated_at DESC`; includes ordered `documents` array per session |
| `POST` | `/api/study-sessions` | `{ title, description?, documentIds? }` | `201 { success: true, studySession }` | `title` required (`1..120`); `description` optional (`<= 240`, blank -> `null`) |
| `GET` | `/api/study-sessions/:id` | UUID `id` | `200 { success: true, studySession }` | `404` if missing or owned by another user |
| `PATCH` | `/api/study-sessions/:id` | `{ title?, description? }` | `200 { success: true, studySession }` | Rejects empty update body (`400`); setting `""` or `null` clears `description` |
| `DELETE` | `/api/study-sessions/:id` | UUID `id` | `200 { success: true, message }` | Deletes session + links; keeps PDFs in `documents` |
| `POST` | `/api/study-sessions/:id/documents` | `{ documentId }` | `200 { success: true, studySession }` | Verifies ownership of both session and PDF; idempotent |
| `DELETE` | `/api/study-sessions/:id/documents/:documentId` | UUIDs `id`, `documentId` | `200 { success: true, studySession }` | Detaches PDF from session without deleting the PDF |

---

## Actual Testing Performed

- **Backend unit/route test suite (`npm --prefix studyHelp\backend test`):** Run with mocked PostgreSQL (`query` / `withTransaction`) and mocked Supabase Storage helpers — `study-sessions.test.js` covers authentication guard, strict validation, nullable description normalization, full CRUD lifecycle, transactional document attachment, idempotency, detach/delete isolation, and cross-user isolation (User A vs. User B).
- **Frontend checks (`npm --prefix studyHelp\frontend run lint` & `npm --prefix studyHelp\frontend run build`):** Verified clean ESLint and Vite production build after fixing missing Lucide icon imports in `workspace-pages.jsx`.
- **Live PostgreSQL test:** Pending manual execution of `supabase/migrations/20261221115000_create_study_sessions_tables.sql` against the Supabase database.

---

## Interview Questions & Answers

1. **Why did you create a separate `study_sessions` table instead of adding columns to the existing `sessions` table?**
   - `public.sessions` tracks security/auth refresh lifecycles (`revoked_at`, `expires_at`, browser refresh-token state), which get revoked on logout. A student's Study Session (notes, PDFs, title) is a persistent learning resource that must survive logouts and cross-device logins, so mixing the two creates coupling and accidental data loss risk.

2. **Why model `study_sessions` and `documents` as many-to-many with `study_session_documents` instead of a foreign key `session_id` on `documents`?**
   - Putting `session_id` directly on `documents` locks one PDF to one session and causes cascading deletion risks or duplicate Supabase Storage uploads if a student wants the same syllabus PDF in two sessions. A join table supports "From Library" attachment cleanly and lets deleting a study session preserve the uploaded PDF in the **Documents** library.

3. **How do you prevent a malicious client from attaching another user's document UUID to their own study session?**
   - During `POST /api/study-sessions` and `POST /api/study-sessions/:id/documents`, the backend validates UUID format with Zod and queries `public.documents` filtered by `AND user_id = $2` using `req.user.id` from the verified JWT (never from `req.body`), inside a database transaction (`withTransaction`) so any invalid/unowned ID triggers a rollback and HTTP `404`.

---

## Troubleshooting

See the project-wide [Central Troubleshooting Documentation](../troubleshooting.md).
