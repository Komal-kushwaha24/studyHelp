-- StudyHelp PDF document metadata foundation.
-- Stores ownership, Supabase Storage path, file metadata, and processing status.

DO $$
BEGIN
    IF to_regclass('public.users') IS NULL THEN
        RAISE EXCEPTION 'public.users must exist before creating public.documents';
    END IF;

    IF to_regclass('public.documents') IS NOT NULL THEN
        RAISE EXCEPTION 'public.documents already exists; review the existing schema before retrying';
    END IF;
END;
$$;

-- Dedicated updated_at trigger function with restricted search_path.
CREATE OR REPLACE FUNCTION public.set_documents_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    NEW.updated_at = CURRENT_TIMESTAMP;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.set_documents_updated_at() FROM PUBLIC;

CREATE TABLE public.documents (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL,
    title text NOT NULL,
    original_filename text NOT NULL,
    storage_path text NOT NULL,
    file_size bigint NOT NULL,
    mime_type text NOT NULL,
    status text NOT NULL DEFAULT 'uploaded',
    error_message text,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT documents_user_fk
        FOREIGN KEY (user_id)
        REFERENCES public.users(id)
        ON DELETE CASCADE,
    CONSTRAINT documents_title_not_blank
        CHECK (length(btrim(title)) > 0),
    CONSTRAINT documents_original_filename_not_blank
        CHECK (length(btrim(original_filename)) > 0),
    CONSTRAINT documents_storage_path_not_blank
        CHECK (length(btrim(storage_path)) > 0),
    CONSTRAINT documents_file_size_valid
        CHECK (file_size > 0 AND file_size <= 20971520),
    CONSTRAINT documents_mime_type_pdf
        CHECK (mime_type = 'application/pdf'),
    CONSTRAINT documents_status_valid
        CHECK (status IN ('uploaded', 'processing', 'ready', 'failed'))
);

-- Supports listing a user's uploaded documents ordered by newest first.
CREATE INDEX documents_user_id_created_at_idx
    ON public.documents (user_id, created_at DESC);

-- Supports background processing status lookups.
CREATE INDEX documents_status_idx
    ON public.documents (status);

-- Prevents two document rows from pointing to the same storage object path.
CREATE UNIQUE INDEX documents_storage_path_unique_idx
    ON public.documents (storage_path);

CREATE TRIGGER documents_set_updated_at
BEFORE UPDATE ON public.documents
FOR EACH ROW
EXECUTE FUNCTION public.set_documents_updated_at();

-- Backend-only access via privileged PostgreSQL connection; no public/browser policies.
ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;
