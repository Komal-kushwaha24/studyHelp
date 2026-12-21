# Permanent Account Deletion (`DELETE /api/auth/account`)

**Status:** IMPLEMENTED (Backend tests verified with mocked PostgreSQL & Storage client; frontend ESLint & Vite production build verified; live end-to-end verification requires running PostgreSQL migrations and Supabase Storage bucket `study-materials`)

This document describes StudyHelp's **Delete Account** feature, enabling an authenticated user to permanently remove their account, uploaded PDFs in Supabase Storage, PostgreSQL records, and local browser workspace state.

---

## Purpose & Why It Is Required

1. **Full User Data Erasure:** Deleting a user row in `public.users` cascades across relational tables (`ON DELETE CASCADE`), but PostgreSQL does not delete physical PDF binaries stored in the private `study-materials` Supabase Storage bucket or cached per-user workspace entries in the browser.
2. **Re-Authentication Security:** Account deletion is irreversible, so an active JWT alone is not sufficient — the user must re-enter and confirm their current password (verified via `bcrypt`) before any files or database records are deleted.

---

## Foreign-Key & Cascading Deletion Audit

All currently implemented user-owned tables in `supabase/migrations/` reference `public.users(id)` (directly or transitively) with `ON DELETE CASCADE`:

- `public.sessions` -> `user_id` -> `public.users(id) ON DELETE CASCADE`
- `public.refresh_tokens` -> `session_id` -> `public.sessions(id) ON DELETE CASCADE`
- `public.password_reset_tokens` -> `user_id` -> `public.users(id) ON DELETE CASCADE`
- `public.documents` -> `user_id` -> `public.users(id) ON DELETE CASCADE`
- `public.study_sessions` -> `user_id` -> `public.users(id) ON DELETE CASCADE`
- `public.study_session_documents` -> `study_session_id` -> `public.study_sessions(id) ON DELETE CASCADE` and `document_id` -> `public.documents(id) ON DELETE CASCADE`

*Note:* Document chunks, vector embeddings (`pgvector`), and AI tutor conversation tables are not yet implemented in the database migrations; no additional FK migration was required for existing tables.

---

## Architecture & Important Decisions

### 1. Storage-First Batched Deletion with Safe Retries
- Located in [auth.controller.js](../../backend/src/controllers/auth.controller.js) (`createDeleteAccountController` and `removeUserStorageFilesInBatches`):
  1. **JWT & Password Confirmation:** Reads `userId` exclusively from `req.user.id` (`authenticate` middleware) and validates `{ password }` via strict Zod schema [deleteAccount.schema.js](../../backend/src/validation/deleteAccount.schema.js) (rejecting extra fields like `userId`). Verifies `password` against `users.password_hash` via `verifyPassword` (`bcrypt`).
  2. **HTTP `403` vs `401` on Wrong Password:** Returns HTTP `403` (`"Incorrect password."`) when the confirmation password is wrong so the frontend's `authFetch` interceptor (`401` refresh-token rotation) does not log the user out or lose the confirmation modal error state, while genuine expired JWTs (`401` from `authenticate`) still refresh cleanly.
  3. **Prefix Isolation & Batching (`100` objects/call):** Queries `documents` filtered by `WHERE user_id = $1`, verifies every `storage_path` begins with `${userId}/`, and deletes files through Supabase Storage (`storage.from(bucketName).remove(batchPaths)`). Never deletes directly from `storage.objects`.
  4. **Partial Failure & Retry Safety:** Immediately deletes the `documents` rows belonging to each Storage batch that succeeded, **before** running the final `DELETE FROM users` transaction. If Batch 1 succeeds and Batch 2 fails, `public.users` remains intact so the user can retry safely without broken `documents` rows pointing to deleted Storage files.
  5. **Final Transactional Delete:** Locks the `users` row (`FOR UPDATE`), re-checks for any concurrently uploaded `documents` for `user_id`, deletes them from Storage if found, deletes the `users` row (`ON DELETE CASCADE`), and clears the HttpOnly `refreshToken` cookie.

