# PDF Signed URL Retrieval & Frontend Integration

**Status:** IMPLEMENTED (Backend unit-tested with mocked Storage/DB; frontend ESLint & Vite production build verified; live end-to-end test against running backend/Supabase requires valid `backend/.env` and `study-materials` bucket)

This milestone adds short-lived signed PDF retrieval and title updates to `/api/documents`, connects the React frontend to the backend document endpoints, replaces the separate **Courses** UI with focused **Study Sessions** and **Documents**, and introduces the split-pane **Original Document | AI Notes + MissT Tutor** workspace.

---

## Purpose & Why It Is Required

1. **Private PDF Retrieval (`GET /api/documents/:id/file`):** The `study-materials` Supabase Storage bucket is private (`public = false`). Users need a secure way to preview uploaded PDFs inside StudyHelp's viewer or download them without exposing permanent Storage URLs or making the bucket public.
2. **PostgreSQL Title Updates (`PATCH /api/documents/:id`):** Renaming a document in `/documents` must update `public.documents.title` in PostgreSQL rather than only mutating browser state.
3. **Unified Study Session Workspace (`Original Document` | `AI Notes` + `MissT Tutor`):** Students need to read the active PDF alongside on-demand AI Notes and the MissT Tutor assistant, with per-session state preserved across switches and redundant UI clutter (`Courses`, duplicate `Settings`, `Preferences`) removed.

---

## Architecture & Important Decisions

### 1. Short-Lived Signed URLs (`60` seconds)
- Instead of making the Supabase bucket public or proxying up to 20 MB binary streams through Express, `GET /api/documents/:id/file` verifies the JWT (`authenticate`), enforces ownership in PostgreSQL (`WHERE id = $1 AND user_id = $2`), and calls `createSignedUrl(storage_path, 60)`.
- **Inline view vs. download:** Without `?download=1`, the signed URL opens inline inside an `<iframe>` in [PdfViewer](../../frontend/src/components/notewise/pdf-viewer.jsx). With `?download=1` (or `?download=true`), Supabase sets `{ download: original_filename }` (`Content-Disposition: attachment`).
- **No HTTP caching:** Sets `Cache-Control: no-store` so short-lived URLs are not cached.

### 2. Frontend API Integration via `authFetch`
- [documents-api.js](../../frontend/src/lib/documents-api.js) executes `GET/POST/PATCH/DELETE /api/documents` and `GET /api/documents/:id/file` through `authFetch` from [auth-context.jsx](../../frontend/src/components/notewise/auth-context.jsx), keeping the JWT in React memory with single-flight `/api/auth/refresh` retries.
- Multipart uploads (`POST /api/documents`) pass `FormData` directly without manually setting `Content-Type` so the browser generates the multipart boundary.

### 3. Split-Pane Study Session Workspace & Per-Session UI Persistence
- **Two-Tab Workspace ([CourseTabs](../../frontend/src/components/notewise/shared.jsx), [CourseShell](../../frontend/src/components/notewise/course-pages.jsx), [PdfStudySessionWorkspace](../../frontend/src/components/notewise/documents-pages.jsx)):**
  - Left pane displays **Original Document** (active session PDF pill + `+` upload trigger + `PdfViewer`) and **AI Notes** (`NotesTab`), keeping each session scoped to its own PDF(s) instead of cluttering with unrelated PDFs.
  - Right pane renders **MissT Tutor** (`MissTAIPanel`) with a welcome greeting and clickable initial starter prompts (`"Summarize key concepts from this PDF"`, `"Explain the main topic in simple terms"`, etc.).
- **On-Demand AI Notes ([notes-tab.jsx](../../frontend/src/components/notewise/notes-tab.jsx)):** Notes are never auto-generated on open; generation runs only when the user clicks **Generate AI Notes** (frontend UI state until backend Gemini notes API is connected).
- **Per-Session Frontend Persistence ([app-state.jsx](../../frontend/src/components/notewise/app-state.jsx), [defaults.js](../../frontend/src/lib/defaults.js)):** `documentSessions[sessionKey]` stores `activeTab`, `notesStatus`, and MissT Tutor `messages` so switching between Study Sessions restores each session's work.

