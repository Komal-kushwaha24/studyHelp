import { query, withTransaction } from "../config/database.js";
import {
  STUDY_MATERIALS_BUCKET,
  getSupabaseClient,
} from "../config/supabase.js";
import {
  STORAGE_REMOVE_BATCH_SIZE,
  removeUserStorageFilesInBatches,
} from "../utils/storageCleanup.js";

const SESSION_WITH_DOCS_SELECT = `
  SELECT
    s.id,
    s.title,
    s.description,
    s.client_request_id,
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
    client_request_id: row.client_request_id ?? null,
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

      const {
        title,
        description = null,
        documentIds = [],
        clientRequestId = null,
      } = req.body;

      const attachMissingAndLoad = async (txQuery, sessionId) => {
        for (const docId of documentIds) {
          await txQuery(
            `INSERT INTO study_session_documents (study_session_id, document_id)
             VALUES ($1, $2)
             ON CONFLICT (study_session_id, document_id) DO NOTHING`,
            [sessionId, docId],
          );
        }
        return loadOwnedSessionWithDocuments(txQuery, sessionId, userId);
      };

      const executeCreate = () =>
        runInTransaction(async (txQuery) => {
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

          // Idempotent recovery path: if this user already created a session with
          // the same clientRequestId (e.g. response lost during browser refresh),
          // return that session and complete any missing document associations.
          if (clientRequestId) {
            const existingRows = await txQuery(
              `SELECT id
               FROM study_sessions
               WHERE user_id = $1
                 AND client_request_id = $2`,
              [userId, clientRequestId],
            );

            if (existingRows.length > 0) {
              const existingSession = await attachMissingAndLoad(
                txQuery,
                existingRows[0].id,
              );
              return { studySession: existingSession, deduplicated: true };
            }
          }

          const insertedSessions = await txQuery(
            clientRequestId
              ? `INSERT INTO study_sessions (user_id, title, description, client_request_id)
                 VALUES ($1, $2, $3, $4)
                 RETURNING id`
              : `INSERT INTO study_sessions (user_id, title, description)
                 VALUES ($1, $2, $3)
                 RETURNING id`,
            clientRequestId
              ? [userId, title, description, clientRequestId]
              : [userId, title, description],
          );

          const createdId = insertedSessions[0]?.id;
          if (!createdId) {
            throw new Error("Failed to create study session.");
          }

          const fullSession = await attachMissingAndLoad(txQuery, createdId);
          return { studySession: fullSession, deduplicated: false };
        });

      let outcome;
      try {
        outcome = await executeCreate();
      } catch (error) {
        // Under concurrent requests sharing (user_id, client_request_id), the
        // partial unique index rejects the second INSERT with 23505 and aborts
        // that transaction. Recover in a fresh transaction and return the winning
        // session with any missing document links attached.
        if (error?.code === "23505" && clientRequestId) {
          outcome = await runInTransaction(async (txQuery) => {
            if (documentIds.length > 0) {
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

            const existingRows = await txQuery(
              `SELECT id
               FROM study_sessions
               WHERE user_id = $1
                 AND client_request_id = $2`,
              [userId, clientRequestId],
            );

            if (existingRows.length === 0) {
              throw error;
            }

            const existingSession = await attachMissingAndLoad(
              txQuery,
              existingRows[0].id,
            );
            return { studySession: existingSession, deduplicated: true };
          });
        } else {
          throw error;
        }
      }

      if (outcome.missingDocuments) {
        return res.status(404).json({
          success: false,
          message: "One or more selected documents were not found.",
        });
      }

      return res.status(outcome.deduplicated ? 200 : 201).json({
        success: true,
        studySession: outcome.studySession,
        ...(outcome.deduplicated ? { deduplicated: true } : {}),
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
 * Deletes the owned study session (letting PostgreSQL ON DELETE CASCADE remove
 * study_session_documents, session-linked quizzes, and flashcard decks), then
 * removes only orphan PDFs that are no longer linked to ANY other study session
 * from Supabase Storage and public.documents inside the same transaction.
 *
 * If Supabase Storage deletion fails, the transaction rolls back so the
 * session and remaining document metadata stay intact for a safe, idempotent retry.
 */
export function createDeleteStudySessionController({
  runInTransaction = withTransaction,
  getStorageClient = getSupabaseClient,
  bucketName = STUDY_MATERIALS_BUCKET,
  storageRemoveBatchSize = STORAGE_REMOVE_BATCH_SIZE,
} = {}) {
  return async function deleteStudySession(req, res, next) {
    try {
      const userId = getAuthenticatedUserId(req, res);
      if (!userId) return undefined;

      const sessionId = req.params.id;
      const result = await runInTransaction(async (txQuery) => {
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

        // Collect all PDF IDs currently linked to this session before deletion.
        const linkedRows = await txQuery(
          `SELECT document_id
           FROM study_session_documents
           WHERE study_session_id = $1`,
          [sessionId],
        );
        const linkedDocumentIds = [
          ...new Set(linkedRows.map((row) => row.document_id).filter(Boolean)),
        ];

        // Delete the study session. Existing FK ON DELETE CASCADE constraints
        // remove study_session_documents, session-linked quizzes, and flashcard decks.
        const deletedRows = await txQuery(
          `DELETE FROM study_sessions
           WHERE id = $1
             AND user_id = $2
           RETURNING id`,
          [sessionId, userId],
        );

        if (deletedRows.length === 0) {
          return null;
        }

        if (linkedDocumentIds.length === 0) {
          return {
            deletedOrphanDocumentCount: 0,
            preservedSharedDocumentCount: 0,
          };
        }

        // Identify only documents owned by this user that are now unlinked from
        // every study session. Shared PDFs stay preserved in Storage and DB.
        const orphanDocs = await txQuery(
          `SELECT d.id, d.storage_path
           FROM documents AS d
           WHERE d.user_id = $1
             AND d.id = ANY($2::uuid[])
             AND NOT EXISTS (
               SELECT 1
               FROM study_session_documents AS ssd
               WHERE ssd.document_id = d.id
             )`,
          [userId, linkedDocumentIds],
        );

        if (orphanDocs.length > 0) {
          const storageBucket = getStorageClient().storage.from(bucketName);
          await removeUserStorageFilesInBatches({
            docs: orphanDocs,
            userId,
            storageBucket,
            executeDeleteQuery: txQuery,
            batchSize: storageRemoveBatchSize,
            errorPrefix: "Failed to remove orphan PDF files from storage",
          });
        }

        return {
          deletedOrphanDocumentCount: orphanDocs.length,
          preservedSharedDocumentCount:
            linkedDocumentIds.length - orphanDocs.length,
        };
      });

      if (!result) {
        return res.status(404).json({
          success: false,
          message: "Study session not found.",
        });
      }

      return res.status(200).json({
        success: true,
        message: "Study session deleted successfully.",
        ...result,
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

export function createGetDashboardStatsController({ executeQuery = query } = {}) {
  return async function getDashboardStats(req, res, next) {
    try {
      const userId = getAuthenticatedUserId(req, res);
      if (!userId) return undefined;

      const rows = await executeQuery(
        `SELECT
           (SELECT COUNT(*)::int FROM public.study_sessions WHERE user_id = $1) AS study_session_count,
           (SELECT COUNT(*)::int FROM public.documents WHERE user_id = $1) AS document_count,
           (SELECT COUNT(*)::int FROM public.quizzes WHERE user_id = $1) AS quiz_count,
           (SELECT COUNT(*)::int FROM public.flashcard_decks WHERE user_id = $1) AS flashcard_deck_count`,
        [userId],
      );

      const row = rows[0] ?? {};
      return res.status(200).json({
        success: true,
        stats: {
          studySessionCount: Number(row.study_session_count ?? 0),
          documentCount: Number(row.document_count ?? 0),
          quizCount: Number(row.quiz_count ?? 0),
          flashcardDeckCount: Number(row.flashcard_deck_count ?? 0),
        },
      });
    } catch (error) {
      return next(error);
    }
  };
}

export const getDashboardStats = createGetDashboardStatsController();
export const listStudySessions = createListStudySessionsController();
export const createStudySession = createCreateStudySessionController();
export const getStudySession = createGetStudySessionController();
export const updateStudySession = createUpdateStudySessionController();
export const deleteStudySession = createDeleteStudySessionController();
export const attachDocumentToStudySession =
  createAttachDocumentToStudySessionController();
export const detachDocumentFromStudySession =
  createDetachDocumentFromStudySessionController();
