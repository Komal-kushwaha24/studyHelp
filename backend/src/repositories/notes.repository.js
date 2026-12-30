import { query, withTransaction } from "../config/database.js";

const NOTE_COLUMNS = `
  id,
  user_id,
  document_id,
  chapter_key,
  chapter_title,
  page_start,
  page_end,
  source_ingestion_id,
  status,
  generation_attempt_id,
  generation_started_at,
  sections,
  markdown,
  edited_markdown,
  is_user_edited,
  edited_at,
  generation_model,
  truncated,
  error_message,
  created_at,
  updated_at
`;

function normalizeNoteRow(row) {
  if (!row) return null;
  const sections = Array.isArray(row.sections) ? row.sections : [];
  const markdown = typeof row.markdown === "string" ? row.markdown : "";
  const isUserEdited = Boolean(row.is_user_edited);
  const editedMarkdown =
    typeof row.edited_markdown === "string" ? row.edited_markdown : null;

  return {
    id: row.id,
    documentId: row.document_id,
    chapterKey: row.chapter_key,
    chapterTitle: row.chapter_title,
    pageStart: row.page_start,
    pageEnd: row.page_end,
    sourceIngestionId: row.source_ingestion_id,
    status: row.status,
    generationAttemptId: row.generation_attempt_id ?? null,
    generationStartedAt: row.generation_started_at ?? null,
    sections,
    markdown,
    editedMarkdown,
    isUserEdited,
    editedAt: row.edited_at ?? null,
    effectiveMarkdown: isUserEdited && editedMarkdown !== null ? editedMarkdown : markdown,
    generationModel: row.generation_model ?? null,
    truncated: Boolean(row.truncated),
    errorMessage: row.error_message ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Create a repository encapsulating parameterized SQL for chapter-wise AI Notes
 * with composite ownership isolation, atomic generation lease claims, fenced
 * commits, and independent user-edited Markdown persistence.
 */
export function createNotesRepository({
  executeQuery = query,
  runInTransaction = withTransaction,
} = {}) {
  async function findOwnedDocument({ userId, documentId }) {
    const rows = await executeQuery(
      `SELECT id, title, status, active_ingestion_id, page_count
       FROM public.documents
       WHERE id = $1
         AND user_id = $2`,
      [documentId, userId],
    );
    return rows[0] ?? null;
  }

  /**
   * Load all active chunks for one owned ready document ordered monotonically.
   * Deliberately omits the 1536-dim embedding vector column to keep notes
   * generation queries lightweight and fast.
   */
  async function listActiveChunksForNotes({ userId, documentId }) {
    const rows = await executeQuery(
      `SELECT
         c.id,
         c.document_id,
         c.ingestion_id,
         c.chunk_index,
         c.page_start,
         c.page_end,
         c.token_count,
         c.char_count,
         c.section_heading,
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
      documentId: row.document_id,
      ingestionId: row.ingestion_id,
      chunkIndex: row.chunk_index,
      pageStart: row.page_start,
      pageEnd: row.page_end,
      tokenCount: row.token_count,
      charCount: row.char_count,
      sectionHeading: row.section_heading ?? null,
      content: row.content,
    }));
  }

  async function listNotesByDocument({ userId, documentId }) {
    const rows = await executeQuery(
      `SELECT ${NOTE_COLUMNS}
       FROM public.document_notes
       WHERE user_id = $1
         AND document_id = $2
       ORDER BY page_start ASC, chapter_key ASC`,
      [userId, documentId],
    );
    return rows.map(normalizeNoteRow);
  }

  async function findNoteByChapter({ userId, documentId, chapterKey }) {
    const rows = await executeQuery(
      `SELECT ${NOTE_COLUMNS}
       FROM public.document_notes
       WHERE user_id = $1
         AND document_id = $2
         AND chapter_key = $3`,
      [userId, documentId, chapterKey],
    );
    return normalizeNoteRow(rows[0]);
  }

  /**
   * Atomically claim chapter generation via PostgreSQL row-level conflict lock.
   * - Allows claiming a brand-new chapter, a `ready`/`failed` chapter, or an
   *   expired `generating` lease.
   * - Preserves existing `sections`, `markdown`, `edited_markdown`, and
   *   `source_ingestion_id` until fenced commit succeeds.
   * - Refuses to overwrite a user-edited chapter unless `confirmOverwrite === true`.
   */
  async function claimChapterGeneration({
    userId,
    documentId,
    chapterKey,
    chapterTitle,
    pageStart,
    pageEnd,
    sourceIngestionId,
    attemptId,
    staleLeaseMs,
    confirmOverwrite = false,
  }) {
    const rows = await executeQuery(
      `INSERT INTO public.document_notes (
         user_id,
         document_id,
         chapter_key,
         chapter_title,
         page_start,
         page_end,
         source_ingestion_id,
         status,
         generation_attempt_id,
         generation_started_at,
         error_message
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'generating', $8, CURRENT_TIMESTAMP, NULL)
       ON CONFLICT (user_id, document_id, chapter_key) DO UPDATE
       SET status = 'generating',
           generation_attempt_id = EXCLUDED.generation_attempt_id,
           generation_started_at = CURRENT_TIMESTAMP,
           error_message = NULL
       WHERE (
               public.document_notes.status <> 'generating'
               OR public.document_notes.generation_started_at IS NULL
               OR public.document_notes.generation_started_at <
                  CURRENT_TIMESTAMP - ($9::bigint * interval '1 millisecond')
             )
         AND (
               public.document_notes.is_user_edited = false
               OR $10::boolean = true
             )
       RETURNING ${NOTE_COLUMNS}`,
      [
        userId,
        documentId,
        chapterKey,
        chapterTitle,
        pageStart,
        pageEnd,
        sourceIngestionId,
        attemptId,
        staleLeaseMs,
        Boolean(confirmOverwrite),
      ],
    );
    return normalizeNoteRow(rows[0]);
  }

  /**
   * Commit generated notes strictly if caller still owns `generation_attempt_id`.
   * Clears user-edited Markdown only when `clearUserEdits === true` (after
   * explicit confirmation from the user).
   */
  async function completeChapterGeneration({
    userId,
    documentId,
    chapterKey,
    attemptId,
    chapterTitle,
    pageStart,
    pageEnd,
    sourceIngestionId,
    sections,
    markdown,
    generationModel,
    truncated,
    clearUserEdits = false,
  }) {
    return runInTransaction(async (txQuery) => {
      const rows = await txQuery(
        `UPDATE public.document_notes
         SET chapter_title = $5,
             page_start = $6,
             page_end = $7,
             source_ingestion_id = $8,
             status = 'ready',
             generation_attempt_id = NULL,
             generation_started_at = NULL,
             sections = $9::jsonb,
             markdown = $10,
             generation_model = $11,
             truncated = $12,
             error_message = NULL,
             edited_markdown = CASE WHEN $13::boolean THEN NULL ELSE edited_markdown END,
             is_user_edited = CASE WHEN $13::boolean THEN false ELSE is_user_edited END,
             edited_at = CASE WHEN $13::boolean THEN NULL ELSE edited_at END
         WHERE user_id = $1
           AND document_id = $2
           AND chapter_key = $3
           AND generation_attempt_id = $4
         RETURNING ${NOTE_COLUMNS}`,
        [
          userId,
          documentId,
          chapterKey,
          attemptId,
          chapterTitle,
          pageStart,
          pageEnd,
          sourceIngestionId,
          JSON.stringify(sections),
          markdown,
          generationModel ?? null,
          Boolean(truncated),
          Boolean(clearUserEdits),
        ],
      );
      return normalizeNoteRow(rows[0]);
    });
  }

  /**
   * Record a generation failure strictly if caller still owns `generation_attempt_id`.
   * Restores `status = 'ready'` when prior valid sections or user edits exist so
   * failed regeneration never destroys saved work.
   */
  async function failChapterGeneration({
    userId,
    documentId,
    chapterKey,
    attemptId,
    errorMessage,
  }) {
    const safeError = String(errorMessage ?? "Notes generation failed.").slice(0, 500);
    const rows = await executeQuery(
      `UPDATE public.document_notes
       SET status = CASE
             WHEN jsonb_array_length(sections) > 0 OR is_user_edited THEN 'ready'
             ELSE 'failed'
           END,
           generation_attempt_id = NULL,
           generation_started_at = NULL,
           error_message = $5
       WHERE user_id = $1
         AND document_id = $2
         AND chapter_key = $3
         AND generation_attempt_id = $4
       RETURNING ${NOTE_COLUMNS}`,
      [userId, documentId, chapterKey, attemptId, safeError],
    );
    return normalizeNoteRow(rows[0]);
  }

  /**
   * Persist or discard independent user-edited Markdown without touching
   * AI-generated `sections`, `markdown`, citations, or `source_ingestion_id`.
   */
  async function updateEditedMarkdown({
    userId,
    documentId,
    chapterKey,
    editedMarkdown,
  }) {
    if (editedMarkdown === null) {
      const rows = await executeQuery(
        `UPDATE public.document_notes
         SET edited_markdown = NULL,
             is_user_edited = false,
             edited_at = NULL
         WHERE user_id = $1
           AND document_id = $2
           AND chapter_key = $3
         RETURNING ${NOTE_COLUMNS}`,
        [userId, documentId, chapterKey],
      );
      return normalizeNoteRow(rows[0]);
    }

    const rows = await executeQuery(
      `UPDATE public.document_notes
       SET edited_markdown = $4,
           is_user_edited = true,
           edited_at = CURRENT_TIMESTAMP
       WHERE user_id = $1
         AND document_id = $2
         AND chapter_key = $3
       RETURNING ${NOTE_COLUMNS}`,
      [userId, documentId, chapterKey, editedMarkdown],
    );
    return normalizeNoteRow(rows[0]);
  }

  return {
    findOwnedDocument,
    listActiveChunksForNotes,
    listNotesByDocument,
    findNoteByChapter,
    claimChapterGeneration,
    completeChapterGeneration,
    failChapterGeneration,
    updateEditedMarkdown,
  };
}

export const notesRepository = createNotesRepository();
