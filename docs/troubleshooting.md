# StudyHelp – Central Troubleshooting Documentation

This document is the single central troubleshooting history for the entire **StudyHelp** project. It records actual technical issues, errors, unexpected behaviour, root causes, and resolutions encountered during development, debugging, testing, and integration across all features.

## Recording Rules

- Record only real issues encountered in the project.
- Never invent error messages, root causes, solutions, or test results.
- Preserve exact error messages whenever available.
- Write `Root cause not confirmed` if the root cause is not yet confirmed.
- Write `Verification pending` if a fix has not been tested yet.
- Never remove or overwrite historical entries; append updates or related evidence instead.
- Never include secrets, passwords, API keys, access tokens, or database credentials.

### Entry Template

For every issue, record:

1. **Issue ID:** Unique identifier
2. **Feature:** Affected StudyHelp feature
3. **Problem:** What happened
4. **Error Message:** Exact error message or unexpected behaviour
5. **Location:** File paths, API endpoints, database tables, or components
6. **Root Cause:** Confirmed reason behind the issue
7. **Solution:** Change that resolved the issue
8. **Files Changed:** Files modified to fix it
9. **Verification:** Actual tests performed and their results
10. **Learning:** Key takeaway for developers

---

## Authentication

### Registration

#### AUTH-REG-001: Database error wrapper masked PostgreSQL unique violation code `23505`

1. **Issue ID:** `AUTH-REG-001`
2. **Feature:** Authentication — User Registration (`POST /api/auth/register`)
3. **Problem:** During implementation of the user registration API, the PostgreSQL `query()` wrapper caught every database error and replaced it with a plain generic `Error` without retaining the PostgreSQL error code. Because of this, the registration controller and Express error handler could not identify PostgreSQL unique constraint violation code `23505` (such as on concurrent duplicate email inserts) and map it to an HTTP `409` duplicate-email response.
4. **Error Message:** `"Database query failed."` thrown by `query()` without `error.code` (preventing detection of PostgreSQL error code `23505` from `users_email_unique_idx`).
5. **Location:**
   - [backend/src/config/database.js](../backend/src/config/database.js) (`query`)
   - [backend/src/controllers/auth.controller.js](../backend/src/controllers/auth.controller.js) (`createRegisterController`, `register`)
   - [backend/src/middleware/errorHandler.js](../backend/src/middleware/errorHandler.js) (`errorHandler`)
   - [backend/src/server.js](../backend/src/server.js)
   - Endpoint: `POST /api/auth/register`
   - Database table / index: `public.users` (`users_email_unique_idx`)
6. **Root Cause:** The initial `query()` implementation in `backend/src/config/database.js` used a bare `catch` block (`catch { throw new Error("Database query failed."); }`) to keep raw database messages, SQL text, and credentials out of errors. While hiding sensitive details was intentional, discarding `error.code` prevented downstream error handling from distinguishing unique violations (`23505`) from unexpected database errors.
7. **Solution:**
   - Updated `query()` in [backend/src/config/database.js](../backend/src/config/database.js) to throw a generic `safeError = new Error("Database query failed.")` while copying `error.code` onto `safeError` only when `typeof error?.code === "string"`. Raw database messages, SQL text, credentials, and connection details are still omitted.
   - Added centralized error-handling middleware in [backend/src/middleware/errorHandler.js](../backend/src/middleware/errorHandler.js) and mounted it in [backend/src/server.js](../backend/src/server.js) to map `error?.code === "23505"` to HTTP `409` (`{ "success": false, "message": "Email is already registered." }`) and unexpected errors to HTTP `500` (`{ "success": false, "message": "An unexpected error occurred." }`).
   - Kept the email pre-check in [backend/src/controllers/auth.controller.js](../backend/src/controllers/auth.controller.js) alongside database `23505` handling for concurrent inserts.
8. **Files Changed:**
   - [backend/src/config/database.js](../backend/src/config/database.js)
   - [backend/src/middleware/errorHandler.js](../backend/src/middleware/errorHandler.js)
   - [backend/src/controllers/auth.controller.js](../backend/src/controllers/auth.controller.js)
   - [backend/src/server.js](../backend/src/server.js)
   - [backend/test/database.test.js](../backend/test/database.test.js)
   - [backend/test/auth-registration.test.js](../backend/test/auth-registration.test.js)
9. **Verification:**
   - Executed `npm test` (`node --test`) in `backend/`: 44 of 44 tests passed (`0` failed), including:
     - `query preserves PostgreSQL unique violation code without details` in [backend/test/database.test.js](../backend/test/database.test.js)
     - `duplicate email is handled as HTTP 409`, `concurrent duplicate insert is mapped to HTTP 409`, and `unexpected database errors return safe HTTP 500` in [backend/test/auth-registration.test.js](../backend/test/auth-registration.test.js)
   - Scope note: The test suite uses mocked/fake database pools and dependencies; live PostgreSQL/Supabase registration execution was not verified in this test run.
10. **Learning:**
    - Credential-safe database error wrappers should hide raw messages, SQL statements, and connection details while preserving safe PostgreSQL error codes (such as `23505`) so API error handlers can map known error states cleanly.
    - Application-level duplicate pre-checks improve response clarity for sequential requests, but the database unique constraint plus `23505` handling is essential for concurrent requests.

### Login

