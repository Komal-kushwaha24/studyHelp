-- StudyHelp password reset token storage.
-- Stores only SHA-256 hashes of opaque reset tokens; raw tokens are emailed
-- and never persisted in PostgreSQL.

DO $$
BEGIN
    IF to_regclass('public.password_reset_tokens') IS NOT NULL THEN
        RAISE EXCEPTION 'public.password_reset_tokens already exists; review the existing schema before retrying';
    END IF;
END;
$$;

CREATE TABLE public.password_reset_tokens (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL,
    token_hash text NOT NULL,
    expires_at timestamptz NOT NULL,
    used_at timestamptz,
    revoked_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT password_reset_tokens_user_fk
        FOREIGN KEY (user_id)
        REFERENCES public.users(id)
        ON DELETE CASCADE,
    CONSTRAINT password_reset_tokens_hash_not_blank
        CHECK (length(btrim(token_hash)) > 0),
    CONSTRAINT password_reset_tokens_used_after_creation
        CHECK (used_at IS NULL OR used_at >= created_at),
    CONSTRAINT password_reset_tokens_revoked_after_creation
        CHECK (revoked_at IS NULL OR revoked_at >= created_at)
);

-- Primary O(1) lookup for presented reset tokens and duplicate-hash prevention.
CREATE UNIQUE INDEX password_reset_tokens_token_hash_unique_idx
    ON public.password_reset_tokens (token_hash);

-- Supports revoking previous unused tokens when a user requests a new reset.
CREATE INDEX password_reset_tokens_user_id_idx
    ON public.password_reset_tokens (user_id);

-- Supports cleanup of expired password reset records.
CREATE INDEX password_reset_tokens_expires_at_idx
    ON public.password_reset_tokens (expires_at);

-- Backend-only access via privileged PostgreSQL connection; no browser/PostgREST policies.
ALTER TABLE public.password_reset_tokens ENABLE ROW LEVEL SECURITY;
