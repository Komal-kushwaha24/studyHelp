import { query, withTransaction } from "../config/database.js";

const DOCUMENT_STATUS_COLUMNS = `
  id,
  user_id,
  title,
  original_filename,
  storage_path,
  status,
  active_ingestion_id,
  processing_attempt_id,
  processing_started_at,
  processing_heartbeat_at,
  processing_attempts,
  error_message,
  last_processing_error,
  page_count,
  chunk_count,
  embedding_model,
  embedding_dimensions,
  processed_at,
  created_at,
  updated_at
`;

/**
 * Strip private internal keys (`storage_path`, `user_id`) and expose a clean
 * status DTO safe for HTTP responses.
 */
export function toPublicDocumentStatus(row) {
  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    status: row.status,
    isReprocessing:
      row.status === "ready" && Boolean(row.processing_attempt_id),
    error_message: row.error_message ?? null,
    last_processing_error: row.last_processing_error ?? null,
    processing_started_at: row.processing_started_at ?? null,
    processing_heartbeat_at: row.processing_heartbeat_at ?? null,
    processing_attempts:
      typeof row.processing_attempts === "number" ? row.processing_attempts : 0,
    page_count: row.page_count ?? null,
    chunk_count: row.chunk_count ?? null,
    embedding_model: row.embedding_model ?? null,
    embedding_dimensions: row.embedding_dimensions ?? null,
    processed_at: row.processed_at ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

/**
 * Create a repository encapsulating parameterized SQL for document processing
 * state transitions, heartbeat leases, atomic swap commits, and stale recovery.
 */
export function createDocumentRepository({
  executeQuery = query,
  runInTransaction = withTransaction,
} = {}) {
  async function findDocumentStateById({ documentId, userId }) {
    const rows = await executeQuery(
      `SELECT ${DOCUMENT_STATUS_COLUMNS}
       FROM public.documents
       WHERE id = $1
         AND user_id = $2`,
      [documentId, userId],
    );
    return rows[0] ?? null;
  }

  /**
   * Claim an `uploaded` document strictly for initial ingestion.
   * Row-level lock inside PostgreSQL guarantees only one concurrent request wins.
   */
  async function claimInitialProcessing({ documentId, userId, attemptId }) {
    const rows = await executeQuery(
      `UPDATE public.documents
       SET status = 'processing',
           processing_attempt_id = $3,
           processing_started_at = CURRENT_TIMESTAMP,
           processing_heartbeat_at = CURRENT_TIMESTAMP,
           processing_attempts = processing_attempts + 1,
           error_message = NULL
       WHERE id = $1
         AND user_id = $2
         AND status = 'uploaded'
         AND active_ingestion_id IS NULL
         AND processing_attempt_id IS NULL
       RETURNING ${DOCUMENT_STATUS_COLUMNS}`,
      [documentId, userId, attemptId],
    );
    return rows[0] ?? null;
  }

  /**
   * Claim a `failed` initial document strictly for retry while enforcing
   * `processing_attempts < maxAttempts`.
   */
  async function claimRetryProcessing({
    documentId,
    userId,
    attemptId,
    maxAttempts,
  }) {
    const rows = await executeQuery(
      `UPDATE public.documents
       SET status = 'processing',
           processing_attempt_id = $3,
           processing_started_at = CURRENT_TIMESTAMP,
           processing_heartbeat_at = CURRENT_TIMESTAMP,
           processing_attempts = processing_attempts + 1,
           error_message = NULL
       WHERE id = $1
         AND user_id = $2
         AND status = 'failed'
         AND active_ingestion_id IS NULL
         AND processing_attempt_id IS NULL
         AND processing_attempts < $4
       RETURNING ${DOCUMENT_STATUS_COLUMNS}`,
      [documentId, userId, attemptId, maxAttempts],
    );
    return rows[0] ?? null;
  }

  /**
   * Claim a `ready` document strictly for safe reprocessing.
   * Keeps `status = 'ready'` and `active_ingestion_id` intact so live queries
   * continue serving existing valid chunks until commit swaps atomically.
   */
  async function claimReprocessing({ documentId, userId, attemptId }) {
    const rows = await executeQuery(
      `UPDATE public.documents
       SET processing_attempt_id = $3,
           processing_started_at = CURRENT_TIMESTAMP,
           processing_heartbeat_at = CURRENT_TIMESTAMP,
           last_processing_error = NULL
       WHERE id = $1
         AND user_id = $2
         AND status = 'ready'
         AND active_ingestion_id IS NOT NULL
         AND processing_attempt_id IS NULL
       RETURNING ${DOCUMENT_STATUS_COLUMNS}`,
      [documentId, userId, attemptId],
    );
    return rows[0] ?? null;
  }

  /**
   * Refresh the heartbeat timestamp only if this worker still owns the lease.
   * Returns `false` when the lease was cleared/reclaimed (worker must abort).
   */
  async function updateHeartbeat({ documentId, userId, attemptId }) {
    const rows = await executeQuery(
      `UPDATE public.documents
       SET processing_heartbeat_at = CURRENT_TIMESTAMP
       WHERE id = $1
         AND user_id = $2
         AND processing_attempt_id = $3
       RETURNING id`,
      [documentId, userId, attemptId],
    );
    return rows.length === 1;
  }

  /**
   * Atomically swap `active_ingestion_id` to the newly staged `attemptId`,
   * clear lease columns, and remove old non-live chunk generations.
   * Fenced by `processing_attempt_id = $attemptId` so a zombie run commits 0 rows.
   */
  async function commitIngestionSwap({
    documentId,
    userId,
    attemptId,
    pageCount,
    chunkCount,
    embeddingModel,
    embeddingDimensions,
  }) {
    return runInTransaction(async (txQuery) => {
      const updated = await txQuery(
        `UPDATE public.documents
         SET status = 'ready',
             active_ingestion_id = $3,
             processing_attempt_id = NULL,
             processing_started_at = NULL,
             processing_heartbeat_at = NULL,
             error_message = NULL,
             last_processing_error = NULL,
             page_count = $4,
             chunk_count = $5,
             embedding_model = $6,
             embedding_dimensions = $7,
             processed_at = CURRENT_TIMESTAMP
         WHERE id = $1
           AND user_id = $2
           AND processing_attempt_id = $3
         RETURNING ${DOCUMENT_STATUS_COLUMNS}`,
        [
          documentId,
          userId,
          attemptId,
          pageCount,
          chunkCount,
          embeddingModel,
          embeddingDimensions,
        ],
      );

      if (updated.length === 0) {
        return { committed: false, document: null };
      }

      await txQuery(
        `DELETE FROM public.document_chunks
         WHERE user_id = $1
           AND document_id = $2
           AND ingestion_id <> $3`,
        [userId, documentId, attemptId],
      );

      return { committed: true, document: updated[0] };
    });
  }

  /**
   * Record an ingestion failure fenced by `attemptId`, deleting ONLY staged
   * chunks belonging to the failed attempt. For `ready` documents undergoing
   * reprocessing, old live chunks and `status = 'ready'` remain untouched.
   */
  async function failIngestionAttempt({
    documentId,
    userId,
    attemptId,
    errorMessage,
  }) {
    return runInTransaction(async (txQuery) => {
      const locked = await txQuery(
        `SELECT id, active_ingestion_id
         FROM public.documents
         WHERE id = $1
           AND user_id = $2
           AND processing_attempt_id = $3
         FOR UPDATE`,
        [documentId, userId, attemptId],
      );

      if (locked.length === 0) {
        return { updated: false, document: null };
      }

      const activeIngestionId = locked[0].active_ingestion_id ?? null;

      await txQuery(
        `DELETE FROM public.document_chunks
         WHERE user_id = $1
           AND document_id = $2
           AND ingestion_id = $3
           AND ($4::uuid IS NULL OR ingestion_id <> $4::uuid)`,
        [userId, documentId, attemptId, activeIngestionId],
      );

      const updated = activeIngestionId
        ? await txQuery(
            `UPDATE public.documents
             SET processing_attempt_id = NULL,
                 processing_started_at = NULL,
                 processing_heartbeat_at = NULL,
                 last_processing_error = $4
             WHERE id = $1
               AND user_id = $2
               AND processing_attempt_id = $3
             RETURNING ${DOCUMENT_STATUS_COLUMNS}`,
            [documentId, userId, attemptId, errorMessage],
          )
        : await txQuery(
            `UPDATE public.documents
             SET status = 'failed',
                 processing_attempt_id = NULL,
                 processing_started_at = NULL,
                 processing_heartbeat_at = NULL,
                 error_message = $4
             WHERE id = $1
               AND user_id = $2
               AND processing_attempt_id = $3
             RETURNING ${DOCUMENT_STATUS_COLUMNS}`,
            [documentId, userId, attemptId, errorMessage],
          );

      return {
        updated: updated.length === 1,
        document: updated[0] ?? null,
      };
    });
  }

  /**
   * List candidate documents whose heartbeat lease has expired (uses partial
   * index `documents_active_processing_heartbeat_idx`).
   */
  async function listStaleProcessingCandidates({ staleLeaseMs, limit = 20 }) {
    return executeQuery(
      `SELECT id, user_id, processing_attempt_id, active_ingestion_id, processing_heartbeat_at
       FROM public.documents
       WHERE processing_attempt_id IS NOT NULL
         AND processing_heartbeat_at < CURRENT_TIMESTAMP - ($1 * interval '1 millisecond')
       ORDER BY processing_heartbeat_at ASC
       LIMIT $2`,
      [staleLeaseMs, limit],
    );
  }

  /**
   * Recover one expired lease inside its own idempotent transaction using
   * `FOR UPDATE SKIP LOCKED` and matching the observed expired token so a
   * freshly heartbeated or concurrent recovery runner is never raced.
   */
  async function recoverOneStaleJob({
    documentId,
    userId,
    observedAttemptId,
    staleLeaseMs,
  }) {
    return runInTransaction(async (txQuery) => {
      const locked = await txQuery(
        `SELECT id, active_ingestion_id
         FROM public.documents
         WHERE id = $1
           AND user_id = $2
           AND processing_attempt_id = $3
           AND processing_heartbeat_at < CURRENT_TIMESTAMP - ($4 * interval '1 millisecond')
         FOR UPDATE SKIP LOCKED`,
        [documentId, userId, observedAttemptId, staleLeaseMs],
      );

      if (locked.length === 0) {
        return { recovered: false, mode: null };
      }

      const activeIngestionId = locked[0].active_ingestion_id ?? null;

      await txQuery(
        `DELETE FROM public.document_chunks
         WHERE user_id = $1
           AND document_id = $2
           AND ingestion_id = $3
           AND ($4::uuid IS NULL OR ingestion_id <> $4::uuid)`,
        [userId, documentId, observedAttemptId, activeIngestionId],
      );

      if (activeIngestionId) {
        await txQuery(
          `UPDATE public.documents
           SET processing_attempt_id = NULL,
               processing_started_at = NULL,
               processing_heartbeat_at = NULL,
               last_processing_error = 'Reprocessing was interrupted before completion.'
           WHERE id = $1
             AND user_id = $2
             AND processing_attempt_id = $3`,
          [documentId, userId, observedAttemptId],
        );
        return { recovered: true, mode: "reprocess_preserved_ready" };
      }

      await txQuery(
        `UPDATE public.documents
         SET status = 'failed',
             processing_attempt_id = NULL,
             processing_started_at = NULL,
             processing_heartbeat_at = NULL,
             error_message = 'Processing was interrupted before completion. Please retry.'
         WHERE id = $1
           AND user_id = $2
           AND processing_attempt_id = $3`,
        [documentId, userId, observedAttemptId],
      );
      return { recovered: true, mode: "initial_marked_failed" };
    });
  }

  return {
    findDocumentStateById,
    claimInitialProcessing,
    claimRetryProcessing,
    claimReprocessing,
    updateHeartbeat,
    commitIngestionSwap,
    failIngestionAttempt,
    listStaleProcessingCandidates,
    recoverOneStaleJob,
  };
}

export const documentRepository = createDocumentRepository();
