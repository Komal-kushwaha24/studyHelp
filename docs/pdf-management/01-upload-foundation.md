# PDF Upload Foundation

**Status:** FOUNDATION IMPLEMENTED (Supabase client config, Multer middleware, binary signature helper, and `public.documents` SQL migration prepared; upload API route NOT IMPLEMENTED yet)

## Purpose

Prepares the backend infrastructure required to accept user-uploaded PDF study
materials securely, validate both MIME headers and binary magic bytes, and
persist files in a private Supabase Storage bucket (`study-materials`) alongside
metadata in `public.documents`.

## Architecture and design decisions

- **Authentication reuse:** Future document routes will protect endpoints with
  the existing [`authenticate`](../../backend/src/middleware/authenticate.js)
  middleware and derive document ownership exclusively from `req.user.id`
  (extracted from the verified JWT `sub` claim)—never from request body or
  query parameters.
- **Database reuse:** Document metadata queries will reuse the existing
  PostgreSQL pool and transaction helpers in
  [`backend/src/config/database.js`](../../backend/src/config/database.js).
- **Server-side Supabase client ([`backend/src/config/supabase.js`](../../backend/src/config/supabase.js)):**
  - Reads `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` via `env.js`.
  - Validates URL format (`http:`/`https:`) and non-empty credentials without
    logging secrets.
  - Disables Supabase Auth session persistence (`persistSession: false`,
    `autoRefreshToken: false`, `detectSessionInUrl: false`) because StudyHelp uses
    custom JWTs and PostgreSQL sessions.
  - Keeps `supabase` lazily `null` when Storage env vars are unset so existing
    authentication endpoints continue booting cleanly until configured.
- **Multer memory upload + separate binary signature validation ([`backend/src/middleware/upload.js`](../../backend/src/middleware/upload.js)):**
  - Uses `multer.memoryStorage()` so buffered bytes can be inspected in memory
    and uploaded straight to Supabase Storage without temporary disk files.
  - Enforces a single file per request (`files: 1`), `20 MB` (`20 * 1024 * 1024`
    bytes) maximum size, and `application/pdf` MIME check in `fileFilter`.
  - Translates `InvalidUploadMimeError` (`400`) and `MulterError` (`413` for
    `LIMIT_FILE_SIZE`; `400` for `LIMIT_FILE_COUNT` / `LIMIT_UNEXPECTED_FILE`)
    into safe JSON errors.
  - Keeps `validatePdfBinarySignature(buffer)` (using `fileTypeFromBuffer` from
    `file-type`) separate from Multer's `fileFilter`, because `fileFilter` runs
    before bytes are buffered and MIME headers alone can be spoofed by clients.

## Database schema (`public.documents`)

Migration:
[`supabase/migrations/20261216173000_create_documents_table.sql`](../../supabase/migrations/20261216173000_create_documents_table.sql)

Columns:
- `id` (`uuid`, PK, `gen_random_uuid()`)
- `user_id` (`uuid`, `NOT NULL`, `FK -> public.users(id) ON DELETE CASCADE`)
- `title`, `original_filename`, `storage_path` (`text`, `NOT NULL`, non-blank checks; unique index on `storage_path`)
- `file_size` (`bigint`, `NOT NULL`, `> 0` and `<= 20971520`)
- `mime_type` (`text`, `NOT NULL`, `= 'application/pdf'`)
- `status` (`text`, `NOT NULL`, default `'uploaded'`, in `'uploaded' | 'processing' | 'ready' | 'failed'`)
- `error_message` (`text`, nullable)
- `created_at`, `updated_at` (`timestamptz`)
- RLS enabled with no public policies (backend-only access).

## Manual Supabase setup required

1. In the Supabase Dashboard → **Storage**, create a **private** bucket named
   `study-materials` (public access disabled, 20 MB file size limit, allowed
   MIME type `application/pdf`).
2. Add `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to `backend/.env` (never
   to `frontend/.env` or `VITE_*`).
3. Run [`20261216173000_create_documents_table.sql`](../../supabase/migrations/20261216173000_create_documents_table.sql)
   in the Supabase SQL Editor.

## Testing

Unit and loopback HTTP multipart upload tests are in:
- [`backend/test/supabase-config.test.js`](../../backend/test/supabase-config.test.js)
- [`backend/test/upload-middleware.test.js`](../../backend/test/upload-middleware.test.js)

No live upload to Supabase Storage was performed in automated tests.

## Interview questions

**Why validate both MIME type in Multer and binary magic bytes with `file-type`?**  
A client controls the multipart `Content-Type` header and filename, so a `.txt` or
executable renamed to `.pdf` can pass a MIME filter. Multer's `fileFilter`
rejects obvious wrong types before buffering, while `fileTypeFromBuffer` inspects
the actual buffered `%PDF-` binary signature afterwards.

**Why use `multer.memoryStorage()` instead of disk storage?**  
Files up to 20 MB are held briefly in memory for magic-byte inspection and direct
upload to Supabase Storage, avoiding local disk cleanup issues and ephemeral
filesystem problems on hosts like Render.

## Troubleshooting

See [Central Troubleshooting Documentation](../troubleshooting.md).
