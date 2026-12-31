-- StudyHelp Refresh-Safe Study Session Recovery:
-- Add nullable client_request_id to public.study_sessions for idempotent
-- session creation when a browser refreshes or loses the HTTP response.
--
-- Additive migration:
-- - Existing sessions remain valid with client_request_id = NULL.
-- - Partial unique index prevents duplicate sessions for the same user and
--   client_request_id while allowing unlimited legacy NULL rows.

DO $$
BEGIN
    IF to_regclass('public.study_sessions') IS NULL THEN
        RAISE EXCEPTION 'public.study_sessions must exist before adding client_request_id';
    END IF;
END;
$$;

ALTER TABLE public.study_sessions
    ADD COLUMN IF NOT EXISTS client_request_id uuid;

CREATE UNIQUE INDEX IF NOT EXISTS study_sessions_user_client_request_id_unique
    ON public.study_sessions (user_id, client_request_id)
    WHERE client_request_id IS NOT NULL;