_No issues recorded yet._

### Sessions

_No issues recorded yet._

### Tokens

_No issues recorded yet._

---

## PDF Management

### Upload

#### PDF-UPLOAD-001: Postman `POST /api/documents` returned HTTP `500` due to `SUPABASE_URL` `/rest/v1/` path, bucket name typo (`study-materails`), and silent server-side error handling

1. **Issue ID:** `PDF-UPLOAD-001`
2. **Feature:** PDF Management — Document Upload API (`POST /api/documents`)
3. **Problem:** During live Postman testing against `/api/documents`, requests returned HTTP `500` with `{"success": false, "message": "An unexpected error occurred."}` and no diagnostic message appeared in the backend console to explain why Storage failed.
4. **Error Message:**
   - Client response: HTTP `500` — `{"success": false, "message": "An unexpected error occurred."}`
   - Direct Supabase Storage probe with configured `SUPABASE_URL`: `PGRST125 Invalid path specified in request URL`
   - Direct Supabase Storage probe against root project origin for `study-materials`: `404 Bucket not found` (existing bucket in Supabase Storage was listed as `study-materails`)
5. **Location:**
   - [backend/src/config/supabase.js](../backend/src/config/supabase.js) (`validateSupabaseConfig`, `getSupabaseClient`)
   - [backend/src/controllers/document.controller.js](../backend/src/controllers/document.controller.js) (`uploadDocument`, `deleteDocument`)
   - [backend/src/middleware/errorHandler.js](../backend/src/middleware/errorHandler.js) (`errorHandler`)
   - `backend/.env` (`SUPABASE_URL`, unversioned local env file) and Supabase Storage dashboard bucket configuration
   - Endpoint: `POST /api/documents`
6. **Root Cause:**
   - `SUPABASE_URL` in local `backend/.env` included the `/rest/v1/` path (the PostgREST endpoint URL rather than the Supabase project root URL). Because `@supabase/supabase-js` appends `/storage/v1/...` to `SUPABASE_URL`, Storage API requests hit `/rest/v1/storage/v1/...` and failed in PostgREST with `PGRST125`.
   - When probing the root project origin, the `study-materials` bucket did not exist (`404 Bucket not found`) because the bucket created in Supabase Storage had a spelling mismatch (`study-materails`).
   - Meanwhile, `validateSupabaseConfig()` only checked `http:`/`https:` protocol and allowed paths on `SUPABASE_URL`, `document.controller.js` discarded `uploadError.message` and `uploadError.statusCode`, and `errorHandler.js` returned HTTP `500` without logging a credential-safe server-side summary.
7. **Solution:**
   - Updated `validateSupabaseConfig()` in [backend/src/config/supabase.js](../backend/src/config/supabase.js) to reject non-root paths, query strings, and hashes on `SUPABASE_URL` (`"SUPABASE_URL must be the Supabase project root URL without a path, query, or hash."`) and normalize a trailing slash via `parsed.origin`.
   - Updated singleton initialization in [backend/src/config/supabase.js](../backend/src/config/supabase.js) to warn safely on startup if Storage config is invalid (so unrelated auth routes and unit tests keep working) while throwing that exact config error when `getSupabaseClient()` is called on document routes.
   - Updated `uploadDocument` and `deleteDocument` in [backend/src/controllers/document.controller.js](../backend/src/controllers/document.controller.js) to attach Storage `message` and `statusCode` onto the thrown `Error`.
   - Updated `errorHandler()` in [backend/src/middleware/errorHandler.js](../backend/src/middleware/errorHandler.js) to log `{ method, path, code, statusCode, message }` via `console.error` (never headers, cookies, body, or credentials) before returning the safe HTTP `500` JSON response.
   - Manual user steps still required outside code: remove `/rest/v1/` from `SUPABASE_URL` in `backend/.env`, and create a private `study-materials` bucket (`20 MB` limit, `application/pdf`) in Supabase Storage (removing or ignoring `study-materails`).
8. **Files Changed:**
   - [backend/src/config/supabase.js](../backend/src/config/supabase.js)
   - [backend/src/controllers/document.controller.js](../backend/src/controllers/document.controller.js)
   - [backend/src/middleware/errorHandler.js](../backend/src/middleware/errorHandler.js)
   - [backend/test/supabase-config.test.js](../backend/test/supabase-config.test.js)
   - [backend/test/documents.test.js](../backend/test/documents.test.js)
9. **Verification:**
   - Live diagnostic probe (read-only, secrets redacted) confirmed PostgreSQL connectivity and existence of `public.users` and `public.documents`, while reproducing `PGRST125 Invalid path specified in request URL` from `/rest/v1/` on `SUPABASE_URL` and `404 Bucket not found` for `study-materials` (bucket list showed `study-materails`).
   - Executed `npm --prefix studyHelp\backend test`: `125` of `125` tests passed (`0` failed), including mocked unit tests for `/rest/v1/` URL rejection, trailing-slash normalization, and Storage error forwarding (`404` `Bucket not found`) with safe HTTP `500` JSON responses.
   - Live Postman verification of `POST /api/documents` after fixing `backend/.env` and creating the `study-materials` bucket is **Verification pending** (developer must apply the two manual config fixes first).
