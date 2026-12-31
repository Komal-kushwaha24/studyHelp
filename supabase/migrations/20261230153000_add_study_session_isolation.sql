-- StudyHelp True Session Isolation: add nullable study_session_id to
-- public.quizzes and public.flashcard_decks.
--
-- Additive migration:
-- - Preserves all existing rows with study_session_id = NULL.
-- - Does not modify any previous migration files.
-- - Adds composite owner FKs (user_id, study_session_id) matching the
--   existing BYPASSRLS-safe ownership pattern used on documents/quizzes.

DO $$
BEGIN
    IF to_regclass('public.study_sessions') IS NULL
       OR to_regclass('public.quizzes') IS NULL
       OR to_regclass('public.flashcard_decks') IS NULL THEN
        RAISE EXCEPTION 'public.study_sessions, public.quizzes, and public.flashcard_decks must exist before applying session isolation';
    END IF;
END;
$$;

-- Required target for composite ownership foreign keys referencing study_sessions.
ALTER TABLE public.study_sessions
    ADD CONSTRAINT study_sessions_user_id_id_unique
        UNIQUE (user_id, id);

-- 1. Quizzes: nullable study_session_id (legacy/global rows remain NULL).
ALTER TABLE public.quizzes
    ADD COLUMN study_session_id uuid;

ALTER TABLE public.quizzes
    ADD CONSTRAINT quizzes_owner_study_session_fk
        FOREIGN KEY (user_id, study_session_id)
        REFERENCES public.study_sessions (user_id, id)
        ON DELETE CASCADE;

CREATE INDEX quizzes_user_session_doc_created_idx
    ON public.quizzes (user_id, study_session_id, document_id, created_at DESC);

-- 2. Flashcard decks: nullable study_session_id (legacy/global rows remain NULL).
ALTER TABLE public.flashcard_decks
    ADD COLUMN study_session_id uuid;

ALTER TABLE public.flashcard_decks
    ADD CONSTRAINT flashcard_decks_owner_study_session_fk
        FOREIGN KEY (user_id, study_session_id)
        REFERENCES public.study_sessions (user_id, id)
        ON DELETE CASCADE;

CREATE INDEX flashcard_decks_user_session_created_idx
    ON public.flashcard_decks (user_id, study_session_id, created_at DESC);
