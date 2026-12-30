# 01 — Database Schema, Ownership & Concurrency Architecture

Migration file: [20261230190500_create_document_notes.sql](../../supabase/migrations/20261230190500_create_document_notes.sql)  
Repository file: [backend/src/repositories/notes.repository.js](../../backend/src/repositories/notes.repository.js)

---

## 1. Why `public.document_notes` Exists (and Reuses `document_chunks`)

StudyHelp already parses PDFs into `public.document_chunks` during ingestion. Re-downloading and re-extracting the PDF every time a student clicks **Generate AI Notes** would waste Supabase egress, CPU, and latency.

Instead:
- **`document_chunks`** is the read-only source of truth (`status = 'ready'`, `ingestion_id = documents.active_ingestion_id`, ordered by `chunk_index ASC`). Notice `listActiveChunksForNotes()` intentionally omits the `1536`-dimension `embedding` column so loading a chapter's text stays tiny and fast.
- **`document_notes`** stores generated notes, verified citations, generation state, ingestion linkage, and user edits per chapter.

---

## 2. Table Design (`21` Columns)

| Column | Type | Purpose |
| --- | --- | --- |
| `id` | `uuid PK` | Row identifier (`gen_random_uuid()`) |
| `user_id` | `uuid NOT NULL` | Owner (derived strictly from verified JWT `req.user.id`) |
| `document_id` | `uuid NOT NULL` | Parent PDF UUID |
| `chapter_key` | `text NOT NULL` | Stable normalized key (`^[a-z0-9][a-z0-9_-]*$`, max `120` chars) |
| `chapter_title` | `text NOT NULL` | Display title (`1..200` chars) |
| `page_start` / `page_end` | `integer NOT NULL` | Chapter page span (`page_start >= 1`, `page_end >= page_start`) |
| `source_ingestion_id` | `uuid NOT NULL` | Snapshot of `documents.active_ingestion_id` at generation time |
| `status` | `text NOT NULL` | `'generating'`, `'ready'`, or `'failed'` |
| `generation_attempt_id` | `uuid NULL` | Fencing token preventing zombie/overlapping commits |
| `generation_started_at` | `timestamptz NULL` | Start timestamp used for stale lease expiry |
| `sections` | `jsonb NOT NULL` | Structured AI-generated sections (`id`, `title`, `contentMarkdown`, `chunkIds`, `pageNumbers`, `hasVerifiedSource`) |
| `markdown` | `text NOT NULL` | Stitched AI-generated Markdown (`## Title\n\n...`) |
| `edited_markdown` | `text NULL` | **Independent** user-edited Markdown (`NULL` when unedited) |
| `is_user_edited` | `boolean NOT NULL` | Explicit edit flag protected by CHECK constraint |
| `edited_at` | `timestamptz NULL` | Last user edit save timestamp |
| `generation_model` | `text NULL` | Model ID recorded per generation (e.g., `gemini-3-flash-preview`) |
| `truncated` | `boolean NOT NULL` | `true` if any batch hit `MAX_TOKENS` / unparseable JSON even after retry |
| `error_message` | `text NULL` | Last safe failure reason (never secrets/stack traces) |
| `created_at` / `updated_at` | `timestamptz NOT NULL` | Audit timestamps (`updated_at` maintained by trigger) |

---

## 3. Critical Constraints & Security Choices

### A. Chapter-Wise Uniqueness (`UNIQUE (user_id, document_id, chapter_key)`)
- **Why NOT `UNIQUE (user_id, document_id)`?** Each chapter has its own independent lifecycle: a student can generate Section 1, edit it, leave Section 2 ungenerated, or regenerate Section 3 without touching or locking the rest of the PDF.

### B. Composite Ownership Foreign Key
```sql
CONSTRAINT document_notes_owner_document_fk
    FOREIGN KEY (user_id, document_id)
    REFERENCES public.documents (user_id, id)
    ON DELETE CASCADE
```
- **Defense in depth:** Even if the backend runs with a privileged `BYPASSRLS` connection and a bug ever mixed up IDs, **PostgreSQL itself rejects** inserting User B's note under User A's PDF (`23503`).
- **`ON DELETE CASCADE`:** Deleting a PDF automatically deletes all its chapter notes cleanly.

