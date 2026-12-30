import { z } from "zod";

const CHAPTER_KEY_MAX_LENGTH = 120;
const EDITED_MARKDOWN_MAX_LENGTH = 100_000;
const CHAPTER_KEY_REGEX = /^[a-z0-9][a-z0-9_-]*$/;

export const chapterKeySchema = z
  .string({ error: "Chapter key must be a string" })
  .trim()
  .min(1, "Chapter key must not be empty")
  .max(
    CHAPTER_KEY_MAX_LENGTH,
    `Chapter key must be at most ${CHAPTER_KEY_MAX_LENGTH} characters`,
  )
  .regex(
    CHAPTER_KEY_REGEX,
    "Chapter key must contain only lowercase letters, numbers, hyphens, or underscores",
  );

export const generateNotesBodySchema = z
  .object({
    chapterKey: chapterKeySchema,
    confirmOverwrite: z.boolean().optional(),
  })
  .strict();

export const updateNotesParamSchema = z
  .object({
    id: z.string().uuid("Invalid document ID"),
    chapterKey: chapterKeySchema,
  })
  .strict();

export const updateNotesBodySchema = z
  .object({
    editedMarkdown: z.union([
      z
        .string({ error: "editedMarkdown must be a string or null" })
        .trim()
        .min(1, "Edited notes cannot be empty")
        .max(
          EDITED_MARKDOWN_MAX_LENGTH,
          `Edited notes must be at most ${EDITED_MARKDOWN_MAX_LENGTH} characters`,
        ),
      z.null(),
    ]),
  })
  .strict();

/**
 * Validates the structured JSON returned by Gemini for one chunk batch.
 * Intentionally ignores any model-supplied page numbers: the backend computes
 * `pageNumbers` strictly from PostgreSQL chunk rows mapped via `chunkIds`.
 */
export const modelNoteSectionSchema = z.object({
  title: z.string().trim().min(1).max(160),
  contentMarkdown: z.string().trim().min(1).max(20_000),
  chunkIds: z.array(z.string().trim().min(1)).default([]),
});

export const modelNotesPayloadSchema = z.object({
  sections: z.array(modelNoteSectionSchema).min(1),
});
