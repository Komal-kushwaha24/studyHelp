-- StudyHelp Flashcards Phase 2: PostgreSQL schema for flashcard decks
-- and generated flashcards.
--
-- Additive migration: preserves all existing tables and migrations.

DO $$
BEGIN
    IF to_regclass('public.users') IS NULL
       OR to_regclass('public.documents') IS NULL
       OR to_regclass('public.document_chunks') IS NULL THEN
        RAISE EXCEPTION 'public.users, public.documents, and public.document_chunks must exist before creating flashcard tables';
    END IF;

    IF to_regclass('public.flashcard_decks') IS NOT NULL
       OR to_regclass('public.flashcards') IS NOT NULL THEN
        RAISE EXCEPTION 'Flashcard tables already exist; review existing schemas before retrying';
    END IF;
END;
$$;

CREATE TABLE public.flashcard_decks (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL,
    document_id uuid NOT NULL,
    title text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,

    -- Supports same-owner foreign-key checks and safe ownership scoping.
    CONSTRAINT flashcard_decks_user_id_id_unique
        UNIQUE (user_id, id),
    -- Guarantees deck owner matches document owner and cascades deletion when
    -- the source PDF or user account is deleted.
    CONSTRAINT flashcard_decks_owner_document_fk
        FOREIGN KEY (user_id, document_id)
        REFERENCES public.documents (user_id, id)
        ON DELETE CASCADE,
    CONSTRAINT flashcard_decks_title_not_blank
        CHECK (length(btrim(title)) > 0)
);

-- Supports listing a user's saved flashcard decks newest first.
CREATE INDEX flashcard_decks_user_created_idx
    ON public.flashcard_decks (user_id, created_at DESC);

ALTER TABLE public.flashcard_decks ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.flashcards (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    deck_id uuid NOT NULL,
    card_index integer NOT NULL,
    front text NOT NULL,
    back text NOT NULL,
    -- Nullable FK with ON DELETE SET NULL so reprocessing/re-ingestion never
    -- deletes saved study flashcards when old document chunks are purged.
    source_chunk_id uuid,
    -- Page snapshot preserved even if source_chunk_id becomes NULL after reprocessing.
    source_page_start integer,
    source_page_end integer,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT flashcards_deck_fk
        FOREIGN KEY (deck_id)
        REFERENCES public.flashcard_decks (id)
        ON DELETE CASCADE,
    CONSTRAINT flashcards_source_chunk_fk
        FOREIGN KEY (source_chunk_id)
        REFERENCES public.document_chunks (id)
        ON DELETE SET NULL,
    CONSTRAINT flashcards_unique_order
        UNIQUE (deck_id, card_index),
    CONSTRAINT flashcards_index_non_negative
        CHECK (card_index >= 0),
    CONSTRAINT flashcards_front_not_blank
        CHECK (length(btrim(front)) > 0),
    CONSTRAINT flashcards_back_not_blank
        CHECK (length(btrim(back)) > 0),
    CONSTRAINT flashcards_page_range_valid
        CHECK (
            source_page_start IS NULL
            OR (
                source_page_start >= 1
                AND (source_page_end IS NULL OR source_page_end >= source_page_start)
            )
        )
);

-- Supports loading a deck's flashcards in deterministic study order.
CREATE INDEX flashcards_deck_order_idx
    ON public.flashcards (deck_id, card_index ASC);

ALTER TABLE public.flashcards ENABLE ROW LEVEL SECURITY;