### 4. Navigation, Sidebar `Recents`, Dashboard & UI Cleanup
- **Removed Courses UI:** Removed the `Courses` sidebar nav item and `/courses` listing page (`/courses` redirects to `/documents`).
- **Sidebar & Profile Cleanup ([shared.jsx](../../frontend/src/components/notewise/shared.jsx), [settings-page.jsx](../../frontend/src/components/notewise/settings-page.jsx)):**
  - Removed the redundant `Settings` link from the sidebar `General` group (profile settings remain in `ProfileMenu` and the topbar avatar), removed the duplicate `Dark theme` menu item from `ProfileMenu` (topbar theme toggle stays), and removed `Preferences` / duplicate appearance controls from `SettingsPage`.
  - Sidebar **Study Session** (`/misst-ai`) opens the split-pane session workspace directly (`StandaloneMissTAIPage`).
  - Sidebar **Recents** lists **Study Sessions by session name (`course.name`)** instead of raw PDF filenames, linking to `/courses/:courseId/original` with saved `Notes` / `chat` activity badges and active highlighting.
- **Dashboard ([workspace-pages.jsx](../../frontend/src/components/notewise/workspace-pages.jsx)):** Displays **Study Sessions** (`courses`) and summary stats without separate PDF-session duplicate cards.

---

## Implementation Workflow

1. **Upload & Attach (`POST /api/documents`):**
   - Users can upload PDFs in **Documents** (`/documents`), via `+` / **Add Material**, or inside **Create New Study Session** (`/sessions/new`).
   - Backend validates JWT, file size (`<= 20 MB`), MIME type, and PDF magic bytes, stores the file in private Supabase Storage, and saves metadata in `public.documents`. Frontend updates `DocumentsProvider` immediately.
2. **View & Download (`GET /api/documents/:id/file`):**
   - Opening a Study Session or document requests a 60-second signed URL via `authFetch` and renders it inside `PdfViewer` (`<iframe>`), with manual link refresh, open-in-new-tab, and download (`?download=1`) buttons.
3. **Rename, Delete & Sync:**
   - Renaming (`PATCH /api/documents/:id`) or deleting (`DELETE /api/documents/:id`) updates PostgreSQL / Supabase Storage and synchronizes titles and links inside `app-state.jsx`.
4. **Study Session Persistence:**
   - Generating AI Notes (`NotesTab`) or chatting in **MissT Tutor** (`MissTAIPanel`) saves state under `documentSessions[sessionKey]` so switching sessions via **Dashboard** or sidebar **Recents** restores each session's exact state.

---

## Source Files & Responsibilities

### Backend
- [`backend/src/validation/document.schema.js`](../../backend/src/validation/document.schema.js): `uploadDocumentSchema`, `documentIdParamSchema`, `updateDocumentSchema`.
- [`backend/src/controllers/document.controller.js`](../../backend/src/controllers/document.controller.js): `createGetDocumentFileController` (`getDocumentFile`), `createUpdateDocumentController` (`updateDocument`), alongside upload/list/get/delete handlers.
- [`backend/src/routes/document.routes.js`](../../backend/src/routes/document.routes.js): Protected `/api/documents` routes including `GET /:id/file` and `PATCH /:id`.

