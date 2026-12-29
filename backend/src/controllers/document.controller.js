import crypto from "node:crypto";
import path from "node:path";
import { query, withTransaction } from "../config/database.js";
import {
  STUDY_MATERIALS_BUCKET,
  getSupabaseClient,
} from "../config/supabase.js";
import { validatePdfBinarySignature } from "../middleware/upload.js";

const TITLE_MAX_LENGTH = 200;
const FILENAME_MAX_LENGTH = 150;
// Short lifetime (15 min) matches the access JWT TTL so students can read,
// switch tabs, and jump to cited pages without hitting InvalidJWT mid-session,
// while still keeping direct Storage URLs private and temporary.
export const SIGNED_URL_EXPIRES_SECONDS = 900;

/**
 * Strip directory segments and unsafe characters from an uploaded filename so
 * storage keys stay safe and deterministic inside the user's bucket prefix.
 */
function sanitizeFilename(rawName) {
  const baseName = path.basename(
    typeof rawName === "string" ? rawName : "document.pdf",
  ).trim();
  const safeName = baseName.replace(/[^a-zA-Z0-9._-]/g, "_");
  if (!safeName || safeName === "." || safeName === "..") {
    return "document.pdf";
  }
  return safeName.slice(0, FILENAME_MAX_LENGTH);
}

/**
 * Derive a clean non-blank document title from the optional request title or
 * the uploaded PDF filename.
 */
function resolveDocumentTitle(requestedTitle, originalFilename) {
  if (typeof requestedTitle === "string" && requestedTitle.trim() !== "") {
    return requestedTitle.trim().slice(0, TITLE_MAX_LENGTH);
  }

  const withoutExtension = originalFilename.replace(/\.pdf$/i, "").trim();
  const fallback = withoutExtension || originalFilename || "Untitled PDF";
  return fallback.slice(0, TITLE_MAX_LENGTH);
}

/**
 * Create the Express handler for POST /api/documents.
 * Re-verifies PDF magic bytes in memory, uploads the PDF to the private
 * Supabase Storage bucket under <userId>/<docId>/..., and inserts metadata
 * into public.documents (performing best-effort Storage cleanup if DB fails).
 */
