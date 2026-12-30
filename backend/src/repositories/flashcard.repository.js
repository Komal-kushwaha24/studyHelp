import { query, withTransaction } from "../config/database.js";

/**
 * Create the Flashcards PostgreSQL repository.
 * Phase 2 provides the read-only active RAG chunk loader; Phase 4 adds deck
 * and card CRUD transactions.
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

  return {
    listActiveChunksForFlashcards,
    runInTransaction,
  };
}

export const flashcardRepository = createFlashcardRepository();
