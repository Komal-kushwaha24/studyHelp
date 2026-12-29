import { query, withTransaction } from "../config/database.js";

const DEFAULT_CONVERSATION_TITLE = "New conversation";
const AUTO_TITLE_MAX_LENGTH = 72;

function buildAutoTitleFromQuestion(question) {
  const compact = String(question ?? "").replace(/\s+/g, " ").trim();
  if (!compact) return DEFAULT_CONVERSATION_TITLE;
  return compact.length <= AUTO_TITLE_MAX_LENGTH
    ? compact
    : `${compact.slice(0, AUTO_TITLE_MAX_LENGTH - 3).trim()}...`;
}

function normalizeMessageRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    conversationId: row.conversation_id,
    role: row.role,
    text: row.content,
    content: row.content,
    sources: Array.isArray(row.sources) ? row.sources : [],
    insufficientContext: Boolean(row.insufficient_context),
    ungroundedWarning: Boolean(row.ungrounded_warning),
    createdAt: row.created_at,
  };
}

function normalizeConversationRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    documentId: row.document_id,
    title: row.title,
    documentTitle: row.document_title ?? null,
    documentStatus: row.document_status ?? null,
    pageCount: row.page_count ?? null,
    messageCount:
      typeof row.message_count === "number" ? row.message_count : undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Create a repository encapsulating parameterized SQL for MissT Tutor
 * conversations and messages (composite-FK isolated per user).
 */
