import { z } from "zod";

const TITLE_MAX_LENGTH = 200;

/**
 * Validates optional multipart form metadata for POST /api/documents.
 * Ownership (user_id) and storage metadata are derived strictly server-side;
 * .strict() blocks clients from injecting userId, status, or storage_path.
 */
export const uploadDocumentSchema = z
  .object({
    title: z
      .string({
        error: "Title must be a string",
      })
      .trim()
      .min(1, "Title must not be empty")
      .max(TITLE_MAX_LENGTH, `Title must be at most ${TITLE_MAX_LENGTH} characters`)
      .optional(),
  })
  .strict();

/**
 * Validates :id route parameters as UUIDs before querying PostgreSQL.
 */
export const documentIdParamSchema = z
  .object({
    id: z.string().uuid("Invalid document ID"),
  })
  .strict();

/**
 * Validates PATCH /api/documents/:id payloads for renaming a document title.
 * .strict() prevents clients from mutating status, user_id, or storage_path.
 */
export const updateDocumentSchema = z
  .object({
    title: z
      .string({
        error: "Title must be a string",
      })
      .trim()
      .min(1, "Title must not be empty")
      .max(TITLE_MAX_LENGTH, `Title must be at most ${TITLE_MAX_LENGTH} characters`),
  })
  .strict();