### C. Edit Consistency Check
```sql
CONSTRAINT document_notes_user_edit_consistent
    CHECK (is_user_edited = false OR edited_markdown IS NOT NULL)
```
- Guarantees the DB can never end up claiming `is_user_edited = true` with missing `edited_markdown`.

### D. Row Level Security (RLS)
- `ALTER TABLE public.document_notes ENABLE ROW LEVEL SECURITY;` with **zero public/browser policies**. Direct Supabase PostgREST/anon access is blocked; only the Express backend (after custom JWT verification) reads or writes rows.

---

## 4. Concurrency Control: Atomic Lease Claim + Fenced Commit

Two simultaneous **Generate** clicks on the same chapter must never race, duplicate rows, or overwrite newer results.

### Step 1 — Atomic Claim (`claimChapterGeneration`)
Uses a single PostgreSQL `INSERT ... ON CONFLICT ... DO UPDATE` statement:
```sql
INSERT INTO public.document_notes (..., status, generation_attempt_id, generation_started_at, error_message)
VALUES (..., 'generating', $attemptId, CURRENT_TIMESTAMP, NULL)
ON CONFLICT (user_id, document_id, chapter_key) DO UPDATE
SET status = 'generating',
    generation_attempt_id = EXCLUDED.generation_attempt_id,
    generation_started_at = CURRENT_TIMESTAMP,
    error_message = NULL
WHERE (
        public.document_notes.status <> 'generating'
        OR public.document_notes.generation_started_at IS NULL
        OR public.document_notes.generation_started_at <
           CURRENT_TIMESTAMP - ($staleLeaseMs::bigint * interval '1 millisecond')
      )
  AND (
        public.document_notes.is_user_edited = false
        OR $confirmOverwrite::boolean = true
      )
RETURNING ...;
```
- **What this guarantees:**
  - PostgreSQL's row lock lets **exactly one** concurrent caller receive a row back; the loser gets `0` rows and returns **`409 GENERATION_IN_PROGRESS`**.
  - **Non-destructive claim:** Existing `sections`, `markdown`, `edited_markdown`, and `source_ingestion_id` are **NOT wiped** when claiming. If Gemini fails or times out mid-way, saved notes stay intact!
  - **Lease recovery:** If a server process crashes mid-generation, the row becomes re-claimable once `generation_started_at` exceeds `RAG_NOTES_STALE_LEASE_MS` (`180000 ms` / 3 min).
  - **DB-level edit guard:** Even under a race condition, an edited chapter cannot be overwritten unless `confirmOverwrite = true`.

### Step 2 — Fenced Commit (`completeChapterGeneration`)
```sql
WHERE user_id = $1
  AND document_id = $2
  AND chapter_key = $3
  AND generation_attempt_id = $4
```
- If an old slow worker finishes after its lease expired and another worker claimed the chapter, its commit matches `0` rows (**fenced out**) and never corrupts the new worker's result.
- `edited_markdown`, `is_user_edited`, and `edited_at` are cleared **only when `clearUserEdits = true`** (explicitly confirmed overwrite).

### Step 3 — Non-Destructive Failure (`failChapterGeneration`)
```sql
SET status = CASE
      WHEN jsonb_array_length(sections) > 0 OR is_user_edited THEN 'ready'
      ELSE 'failed'
    END,
    generation_attempt_id = NULL,
    generation_started_at = NULL,
    error_message = $safeError
WHERE ... AND generation_attempt_id = $attemptId
```
- A failed **initial** generation becomes `'failed'`.
- A failed **regeneration** over previously saved/edited notes restores `'ready'` and surfaces `error_message` without destroying prior work.

---

## 5. Staleness Detection (`source_ingestion_id`)

When a PDF is **reprocessed**, `documents.active_ingestion_id` changes atomically to a new UUID. `document_notes` rows are intentionally **not deleted** during reprocessing:
- `isStale = Boolean(activeIngestionId && note.sourceIngestionId !== activeIngestionId)`
- If `isStale === true`, the UI displays a **`Stale`** pill and warning banner while preserving both AI-generated notes and user edits until the student chooses to regenerate.
- Because `sections` stores verified `pageNumbers` + `chunkIds` snapshots (not foreign keys into `document_chunks`), old citations never break when old chunk rows are deleted during reprocessing.