export function createUploadDocumentController({
  executeQuery = query,
  getStorageClient = getSupabaseClient,
  validatePdfBuffer = validatePdfBinarySignature,
  generateId = () => crypto.randomUUID(),
  bucketName = STUDY_MATERIALS_BUCKET,
} = {}) {
  return async function uploadDocument(req, res, next) {
    let storageBucket = null;
    let uploadedStoragePath = null;

    try {
      const userId = req.user?.id;
      if (typeof userId !== "string" || userId.trim() === "") {
        return res.status(401).json({
          success: false,
          message: "Authentication required.",
        });
      }

      if (!req.file) {
        return res.status(400).json({
          success: false,
          message: "PDF file is required.",
        });
      }

      // Inspect actual binary magic bytes separately from Multer's MIME header.
      const signature = await validatePdfBuffer(req.file.buffer);
      if (!signature.valid) {
        return res.status(400).json({
          success: false,
          message: signature.reason,
        });
      }

      const documentId = generateId();
      const originalFilename = sanitizeFilename(req.file.originalname);
      const title = resolveDocumentTitle(req.body?.title, originalFilename);
      const storagePath = `${userId}/${documentId}/${originalFilename}`;

      const client = getStorageClient();
      storageBucket = client.storage.from(bucketName);

      const { error: uploadError } = await storageBucket.upload(
        storagePath,
        req.file.buffer,
        {
          contentType: signature.mimeType,
          upsert: false,
        },
      );

      if (uploadError) {
        const storageError = new Error(
          `Failed to upload file to storage${uploadError.message ? `: ${uploadError.message}` : "."}`,
        );
        storageError.statusCode = uploadError.statusCode;
        throw storageError;
      }

      uploadedStoragePath = storagePath;

      const rows = await executeQuery(
        `INSERT INTO documents (
           id,
           user_id,
           title,
           original_filename,
           storage_path,
           file_size,
           mime_type,
           status
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'uploaded')
         RETURNING
           id,
           title,
           original_filename,
           file_size,
           mime_type,
           status,
           error_message,
           created_at,
           updated_at`,
        [
          documentId,
          userId,
          title,
          originalFilename,
          storagePath,
          req.file.buffer.length,
          signature.mimeType,
        ],
      );

      return res.status(201).json({
        success: true,
        message: "PDF uploaded successfully.",
        document: rows[0],
      });
    } catch (error) {
      // Compensating cleanup: avoid orphaned files in Storage if metadata insert fails.
      if (storageBucket && uploadedStoragePath) {
        try {
          await storageBucket.remove([uploadedStoragePath]);
        } catch {
          // Preserve the original failure for error handling.
        }
      }

      // Foreign key violation means the JWT user no longer exists in public.users.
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
 * Create the Express handler for GET /api/documents.
 * Returns documents owned by req.user.id ordered newest first.
 */
export function createListDocumentsController({ executeQuery = query } = {}) {
  return async function listDocuments(req, res, next) {
    try {
      const userId = req.user?.id;
      if (typeof userId !== "string" || userId.trim() === "") {
        return res.status(401).json({
          success: false,
          message: "Authentication required.",
        });
      }

      const documents = await executeQuery(
        `SELECT
           id,
           title,
           original_filename,
           file_size,
           mime_type,
           status,
           error_message,
           created_at,
           updated_at
         FROM documents
         WHERE user_id = $1
         ORDER BY created_at DESC`,
        [userId],
      );

      return res.status(200).json({
        success: true,
        documents,
      });
    } catch (error) {
      return next(error);
    }
  };
}

/**
 * Create the Express handler for GET /api/documents/:id.
 * Enforces ownership by scoping lookup to both document id and req.user.id.
 */
export function createGetDocumentController({ executeQuery = query } = {}) {
  return async function getDocument(req, res, next) {
    try {
      const userId = req.user?.id;
      if (typeof userId !== "string" || userId.trim() === "") {
        return res.status(401).json({
          success: false,
          message: "Authentication required.",
        });
      }

      const rows = await executeQuery(
        `SELECT
           id,
           title,
           original_filename,
           file_size,
           mime_type,
           status,
           error_message,
           created_at,
           updated_at
         FROM documents
         WHERE id = $1
           AND user_id = $2`,
        [req.params.id, userId],
      );

      if (rows.length === 0) {
        return res.status(404).json({
          success: false,
          message: "Document not found.",
        });
      }

      return res.status(200).json({
        success: true,
        document: rows[0],
      });
    } catch (error) {
      return next(error);
    }
  };
}

/**
 * Create the Express handler for GET /api/documents/:id/file.
 * Verifies document ownership in PostgreSQL and generates a short-lived
 * Supabase Storage signed URL so the private bucket stays protected.
 */
export function createGetDocumentFileController({
  executeQuery = query,
  getStorageClient = getSupabaseClient,
  bucketName = STUDY_MATERIALS_BUCKET,
  expiresIn = SIGNED_URL_EXPIRES_SECONDS,
} = {}) {
  return async function getDocumentFile(req, res, next) {
    try {
      const userId = req.user?.id;
      if (typeof userId !== "string" || userId.trim() === "") {
        return res.status(401).json({
          success: false,
          message: "Authentication required.",
        });
      }

      const rows = await executeQuery(
        `SELECT
           id,
           title,
           original_filename,
           storage_path,
           file_size,
           mime_type
         FROM documents
         WHERE id = $1
           AND user_id = $2`,
        [req.params.id, userId],
      );

      const document = rows[0];
      if (!document) {
        return res.status(404).json({
          success: false,
          message: "Document not found.",
        });
      }

      // Pass download filename only when ?download=1 or ?download=true so previews stay inline.
      const downloadFlag = req.query?.download;
      const wantsDownload = downloadFlag === "1" || downloadFlag === "true";

      const storageBucket = getStorageClient().storage.from(bucketName);
      const { data, error: signedUrlError } = await storageBucket.createSignedUrl(
        document.storage_path,
        expiresIn,
        wantsDownload ? { download: document.original_filename } : undefined,
      );

      if (signedUrlError || !data?.signedUrl) {
        const storageError = new Error(
          `Failed to create signed file URL${signedUrlError?.message ? `: ${signedUrlError.message}` : "."}`,
        );
        storageError.statusCode = signedUrlError?.statusCode;
        throw storageError;
      }

      // Prevent caching a short-lived signed URL in HTTP caches.
      res.setHeader("Cache-Control", "no-store");

      return res.status(200).json({
        success: true,
        url: data.signedUrl,
        expiresIn,
        document: {
          id: document.id,
          title: document.title,
          original_filename: document.original_filename,
          file_size: document.file_size,
          mime_type: document.mime_type,
        },
      });
    } catch (error) {
      return next(error);
    }
  };
}

/**
 * Create the Express handler for PATCH /api/documents/:id.
 * Renames a document's display title while enforcing user_id ownership.
 */
export function createUpdateDocumentController({ executeQuery = query } = {}) {
  return async function updateDocument(req, res, next) {
    try {
      const userId = req.user?.id;
      if (typeof userId !== "string" || userId.trim() === "") {
        return res.status(401).json({
          success: false,
          message: "Authentication required.",
        });
      }

      const rows = await executeQuery(
        `UPDATE documents
         SET title = $1
         WHERE id = $2
           AND user_id = $3
         RETURNING
           id,
           title,
           original_filename,
           file_size,
           mime_type,
           status,
           error_message,
           created_at,
           updated_at`,
        [req.body.title, req.params.id, userId],
      );

      if (rows.length === 0) {
        return res.status(404).json({
          success: false,
          message: "Document not found.",
        });
      }

      return res.status(200).json({
        success: true,
        document: rows[0],
      });
    } catch (error) {
      return next(error);
    }
  };
}

/**
 * Create the Express handler for DELETE /api/documents/:id.
 * Deletes the owned metadata row and its Supabase Storage object inside one
 * transaction so Storage failures roll back the database delete.
 */
export function createDeleteDocumentController({
  runInTransaction = withTransaction,
  getStorageClient = getSupabaseClient,
  bucketName = STUDY_MATERIALS_BUCKET,
} = {}) {
  return async function deleteDocument(req, res, next) {
    try {
      const userId = req.user?.id;
      if (typeof userId !== "string" || userId.trim() === "") {
        return res.status(401).json({
          success: false,
          message: "Authentication required.",
        });
      }

      const deleted = await runInTransaction(async (txQuery) => {
        const rows = await txQuery(
          `DELETE FROM documents
           WHERE id = $1
             AND user_id = $2
           RETURNING id, storage_path`,
          [req.params.id, userId],
        );

        const target = rows[0];
        if (!target) {
          return null;
        }

        const storageBucket = getStorageClient().storage.from(bucketName);
        const { error: removeError } = await storageBucket.remove([
          target.storage_path,
        ]);

        if (removeError) {
          const storageError = new Error(
            `Failed to remove file from storage${removeError.message ? `: ${removeError.message}` : "."}`,
          );
          storageError.statusCode = removeError.statusCode;
          throw storageError;
        }

        return target;
      });

      if (!deleted) {
        return res.status(404).json({
          success: false,
          message: "Document not found.",
        });
      }

      return res.status(200).json({
        success: true,
        message: "Document deleted successfully.",
      });
    } catch (error) {
      return next(error);
    }
  };
}

export const uploadDocument = createUploadDocumentController();
export const listDocuments = createListDocumentsController();
export const getDocument = createGetDocumentController();
export const getDocumentFile = createGetDocumentFileController();
export const updateDocument = createUpdateDocumentController();
export const deleteDocument = createDeleteDocumentController();
