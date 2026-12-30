-- StudyHelp AI Notes v1: Chapter-wise persistent, page-cited document notes
-- with composite ownership foreign key, atomic generation claim lease,
-- independent user-edited Markdown, and ingestion staleness tracking.
--
-- Additive migration: preserves all existing tables and earlier migrations.

DO $$
BEGIN
    IF to_regclass('public.documents') IS NULL THEN
        RAISE EXCEPTION 'public.documents must exist before creating document_notes';
    END IF;

    IF to_regclass('public.document_notes') IS NOT NULL THEN
        RAISE EXCEPTION 'public.document_notes already exists; review the existing schema before retrying';
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_document_notes_updated_at()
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

REVOKE ALL ON FUNCTION public.set_document_notes_updated_at() FROM PUBLIC;

CREATE TABLE public.document_notes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL,
    document_id uuid NOT NULL,
    chapter_key text NOT NULL,
    chapter_title text NOT NULL,
    page_start integer NOT NULL,
    page_end integer NOT NULL,
    source_ingestion_id uuid NOT NULL,
    status text NOT NULL DEFAULT 'generating',
    generation_attempt_id uuid,
    generation_started_at timestamptz,
    sections jsonb NOT NULL DEFAULT '[]'::jsonb,
    markdown text NOT NULL DEFAULT '',
    edited_markdown text,
    is_user_edited boolean NOT NULL DEFAULT false,
    edited_at timestamptz,
    generation_model text,
    truncated boolean NOT NULL DEFAULT false,
    error_message text,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,

    -- Chapter-wise uniqueness: each chapter has its own independent lifecycle.
    CONSTRAINT document_notes_user_doc_chapter_unique
        UNIQUE (user_id, document_id, chapter_key),
    -- Composite FK mathematically enforces same-owner document links even
    -- under privileged BYPASSRLS connections and cascades on PDF deletion.
    CONSTRAINT document_notes_owner_document_fk
        FOREIGN KEY (user_id, document_id)
        REFERENCES public.documents (user_id, id)
        ON DELETE CASCADE,
    CONSTRAINT document_notes_chapter_key_valid
        CHECK (
            length(btrim(chapter_key)) > 0
            AND char_length(chapter_key) <= 120
            AND chapter_key ~ '^[a-z0-9][a-z0-9_-]*$'
        ),
    CONSTRAINT document_notes_chapter_title_valid
        CHECK (length(btrim(chapter_title)) > 0 AND char_length(chapter_title) <= 200),
    CONSTRAINT document_notes_page_range_valid
        CHECK (page_start >= 1 AND page_end >= page_start),
    CONSTRAINT document_notes_status_valid
        CHECK (status IN ('generating', 'ready', 'failed')),
    CONSTRAINT document_notes_sections_is_array
        CHECK (jsonb_typeof(sections) = 'array'),
    CONSTRAINT document_notes_user_edit_consistent
        CHECK (is_user_edited = false OR edited_markdown IS NOT NULL)
);

CREATE INDEX document_notes_user_doc_page_idx
    ON public.document_notes (user_id, document_id, page_start ASC, chapter_key ASC);

CREATE TRIGGER document_notes_set_updated_at
BEFORE UPDATE ON public.document_notes
FOR EACH ROW
EXECUTE FUNCTION public.set_document_notes_updated_at();

ALTER TABLE public.document_notes ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- Rollback reference (manual down migration):
--
--   DROP TABLE IF EXISTS public.document_notes;
--   DROP FUNCTION IF EXISTS public.set_document_notes_updated_at();
-- ---------------------------------------------------------------------------
