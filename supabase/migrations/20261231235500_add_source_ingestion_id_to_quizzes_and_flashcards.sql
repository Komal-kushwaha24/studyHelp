-- StudyHelp Source Staleness Tracking for Quizzes & Flashcards:
-- Add nullable source_ingestion_id to public.quizzes and public.flashcard_decks
-- so generated quizzes and flashcard decks can be compared against
-- public.documents.active_ingestion_id after PDF reprocessing.
--
-- Additive migration:
-- - Preserves all existing quizzes, attempts, decks, and flashcards with NULL.
-- - Keeps existing (user_id, document_id) and (user_id, study_session_id) FKs intact.

DO $$
BEGIN
    IF to_regclass('public.quizzes') IS NULL
       OR to_regclass('public.flashcard_decks') IS NULL THEN
        RAISE EXCEPTION 'public.quizzes and public.flashcard_decks must exist before adding source_ingestion_id';
    END IF;
END;
$$;

ALTER TABLE public.quizzes
    ADD COLUMN IF NOT EXISTS source_ingestion_id uuid;

ALTER TABLE public.flashcard_decks
    ADD COLUMN IF NOT EXISTS source_ingestion_id uuid;

CREATE INDEX IF NOT EXISTS quizzes_user_doc_ingestion_idx
    ON public.quizzes (user_id, document_id, source_ingestion_id);

CREATE INDEX IF NOT EXISTS flashcard_decks_user_doc_ingestion_idx
    ON public.flashcard_decks (user_id, document_id, source_ingestion_id);

-- ---------------------------------------------------------------------------
-- Rollback reference (manual down migration — do NOT run in normal setup):
--
--   DROP INDEX IF EXISTS public.quizzes_user_doc_ingestion_idx;
--   DROP INDEX IF EXISTS public.flashcard_decks_user_doc_ingestion_idx;
--   ALTER TABLE public.quizzes DROP COLUMN IF EXISTS source_ingestion_id;
--   ALTER TABLE public.flashcard_decks DROP COLUMN IF EXISTS source_ingestion_id;
-- ---------------------------------------------------------------------------
