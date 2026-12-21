-- StudyHelp persistent Study Sessions schema.
-- Stores user-owned study sessions (title + optional description) and a join
-- table linking uploaded documents into one or more sessions.
-- Separate from public.sessions, which stores authentication login sessions.

DO $$
BEGIN
    IF to_regclass('public.users') IS NULL OR to_regclass('public.documents') IS NULL THEN
        RAISE EXCEPTION 'public.users and public.documents must exist before creating study_sessions';
    END IF;

    IF to_regclass('public.study_sessions') IS NOT NULL
       OR to_regclass('public.study_session_documents') IS NOT NULL THEN
        RAISE EXCEPTION 'Study session tables already exist; review existing schemas before retrying';
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_study_sessions_updated_at()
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

REVOKE ALL ON FUNCTION public.set_study_sessions_updated_at() FROM PUBLIC;

CREATE TABLE public.study_sessions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL,
    title text NOT NULL,
    description text,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT study_sessions_user_fk
        FOREIGN KEY (user_id)
        REFERENCES public.users(id)
        ON DELETE CASCADE,
    CONSTRAINT study_sessions_title_valid
        CHECK (length(btrim(title)) > 0 AND char_length(title) <= 120),
    CONSTRAINT study_sessions_description_valid
        CHECK (
            description IS NULL
            OR (length(btrim(description)) > 0 AND char_length(description) <= 240)
        )
);

-- Supports listing a user's study sessions ordered by most recently updated.
CREATE INDEX study_sessions_user_updated_idx
    ON public.study_sessions (user_id, updated_at DESC, created_at DESC);

CREATE TRIGGER study_sessions_set_updated_at
BEFORE UPDATE ON public.study_sessions
FOR EACH ROW
EXECUTE FUNCTION public.set_study_sessions_updated_at();

ALTER TABLE public.study_sessions ENABLE ROW LEVEL SECURITY;

-- Many-to-many join table so one uploaded PDF can belong to zero, one, or many sessions.
CREATE TABLE public.study_session_documents (
    study_session_id uuid NOT NULL,
    document_id uuid NOT NULL,
    added_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (study_session_id, document_id),

    CONSTRAINT study_session_documents_session_fk
        FOREIGN KEY (study_session_id)
        REFERENCES public.study_sessions(id)
        ON DELETE CASCADE,
    CONSTRAINT study_session_documents_document_fk
        FOREIGN KEY (document_id)
        REFERENCES public.documents(id)
        ON DELETE CASCADE
);

-- Supports cascading or cleanup queries by document_id.
CREATE INDEX study_session_documents_document_id_idx
    ON public.study_session_documents (document_id);

-- Backend-only access via privileged PostgreSQL connection; no public/browser policies.
ALTER TABLE public.study_session_documents ENABLE ROW LEVEL SECURITY;