export function createTutorRepository({
  executeQuery = query,
  runInTransaction = withTransaction,
} = {}) {
  async function findOwnedDocument({ userId, documentId }) {
    const rows = await executeQuery(
      `SELECT id, title, status, page_count
       FROM public.documents
       WHERE id = $1
         AND user_id = $2`,
      [documentId, userId],
    );
    return rows[0] ?? null;
  }

  async function listConversationsByDocument({ userId, documentId }) {
    const rows = await executeQuery(
      `SELECT
         c.id,
         c.document_id,
         c.title,
         c.created_at,
         c.updated_at,
         d.title AS document_title,
         d.status AS document_status,
         d.page_count,
         COUNT(m.id)::int AS message_count
       FROM public.tutor_conversations AS c
       INNER JOIN public.documents AS d
         ON d.user_id = c.user_id
        AND d.id = c.document_id
       LEFT JOIN public.tutor_messages AS m
         ON m.user_id = c.user_id
        AND m.conversation_id = c.id
       WHERE c.user_id = $1
         AND c.document_id = $2
       GROUP BY c.id, d.title, d.status, d.page_count
       ORDER BY c.updated_at DESC, c.created_at DESC`,
      [userId, documentId],
    );
    return rows.map(normalizeConversationRow);
  }

  async function findConversationById({ userId, conversationId }) {
    const rows = await executeQuery(
      `SELECT
         c.id,
         c.document_id,
         c.title,
         c.created_at,
         c.updated_at,
         d.title AS document_title,
         d.status AS document_status,
         d.page_count
       FROM public.tutor_conversations AS c
       INNER JOIN public.documents AS d
         ON d.user_id = c.user_id
        AND d.id = c.document_id
       WHERE c.user_id = $1
         AND c.id = $2`,
      [userId, conversationId],
    );
    return normalizeConversationRow(rows[0]);
  }

  async function createConversation({ userId, documentId, title }) {
    const resolvedTitle =
      typeof title === "string" && title.trim() !== ""
        ? title.trim()
        : DEFAULT_CONVERSATION_TITLE;

    const rows = await executeQuery(
      `INSERT INTO public.tutor_conversations (user_id, document_id, title)
       SELECT $1, d.id, $3
       FROM public.documents AS d
       WHERE d.user_id = $1
         AND d.id = $2
       RETURNING id, document_id, title, created_at, updated_at`,
      [userId, documentId, resolvedTitle],
    );
    return normalizeConversationRow(rows[0]);
  }

  async function deleteConversation({ userId, conversationId }) {
    const rows = await executeQuery(
      `DELETE FROM public.tutor_conversations
       WHERE user_id = $1
         AND id = $2
       RETURNING id`,
      [userId, conversationId],
    );
    return rows.length === 1;
  }

  async function listMessagesByConversation({ userId, conversationId }) {
    const rows = await executeQuery(
      `SELECT
         id,
         conversation_id,
         role,
         content,
         sources,
         insufficient_context,
         ungrounded_warning,
         created_at
       FROM public.tutor_messages
       WHERE user_id = $1
         AND conversation_id = $2
       ORDER BY created_at ASC, id ASC`,
      [userId, conversationId],
    );
    return rows.map(normalizeMessageRow);
  }

  /**
   * Fetch the last `limit` messages chronologically for multi-turn context.
   */
  async function listRecentMessagesForPrompt({
    userId,
    conversationId,
    limit = 6,
  }) {
    if (!Number.isInteger(limit) || limit <= 0) {
      return [];
    }
    const rows = await executeQuery(
      `SELECT role, content
       FROM (
         SELECT role, content, created_at, id
         FROM public.tutor_messages
         WHERE user_id = $1
           AND conversation_id = $2
         ORDER BY created_at DESC, id DESC
         LIMIT $3
       ) AS recent
       ORDER BY created_at ASC, id ASC`,
      [userId, conversationId, limit],
    );
    return rows;
  }

  /**
   * Persist the user question and verified assistant response atomically,
   * bumping `updated_at` and auto-titling a fresh `'New conversation'`.
   */
  async function appendMessagePair({
    userId,
    conversationId,
    userQuestion,
    assistantAnswer,
    sources = [],
    insufficientContext = false,
    ungroundedWarning = false,
  }) {
    return runInTransaction(async (txQuery) => {
      const userRows = await txQuery(
        `INSERT INTO public.tutor_messages (
           user_id,
           conversation_id,
           role,
           content,
           sources,
           insufficient_context,
           ungrounded_warning
         )
         VALUES ($1, $2, 'user', $3, '[]'::jsonb, false, false)
         RETURNING
           id,
           conversation_id,
           role,
           content,
           sources,
           insufficient_context,
           ungrounded_warning,
           created_at`,
        [userId, conversationId, userQuestion],
      );

      const assistantRows = await txQuery(
        `INSERT INTO public.tutor_messages (
           user_id,
           conversation_id,
           role,
           content,
           sources,
           insufficient_context,
           ungrounded_warning
         )
         VALUES ($1, $2, 'assistant', $3, $4::jsonb, $5, $6)
         RETURNING
           id,
           conversation_id,
           role,
           content,
           sources,
           insufficient_context,
           ungrounded_warning,
           created_at`,
        [
          userId,
          conversationId,
          assistantAnswer,
          JSON.stringify(Array.isArray(sources) ? sources : []),
          Boolean(insufficientContext),
          Boolean(ungroundedWarning),
        ],
      );

      const autoTitle = buildAutoTitleFromQuestion(userQuestion);
      const convRows = await txQuery(
        `UPDATE public.tutor_conversations
         SET title = CASE
               WHEN title = $3 THEN $4
               ELSE title
             END,
             updated_at = CURRENT_TIMESTAMP
         WHERE user_id = $1
           AND id = $2
         RETURNING id, document_id, title, created_at, updated_at`,
        [userId, conversationId, DEFAULT_CONVERSATION_TITLE, autoTitle],
      );

      return {
        userMessage: normalizeMessageRow(userRows[0]),
        assistantMessage: normalizeMessageRow(assistantRows[0]),
        conversation: normalizeConversationRow(convRows[0]),
      };
    });
  }

  return {
    findOwnedDocument,
    listConversationsByDocument,
    findConversationById,
    createConversation,
    deleteConversation,
    listMessagesByConversation,
    listRecentMessagesForPrompt,
    appendMessagePair,
  };
}

export const tutorRepository = createTutorRepository();