### Frontend
- [`frontend/src/lib/documents-api.js`](../../frontend/src/lib/documents-api.js): Document API wrappers (`listDocuments`, `uploadDocument`, `getDocumentSignedUrl`, `renameDocument`, `deleteDocument`), `formatDocumentSize`, and `toSessionDocumentEntry`.
- [`frontend/src/lib/defaults.js`](../../frontend/src/lib/defaults.js): `createEmptyDocumentSession`, `documentSessions`, and `activeDocumentId` defaults.
- [`frontend/src/components/notewise/documents-context.jsx`](../../frontend/src/components/notewise/documents-context.jsx): `DocumentsProvider` & `useDocuments()` global store synced with `/api/documents`.
- [`frontend/src/components/notewise/app-state.jsx`](../../frontend/src/components/notewise/app-state.jsx): Per-session persistence actions (`setDocumentSessionTab`, `setDocumentSessionNotesStatus`, `appendDocumentSessionMessage`, `clearDocumentSessionMessages`, `setActiveDocumentId`) and `syncBackendDocumentTitle` / `removeBackendDocumentLinks`.
- [`frontend/src/components/notewise/shared.jsx`](../../frontend/src/components/notewise/shared.jsx): 2-tab `CourseTabs` (**Original Document** | **AI Notes**), cleaned-up sidebar & `ProfileMenu`, and **Recents** listing Study Sessions by session name.
- [`frontend/src/components/notewise/documents-pages.jsx`](../../frontend/src/components/notewise/documents-pages.jsx): `AddSourcesModal` (`Upload PDF`, `From Library`, `Paste Text`), `DocumentLibrary`, reusable `PdfStudySessionWorkspace`, and `DocumentReader`.
- [`frontend/src/components/notewise/course-pages.jsx`](../../frontend/src/components/notewise/course-pages.jsx): `CourseShell`, `OriginalContentTab`, `CourseNotesTab`, and `StandaloneMissTAIPage` using `PdfStudySessionWorkspace`.
- [`frontend/src/components/notewise/pdf-viewer.jsx`](../../frontend/src/components/notewise/pdf-viewer.jsx): Signed-URL PDF iframe viewer with refresh, open-in-tab, and download actions.
- [`frontend/src/components/notewise/notes-tab.jsx`](../../frontend/src/components/notewise/notes-tab.jsx): On-demand **Generate AI Notes** UI persisted per session.
- [`frontend/src/components/notewise/misst-ai-panel.jsx`](../../frontend/src/components/notewise/misst-ai-panel.jsx): **MissT Tutor** panel with welcome greeting, initial starter prompts, and per-session chat persistence.
- [`frontend/src/components/notewise/workspace-pages.jsx`](../../frontend/src/components/notewise/workspace-pages.jsx): `Dashboard` displaying Study Sessions and overview stats.
- [`frontend/src/components/notewise/welcome-session-hub.jsx`](../../frontend/src/components/notewise/welcome-session-hub.jsx): Uploads selected PDFs via `POST /api/documents` when creating a new Study Session.
- [`frontend/src/components/notewise/settings-page.jsx`](../../frontend/src/components/notewise/settings-page.jsx): Profile & Session sign-out page (removed redundant appearance/preferences controls).
- [`frontend/src/styles/globals.css`](../../frontend/src/styles/globals.css): Sidebar `overflow-x: hidden` and hover fix preventing horizontal scrollbar blinking.
- [`frontend/src/App.jsx`](../../frontend/src/App.jsx): Wraps routes in `DocumentsProvider`, redirects `/courses` -> `/documents`, wires `CourseNotesTab`, and shows dev error details in `AppErrorBoundary`.

---

## API Contracts

### `GET /api/documents/:id/file`
- **Headers:** `Authorization: Bearer <accessToken>`
- **Query (optional):** `?download=1` (or `true`) for `Content-Disposition: attachment`
- **Success (`200 OK`):**
```json
{
  "success": true,
  "url": "https://<project>.supabase.co/storage/v1/object/sign/...",
  "expiresIn": 60,
  "document": {
    "id": "uuid",
    "title": "Lecture 1",
    "original_filename": "lecture_1.pdf",
    "file_size": 204800,
    "mime_type": "application/pdf"
  }
}
```
- **Errors:** `401` (missing/invalid JWT), `400` (invalid UUID), `404` (missing or unowned document), `500` (Storage signing error).

### `PATCH /api/documents/:id`
- **Headers:** `Authorization: Bearer <accessToken>`, `Content-Type: application/json`
- **Body:** `{ "title": "Updated Notes Title" }`
- **Success (`200 OK`):** `{ "success": true, "document": { ... } }`
- **Errors:** `400` (validation failure / unexpected fields), `401` (unauthenticated), `404` (missing or unowned document).

---

## Security, Ownership & Multi-User Data Isolation