10. **Learning:**
    - `SUPABASE_URL` must always be the bare project origin (`https://<project-ref>.supabase.co`), not the `/rest/v1/` Data API URL.
    - Never swallow upstream error details completely on the server side: keep HTTP `500` client responses generic, but log non-secret diagnostic fields (`method`, `path`, `code`, `statusCode`, `message`) so Postman failures are immediately actionable.

### Processing

_No issues recorded yet._

### Text Extraction

_No issues recorded yet._

---

## RAG Pipeline

### Chunking

_No issues recorded yet._

### Embeddings

_No issues recorded yet._

### Vector Storage

_No issues recorded yet._

### Retrieval

_No issues recorded yet._

### Context Construction

_No issues recorded yet._

---

## AI Features

### Chat

_No issues recorded yet._

### Notes Generation

_No issues recorded yet._

### Quiz Generation

#### QUIZ-GEN-001: Quiz generation latency caused by unbounded Gemini thinking overhead, 30s timeout retries, and fixed 4500-token context

1. **Issue ID:** `QUIZ-GEN-001`
2. **Feature:** AI Features — Quiz Generation (`POST /api/quizzes/generate`)
3. **Problem:** Triggering `POST /api/quizzes/generate` from the frontend UI took noticeably too long to complete.
4. **Error Message:** No error thrown on the happy path; excessive end-to-end request duration observed during quiz generation using the default LLM configuration (`gemini-3-flash-preview`).
5. **Location:**
   - [backend/src/providers/gemini.provider.js](../backend/src/providers/gemini.provider.js) (`withRetry`, `generateStructuredJson`)
   - [backend/src/services/quiz/quizGeneration.service.js](../backend/src/services/quiz/quizGeneration.service.js) (`generateQuizQuestions`, `generateQuizFromDocument`)
   - [backend/src/services/quiz/promptConfig.js](../backend/src/services/quiz/promptConfig.js) (`buildQuizGenerationPrompt`)
   - [backend/src/config/rag.js](../backend/src/config/rag.js) (`DEFAULT_LLM_MODEL = "gemini-3-flash-preview"`)
   - Endpoint: `POST /api/quizzes/generate`
6. **Root Cause:**
   - `generateStructuredJson` invoked `gemini-3-flash-preview` without a `thinkingConfig`, allowing default internal chain-of-thought reasoning to emit large volumes of thinking tokens before generating the structured JSON array of 10–30 questions.
   - `generateStructuredJson` reused `embeddingTimeoutMs` (`30_000` ms) and `embeddingMaxRetries` (`3`) inside `withRetry`, causing slow structured generations exceeding 30s to abort with `TimeoutError` and retry up to 3 additional times from scratch.
   - `generateQuizFromDocument` always applied the full `4500`-token `DEFAULT_QUIZ_CONTEXT_TOKEN_BUDGET` regardless of quiz length (10–30 questions), and prompts allowed multi-sentence explanations.
7. **Solution:**
   - Updated `withRetry` and `generateStructuredJson` in [backend/src/providers/gemini.provider.js](../backend/src/providers/gemini.provider.js) to accept optional `thinkingConfig`, raise default structured-JSON `timeoutMs` to `Math.max(embeddingTimeoutMs, 60_000)`, and bound structured generation retries via `maxRetries = 1` (leaving embedding retry behavior untouched).
   - Added `resolveQuizThinkingConfig(model, difficulty)` in [backend/src/services/quiz/quizGeneration.service.js](../backend/src/services/quiz/quizGeneration.service.js) to pass `{ thinkingLevel: "minimal" }` (`"low"` for `hard`) on `gemini-3*` models and `{ thinkingBudget: 0 }` (`512` for `hard`) on `gemini-2.5*` models, and passed `maxRetries: 1` with `DEFAULT_QUIZ_GENERATION_TIMEOUT_MS = 60_000`.
   - Scaled the default quiz context budget in [backend/src/services/quiz/quizGeneration.service.js](../backend/src/services/quiz/quizGeneration.service.js) by question count when neither caller nor `QUIZ_CONTEXT_TOKEN_BUDGET` overrides it (`2400` for `10`, `3000` for `15`, `3600` for `20`, `4500` for `25`–`30`).
   - Tightened explanation brevity guidance in [backend/src/services/quiz/promptConfig.js](../backend/src/services/quiz/promptConfig.js) (`one brief sentence (max ~25 words)`).
8. **Files Changed:**
   - [backend/src/providers/gemini.provider.js](../backend/src/providers/gemini.provider.js)
   - [backend/src/services/quiz/quizGeneration.service.js](../backend/src/services/quiz/quizGeneration.service.js)
   - [backend/src/services/quiz/promptConfig.js](../backend/src/services/quiz/promptConfig.js)
   - [backend/test/gemini-provider.test.js](../backend/test/gemini-provider.test.js)
   - [backend/test/quiz-generation.test.js](../backend/test/quiz-generation.test.js)
9. **Verification:**
   - Executed `npm --prefix studyHelp\backend test`: `205` of `205` unit/integration tests passed (`0` failed, `0` skipped) using mocked Gemini SDK clients, including `resolveQuizThinkingConfig` and `generateStructuredJson` `thinkingConfig`/`maxRetries` tests.
   - Live browser timing against restarted Express + real Gemini API: Verification pending (requires restarting local backend server and generating a live quiz).
