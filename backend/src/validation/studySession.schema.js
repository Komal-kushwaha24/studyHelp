import { z } from "zod";

export const STUDY_SESSION_TITLE_MAX_LENGTH = 120;
export const STUDY_SESSION_DESCRIPTION_MAX_LENGTH = 240;
const MAX_ATTACHED_DOCUMENTS_PER_REQUEST = 25;

/**
 * Normalize an optional study-session description so blank strings become null
 * rather than persisting empty whitespace in PostgreSQL.
 */
const optionalDescriptionSchema = z
  .union([
    z
      .string({
        error: "Description must be a string",
      })
      .trim()
      .max(
        STUDY_SESSION_DESCRIPTION_MAX_LENGTH,
        `Description must be at most ${STUDY_SESSION_DESCRIPTION_MAX_LENGTH} characters`,
      ),
    z.null(),
  ])
  .optional()
  .transform((value) => {
    if (value === undefined) return undefined;
    if (value === null || value === "") return null;
    return value;
  });

/**
 * Validates POST /api/study-sessions payloads.
 * .strict() prevents clients from injecting userId or arbitrary database fields.
 */
export const createStudySessionSchema = z
  .object({
    title: z
      .string({
        error: "Study session title is required",
      })
      .trim()
      .min(1, "Study session title is required")
      .max(
        STUDY_SESSION_TITLE_MAX_LENGTH,
        `Title must be at most ${STUDY_SESSION_TITLE_MAX_LENGTH} characters`,
      ),
    description: optionalDescriptionSchema,
    clientRequestId: z
      .string()
      .uuid("Invalid client request ID")
      .optional(),
    documentIds: z
      .array(z.string().uuid("Invalid document ID"))
      .max(
        MAX_ATTACHED_DOCUMENTS_PER_REQUEST,
        `At most ${MAX_ATTACHED_DOCUMENTS_PER_REQUEST} documents can be attached at once`,
      )
      .optional()
      .transform((ids) => (Array.isArray(ids) ? [...new Set(ids)] : [])),
  })
  .strict();

/**
 * Validates PATCH /api/study-sessions/:id payloads for updating title and/or description.
 */
export const updateStudySessionSchema = z
  .object({
    title: z
      .string({
        error: "Study session title must be a string",
      })
      .trim()
      .min(1, "Study session title must not be empty")
      .max(
        STUDY_SESSION_TITLE_MAX_LENGTH,
        `Title must be at most ${STUDY_SESSION_TITLE_MAX_LENGTH} characters`,
      )
      .optional(),
    description: optionalDescriptionSchema,
  })
  .strict()
  .refine(
    (data) => data.title !== undefined || data.description !== undefined,
    { message: "Provide a title or description to update" },
  );

/**
 * Validates :id route parameters for study sessions as UUIDs.
 */
export const studySessionIdParamSchema = z
  .object({
    id: z.string().uuid("Invalid study session ID"),
  })
  .strict();

/**
 * Validates :id and :documentId route parameters for session document removal.
 */
export const studySessionDocumentParamsSchema = z
  .object({
    id: z.string().uuid("Invalid study session ID"),
    documentId: z.string().uuid("Invalid document ID"),
  })
  .strict();

/**
 * Validates POST /api/study-sessions/:id/documents body.
 */
export const attachStudySessionDocumentSchema = z
  .object({
    documentId: z.string().uuid("Invalid document ID"),
  })
  .strict();
