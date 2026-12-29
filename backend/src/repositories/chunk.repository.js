import { query, withTransaction } from "../config/database.js";

/**
 * Format a finite numeric embedding array as a pgvector literal (`[x,y,...]`).
 * Rejects non-finite values so SQL never receives malformed vector text.
 */
export function formatVectorLiteral(values) {
  if (!Array.isArray(values) || values.length === 0) {
    throw new TypeError("Embedding vector must be a non-empty array.");
  }

  const parts = new Array(values.length);
  for (let i = 0; i < values.length; i += 1) {
    const num = values[i];
    if (typeof num !== "number" || !Number.isFinite(num)) {
      throw new TypeError(`Embedding vector contains non-finite value at index ${i}.`);
    }
    parts[i] = String(num);
  }
  return `[${parts.join(",")}]`;
}

/**
 * Create a repository encapsulating parameterized SQL for fenced staged chunk
 * writes, orphan cleanup, and exact cosine similarity retrieval.
 */
export function createChunkRepository({
  executeQuery = query,
  runInTransaction = withTransaction,
} = {}) {
  /**
   * Insert one batch of staged chunks **only if** the caller still holds
   * `processing_attempt_id = ingestionId` inside PostgreSQL.
   * Stops zombie workers from writing even a single stale row after lease loss.
   */
  async function insertStagedChunkBatch({
    userId,
    documentId,
    ingestionId,
    chunks,
    embeddings,
  }) {
    if (!Array.isArray(chunks) || !Array.isArray(embeddings)) {
      throw new TypeError("chunks and embeddings must be arrays.");
    }
    if (chunks.length !== embeddings.length) {
      throw new RangeError("chunks and embeddings lengths must match.");
    }
    if (chunks.length === 0) {
      return { fencedOut: false, insertedCount: 0 };
    }

    return runInTransaction(async (txQuery) => {
      const ownership = await txQuery(
        `SELECT id
         FROM public.documents
         WHERE id = $1
           AND user_id = $2
           AND processing_attempt_id = $3
         FOR SHARE`,
        [documentId, userId, ingestionId],
      );

      if (ownership.length === 0) {
        return { fencedOut: true, insertedCount: 0 };
      }

      const params = [];
      const rowPlaceholders = chunks.map((chunk, idx) => {
        const vectorLiteral = formatVectorLiteral(embeddings[idx]);
        const base = params.length;
        params.push(
          userId,
          documentId,
          ingestionId,
          chunk.chunkIndex,
          chunk.pageStart,
          chunk.pageEnd,
          chunk.tokenCount,
          chunk.charCount,
          chunk.sectionHeading ?? null,
          chunk.content,
          vectorLiteral,
        );
        return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9}, $${base + 10}, $${base + 11}::vector)`;
      });

      await txQuery(
        `INSERT INTO public.document_chunks (
           user_id,
           document_id,
           ingestion_id,
           chunk_index,
           page_start,
           page_end,
           token_count,
           char_count,
           section_heading,
           content,
           embedding
         )
         VALUES ${rowPlaceholders.join(", ")}`,
        params,
      );

      return { fencedOut: false, insertedCount: chunks.length };
    });
  }

  /**
   * Sweep ONLY orphaned chunk rows belonging to neither the document's live
   * `active_ingestion_id` nor its currently running `processing_attempt_id`.
   */
  async function cleanupOrphanedStagedChunks() {
    const rows = await executeQuery(
      `DELETE FROM public.document_chunks AS c
       USING public.documents AS d
       WHERE c.user_id = d.user_id
         AND c.document_id = d.id
         AND (d.active_ingestion_id IS NULL OR c.ingestion_id <> d.active_ingestion_id)
         AND (d.processing_attempt_id IS NULL OR c.ingestion_id <> d.processing_attempt_id)
       RETURNING c.id`,
      [],
    );
    return rows.length;
  }

  /**
   * Exact cosine similarity search strictly pre-filtered by owner, document,
   * `status = 'ready'`, and live `active_ingestion_id`.
   * Staged reprocessing chunks can never leak into user queries.
   */
  async function searchSimilarChunksExact({
    userId,
    documentId,
    queryEmbedding,
    topK = 4,
    minSimilarity = 0,
  }) {
    const vectorLiteral = formatVectorLiteral(queryEmbedding);
    const boundedTopK = Math.min(20, Math.max(1, Number(topK) || 4));
    const boundedMin =
      Number.isFinite(minSimilarity) && minSimilarity >= 0 && minSimilarity <= 1
        ? minSimilarity
        : 0;

    return executeQuery(
      `SELECT
         c.id,
         c.document_id,
         d.title AS document_name,
         c.chunk_index,
         c.page_start,
         c.page_end,
         c.section_heading,
         c.token_count,
         c.content,
         (1 - (c.embedding <=> $3::vector))::float AS similarity
       FROM public.document_chunks AS c
       INNER JOIN public.documents AS d
         ON d.user_id = c.user_id
        AND d.id = c.document_id
       WHERE c.user_id = $1
         AND c.document_id = $2
         AND d.status = 'ready'
         AND d.active_ingestion_id IS NOT NULL
         AND c.ingestion_id = d.active_ingestion_id
         AND (1 - (c.embedding <=> $3::vector)) >= $5
       ORDER BY c.embedding <=> $3::vector ASC
       LIMIT $4`,
      [userId, documentId, vectorLiteral, boundedTopK, boundedMin],
    );
  }

  return {
    insertStagedChunkBatch,
    cleanupOrphanedStagedChunks,
    searchSimilarChunksExact,
  };
}

export const chunkRepository = createChunkRepository();