10. **Learning:**
    - Structured JSON extraction/generation workloads on reasoning-capable Gemini models (`gemini-3*`, `gemini-2.5*`) should explicitly set low/minimal `thinkingConfig` and separate LLM timeouts/retry bounds from embedding defaults (`embeddingTimeoutMs` / `embeddingMaxRetries`) so long reasoning does not stall responses or trigger repeated 30s timeout loops.

### Flashcards

#### FC-VAL-001: Circular ESM import threw `ReferenceError: Cannot access 'FLASHCARD_COUNTS' before initialization`

1. **Issue ID:** `FC-VAL-001`
2. **Feature:** AI Features — Flashcards Validation (`flashcard.schema.js`)
3. **Problem:** Running the Flashcards Phase 3 tests failed immediately on module import before any test executed.
4. **Error Message:** `ReferenceError: Cannot access 'FLASHCARD_COUNTS' before initialization` at `backend/src/validation/flashcard.schema.js:16:38`.
5. **Location:**
   - [backend/src/validation/flashcard.schema.js](../backend/src/validation/flashcard.schema.js)
   - [backend/src/services/flashcards/flashcardGeneration.service.js](../backend/src/services/flashcards/flashcardGeneration.service.js)
6. **Root Cause:** `flashcard.schema.js` imported `FLASHCARD_COUNTS` from `flashcardGeneration.service.js`, while `flashcardGeneration.service.js` imported `validateGeneratedFlashcardsPayload` from `flashcard.schema.js`, creating an ESM circular dependency evaluated in the Temporal Dead Zone.
7. **Solution:** Moved `export const FLASHCARD_COUNTS = Object.freeze([10, 15, 20, 30]);` into [backend/src/validation/flashcard.schema.js](../backend/src/validation/flashcard.schema.js) and re-exported `FLASHCARD_COUNTS` from [backend/src/services/flashcards/flashcardGeneration.service.js](../backend/src/services/flashcards/flashcardGeneration.service.js) to break the cycle while keeping existing imports intact.
8. **Files Changed:**
   - [backend/src/validation/flashcard.schema.js](../backend/src/validation/flashcard.schema.js)
   - [backend/src/services/flashcards/flashcardGeneration.service.js](../backend/src/services/flashcards/flashcardGeneration.service.js)
9. **Verification:**
   - Executed `node --test studyHelp\backend\test\flashcard-generation.test.js studyHelp\backend\test\flashcard-validation.test.js --test-reporter=spec`: `7` of `7` tests passed (`0` failed, `0` skipped).
10. **Learning:**
    - Keep shared domain constants (like allowed counts) in leaf schema/config modules rather than importing them back from service modules that depend on those schemas.

---

## Frontend

### API Integration

_No issues recorded yet._

### State Management

#### FE-STATE-001: Multi-user data leaked on shared browser via global `localStorage` key and un-keyed `DocumentsProvider` state

1. **Issue ID:** `FE-STATE-001`
2. **Feature:** Multi-User Data Isolation (Authentication, Documents Library, Study Sessions, AI Notes, MissT Tutor UI)
3. **Problem:** When User A logged out and User B logged in on the same PC/browser, User B could see User A's Study Sessions (`Recents`, `Dashboard`), attached document links, saved `AI Notes` / `MissT Tutor` session chats, and cached `DocumentsProvider` list during user switches instead of strict per-user isolation.
4. **Error Message:** Cross-account workspace state leak across sequential logins in the same browser (`localStorage` key `studyhelp-workspace-v2` shared across accounts, plus stale `DocumentsProvider` state when transitioning between `userA` and `userB`).
5. **Location:**
   - [frontend/src/components/notewise/app-state.jsx](../frontend/src/components/notewise/app-state.jsx) (`AppStateProvider`, `ScopedAppStateProvider`)
   - [frontend/src/components/notewise/documents-context.jsx](../frontend/src/components/notewise/documents-context.jsx) (`DocumentsProvider`)
   - [frontend/src/App.jsx](../frontend/src/App.jsx) (provider nesting order)
6. **Root Cause:**
   - `AppStateProvider` persisted all workspace data (`courses`, `courseContents`, `documentSessions`, `activeDocumentId`, `quizzes`, `flashcardDecks`, `profile`) under a single global `localStorage` key (`studyhelp-workspace-v2`) with no `user.id` scoping, and sat outside `AuthProvider` so it did not reset or switch scope on logout/login.
   - `DocumentsProvider` stored `documentsState` and `hasLoaded` without binding them to the active `user.id`, so logging in as User B in the same SPA session did not immediately discard User A's cached documents before the new `GET /api/documents` response returned.
7. **Solution:**
   - Moved `AuthProvider` outside `AppStateProvider` in [frontend/src/App.jsx](../frontend/src/App.jsx).
   - Scoped `localStorage` in [frontend/src/components/notewise/app-state.jsx](../frontend/src/components/notewise/app-state.jsx) per authenticated `user.id` (`studyhelp-workspace-v2:<userId>`, or `:guest` when signed out), mounted `ScopedAppStateProvider` with `key={scopeId}` so React swaps user workspaces atomically, and removed any legacy shared `studyhelp-workspace-v2` entry.
   - Updated `DocumentsProvider` in [frontend/src/components/notewise/documents-context.jsx](../frontend/src/components/notewise/documents-context.jsx) to bind cached `{ userId, docs, error }` to `user.id`, returning `[]` and `isLoading = true` immediately on user change until that user's `/api/documents` response arrives.
   - Added a backend multi-user integration test in [backend/test/documents.test.js](../backend/test/documents.test.js) verifying that User B receives `0` of User A's docs from `GET /api/documents` and HTTP `404` on `GET`, `GET /file`, `PATCH`, and `DELETE` for User A's document IDs.
