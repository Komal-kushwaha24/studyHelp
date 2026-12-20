# PDF Signed URL Retrieval & Frontend Integration

**Status:** IMPLEMENTED (Backend unit-tested with mocked Storage/DB; frontend lint & Vite build verified; live end-to-end test against running backend/Supabase requires valid `backend/.env` and `study-materials` bucket)

This milestone adds short-lived signed PDF retrieval and title updates to `/api/documents`, connects the React frontend to the real document API, removes the separate **Courses** UI from navigation, and surfaces all uploaded documents in the sidebar across every study session.

---

## Purpose & Why It Is Required

1. **Private PDF Retrieval (`GET /api/documents/:id/file`):** The `study-materials` Supabase Storage bucket is private (`public = false`). Users need a secure way to preview uploaded PDFs inside the StudyHelp viewer or download them without exposing permanent Storage URLs or weakening bucket privacy.
2. **PostgreSQL Title Updates (`PATCH /api/documents/:id`):** Renaming a document in the frontend Document Library must update `public.documents.title` rather than only changing browser `localStorage`.
3. **Global Documents Library & Sidebar:** A user's uploaded PDFs belong to their account (`user_id`), not just one local browser session. Keeping all uploaded PDFs accessible in the sidebar and `/documents` across all sessions lets students reuse materials across any study session without re-uploading.

---

## Architecture & Important Decisions

### 1. Short-Lived Signed URLs (`60` seconds)
- Instead of making the Supabase bucket public or proxying up to 20 MB binary streams through Express, `GET /api/documents/:id/file` authenticates the request (`authenticate`), verifies ownership in PostgreSQL (`WHERE id = $1 AND user_id = $2`), and asks Supabase Storage to sign a temporary URL (`createSignedUrl(storage_path, 60)`).
- **Inline view vs. download:** Without `?download=1`, the signed URL opens inline inside an `<iframe>` in [PdfViewer](../../frontend/src/components/notewise/pdf-viewer.jsx). When `?download=1` (or `?download=true`) is passed, Supabase attaches `{ download: original_filename }` (`Content-Disposition: attachment`).
- **No HTTP caching:** The endpoint sets `Cache-Control: no-store` so expired signed URLs are not served from browser or proxy caches.

### 2. Frontend API Integration via `authFetch`
- [documents-api.js](../../frontend/src/lib/documents-api.js) delegates all HTTP calls (`GET /api/documents`, `POST /api/documents`, `GET /api/documents/:id/file`, `PATCH /api/documents/:id`, `DELETE /api/documents/:id`) to `authFetch` from [auth-context.jsx](../../frontend/src/components/notewise/auth-context.jsx).
- **Why:** Access tokens stay in React memory only, and expired 15-minute access tokens trigger a single-flight `/api/auth/refresh` retry automatically before failing.
- For multipart PDF uploads (`POST /api/documents`), `FormData` is passed without manually setting `Content-Type` so the browser sets the exact `multipart/form-data; boundary=...` header.

### 3. Removing "Courses" UI While Keeping Study Sessions
- Removed the **Courses** sidebar navigation link and `/courses` listing page (`/courses` now redirects to `/documents`).
- Replaced the sidebar's recent-courses list in [shared.jsx](../../frontend/src/components/notewise/shared.jsx) with **Uploaded Documents** backed by [DocumentsProvider](../../frontend/src/components/notewise/documents-context.jsx), showing all PDFs returned by `GET /api/documents` across all sessions.
- Preserved Study Sessions (`Dashboard`, `/sessions/new`, and `/courses/:courseId/*` workspace routes) and enabled attaching already-uploaded PDFs from the user's Documents library inside any session (`AddSourcesModal` -> **From Library**).

---

## Implementation Workflow

1. **Upload flow (`POST /api/documents`):**
   - Triggered from **Documents** (`/documents`), **Add Material** inside a Study Session, or **Create New Study Session** (`/sessions/new`).
   - Frontend sends `FormData` (`file`) -> backend checks JWT -> Multer buffers PDF (`<= 20 MB`) -> `file-type` validates magic bytes -> uploads to Supabase Storage -> inserts row into `public.documents` -> frontend prepends the new record to `DocumentsProvider` (immediately visible in the sidebar and `/documents`).
