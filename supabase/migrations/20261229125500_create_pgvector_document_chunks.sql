-- StudyHelp Phase 5: pgvector extension, document ingestion lease/generation
-- columns, and public.document_chunks table (exact cosine search first).
--
-- Additive migration: preserves all existing rows in public.documents and
-- keeps the existing 4-state documents_status_valid CHECK constraint
-- ('uploaded', 'processing', 'ready', 'failed') unchanged.
--
-- No HNSW index is created here intentionally (see docs/rag/decisions/ADR-005).
-- Exact cosine search pre-filtered by (user_id, document_id, ingestion_id) runs
-- first while keeping vector(1536) ready for a future benchmarked HNSW index:
--   CREATE INDEX document_chunks_embedding_hnsw_idx
--     ON public.document_chunks USING hnsw (embedding vector_cosine_ops);

DO $$
BEGIN
    IF to_regclass('public.documents') IS NULL THEN
        RAISE EXCEPTION 'public.documents must exist before running the pgvector chunks migration';
    END IF;

    IF to_regclass('public.document_chunks') IS NOT NULL THEN
        RAISE EXCEPTION 'public.document_chunks already exists; review the existing schema before retrying';
    END IF;
END;
$$;

-- Already installed as 0.8.2 on live Supabase (verified 2026-12-29);
-- kept idempotent for fresh environments.
CREATE EXTENSION IF NOT EXISTS vector;

-- Add nullable generation, lease, retry, and extraction metadata columns to
-- public.documents so existing rows stay valid with zero downtime.
ALTER TABLE public.documents
    ADD COLUMN IF NOT EXISTS active_ingestion_id uuid,
    ADD COLUMN IF NOT EXISTS processing_attempt_id uuid,
    ADD COLUMN IF NOT EXISTS processing_started_at timestamptz,
    ADD COLUMN IF NOT EXISTS processing_heartbeat_at timestamptz,
    ADD COLUMN IF NOT EXISTS processing_attempts integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS last_processing_error text,
    ADD COLUMN IF NOT EXISTS page_count integer,
    ADD COLUMN IF NOT EXISTS chunk_count integer,
    ADD COLUMN IF NOT EXISTS embedding_model text,
    ADD COLUMN IF NOT EXISTS embedding_dimensions integer,
    ADD COLUMN IF NOT EXISTS processed_at timestamptz;

ALTER TABLE public.documents
    ADD CONSTRAINT documents_processing_attempts_non_negative
        CHECK (processing_attempts >= 0),
    ADD CONSTRAINT documents_page_count_positive
        CHECK (page_count IS NULL OR page_count > 0),
    ADD CONSTRAINT documents_chunk_count_non_negative
        CHECK (chunk_count IS NULL OR chunk_count >= 0),
    ADD CONSTRAINT documents_embedding_dimensions_positive
        CHECK (embedding_dimensions IS NULL OR embedding_dimensions > 0),
    -- Composite uniqueness target required so child tables enforce ownership
    -- mathematically via FOREIGN KEY (user_id, document_id).
    ADD CONSTRAINT documents_user_id_id_unique
        UNIQUE (user_id, id);

-- Small partial index supporting startup/periodic stale heartbeat scans
-- without indexing idle documents.
CREATE INDEX documents_active_processing_heartbeat_idx
    ON public.documents (processing_heartbeat_at)
    WHERE processing_attempt_id IS NOT NULL;

CREATE TABLE public.document_chunks (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL,
    document_id uuid NOT NULL,
    ingestion_id uuid NOT NULL,
    chunk_index integer NOT NULL,
    page_start integer NOT NULL,
    page_end integer NOT NULL,
    token_count integer NOT NULL,
    char_count integer NOT NULL,
    section_heading text,
    content text NOT NULL,
    embedding vector(1536) NOT NULL,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,

    -- Single composite FK replaces separate user_id and document_id FKs:
    -- prevents inserting a chunk owned by User B under User A's document even
    -- when the backend connects with a BYPASSRLS role.
    CONSTRAINT document_chunks_owner_document_fk
        FOREIGN KEY (user_id, document_id)
        REFERENCES public.documents (user_id, id)
        ON DELETE CASCADE,
    -- Including ingestion_id lets staged reprocessing chunks coexist safely
    -- alongside live active_ingestion_id chunks until atomic swap commit.
    CONSTRAINT document_chunks_unique_doc_ingestion_idx
        UNIQUE (document_id, ingestion_id, chunk_index),
    CONSTRAINT document_chunks_chunk_index_non_negative
        CHECK (chunk_index >= 0),
    CONSTRAINT document_chunks_page_range_valid
        CHECK (page_start >= 1 AND page_end >= page_start),
    CONSTRAINT document_chunks_token_count_positive
        CHECK (token_count > 0),
    CONSTRAINT document_chunks_char_count_positive
        CHECK (char_count > 0),
    CONSTRAINT document_chunks_content_not_blank
        CHECK (length(btrim(content)) > 0)
);

-- Pre-filter B-tree index supporting exact cosine similarity search per
-- (user_id, document_id, active_ingestion_id) and fast staged cleanup deletes.
CREATE INDEX document_chunks_owner_doc_ingestion_idx
    ON public.document_chunks (user_id, document_id, ingestion_id);

-- Backend-only access via privileged PostgreSQL connection; zero browser/PostgREST policies.
ALTER TABLE public.document_chunks ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- Rollback reference (manual down migration — do NOT run in normal setup):
--
--   DROP TABLE IF EXISTS public.document_chunks;
--   DROP INDEX IF EXISTS public.documents_active_processing_heartbeat_idx;
--   ALTER TABLE public.documents
--       DROP CONSTRAINT IF EXISTS documents_user_id_id_unique,
--       DROP CONSTRAINT IF EXISTS documents_embedding_dimensions_positive,
--       DROP CONSTRAINT IF EXISTS documents_chunk_count_non_negative,
--       DROP CONSTRAINT IF EXISTS documents_page_count_positive,
--       DROP CONSTRAINT IF EXISTS documents_processing_attempts_non_negative,
--       DROP COLUMN IF EXISTS processed_at,
--       DROP COLUMN IF EXISTS embedding_dimensions,
--       DROP COLUMN IF EXISTS embedding_model,
--       DROP COLUMN IF EXISTS chunk_count,
--       DROP COLUMN IF EXISTS page_count,
--       DROP COLUMN IF EXISTS last_processing_error,
--       DROP COLUMN IF EXISTS processing_attempts,
--       DROP COLUMN IF EXISTS processing_heartbeat_at,
--       DROP COLUMN IF EXISTS processing_started_at,
--       DROP COLUMN IF EXISTS processing_attempt_id,
--       DROP COLUMN IF EXISTS active_ingestion_id;
--   -- Keep vector extension if other objects may depend on it.
-- ---------------------------------------------------------------------------
