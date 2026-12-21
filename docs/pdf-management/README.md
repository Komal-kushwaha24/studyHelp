# StudyHelp PDF Management Documentation

Feature-oriented documentation for StudyHelp PDF upload and document storage.

## Implementation status

| Component | Status |
| --- | --- |
| Supabase Storage client (`backend/src/config/supabase.js`) | Implemented (requires `SUPABASE_URL` & `SUPABASE_SERVICE_ROLE_KEY` in `backend/.env` + private `study-materials` bucket) |
| Multer PDF upload middleware (`backend/src/middleware/upload.js`) | Implemented (`memoryStorage`, single file, 20 MB, MIME filter + separate `file-type` binary signature validator) |
| `public.documents` schema migration | Prepared (`supabase/migrations/20261216173000_create_documents_table.sql`); execution not verified |
| Upload & document CRUD API (`POST/GET/PATCH/DELETE /api/documents`, `GET /api/documents/:id/file`) | Implemented (132 backend unit tests pass with mocked Storage/DB; live Supabase test pending) |
| Frontend Documents library, split Study Session workspace, and Signed-URL PDF viewer | Implemented (`DocumentsProvider`, `documents-api.js`, `PdfViewer`, `PdfStudySessionWorkspace`, on-demand `NotesTab`, `MissTAIPanel` UI) |
| PDF text extraction, chunking, embeddings, live Gemini RAG | NOT IMPLEMENTED |

## Documentation map

1. [PDF Upload Foundation](01-upload-foundation.md) — Supabase Storage client,
   Multer memory upload middleware, binary PDF signature validation, and
   `public.documents` schema migration.
2. [PDF Upload & Document Management API](02-upload-api.md) — Protected
   `/api/documents` endpoints, ownership checks, compensating cleanup, and
   Postman testing.
3. [PDF Signed URL Retrieval & Frontend Integration](03-file-streaming-and-frontend-integration.md) —
   Short-lived signed URLs (`GET /api/documents/:id/file`), `PATCH /api/documents/:id`,
   the split-pane **Original Document | AI Notes + MissT Tutor** Study Session
   workspace, sidebar `Recents`, and Courses UI removal.

## Troubleshooting & Interview Prep

For documented project issues, root causes, and resolutions, see
[Central Troubleshooting Documentation](../troubleshooting.md). For project-wide
interview questions, see [General Interview Preparation Guide](../interview-preparation.md).
