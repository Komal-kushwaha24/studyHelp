import { query, withTransaction } from "../config/database.js";

function normalizeDeckRow(row) {
  if (!row) return null;
  const sourceIngestionId = row.source_ingestion_id ?? null;
  const activeIngestionId = row.active_ingestion_id ?? null;
  const isStale = Boolean(
    sourceIngestionId && activeIngestionId && sourceIngestionId !== activeIngestionId,
  );
  return {
    id: row.id,
    userId: row.user_id,
    documentId: row.document_id,
    studySessionId: row.study_session_id ?? null,
    sourceIngestionId,
    isStale,
    isLegacyUnknownSource: sourceIngestionId === null,
    documentTitle: row.document_title ?? null,
    title: row.title,
    cardCount:
      typeof row.card_count === "number" && Number.isFinite(row.card_count)
        ? row.card_count
        : 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function normalizeCardRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    deckId: row.deck_id,
    cardIndex: row.card_index,
    front: row.front,
    back: row.back,
    sourceChunkId: row.source_chunk_id ?? null,
    sourcePageStart: row.source_page_start ?? null,
    sourcePageEnd: row.source_page_end ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Create the Flashcards PostgreSQL repository handling active RAG chunk loading,
 * atomic deck + card persistence, ownership-scoped CRUD, and transaction safety.
 */
export function createFlashcardRepository({
  executeQuery = query,
  runInTransaction = withTransaction,
} = {}) {
  /**
   * Fetch ordered active chunks for an owned `ready` PDF matching its live
   * `active_ingestion_id`. Never reads staged or orphaned reprocessing chunks.
   *
   * @param {{ userId: string, documentId: string }} params
   */
  async function listActiveChunksForFlashcards({ userId, documentId }) {
    if (typeof userId !== "string" || userId.trim() === "") {
      throw new TypeError("userId is required.");
    }
    if (typeof documentId !== "string" || documentId.trim() === "") {
      throw new TypeError("documentId is required.");
    }

    const rows = await executeQuery(
      `SELECT
         c.id,
         c.document_id,
         c.ingestion_id,
         c.chunk_index,
         c.page_start,
         c.page_end,
         c.section_heading,
         c.token_count,
         c.char_count,
         c.content
       FROM public.document_chunks AS c
       INNER JOIN public.documents AS d
         ON d.user_id = c.user_id
        AND d.id = c.document_id
       WHERE c.user_id = $1
         AND c.document_id = $2
         AND d.status = 'ready'
         AND d.active_ingestion_id IS NOT NULL
         AND c.ingestion_id = d.active_ingestion_id
       ORDER BY c.chunk_index ASC`,
      [userId, documentId],
    );

    return rows.map((row) => ({
      id: row.id,
      chunkId: row.id,
      documentId: row.document_id,
      ingestionId: row.ingestion_id,
      chunkIndex: row.chunk_index,
      pageStart: row.page_start,
      pageEnd: row.page_end,
      sectionHeading: row.section_heading ?? null,
      tokenCount:
        typeof row.token_count === "number" && Number.isFinite(row.token_count)
          ? row.token_count
          : null,
      charCount:
        typeof row.char_count === "number" && Number.isFinite(row.char_count)
          ? row.char_count
          : null,
      content: row.content,
    }));
  }

  /**
   * Atomically persist a flashcard deck and all generated flashcards inside
   * one PostgreSQL transaction. Rolls back the deck if card insertion fails.
   */
  async function findOwnedStudySession({ userId, studySessionId }) {
    const rows = await executeQuery(
      `SELECT id, user_id, title
       FROM public.study_sessions
       WHERE id = $1
         AND user_id = $2`,
      [studySessionId, userId],
    );
    return rows[0] ?? null;
  }

  async function isDocumentInStudySession({ studySessionId, documentId }) {
    const rows = await executeQuery(
      `SELECT 1
       FROM public.study_session_documents
       WHERE study_session_id = $1
         AND document_id = $2`,
      [studySessionId, documentId],
    );
    return rows.length > 0;
  }

  async function createDeckWithCards({
    userId,
    documentId,
    studySessionId = null,
    sourceIngestionId = null,
    title,
    flashcards,
  }) {
    return runInTransaction(async (txQuery) => {
      const deckRows = await txQuery(
        `INSERT INTO public.flashcard_decks (user_id, document_id, study_session_id, source_ingestion_id, title)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, user_id, document_id, study_session_id, source_ingestion_id, title, created_at, updated_at`,
        [userId, documentId, studySessionId ?? null, sourceIngestionId ?? null, title],
      );

      const deckRow = deckRows[0];
      if (!deckRow?.id) {
        throw new Error("Failed to create flashcard deck record.");
      }

      const params = [];
      const placeholders = flashcards.map((card, idx) => {
        const base = params.length;
        params.push(
          deckRow.id,
          typeof card.cardIndex === "number" ? card.cardIndex : idx,
          card.front,
          card.back,
          card.sourceChunkId ?? null,
          card.sourcePageStart ?? null,
          card.sourcePageEnd ?? null,
        );
        return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7})`;
      });

      const insertedCards = await txQuery(
        `INSERT INTO public.flashcards (
           deck_id,
           card_index,
           front,
           back,
           source_chunk_id,
           source_page_start,
           source_page_end
         )
         VALUES ${placeholders.join(", ")}
         RETURNING
           id,
           deck_id,
           card_index,
           front,
           back,
           source_chunk_id,
           source_page_start,
           source_page_end,
           created_at,
           updated_at`,
        params,
      );

      return {
        deck: normalizeDeckRow({ ...deckRow, card_count: insertedCards.length }),
        flashcards: insertedCards
          .map(normalizeCardRow)
          .sort((a, b) => a.cardIndex - b.cardIndex),
      };
    });
  }

  /**
   * List all flashcard decks belonging to the authenticated user with real
   * database `card_count` and source document metadata, newest first.
   */
  async function listDecksForUser({ userId, studySessionId = null }) {
    const hasSessionFilter =
      typeof studySessionId === "string" && studySessionId.trim() !== "";
    const rows = await executeQuery(
      `SELECT
         d.id,
         d.user_id,
         d.document_id,
         d.study_session_id,
         d.source_ingestion_id,
         d.title,
         d.created_at,
         d.updated_at,
         doc.title AS document_title,
         doc.active_ingestion_id,
         COUNT(f.id)::int AS card_count
       FROM public.flashcard_decks AS d
       INNER JOIN public.documents AS doc
         ON doc.user_id = d.user_id
        AND doc.id = d.document_id
       LEFT JOIN public.flashcards AS f
         ON f.deck_id = d.id
       WHERE d.user_id = $1${hasSessionFilter ? "\n         AND d.study_session_id = $2" : ""}
       GROUP BY d.id, doc.title, doc.active_ingestion_id
       ORDER BY d.created_at DESC, d.id DESC`,
      hasSessionFilter ? [userId, studySessionId] : [userId],
    );

    return rows.map(normalizeDeckRow);
  }

  /**
   * Fetch one owned deck and all its flashcards in deterministic `card_index` order.
   */
  async function findOwnedDeckWithCards({ userId, deckId }) {
    const deckRows = await executeQuery(
      `SELECT
         d.id,
         d.user_id,
         d.document_id,
         d.study_session_id,
         d.source_ingestion_id,
         d.title,
         d.created_at,
         d.updated_at,
         doc.title AS document_title,
         doc.active_ingestion_id,
         (
           SELECT COUNT(*)::int
           FROM public.flashcards AS f
           WHERE f.deck_id = d.id
         ) AS card_count
       FROM public.flashcard_decks AS d
       INNER JOIN public.documents AS doc
         ON doc.user_id = d.user_id
        AND doc.id = d.document_id
       WHERE d.id = $1
         AND d.user_id = $2`,
      [deckId, userId],
    );

    const deck = normalizeDeckRow(deckRows[0]);
    if (!deck) return null;

    const cardRows = await executeQuery(
      `SELECT
         id,
         deck_id,
         card_index,
         front,
         back,
         source_chunk_id,
         source_page_start,
         source_page_end,
         created_at,
         updated_at
       FROM public.flashcards
       WHERE deck_id = $1
       ORDER BY card_index ASC, id ASC`,
      [deck.id],
    );

    const flashcards = cardRows.map(normalizeCardRow);
    return {
      deck: { ...deck, cardCount: flashcards.length },
      flashcards,
    };
  }

  /**
   * Rename an owned flashcard deck in PostgreSQL.
   */
  async function renameOwnedDeck({ userId, deckId, title }) {
    const rows = await executeQuery(
      `UPDATE public.flashcard_decks
       SET title = $3,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
         AND user_id = $2
       RETURNING id, user_id, document_id, title, created_at, updated_at`,
      [deckId, userId, title],
    );

    if (!rows[0]) return null;

    const countRows = await executeQuery(
      `SELECT COUNT(*)::int AS card_count
       FROM public.flashcards
       WHERE deck_id = $1`,
      [rows[0].id],
    );

    return normalizeDeckRow({
      ...rows[0],
      card_count: countRows[0]?.card_count ?? 0,
    });
  }

  /**
   * Edit one flashcard's `front` and `back`, enforcing ownership in SQL via a
   * join to `public.flashcard_decks`. Touches parent deck `updated_at` inside
   * the same transaction.
   */
  async function updateOwnedCard({ userId, cardId, front, back }) {
    return runInTransaction(async (txQuery) => {
      const rows = await txQuery(
        `UPDATE public.flashcards AS f
         SET front = $3,
             back = $4,
             updated_at = CURRENT_TIMESTAMP
         FROM public.flashcard_decks AS d
         WHERE f.id = $1
           AND f.deck_id = d.id
           AND d.user_id = $2
         RETURNING
           f.id,
           f.deck_id,
           f.card_index,
           f.front,
           f.back,
           f.source_chunk_id,
           f.source_page_start,
           f.source_page_end,
           f.created_at,
           f.updated_at`,
        [cardId, userId, front, back],
      );

      const updated = normalizeCardRow(rows[0]);
      if (!updated) return null;

      await txQuery(
        `UPDATE public.flashcard_decks
         SET updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
           AND user_id = $2`,
        [updated.deckId, userId],
      );

      return updated;
    });
  }

  /**
   * Delete one flashcard strictly scoped to its owning user via `flashcard_decks`,
   * preserving `card_index` ordering of remaining cards and returning the live
   * updated `cardCount`.
   */
  async function deleteOwnedCard({ userId, cardId }) {
    return runInTransaction(async (txQuery) => {
      const deletedRows = await txQuery(
        `DELETE FROM public.flashcards AS f
         USING public.flashcard_decks AS d
         WHERE f.id = $1
           AND f.deck_id = d.id
           AND d.user_id = $2
         RETURNING f.id, f.deck_id`,
        [cardId, userId],
      );

      const deleted = deletedRows[0];
      if (!deleted) return null;

      await txQuery(
        `UPDATE public.flashcard_decks
         SET updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
           AND user_id = $2`,
        [deleted.deck_id, userId],
      );

      const countRows = await txQuery(
        `SELECT COUNT(*)::int AS card_count
         FROM public.flashcards
         WHERE deck_id = $1`,
        [deleted.deck_id],
      );

      return {
        deletedCardId: deleted.id,
        deckId: deleted.deck_id,
        cardCount: countRows[0]?.card_count ?? 0,
      };
    });
  }

  /**
   * Delete an owned flashcard deck; foreign-key `ON DELETE CASCADE` removes
   * all associated cards automatically.
   */
  async function deleteOwnedDeck({ userId, deckId }) {
    const rows = await executeQuery(
      `DELETE FROM public.flashcard_decks
       WHERE id = $1
         AND user_id = $2
       RETURNING id`,
      [deckId, userId],
    );

    return rows[0] ? { deletedDeckId: rows[0].id } : null;
  }

  return {
    listActiveChunksForFlashcards,
    findOwnedStudySession,
    isDocumentInStudySession,
    createDeckWithCards,
    listDecksForUser,
    findOwnedDeckWithCards,
    renameOwnedDeck,
    updateOwnedCard,
    deleteOwnedCard,
    deleteOwnedDeck,
    runInTransaction,
  };
}

export const flashcardRepository = createFlashcardRepository();