2. **Retrieval & Viewing flow (`GET /api/documents/:id/file`):**
   - Clicking any document in the sidebar or `/documents` navigates to `/documents/:docId` (or opens it inside a Study Session's **Original Content** tab).
   - `PdfViewer` calls `GET /api/documents/:id/file` via `authFetch` -> backend verifies ownership and returns a 60-second signed URL -> `PdfViewer` renders `<iframe src={signedUrl} />` and provides refresh, open-in-new-tab, and download actions.
3. **Rename & Delete synchronization:**
   - `PATCH /api/documents/:id` and `DELETE /api/documents/:id` update PostgreSQL / Supabase Storage and synchronize titles/removals across local Study Session references (`syncBackendDocumentTitle`, `removeBackendDocumentLinks`).

---

## Source Files & Responsibilities

### Backend
- [`backend/src/validation/document.schema.js`](../../backend/src/validation/document.schema.js): `uploadDocumentSchema`, `documentIdParamSchema`, `updateDocumentSchema` (`.strict()` title validation).
- [`backend/src/controllers/document.controller.js`](../../backend/src/controllers/document.controller.js): `createGetDocumentFileController` (`getDocumentFile`), `createUpdateDocumentController` (`updateDocument`), alongside upload/list/get/delete handlers.
- [`backend/src/routes/document.routes.js`](../../backend/src/routes/document.routes.js): Mounts `GET /:id/file` and `PATCH /:id` behind `authenticate`.

### Frontend
- [`frontend/src/lib/documents-api.js`](../../frontend/src/lib/documents-api.js): API helpers (`listDocuments`, `uploadDocument`, `getDocumentSignedUrl`, `renameDocument`, `deleteDocument`, `formatDocumentSize`, `toSessionDocumentEntry`).
- [`frontend/src/components/notewise/documents-context.jsx`](../../frontend/src/components/notewise/documents-context.jsx): `DocumentsProvider` & `useDocuments()` global state synced with `/api/documents`.
- [`frontend/src/components/notewise/shared.jsx`](../../frontend/src/components/notewise/shared.jsx): Sidebar navigation without Courses + global **Uploaded Documents** sidebar list + document topbar search & command palette.
- [`frontend/src/components/notewise/documents-pages.jsx`](../../frontend/src/components/notewise/documents-pages.jsx): Real `DocumentLibrary`, `DocumentReader`, and multi-mode `AddSourcesModal` (`Upload PDF`, `From Library`, `Paste Text`).
- [`frontend/src/components/notewise/pdf-viewer.jsx`](../../frontend/src/components/notewise/pdf-viewer.jsx): Signed-URL PDF iframe viewer with refresh, open-in-tab, and download actions.
- [`frontend/src/components/notewise/welcome-session-hub.jsx`](../../frontend/src/components/notewise/welcome-session-hub.jsx): Uploads selected PDFs via `POST /api/documents` when creating a new Study Session.
- [`frontend/src/components/notewise/app-state.jsx`](../../frontend/src/components/notewise/app-state.jsx): `syncBackendDocumentTitle` & `removeBackendDocumentLinks`.
- [`frontend/src/App.jsx`](../../frontend/src/App.jsx): Wraps routes in `DocumentsProvider` and redirects `/courses` -> `/documents`.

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

## Security & Validation Decisions

- **Ownership enforcement:** Every query (`SELECT` for signed URL, `UPDATE` for rename, `DELETE`) filters by both `id = $1` and `user_id = req.user.id`. Another authenticated user guessing a UUID receives `404 Document not found.` instead of `403`, avoiding ID enumeration.
- **Read-only `req.query` in Express 5:** `getDocumentFile` reads `req.query?.download` directly rather than assigning `req.query = ...` in middleware (in Express 5 `req.query` is a getter).
- **Private bucket isolation:** `storage_path` is never returned in JSON responses; only a 60-second signed URL is returned to the verified owner.

---

## Testing Performed

- **Backend test suite (`npm --prefix studyHelp\backend test`):** `131` of `131` tests passed (`0` failed) using mocked PostgreSQL and Supabase Storage clients, covering `GET /api/documents/:id/file` (auth, invalid UUID, 404 ownership, 60s inline vs `?download=1` signed URL, `Cache-Control: no-store`, signing failure) and `PATCH /api/documents/:id`.
- **Frontend checks (`npm --prefix studyHelp\frontend run lint` & `npm --prefix studyHelp\frontend run build`):** Verified after all edits (see implementation report for exact final run output).
- **Live end-to-end Postman/browser test against Supabase Storage:** Pending live user testing with valid `SUPABASE_URL` root origin and `study-materials` bucket.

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
