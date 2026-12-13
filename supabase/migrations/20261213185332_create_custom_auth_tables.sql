-- StudyHelp custom authentication database foundation
-- This migration only creates database structures.
-- Registration, login, logout, JWTs, password hashing, and Supabase Auth are not implemented.

-- Fresh-database setup: fail rather than silently creating into or extending
-- an existing or incompatible public table.
DO $$
BEGIN
    IF to_regclass('public.users') IS NOT NULL
       OR to_regclass('public.sessions') IS NOT NULL
       OR to_regclass('public.refresh_tokens') IS NOT NULL THEN
        RAISE EXCEPTION 'Custom authentication tables already exist; review the existing public.users, public.sessions, and public.refresh_tokens schemas before retrying';
    END IF;
END;
$$;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Reuse a small trigger function for automatically maintaining updated_at.
CREATE OR REPLACE FUNCTION public.set_auth_updated_at()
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

REVOKE ALL ON FUNCTION public.set_auth_updated_at() FROM PUBLIC;

CREATE TABLE public.users (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL,
    email text NOT NULL,
    password_hash text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT users_name_not_blank CHECK (length(btrim(name)) > 0),
    CONSTRAINT users_email_normalized
        CHECK (
            email <> ''
            AND email = btrim(email)
            AND email = lower(email)
        ),
    CONSTRAINT users_password_hash_not_blank CHECK (length(btrim(password_hash)) > 0)
);

-- Expression uniqueness makes email unique regardless of case even though email
-- is also constrained to its lower-case, trimmed representation.
CREATE UNIQUE INDEX users_email_unique_idx ON public.users (lower(email));

CREATE TRIGGER users_set_updated_at
BEFORE UPDATE ON public.users
FOR EACH ROW
EXECUTE FUNCTION public.set_auth_updated_at();

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.sessions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL,
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_used_at timestamptz,

    CONSTRAINT sessions_user_fk
        FOREIGN KEY (user_id)
        REFERENCES public.users(id)
        ON DELETE CASCADE,
    CONSTRAINT sessions_last_used_after_creation
        CHECK (last_used_at IS NULL OR last_used_at >= created_at),
    CONSTRAINT sessions_revoked_after_creation
        CHECK (revoked_at IS NULL OR revoked_at >= created_at)
);

-- Finds all devices/sessions belonging to a user.
CREATE INDEX sessions_user_id_idx ON public.sessions (user_id);

-- Supports expiration sweeps and lookups of sessions close to expiry.
CREATE INDEX sessions_expires_at_idx ON public.sessions (expires_at);

-- Supports the common "active sessions for this user" query.
CREATE INDEX sessions_active_user_idx
    ON public.sessions (user_id, expires_at)
    WHERE revoked_at IS NULL;

CREATE TRIGGER sessions_set_updated_at
BEFORE UPDATE ON public.sessions
FOR EACH ROW
EXECUTE FUNCTION public.set_auth_updated_at();

ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;

-- A replacement must stay in the same session and must not create a cycle.
CREATE OR REPLACE FUNCTION public.validate_refresh_token_replacement()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    replacement_id uuid;
    next_replacement_id uuid;
    next_session_id uuid;
    visited_ids uuid[] := ARRAY[]::pg_catalog.uuid[];
BEGIN
    IF NEW.replaced_by_token_id IS NULL THEN
        RETURN NEW;
    END IF;

    IF NEW.replaced_by_token_id = NEW.id THEN
        RAISE EXCEPTION 'A refresh token cannot replace itself';
    END IF;

    IF NEW.used_at IS NULL THEN
        RAISE EXCEPTION 'A replaced refresh token must have used_at set';
    END IF;

    replacement_id := NEW.replaced_by_token_id;

    LOOP
        IF replacement_id = ANY(visited_ids) THEN
            RAISE EXCEPTION 'Refresh-token replacement chain contains a cycle';
        END IF;

        visited_ids := pg_catalog.array_append(visited_ids, replacement_id);

        SELECT rt.replaced_by_token_id, rt.session_id
        INTO next_replacement_id, next_session_id
        FROM public.refresh_tokens AS rt
        WHERE rt.id = replacement_id;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Replacement refresh token does not exist';
        END IF;

        IF next_session_id <> NEW.session_id THEN
            RAISE EXCEPTION 'A refresh token cannot replace a token in another session';
        END IF;

        IF replacement_id = NEW.id THEN
            RAISE EXCEPTION 'Refresh-token replacement chain contains a cycle';
        END IF;

        IF next_replacement_id IS NULL THEN
            EXIT;
        END IF;

        replacement_id := next_replacement_id;
    END LOOP;

    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.validate_refresh_token_replacement() FROM PUBLIC;

CREATE TABLE public.refresh_tokens (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id uuid NOT NULL,
    token_hash text NOT NULL,
    expires_at timestamptz NOT NULL,
    used_at timestamptz,
    revoked_at timestamptz,
    replaced_by_token_id uuid,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT refresh_tokens_session_fk
        FOREIGN KEY (session_id)
        REFERENCES public.sessions(id)
        ON DELETE CASCADE,
    CONSTRAINT refresh_tokens_replaced_by_fk
        FOREIGN KEY (replaced_by_token_id)
        REFERENCES public.refresh_tokens(id)
        ON DELETE SET NULL
        ON UPDATE CASCADE,
    CONSTRAINT refresh_tokens_replacement_same_session_fk
        FOREIGN KEY (session_id, replaced_by_token_id)
        REFERENCES public.refresh_tokens(session_id, id)
        ON DELETE NO ACTION
        ON UPDATE CASCADE,
    CONSTRAINT refresh_tokens_hash_not_blank
        CHECK (length(btrim(token_hash)) > 0),
    CONSTRAINT refresh_tokens_used_after_creation
        CHECK (used_at IS NULL OR used_at >= created_at),
    CONSTRAINT refresh_tokens_revoked_after_creation
        CHECK (revoked_at IS NULL OR revoked_at >= created_at),
    CONSTRAINT refresh_tokens_not_replaced_by_self
        CHECK (replaced_by_token_id IS NULL OR replaced_by_token_id <> id),
    CONSTRAINT refresh_tokens_replacement_requires_usage
        CHECK (replaced_by_token_id IS NULL OR used_at IS NOT NULL),
    CONSTRAINT refresh_tokens_session_id_replacement_unique
        UNIQUE (session_id, id)
);

ALTER TABLE public.refresh_tokens ENABLE ROW LEVEL SECURITY;

-- Primary lookup for presented refresh tokens; uniqueness also prevents duplicates.
CREATE UNIQUE INDEX refresh_tokens_token_hash_unique_idx
    ON public.refresh_tokens (token_hash);

-- Lists and revokes every token associated with a login session.
CREATE INDEX refresh_tokens_session_id_idx
    ON public.refresh_tokens (session_id);

-- Supports rotation/history lookups and expiration cleanup.
CREATE INDEX refresh_tokens_expires_at_idx
    ON public.refresh_tokens (expires_at);

-- Supports following the replacement chain.
CREATE INDEX refresh_tokens_replaced_by_idx
    ON public.refresh_tokens (replaced_by_token_id);

CREATE TRIGGER refresh_tokens_validate_replacement
BEFORE INSERT OR UPDATE ON public.refresh_tokens
FOR EACH ROW
EXECUTE FUNCTION public.validate_refresh_token_replacement();
