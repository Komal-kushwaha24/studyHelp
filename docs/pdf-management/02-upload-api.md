# PDF Upload & Document Management API

**Status:** IMPLEMENTED (Backend unit-tested with mocked Storage/DB; live Supabase upload requires `study-materials` bucket and `public.documents` migration)

StudyHelp provides protected PDF upload and document management endpoints
under `/api/documents`:

- `POST /api/documents` — Upload a single PDF (`file` multipart field, optional `title`)
- `GET /api/documents` — List documents owned by the authenticated user
- `GET /api/documents/:id` — Retrieve one owned document's metadata
- `DELETE /api/documents/:id` — Delete one owned document from PostgreSQL and Supabase Storage

## Purpose

Allows authenticated StudyHelp users to upload PDF study materials to private
Supabase Storage (`study-materials`) and manage document metadata in
`public.documents` before future PDF text extraction, chunking, and RAG steps.

## Middleware & security flow (`POST /api/documents`)

```mermaid
sequenceDiagram
    participant C as Client
    participant A as authenticate
    participant U as uploadSinglePdf (Multer)
    participant V as validateRequest(uploadDocumentSchema)
    participant CT as document.controller.js
    participant F as validatePdfBinarySignature (file-type)
    participant S as Supabase Storage (study-materials)
    participant DB as PostgreSQL (public.documents)

    C->>A: POST /api/documents (Bearer JWT + multipart/form-data)
    A->>A: Verify JWT -> req.user = { id, sessionId }
    A->>U: Check MIME application/pdf, <= 20 MB, 1 file into memoryStorage
    U->>V: Validate optional title strictly (reject userId/status injection)
    V->>CT: uploadDocument(req, res, next)
    CT->>F: Inspect magic bytes (%PDF-)
    alt invalid binary PDF
        F-->>C: 400 File content is not a valid PDF.
    else valid PDF
        CT->>S: Upload to <userId>/<documentId>/<sanitizedFilename>
        CT->>DB: INSERT INTO documents (...) RETURNING public metadata
        alt DB insert fails
            CT->>S: Best-effort remove([storagePath]) cleanup
            CT-->>C: 500 (or 401 on 23503 missing user)
        else insert succeeds
            CT-->>C: 201 Created + document metadata
        end
    end
```

## Architecture decisions

- **`authenticate` runs before Multer:** Rejects unauthenticated callers with
  `401` before buffering up to 20 MB in memory.
- **Multer runs before Zod `validateRequest`:** Multer populates `req.body`
  from `multipart/form-data` text fields, so `uploadDocumentSchema` runs
  immediately after `uploadSinglePdf` to enforce `.strict()` on `title`.
- **Two-stage file validation:** Multer `fileFilter` checks `application/pdf`
  before buffering; `validatePdfBinarySignature` (`file-type`) inspects actual
  binary magic bytes afterwards.
- **User-scoped storage keys & ownership checks:** Storage paths are always
  generated server-side as `${req.user.id}/${documentId}/${sanitizedFilename}`.
  `GET /:id` and `DELETE /:id` filter by both `id` and `user_id = req.user.id`,
  returning `404` for missing or non-owned documents.
- **Two-system consistency:** On upload, if PostgreSQL `INSERT` fails after
  Storage upload succeeds, `uploadDocument` runs best-effort `storage.remove()`.
  On `DELETE /:id`, `deleteDocument` wraps PostgreSQL `DELETE` and Storage
  `remove()` inside `withTransaction` so Storage failure rolls back the DB row.

## Implementation files

- [`backend/src/validation/document.schema.js`](../../backend/src/validation/document.schema.js)
- [`backend/src/controllers/document.controller.js`](../../backend/src/controllers/document.controller.js)
- [`backend/src/routes/document.routes.js`](../../backend/src/routes/document.routes.js)
- [`backend/src/server.js`](../../backend/src/server.js)
- [`backend/src/middleware/upload.js`](../../backend/src/middleware/upload.js)
- [`backend/src/config/supabase.js`](../../backend/src/config/supabase.js)

## Testing

Tests in [`backend/test/documents.test.js`](../../backend/test/documents.test.js)
use Express loopback requests with mocked Storage and PostgreSQL dependencies,
covering auth enforcement, missing file, spoofed MIME bytes, `.strict()` body
rejection, path-traversal filename sanitization, `title` fallback, compensating
Storage cleanup on DB failure, `23503` missing-user handling, ownership-scoped
`GET`, UUID param validation, and transactional `DELETE` rollback.

## Postman testing (live Supabase)

1. Ensure `public.documents` migration is applied in Supabase and the private
   `study-materials` bucket exists.
2. Log in via `POST http://localhost:3000/api/auth/login` and copy `accessToken`.
3. Send `POST http://localhost:3000/api/documents` with header
   `Authorization: Bearer <accessToken>` and `Body -> form-data`:
   - key `file` (type **File**): select a real `.pdf` file
   - optional key `title` (type **Text**): e.g. `Operating Systems Notes`
4. Verify HTTP `201`, confirm the object exists in Supabase Storage under
   `<userId>/<docId>/...`, and confirm the row exists in `public.documents`.
5. Test `GET /api/documents`, `GET /api/documents/<id>`, and
   `DELETE /api/documents/<id>` with the same Bearer token.

## Interview questions

**Why run `authenticate` before Multer in the middleware chain?**  
Running `authenticate` first stops unauthenticated requests with `401` before
Express buffers up to 20 MB into server RAM, preventing unauthenticated memory
exhaustion.

**How do you handle consistency between Supabase Storage and PostgreSQL without distributed two-phase commit?**  
On upload, we upload the object first and run a compensating `storage.remove()`
if the PostgreSQL `INSERT` fails so no orphaned file remains. On delete, we run
the Storage `remove()` inside `withTransaction` after `DELETE ... RETURNING` so
a Storage error rolls back the PostgreSQL deletion.

## Troubleshooting

See [Central Troubleshooting Documentation](../troubleshooting.md).