### 2. Frontend Confirmation Modal & State Cleanup
- **Settings UI ([settings-page.jsx](../../frontend/src/components/notewise/settings-page.jsx)):** Adds a **Delete Account** section opening a confirmation modal titled *"Delete your account permanently?"* with the permanent erasure warning, current password field + visibility toggle, disabled submit until password is entered, loading indicator, and inline API error display.
- **Auth & Cache Cleanup ([auth-context.jsx](../../frontend/src/components/notewise/auth-context.jsx), [app-state.jsx](../../frontend/src/components/notewise/app-state.jsx)):**
  - `deleteAccount({ password })` calls `DELETE /api/auth/account` via `authFetch`, then invokes `clearAuthState()`.
  - `clearWorkspaceStorageForUser(userId)` deletes `studyhelp-workspace-v2:<userId>` from `localStorage` and `scopeCache`.
  - Switching `scopeId` to `'guest'` unmounts the previous `ScopedAppStateProvider`, `DocumentsProvider`, and `StudySessionsProvider` tree, and `navigate('/login', { replace: true, state: { notice } })` prevents browser Back navigation from exposing prior user data (`ProtectedRoute` redirects to `/login`).

---

## Files Created & Modified

- [deleteAccount.schema.js](../../backend/src/validation/deleteAccount.schema.js) — Strict Zod schema for `{ password }`.
- [auth.controller.js](../../backend/src/controllers/auth.controller.js) — Added `createDeleteAccountController` / `deleteAccount` and `removeUserStorageFilesInBatches`.
- [auth.routes.js](../../backend/src/routes/auth.routes.js) — Registered `DELETE /api/auth/account`.
- [delete-account.test.js](../../backend/test/delete-account.test.js) — Unit & route tests covering auth, validation, wrong password, batched Storage deletion, partial failure + retry, DB rollback, cascading cleanup, repeated deletes, and User A / User B isolation.
- [app-state.jsx](../../frontend/src/components/notewise/app-state.jsx) — Exported `clearWorkspaceStorageForUser`.
- [auth-context.jsx](../../frontend/src/components/notewise/auth-context.jsx) — Added `deleteAccount` action to `AuthProvider`.
- [settings-page.jsx](../../frontend/src/components/notewise/settings-page.jsx) — Added Delete Account card and confirmation modal.
- [auth.jsx](../../frontend/src/components/notewise/auth.jsx) — Renders post-deletion `location.state.notice` banner on `/login`.

---

## API Reference

- **Endpoint:** `DELETE /api/auth/account`
- **Auth:** `Authorization: Bearer <accessToken>` (`authenticate` middleware)
- **Body:** `{ "password": "<current_password>" }`
- **Responses:**
  - `200`: `{ "success": true, "message": "Account deleted permanently." }` (clears `refreshToken` cookie)
  - `400`: Validation error (missing password or unexpected fields such as `userId`)
  - `401`: Missing, invalid, or expired access JWT
  - `403`: `{ "success": false, "message": "Incorrect password." }`
  - `404`: `{ "success": false, "message": "Account not found." }` (e.g., repeated deletion after account removal)
  - `500`: Storage or database error (account row preserved so retry remains possible)

---

## Actual Testing Performed

- **Backend suite (`npm --prefix studyHelp\backend test`):** Verified with mocked PostgreSQL and Supabase Storage helpers in [delete-account.test.js](../../backend/test/delete-account.test.js).
- **Frontend checks (`npm --prefix studyHelp\frontend run lint` & `npm --prefix studyHelp\frontend run build`):** Verified clean ESLint and Vite build.
- **Live Supabase test:** Pending manual execution against a live Supabase project with `study-materials` bucket and all SQL migrations applied.

---

## Troubleshooting

See [Central Troubleshooting Documentation](../troubleshooting.md).
