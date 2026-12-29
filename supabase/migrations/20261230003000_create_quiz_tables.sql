-- StudyHelp Quiz Generation Phase 2: PostgreSQL schema for quizzes,
-- generated quiz questions, and user quiz attempts.
--
-- Additive migration: preserves all existing tables and migrations.

DO $$
BEGIN
    IF to_regclass('public.users') IS NULL
       OR to_regclass('public.documents') IS NULL
       OR to_regclass('public.document_chunks') IS NULL THEN
        RAISE EXCEPTION 'public.users, public.documents, and public.document_chunks must exist before creating quiz tables';
    END IF;

    IF to_regclass('public.quizzes') IS NOT NULL
       OR to_regclass('public.quiz_questions') IS NOT NULL
       OR to_regclass('public.quiz_attempts') IS NOT NULL THEN
        RAISE EXCEPTION 'Quiz tables already exist; review existing schemas before retrying';
    END IF;
END;
$$;

CREATE TABLE public.quizzes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL,
    document_id uuid NOT NULL,
    total_questions integer NOT NULL,
    mcq_count integer NOT NULL,
    true_false_count integer NOT NULL,
    difficulty text NOT NULL DEFAULT 'medium',
    status text NOT NULL DEFAULT 'ready',
    -- Stores optional non-secret Gemini SDK telemetry (model, token counts, latency, retries).
    generation_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,

    -- Required target so quiz_attempts enforces same-owner quiz links via composite FK.
    CONSTRAINT quizzes_user_id_id_unique
        UNIQUE (user_id, id),
    -- Guarantees quiz owner matches document owner and cascades deletion when a PDF
    -- or user account is deleted.
    CONSTRAINT quizzes_owner_document_fk
        FOREIGN KEY (user_id, document_id)
        REFERENCES public.documents (user_id, id)
        ON DELETE CASCADE,
    CONSTRAINT quizzes_total_questions_valid
        CHECK (total_questions IN (10, 15, 20, 25, 30)),
    CONSTRAINT quizzes_distribution_sum_valid
        CHECK (
            mcq_count >= 0
            AND true_false_count >= 0
            AND (mcq_count + true_false_count) = total_questions
        ),
    CONSTRAINT quizzes_difficulty_valid
        CHECK (difficulty IN ('easy', 'medium', 'hard')),
    CONSTRAINT quizzes_status_valid
        CHECK (status IN ('ready', 'failed')),
    CONSTRAINT quizzes_generation_metadata_object
        CHECK (jsonb_typeof(generation_metadata) = 'object')
);

-- Supports listing a user's quizzes and history for a document newest first.
CREATE INDEX quizzes_user_doc_created_idx
    ON public.quizzes (user_id, document_id, created_at DESC);

ALTER TABLE public.quizzes ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.quiz_questions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    quiz_id uuid NOT NULL,
    question_index integer NOT NULL,
    question_text text NOT NULL,
    question_type text NOT NULL,
    options jsonb NOT NULL,
    correct_answer text NOT NULL,
    explanation text NOT NULL,
    -- Nullable FK with ON DELETE SET NULL so PDF reprocessing/re-ingestion never
    -- destroys historical quiz questions or attempt reviews when old chunks are purged.
    source_chunk_id uuid,
    -- Page snapshot preserved even if source_chunk_id becomes NULL after reprocessing.
    source_page_start integer,
    source_page_end integer,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT quiz_questions_quiz_fk
        FOREIGN KEY (quiz_id)
        REFERENCES public.quizzes (id)
        ON DELETE CASCADE,
    CONSTRAINT quiz_questions_source_chunk_fk
        FOREIGN KEY (source_chunk_id)
        REFERENCES public.document_chunks (id)
        ON DELETE SET NULL,
    CONSTRAINT quiz_questions_unique_order
        UNIQUE (quiz_id, question_index),
    CONSTRAINT quiz_questions_index_non_negative
        CHECK (question_index >= 0),
    CONSTRAINT quiz_questions_type_valid
        CHECK (question_type IN ('mcq', 'true_false')),
    CONSTRAINT quiz_questions_text_not_blank
        CHECK (length(btrim(question_text)) > 0),
    CONSTRAINT quiz_questions_correct_not_blank
        CHECK (length(btrim(correct_answer)) > 0),
    CONSTRAINT quiz_questions_explanation_not_blank
        CHECK (length(btrim(explanation)) > 0),
    CONSTRAINT quiz_questions_options_array
        CHECK (jsonb_typeof(options) = 'array'),
    CONSTRAINT quiz_questions_options_count_valid
        CHECK (
            (question_type = 'mcq' AND jsonb_array_length(options) = 4)
            OR (question_type = 'true_false' AND jsonb_array_length(options) = 2)
        ),
    CONSTRAINT quiz_questions_page_range_valid
        CHECK (
            source_page_start IS NULL
            OR (
                source_page_start >= 1
                AND (source_page_end IS NULL OR source_page_end >= source_page_start)
            )
        )
);

-- Supports loading a quiz's questions in deterministic sequence.
CREATE INDEX quiz_questions_quiz_order_idx
    ON public.quiz_questions (quiz_id, question_index ASC);

ALTER TABLE public.quiz_questions ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.quiz_attempts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    quiz_id uuid NOT NULL,
    user_id uuid NOT NULL,
    answers jsonb NOT NULL,
    score integer NOT NULL,
    total_questions integer NOT NULL,
    correct_count integer NOT NULL,
    incorrect_count integer NOT NULL,
    unanswered_count integer NOT NULL,
    percentage numeric(5, 2) NOT NULL,
    completed_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,

    -- Composite FK prevents User B from inserting an attempt against User A's quiz
    -- even when the backend connects with a privileged BYPASSRLS pool.
    CONSTRAINT quiz_attempts_owner_quiz_fk
        FOREIGN KEY (user_id, quiz_id)
        REFERENCES public.quizzes (user_id, id)
        ON DELETE CASCADE,
    CONSTRAINT quiz_attempts_answers_object
        CHECK (jsonb_typeof(answers) = 'object'),
    CONSTRAINT quiz_attempts_counts_valid
        CHECK (
            score >= 0
            AND correct_count = score
            AND incorrect_count >= 0
            AND unanswered_count >= 0
            AND total_questions > 0
            AND (correct_count + incorrect_count + unanswered_count) = total_questions
        ),
    CONSTRAINT quiz_attempts_percentage_valid
        CHECK (percentage >= 0 AND percentage <= 100)
);

-- Supports fetching a user's latest or historical attempts for a quiz quickly.
CREATE INDEX quiz_attempts_owner_quiz_completed_idx
    ON public.quiz_attempts (user_id, quiz_id, completed_at DESC);

ALTER TABLE public.quiz_attempts ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- Rollback reference (manual down migration — do NOT run in normal setup):
--
--   DROP TABLE IF EXISTS public.quiz_attempts;
--   DROP TABLE IF EXISTS public.quiz_questions;
--   DROP TABLE IF EXISTS public.quizzes;
-- ---------------------------------------------------------------------------