- **Backend ownership enforcement:** Every SQL query (`SELECT`, `SELECT` for signed URL, `UPDATE` for rename, `DELETE`) filters strictly by both `id = $1` and `user_id = req.user.id`, derived solely from the verified Bearer JWT. Storage keys are prefixed `${userId}/${documentId}/...` in the private `study-materials` bucket. Unauthorized users guessing another user's UUID receive `404 Document not found.` instead of `403`, preventing ID enumeration.
- **Same-PC / Same-Browser Frontend Isolation:**
  - `AuthProvider` wraps `AppStateProvider` in [`frontend/src/App.jsx`](../../frontend/src/App.jsx).
  - [`app-state.jsx`](../../frontend/src/components/notewise/app-state.jsx) isolates `localStorage` under `studyhelp-workspace-v2:<userId>` (or `:guest` when signed out), keys `ScopedAppStateProvider` by `scopeId`, and removes any legacy un-scoped `studyhelp-workspace-v2` key so switching accounts on the same browser never shows another user's Study Sessions, AI Notes, or MissT Tutor chats.
  - [`documents-context.jsx`](../../frontend/src/components/notewise/documents-context.jsx) binds cached documents `{ userId, docs }` to `user.id`, clearing visible docs immediately when switching users or signing out until the active user's `GET /api/documents` response arrives.
- **Different-PC / Different-Browser Behavior:**
  - Uploaded PDFs (`public.documents` + Supabase Storage) live in PostgreSQL/Supabase Storage scoped by `user_id`, so each user sees **only their own uploaded PDFs** from any PC or browser.
  - Note: Local Study Session containers (`courses`), on-demand AI Notes UI previews, and placeholder MissT Tutor chats live in user-scoped `localStorage` until the planned PostgreSQL session/notes/tutor APIs are implemented.
- **Read-only `req.query` in Express 5:** `getDocumentFile` reads `req.query?.download` directly instead of mutating `req.query` in middleware (`req.query` is a getter in Express 5).
- **Private bucket isolation:** `storage_path` is never returned in JSON responses; only a 60-second signed URL is returned to the verified owner.

---

## Testing Performed

- **Backend test suite (`npm --prefix studyHelp\backend test`):** `132` of `132` tests passed (`0` failed) with mocked PostgreSQL and Supabase Storage clients, covering `GET /api/documents/:id/file`, `PATCH /api/documents/:id`, and User A vs User B multi-user isolation across all document endpoints.
- **Frontend checks (`npm --prefix studyHelp\frontend run lint` & `npm --prefix studyHelp\frontend run build`):** `eslint .` exited `0` (zero errors, zero warnings) and `vite build` succeeded (`2723` modules transformed, built in `15.22s`).
- **Live browser/Postman end-to-end verification:** Signed URL PDF rendering inside `PdfViewer` was observed in local browser testing; live two-account switch verification in the browser is pending.

---

## Interview Questions & Answers

1. **Why use short-lived signed URLs instead of making the Supabase Storage bucket public?**
   A public bucket lets anyone with a URL read or guess other users' study PDFs without authentication. With a private bucket + 60-second signed URLs, the backend enforces JWT authentication and PostgreSQL `user_id` ownership first, and even if a signed URL leaks, it expires in 60 seconds.
2. **What is the trade-off between signed URLs vs. streaming PDF bytes through Express?**
   Streaming through Express keeps even temporary Supabase URLs hidden and works cleanly behind `Authorization` headers, but uses Node.js memory and bandwidth for every 20 MB download. Signed URLs offload file transfer directly to Supabase Storage/CDN once the backend authorizes the user, at the cost of exposing a temporary signed URL that expires quickly (`60`s).
3. **Why shouldn't an `Upload PDF` `FormData` request manually set `Content-Type: multipart/form-data`?**
   The browser must append the generated `--boundary=...` parameter onto `Content-Type` so Multer knows where fields and binary file parts begin and end. Setting `Content-Type` manually omits the boundary and breaks parsing.

---

## Troubleshooting

For real issues, root causes, and fixes encountered across StudyHelp, see [Central Troubleshooting Documentation](../troubleshooting.md).
