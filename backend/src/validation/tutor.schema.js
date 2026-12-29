import { z } from "zod";

const CONVERSATION_TITLE_MAX_LENGTH = 120;
const QUESTION_MAX_LENGTH = 2000;

export const conversationIdParamSchema = z
  .object({
    id: z.string().uuid("Invalid conversation ID"),
  })
  .strict();

export const listConversationsQuerySchema = z
  .object({
    documentId: z.string().uuid("Invalid document ID"),
  })
  .strict();

export const createConversationSchema = z
  .object({
    documentId: z.string().uuid("Invalid document ID"),
    title: z
      .string({ error: "Title must be a string" })
      .trim()
      .min(1, "Title must not be empty")
      .max(
        CONVERSATION_TITLE_MAX_LENGTH,
        `Title must be at most ${CONVERSATION_TITLE_MAX_LENGTH} characters`,
      )
      .optional(),
  })
  .strict();

/**
 * `.strict()` blocks clients from injecting `userId`, `role`, or fake `sources`.
 */
export const sendMessageSchema = z
  .object({
    question: z
      .string({ error: "Question must be a string" })
      .trim()
      .min(1, "Question must not be empty")
      .max(
        QUESTION_MAX_LENGTH,
        `Question must be at most ${QUESTION_MAX_LENGTH} characters`,
      ),
  })
  .strict();