8. **Files Changed:**
   - [frontend/src/App.jsx](../frontend/src/App.jsx)
   - [frontend/src/components/notewise/app-state.jsx](../frontend/src/components/notewise/app-state.jsx)
   - [frontend/src/components/notewise/documents-context.jsx](../frontend/src/components/notewise/documents-context.jsx)
   - [backend/test/documents.test.js](../backend/test/documents.test.js)
9. **Verification:**
   - Executed `npm --prefix studyHelp\backend test`: `132` of `132` tests passed (`0` failed), including the new `multi-user isolation` test using mocked DB/Storage.
   - Executed `npm --prefix studyHelp\frontend run lint` (`0` errors, `0` warnings) and `npm --prefix studyHelp\frontend run build` (`vite build` succeeded in `15.22s`).
   - Live two-account browser switching check against running backend/Supabase: **Verification pending**.
10. **Learning:**
    - Backend SQL `WHERE user_id = $1` protects database rows across PCs and browsers, but frontend stores (`localStorage` and React context caches) must also be explicitly keyed by `user.id` and placed inside `AuthProvider` so shared browsers on the same PC never leak another account's UI state.

### UI Issues

#### UI-SIDEBAR-001: Unwanted horizontal scrollbar below `Recents` caused hover blinking

1. **Issue ID:** `UI-SIDEBAR-001`
2. **Feature:** Frontend — Sidebar Navigation & `Recents` List
3. **Problem:** A horizontal scrollbar ("slider") appeared at the bottom of the sidebar `Recents` list, and hovering over links near it caused the sidebar UI to blink repeatedly.
4. **Error Message:** Unexpected visual behaviour: horizontal scrollbar appearing under `Recents` with rapid hover flicker/blinking when moving the cursor over items.
5. **Location:**
   - [frontend/src/styles/globals.css](../frontend/src/styles/globals.css) (`.sidebar`, `.side-link:hover`)
   - [frontend/src/components/notewise/shared.jsx](../frontend/src/components/notewise/shared.jsx) (`Workspace` -> `Recents` list container)
6. **Root Cause:** `.side-link:hover` applied `transform: translateX(3px)`, nudging hovered items 3px past the container width inside a `overflowY: 'auto'` box without `overflow-x: hidden`. Showing the horizontal scrollbar shifted the container's bottom edge and cursor target boundary, repeatedly toggling `:hover` on and off.
7. **Solution:**
   - Added `overflow-x: hidden` to `.sidebar` and removed `transform: translateX(3px)` from `.side-link:hover` in [frontend/src/styles/globals.css](../frontend/src/styles/globals.css).
   - Added `overflowX: 'hidden'` on the `Recents` scroll container and `flex: 1; minWidth: 0` on row labels in [frontend/src/components/notewise/shared.jsx](../frontend/src/components/notewise/shared.jsx) so titles truncate without horizontal overflow.
8. **Files Changed:**
   - [frontend/src/styles/globals.css](../frontend/src/styles/globals.css)
   - [frontend/src/components/notewise/shared.jsx](../frontend/src/components/notewise/shared.jsx)
9. **Verification:**
   - Executed `npm --prefix studyHelp\frontend run lint` (`0` errors, `0` warnings) and `npm --prefix studyHelp\frontend run build` (`vite build` succeeded in `13.56s`).
10. **Learning:**
    - Never apply horizontal `translateX` shifts on `:hover` inside `overflow-y: auto` scroll containers unless `overflow-x: hidden` is explicitly set, as scrollbar appearance/disappearance causes hover flicker loops.

#### UI-MODAL-001: Modal `useEffect` depending on `onClose` stole input focus on every keystroke

1. **Issue ID:** `UI-MODAL-001`
2. **Feature:** Delete Account Modal / Reusable `Modal` UI Component
3. **Problem:** Users could not type their current password inside the Delete Account confirmation modal in Profile Settings; typing or clicking into the password input caused focus to jump away immediately.
4. **Error Message:** Unexpected UI behaviour: password input loses focus on mount and on every character change when parent state updates re-create the `onClose` callback prop.
5. **Location:**
   - [frontend/src/components/ui/modal.jsx](../frontend/src/components/ui/modal.jsx) (`Modal`)
   - [frontend/src/components/notewise/settings-page.jsx](../frontend/src/components/notewise/settings-page.jsx) (`SettingsPage`)
6. **Root Cause:** `Modal` included `onClose` in its focus-management `useEffect(..., [onClose])` dependency array and unconditionally called `dialogRef.current?.focus()`. Passing an inline `onClose` arrow function caused every parent state update (`setDeletePassword`) to run effect cleanup (`previouslyFocused.focus()`) and re-run `dialogRef.current?.focus()`, stealing focus away from `<input id="delete-account-password">`.
7. **Solution:**
   - Updated [frontend/src/components/ui/modal.jsx](../frontend/src/components/ui/modal.jsx) to store `onClose` in `onCloseRef`, run the focus/Escape-key `useEffect` only once on mount (`[]`), and focus `dialogRef.current` only when focus is not already inside the modal (`!dialogRef.current.contains(document.activeElement)`).
   - Memoized `closeDeleteModal` with `useCallback` in [frontend/src/components/notewise/settings-page.jsx](../frontend/src/components/notewise/settings-page.jsx).
