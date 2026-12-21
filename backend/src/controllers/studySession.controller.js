import { query, withTransaction } from "../config/database.js";

const SESSION_WITH_DOCS_SELECT = `
  SELECT
    s.id,
    s.title,
    s.description,
    s.created_at,
    s.updated_at,
    COUNT(d.id)::int AS document_count,
    COALESCE(
      json_agg(
        json_build_object(
          'id', d.id,
          'title', d.title,
          'original_filename', d.original_filename,
          'file_size', d.file_size,
          'mime_type', d.mime_type,
          'status', d.status,
          'error_message', d.error_message,
          'created_at', d.created_at,
          'updated_at', d.updated_at
        )
        ORDER BY ssd.added_at DESC
      ) FILTER (WHERE d.id IS NOT NULL),
      '[]'::json
    ) AS documents
  FROM study_sessions AS s
  LEFT JOIN study_session_documents AS ssd ON ssd.study_session_id = s.id
  LEFT JOIN documents AS d ON d.id = ssd.document_id AND d.user_id = s.user_id
`;

/**
 * Normalize a returned session row so callers always receive an array for
 * documents and a numeric document_count.
 */
function normalizeSessionRow(row) {
  if (!row) return null;
  const documents = Array.isArray(row.documents) ? row.documents : [];
  return {
    id: row.id,
    title: row.title,
    description: row.description ?? null,
    document_count:
      typeof row.document_count === "number" ? row.document_count : documents.length,
    documents,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

/**
 * Fetch one study session along with its attached owned PDFs, scoped strictly to userId.
 */
async function loadOwnedSessionWithDocuments(executeQuery, sessionId, userId) {
  const rows = await executeQuery(
    `${SESSION_WITH_DOCS_SELECT}
     WHERE s.id = $1
       AND s.user_id = $2
     GROUP BY s.id`,
    [sessionId, userId],
  );
  return normalizeSessionRow(rows[0]);
}

function getAuthenticatedUserId(req, res) {
  const userId = req.user?.id;
  if (typeof userId !== "string" || userId.trim() === "") {
    res.status(401).json({
      success: false,
      message: "Authentication required.",
    });
    return null;
  }
  return userId;
}

/**
 * Create the Express handler for GET /api/study-sessions.
 * Lists every Study Session owned by the authenticated user with attached documents.
 */
export function createListStudySessionsController({ executeQuery = query } = {}) {
  return async function listStudySessions(req, res, next) {
    try {
      const userId = getAuthenticatedUserId(req, res);
      if (!userId) return undefined;

      const rows = await executeQuery(
        `${SESSION_WITH_DOCS_SELECT}
         WHERE s.user_id = $1
         GROUP BY s.id
         ORDER BY s.updated_at DESC, s.created_at DESC`,
        [userId],
      );

      return res.status(200).json({
        success: true,
        studySessions: rows.map(normalizeSessionRow),
      });
    } catch (error) {
      return next(error);
    }
  };
}

/**
 * Create the Express handler for POST /api/study-sessions.
 * Creates a persistent Study Session (title + optional nullable description) and
 * optionally attaches owned PDF documents inside one transaction.
 */
export function createCreateStudySessionController({
  runInTransaction = withTransaction,
} = {}) {
  return async function createStudySession(req, res, next) {
    try {
      const userId = getAuthenticatedUserId(req, res);
      if (!userId) return undefined;

      const { title, description = null, documentIds = [] } = req.body;

      const outcome = await runInTransaction(async (txQuery) => {
        if (documentIds.length > 0) {
          // Enforce document ownership before linking so a caller cannot attach another user's PDF UUID.
          const ownedDocs = await txQuery(
            `SELECT id
             FROM documents
             WHERE id = ANY($1::uuid[])
               AND user_id = $2`,
            [documentIds, userId],
          );

          if (ownedDocs.length !== documentIds.length) {
            return { missingDocuments: true };
          }
        }

        const insertedSessions = await txQuery(
          `INSERT INTO study_sessions (user_id, title, description)
           VALUES ($1, $2, $3)
           RETURNING id`,
          [userId, title, description],
        );

        const createdId = insertedSessions[0]?.id;
        if (!createdId) {
          throw new Error("Failed to create study session.");
        }

        for (const docId of documentIds) {
          await txQuery(
            `INSERT INTO study_session_documents (study_session_id, document_id)
             VALUES ($1, $2)
             ON CONFLICT (study_session_id, document_id) DO NOTHING`,
            [createdId, docId],
          );
        }

        const fullSession = await loadOwnedSessionWithDocuments(
          txQuery,
          createdId,
          userId,
        );
        return { studySession: fullSession };
      });

      if (outcome.missingDocuments) {
        return res.status(404).json({
          success: false,
          message: "One or more selected documents were not found.",
        });
      }

      return res.status(201).json({
        success: true,
        studySession: outcome.studySession,
      });
    } catch (error) {
      if (error?.code === "23503") {
        return res.status(401).json({
          success: false,
          message: "Authenticated user account no longer exists.",
        });
      }
      return next(error);
    }
  };
}

/**
 * Create the Express handler for GET /api/study-sessions/:id.
 */
export function createGetStudySessionController({ executeQuery = query } = {}) {
  return async function getStudySession(req, res, next) {
    try {
      const userId = getAuthenticatedUserId(req, res);
      if (!userId) return undefined;

      const studySession = await loadOwnedSessionWithDocuments(
        executeQuery,
        req.params.id,
        userId,
      );

      if (!studySession) {
        return res.status(404).json({
          success: false,
          message: "Study session not found.",
        });
      }

      return res.status(200).json({
        success: true,
        studySession,
      });
    } catch (error) {
      return next(error);
    }
  };
}

/**
 * Create the Express handler for PATCH /api/study-sessions/:id.
 * Updates title and/or nullable description scoped strictly to user_id.
 */
export function createUpdateStudySessionController({
  executeQuery = query,
  runInTransaction = withTransaction,
} = {}) {
  return async function updateStudySession(req, res, next) {
    try {
      const userId = getAuthenticatedUserId(req, res);
      if (!userId) return undefined;

      const { title, description } = req.body;
      const assignments = [];
      const params = [];

      if (title !== undefined) {
        params.push(title);
        assignments.push(`title = $${params.length}`);
      }
      if (description !== undefined) {
        params.push(description);
        assignments.push(`description = $${params.length}`);
      }

      params.push(req.params.id, userId);
      const idIdx = params.length - 1;
      const userIdx = params.length;

      const updatedSession = await runInTransaction(async (txQuery) => {
        const updatedRows = await txQuery(
          `UPDATE study_sessions
           SET ${assignments.join(", ")}
           WHERE id = $${idIdx}
             AND user_id = $${userIdx}
           RETURNING id`,
          params,
        );

        if (updatedRows.length === 0) {
          return null;
        }

        return loadOwnedSessionWithDocuments(txQuery, req.params.id, userId);
      });

      if (!updatedSession) {
        return res.status(404).json({
          success: false,
          message: "Study session not found.",
        });
      }

      return res.status(200).json({
        success: true,
        studySession: updatedSession,
      });
    } catch (error) {
      return next(error);
    }
  };
}

/**
 * Create the Express handler for DELETE /api/study-sessions/:id.
 * Deletes only the session and its link rows; uploaded PDFs remain safe in /documents.
 */
export function createDeleteStudySessionController({ executeQuery = query } = {}) {
  return async function deleteStudySession(req, res, next) {
    try {
      const userId = getAuthenticatedUserId(req, res);
      if (!userId) return undefined;

      const rows = await executeQuery(
        `DELETE FROM study_sessions
         WHERE id = $1
           AND user_id = $2
         RETURNING id`,
        [req.params.id, userId],
      );

      if (rows.length === 0) {
        return res.status(404).json({
          success: false,
          message: "Study session not found.",
        });
      }

      return res.status(200).json({
        success: true,
        message: "Study session deleted successfully.",
      });
    } catch (error) {
      return next(error);
    }
  };
}

/**
 * Create the Express handler for POST /api/study-sessions/:id/documents.
 * Attaches an existing uploaded PDF to a Study Session after verifying ownership
 * of both the session and the document.
 */
export function createAttachDocumentToStudySessionController({
  runInTransaction = withTransaction,
} = {}) {
  return async function attachDocumentToStudySession(req, res, next) {
    try {
      const userId = getAuthenticatedUserId(req, res);
      if (!userId) return undefined;

      const { id: sessionId } = req.params;
      const { documentId } = req.body;

      const outcome = await runInTransaction(async (txQuery) => {
        const sessionRows = await txQuery(
          `SELECT id
           FROM study_sessions
           WHERE id = $1
             AND user_id = $2`,
          [sessionId, userId],
        );
        if (sessionRows.length === 0) {
          return { missingSession: true };
        }

        const docRows = await txQuery(
          `SELECT id
           FROM documents
           WHERE id = $1
             AND user_id = $2`,
          [documentId, userId],
        );
        if (docRows.length === 0) {
          return { missingDocument: true };
        }

        await txQuery(
          `INSERT INTO study_session_documents (study_session_id, document_id)
           VALUES ($1, $2)
           ON CONFLICT (study_session_id, document_id) DO NOTHING`,
          [sessionId, documentId],
        );

        await txQuery(
          `UPDATE study_sessions
           SET updated_at = CURRENT_TIMESTAMP
           WHERE id = $1
             AND user_id = $2`,
          [sessionId, userId],
        );

        const studySession = await loadOwnedSessionWithDocuments(
          txQuery,
          sessionId,
          userId,
        );
        return { studySession };
      });

      if (outcome.missingSession) {
        return res.status(404).json({
          success: false,
          message: "Study session not found.",
        });
      }

      if (outcome.missingDocument) {
        return res.status(404).json({
          success: false,
          message: "Document not found.",
        });
      }

      return res.status(200).json({
        success: true,
        studySession: outcome.studySession,
      });
    } catch (error) {
      return next(error);
    }
  };
}

/**
 * Create the Express handler for DELETE /api/study-sessions/:id/documents/:documentId.
 * Detaches a PDF from a Study Session without deleting the uploaded PDF itself.
 */
export function createDetachDocumentFromStudySessionController({
  runInTransaction = withTransaction,
} = {}) {
  return async function detachDocumentFromStudySession(req, res, next) {
    try {
      const userId = getAuthenticatedUserId(req, res);
      if (!userId) return undefined;

      const { id: sessionId, documentId } = req.params;

      const studySession = await runInTransaction(async (txQuery) => {
        const sessionRows = await txQuery(
          `SELECT id
           FROM study_sessions
           WHERE id = $1
             AND user_id = $2`,
          [sessionId, userId],
        );
        if (sessionRows.length === 0) {
          return null;
        }

        await txQuery(
          `DELETE FROM study_session_documents
           WHERE study_session_id = $1
             AND document_id = $2`,
          [sessionId, documentId],
        );

        await txQuery(
          `UPDATE study_sessions
           SET updated_at = CURRENT_TIMESTAMP
           WHERE id = $1
             AND user_id = $2`,
          [sessionId, userId],
        );

        return loadOwnedSessionWithDocuments(txQuery, sessionId, userId);
      });

      if (!studySession) {
        return res.status(404).json({
          success: false,
          message: "Study session not found.",
        });
      }

      return res.status(200).json({
        success: true,
        studySession,
      });
    } catch (error) {
      return next(error);
    }
  };
}

export const listStudySessions = createListStudySessionsController();
export const createStudySession = createCreateStudySessionController();
export const getStudySession = createGetStudySessionController();
export const updateStudySession = createUpdateStudySessionController();
export const deleteStudySession = createDeleteStudySessionController();
export const attachDocumentToStudySession =
  createAttachDocumentToStudySessionController();
export const detachDocumentFromStudySession =
  createDetachDocumentFromStudySessionController();
