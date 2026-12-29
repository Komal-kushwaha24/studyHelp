-- StudyHelp Phase 8: Persistent MissT Tutor conversations and messages with
-- database-enforced composite ownership foreign keys.
--
-- Additive migration: does not modify existing tables or earlier migrations.

DO $$
BEGIN
    IF to_regclass('public.documents') IS NULL THEN
        RAISE EXCEPTION 'public.documents must exist before creating tutor tables';
    END IF;

    IF to_regclass('public.tutor_conversations') IS NOT NULL
       OR to_regclass('public.tutor_messages') IS NOT NULL THEN
        RAISE EXCEPTION 'Tutor tables already exist; review existing schemas before retrying';
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_tutor_updated_at()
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

REVOKE ALL ON FUNCTION public.set_tutor_updated_at() FROM PUBLIC;

CREATE TABLE public.tutor_conversations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL,
    document_id uuid NOT NULL,
    title text NOT NULL DEFAULT 'New conversation',
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,

    -- Required target so tutor_messages enforces same-owner conversation links.
    CONSTRAINT tutor_conversations_user_id_id_unique
        UNIQUE (user_id, id),
    -- Single composite FK guarantees conversation owner matches document owner
    -- and cascades deletion automatically when a PDF is deleted.
    CONSTRAINT tutor_conversations_owner_document_fk
        FOREIGN KEY (user_id, document_id)
        REFERENCES public.documents (user_id, id)
        ON DELETE CASCADE,
    CONSTRAINT tutor_conversations_title_valid
        CHECK (length(btrim(title)) > 0 AND char_length(title) <= 120)
);

CREATE INDEX tutor_conversations_user_doc_updated_idx
    ON public.tutor_conversations (user_id, document_id, updated_at DESC);

CREATE TRIGGER tutor_conversations_set_updated_at
BEFORE UPDATE ON public.tutor_conversations
FOR EACH ROW
EXECUTE FUNCTION public.set_tutor_updated_at();

ALTER TABLE public.tutor_conversations ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.tutor_messages (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL,
    conversation_id uuid NOT NULL,
    role text NOT NULL,
    content text NOT NULL,
    -- Immutable snapshot of provenance-verified citations (survives PDF reprocessing).
    sources jsonb NOT NULL DEFAULT '[]'::jsonb,
    insufficient_context boolean NOT NULL DEFAULT false,
    ungrounded_warning boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,

    -- Replaces a standalone conversation_id FK: PostgreSQL itself rejects
    -- inserting User B's message under User A's conversation even under BYPASSRLS.
    CONSTRAINT tutor_messages_owner_conversation_fk
        FOREIGN KEY (user_id, conversation_id)
        REFERENCES public.tutor_conversations (user_id, id)
        ON DELETE CASCADE,
    CONSTRAINT tutor_messages_role_valid
        CHECK (role IN ('user', 'assistant')),
    CONSTRAINT tutor_messages_content_not_blank
        CHECK (length(btrim(content)) > 0),
    CONSTRAINT tutor_messages_sources_is_array
        CHECK (jsonb_typeof(sources) = 'array')
);

CREATE INDEX tutor_messages_owner_conv_created_idx
    ON public.tutor_messages (user_id, conversation_id, created_at ASC, id ASC);

ALTER TABLE public.tutor_messages ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- Rollback reference (manual down migration):
--
--   DROP TABLE IF EXISTS public.tutor_messages;
--   DROP TABLE IF EXISTS public.tutor_conversations;
--   DROP FUNCTION IF EXISTS public.set_tutor_updated_at();
-- ---------------------------------------------------------------------------