8. **Files Changed:**
   - [frontend/src/components/ui/modal.jsx](../frontend/src/components/ui/modal.jsx)
   - [frontend/src/components/notewise/settings-page.jsx](../frontend/src/components/notewise/settings-page.jsx)
9. **Verification:**
   - Executed `npm --prefix studyHelp\frontend run lint` (`0` errors, `0` warnings), `npm --prefix studyHelp\frontend run build` (`vite build` succeeded, `2725` modules transformed), and `smoke.mjs` SSR render check (`19` components passed).
   - Live browser typing test inside the modal: **Verification pending**.
10. **Learning:**
    - Reusable dialog/modal components must never put callback props like `onClose` into a focus-restoration `useEffect` dependency array; keep the latest callback in a `useRef` and focus the dialog container only when an autofocused child does not already own focus.

#### UI-COURSE-MISST-001: MissT Tutor sidebar and duplicate `source-pills` rendered inside Study Session Quizzes and Flashcards tabs

1. **Issue ID:** `UI-COURSE-MISST-001`
2. **Feature:** Frontend — Study Session Workspace (`/courses/:courseId/quizzes`, `/courses/:courseId/flashcards`)
3. **Problem:** Opening Quizzes or Flashcards inside a Study Session displayed the MissT Tutor right sidebar, the `Hide/Show MissT Tutor` toggle, and the duplicate `source-pills` strip beside the Quiz/Flashcard studios, squeezing both views.
4. **Error Message:** Unexpected layout behaviour: split-pane `<MissTAIPanel />` remained visible on `quizzes` and `flashcards` child routes of `CourseShell`.
5. **Location:**
   - [frontend/src/components/notewise/course-pages.jsx](../frontend/src/components/notewise/course-pages.jsx) (`CourseShell`)
6. **Root Cause:** `CourseShell` rendered the `course-split` grid, `source-pills`, and `<MissTAIPanel />` unconditionally for every nested route under `/courses/:courseId/*`.
7. **Solution:** Added `isFullWidthTab = activeTab === 'quizzes' || activeTab === 'flashcards'` in [frontend/src/components/notewise/course-pages.jsx](../frontend/src/components/notewise/course-pages.jsx) to hide the `Hide/Show MissT Tutor` button, `source-pills`, and `<MissTAIPanel />` on those two tabs while rendering them full width. `Original Document` and `AI Notes` tabs keep MissT Tutor unchanged.
8. **Files Changed:**
   - [frontend/src/components/notewise/course-pages.jsx](../frontend/src/components/notewise/course-pages.jsx)
9. **Verification:**
   - Executed `npm --prefix studyHelp\frontend run lint` (`0` errors; existing `eslint-plugin-react` React-version warning only) and `npm --prefix studyHelp\frontend run build` (`vite build` succeeded, `2730` modules transformed in `1m 29s`).
10. **Learning:**
    - Layout shells hosting mixed workspace modes (document reading vs. standalone tools like Quizzes/Flashcards) should gate auxiliary panels explicitly by active tab instead of assuming every child route wants a split-pane view.

---

## Backend

### API Errors

_No issues recorded yet. (See [AUTH-REG-001](#auth-reg-001-database-error-wrapper-masked-postgresql-unique-violation-code-23505) under Authentication > Registration for unique-violation code mapping in `errorHandler.js`.)_

### Middleware

_No issues recorded yet._

### Database

_(See also [AUTH-REG-001](#auth-reg-001-database-error-wrapper-masked-postgresql-unique-violation-code-23505) under Authentication > Registration for PostgreSQL `query()` error-code preservation in `database.js`.)_

#### SESSION-ISO-001: Quizzes and Flashcards overlapped across multiple Study Sessions for the same user

1. **Issue ID:** `SESSION-ISO-001`
2. **Feature:** Quizzes, Flashcards & Study Sessions (Backend + Frontend + PostgreSQL)
3. **Problem:** When one user had two Study Sessions (including sharing the same uploaded PDF via `study_session_documents`), switching sessions still displayed quizzes and flashcard decks generated in the other session.
4. **Error Message:** Unexpected cross-session visibility behaviour (no thrown error): session-scoped queries returned all records for `(user_id, document_id)` or `user_id`.
5. **Location:**
   - [supabase/migrations/20261230153000_add_study_session_isolation.sql](../supabase/migrations/20261230153000_add_study_session_isolation.sql)
   - [backend/src/repositories/quiz.repository.js](../backend/src/repositories/quiz.repository.js)
   - [backend/src/repositories/flashcard.repository.js](../backend/src/repositories/flashcard.repository.js)
   - [backend/src/services/quiz/quiz.service.js](../backend/src/services/quiz/quiz.service.js)
   - [backend/src/services/flashcards/flashcard.service.js](../backend/src/services/flashcards/flashcard.service.js)
   - [backend/src/controllers/quiz.controller.js](../backend/src/controllers/quiz.controller.js)
   - [backend/src/controllers/flashcard.controller.js](../backend/src/controllers/flashcard.controller.js)
   - [frontend/src/components/notewise/shared.jsx](../frontend/src/components/notewise/shared.jsx)
   - [frontend/src/components/notewise/quizzes-page.jsx](../frontend/src/components/notewise/quizzes-page.jsx)
   - [frontend/src/components/notewise/flashcards-page.jsx](../frontend/src/components/notewise/flashcards-page.jsx)
6. **Root Cause:** `public.quizzes` and `public.flashcard_decks` had no `study_session_id` foreign key, and sidebar navigation links in `shared.jsx` always pointed to global `/quizzes` and `/flashcards`.
7. **Solution:**
   - Added additive migration [supabase/migrations/20261230153000_add_study_session_isolation.sql](../supabase/migrations/20261230153000_add_study_session_isolation.sql) adding `UNIQUE (user_id, id)` on `study_sessions`, nullable `study_session_id` on `quizzes` and `flashcard_decks` (`ON DELETE CASCADE`), and session-scoped indexes while preserving legacy `NULL` records.
   - Updated Quiz and Flashcard generation/list/history APIs to accept optional `studySessionId`, validate session ownership (`404`) and `study_session_documents` membership (`400`), persist `study_session_id`, and filter SQL queries when provided.
   - Updated sidebar links in `shared.jsx` to route to `/courses/:courseId/quizzes` and `/courses/:courseId/flashcards` when inside a study session, and forwarded `studySessionId` from both frontend pages.
8. **Files Changed:**
   - [supabase/migrations/20261230153000_add_study_session_isolation.sql](../supabase/migrations/20261230153000_add_study_session_isolation.sql)
   - [backend/src/validation/quiz.schema.js](../backend/src/validation/quiz.schema.js)
   - [backend/src/validation/flashcard.schema.js](../backend/src/validation/flashcard.schema.js)
   - [backend/src/repositories/quiz.repository.js](../backend/src/repositories/quiz.repository.js)
   - [backend/src/repositories/flashcard.repository.js](../backend/src/repositories/flashcard.repository.js)
   - [backend/src/services/quiz/quiz.service.js](../backend/src/services/quiz/quiz.service.js)
   - [backend/src/services/flashcards/flashcard.service.js](../backend/src/services/flashcards/flashcard.service.js)
   - [backend/src/controllers/quiz.controller.js](../backend/src/controllers/quiz.controller.js)
   - [backend/src/controllers/flashcard.controller.js](../backend/src/controllers/flashcard.controller.js)
   - [backend/test/session-isolation.test.js](../backend/test/session-isolation.test.js)
   - [frontend/src/components/notewise/shared.jsx](../frontend/src/components/notewise/shared.jsx)
   - [frontend/src/lib/quiz-api.js](../frontend/src/lib/quiz-api.js)
   - [frontend/src/components/notewise/quizzes-page.jsx](../frontend/src/components/notewise/quizzes-page.jsx)
   - [frontend/src/lib/flashcard-api.js](../frontend/src/lib/flashcard-api.js)
   - [frontend/src/components/notewise/flashcards-page.jsx](../frontend/src/components/notewise/flashcards-page.jsx)
9. **Verification:**
   - Executed `npm --prefix studyHelp\backend test`: `217` of `217` tests passed (`0` failed, `0` skipped), including [backend/test/session-isolation.test.js](../backend/test/session-isolation.test.js).
   - Executed `node --test studyHelp\frontend\test\flashcard-api.test.js studyHelp\frontend\test\quiz-api.test.js --test-reporter=spec`: `6` of `6` passed.
   - Executed `npm --prefix studyHelp\frontend run lint` (`0` errors) and `npm --prefix studyHelp\frontend run build` (`vite build` succeeded, `2730` modules transformed).
   - Live Supabase verification requires applying the migration (see `DB-MIG-42703` below).
10. **Learning:**
    - When a PDF can belong to multiple sessions via a join table (`study_session_documents`), document-level filtering is insufficient; resources created inside a session need an explicit `study_session_id` column and session-scoped SQL filters.

#### DB-MIG-42703: HTTP `500` with PostgreSQL error `42703` (`undefined_column`) on `/api/flashcards` and `/quiz-history`

1. **Issue ID:** `DB-MIG-42703`
2. **Feature:** Backend — Quizzes & Flashcards (`GET /api/documents/:documentId/quiz-history`, `GET /api/flashcards`)
3. **Problem:** After deploying/running the updated session-isolation backend code, live requests to `GET /api/documents/90e896e9-0e80-4b78-b3aa-e62d0dd486a9/quiz-history` and `GET /api/flashcards` returned HTTP `500`.
4. **Error Message:**
   - `Unhandled request error: { method: 'GET', path: '/api/documents/90e896e9-0e80-4b78-b3aa-e62d0dd486a9/quiz-history', code: '42703', statusCode: undefined, message: 'Database query failed.' }`
   - `Unhandled request error: { method: 'GET', path: '/api/flashcards', code: '42703', statusCode: undefined, message: 'Database query failed.' }`
5. **Location:**
   - [backend/src/repositories/quiz.repository.js](../backend/src/repositories/quiz.repository.js)
   - [backend/src/repositories/flashcard.repository.js](../backend/src/repositories/flashcard.repository.js)
   - [supabase/migrations/20261230153000_add_study_session_isolation.sql](../supabase/migrations/20261230153000_add_study_session_isolation.sql)
   - Database tables: `public.quizzes`, `public.flashcard_decks`
6. **Root Cause:** PostgreSQL error code `42703` (`undefined_column`) occurred because the updated SQL queries select `study_session_id`, while the additive migration [20261230153000_add_study_session_isolation.sql](../supabase/migrations/20261230153000_add_study_session_isolation.sql) had not yet been applied in the Supabase PostgreSQL database.
7. **Solution:** Run [supabase/migrations/20261230153000_add_study_session_isolation.sql](../supabase/migrations/20261230153000_add_study_session_isolation.sql) in the Supabase SQL Editor (preserving all existing rows with `study_session_id = NULL`).
8. **Files Changed:** None (manual database migration execution required outside code).
9. **Verification:** Verification pending (requires developer to execute the SQL migration in Supabase Dashboard and refresh the frontend).
10. **Learning:**
    - PostgreSQL error `42703` immediately signals a code-vs-schema mismatch (`undefined_column`), distinct from `42P01` (`undefined_table`). Always apply new additive SQL migrations before testing backend queries that select newly added columns.

#### DB-POOL-ECONNRESET: Intermittent `ECONNRESET` / `Database connection failed.` on Supabase PostgreSQL and partial session creation

1. **Issue ID:** `DB-POOL-ECONNRESET`
2. **Feature:** Backend Database Pool & Frontend Create Study Session Flow
3. **Problem:** Requests to `GET /api/study-sessions`, `POST /api/documents`, and `POST /api/study-sessions` intermittently failed with `ECONNRESET` or `Database connection failed.`. When PDF upload succeeded before `POST /api/study-sessions` failed, the PDF appeared in **Documents** (usable for Notes/Quiz/Flashcards) with no Study Session created, and retrying re-uploaded the PDF.
4. **Error Message:**
   - `Unhandled request error: { method: 'POST', path: '/api/documents', code: 'ECONNRESET', message: 'Database query failed.' }`
   - `Unhandled request error: { method: 'POST', path: '/api/study-sessions', code: undefined, message: 'Database connection failed.' }`
5. **Location:**
   - [backend/src/config/database.js](../backend/src/config/database.js) (`createPostgresPool`)
   - [frontend/src/lib/study-sessions-api.js](../frontend/src/lib/study-sessions-api.js) (`createSessionWithPendingUploads`)
   - [frontend/src/components/notewise/welcome-session-hub.jsx](../frontend/src/components/notewise/welcome-session-hub.jsx) (`CreateStudySessionFlow`)
6. **Root Cause:**
   - `poolConfig` in `database.js` lacked TCP `keepAlive`, `idleTimeoutMillis`, `connectionTimeoutMillis`, and `max`, allowing stale idle sockets to Supabase to be dropped silently by NAT/pooler and reused.
   - `CreateStudySessionFlow` stored uploaded `documentId`s only in a local array inside `handleContinueToWorkspace`, so a failed `createStudySession` call discarded the saved IDs and forced duplicate uploads on retry.
7. **Solution:**
   - Hardened `createPostgresPool` in [backend/src/config/database.js](../backend/src/config/database.js) with `max: 10`, `idleTimeoutMillis: 20_000`, `connectionTimeoutMillis: 10_000`, `keepAlive: true`, and `keepAliveInitialDelayMillis: 10_000` while preserving SSL verification (`rejectUnauthorized: true`), error masking, graceful shutdown, and **no blind write retries**.
   - Extracted `createSessionWithPendingUploads` in [frontend/src/lib/study-sessions-api.js](../frontend/src/lib/study-sessions-api.js) to track uploaded PDFs in `uploadedByKey`, reuse saved `documentId`s on retry (never re-uploading), deduplicate `documentIds`, and verify returned `study_session_documents` linkage before navigating.
   - Updated [frontend/src/components/notewise/welcome-session-hub.jsx](../frontend/src/components/notewise/welcome-session-hub.jsx) with `submittingRef` double-click guard, `"Saved in Documents"` badges, clear partial-failure alert, and a **Retry Session Creation** action.
8. **Files Changed:**
   - [backend/src/config/database.js](../backend/src/config/database.js)
   - [backend/test/database.test.js](../backend/test/database.test.js)
   - [backend/test/session-upload-flow.test.js](../backend/test/session-upload-flow.test.js)
   - [frontend/src/lib/study-sessions-api.js](../frontend/src/lib/study-sessions-api.js)
   - [frontend/src/components/notewise/welcome-session-hub.jsx](../frontend/src/components/notewise/welcome-session-hub.jsx)
9. **Verification:**
   - Executed `npm --prefix studyHelp\backend test`: `238` of `238` tests passed (`0` failed), including pool resilience checks and `createSessionWithPendingUploads` retry/partial-failure/association-verification tests.
   - Frontend ESLint and production build checks run alongside this update.
10. **Learning:**
    - Multi-step workflows combining external uploads (`POST /api/documents`) and DB record creation (`POST /api/study-sessions`) should persist each completed step's ID client-side so retrying the second step is idempotent and never duplicates uploads.

### Configuration

_No issues recorded yet._

---

## Integration and Deployment

_No issues recorded yet._

