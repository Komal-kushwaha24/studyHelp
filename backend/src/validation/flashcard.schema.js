import { z } from "zod";

export const FLASHCARD_COUNTS = Object.freeze([10, 15, 20, 30]);

/**
 * Strict request schema for POST /api/flashcards/generate.
 * Rejects `difficulty` and any unexpected keys.
 */
export const generateFlashcardsRequestSchema = z
  .object({
    documentId: z.string().uuid("Invalid document ID"),
    studySessionId: z.string().uuid("Invalid study session ID").optional(),
    totalCards: z
      .number({ error: "totalCards must be a number" })
      .int("totalCards must be an integer")
      .refine(
        (count) => FLASHCARD_COUNTS.includes(count),
        `totalCards must be one of ${FLASHCARD_COUNTS.join(", ")}`,
      ),
  })
  .strict();

export const deckIdParamSchema = z
  .object({
    deckId: z.string().uuid("Invalid deck ID"),
  })
  .strict();

export const listFlashcardsQuerySchema = z
  .object({
    studySessionId: z.string().uuid("Invalid study session ID").optional(),
  })
  .strict();

export const cardIdParamSchema = z
  .object({
    cardId: z.string().uuid("Invalid card ID"),
  })
  .strict();

export const renameDeckSchema = z
  .object({
    title: z
      .string({ error: "title must be a string" })
      .trim()
      .min(1, "Deck title is required")
      .max(120, "Deck title must be at most 120 characters"),
  })
  .strict();

export const updateFlashcardSchema = z
  .object({
    front: z
      .string({ error: "front must be a string" })
      .trim()
      .min(1, "Card front is required")
      .max(1000, "Card front must be at most 1000 characters"),
    back: z
      .string({ error: "back must be a string" })
      .trim()
      .min(1, "Card back is required")
      .max(2000, "Card back must be at most 2000 characters"),
  })
  .strict();

const generatedFlashcardRawSchema = z
  .object({
    front: z
      .string({ error: "front must be a string" })
      .trim()
      .min(1, "front must not be empty"),
    back: z
      .string({ error: "back must be a string" })
      .trim()
      .min(1, "back must not be empty"),
    sourceChunkId: z
      .string({ error: "sourceChunkId must be a string" })
      .trim()
      .min(1, "sourceChunkId must not be empty"),
  })
  .strict();

const generatedFlashcardDeckPayloadSchema = z
  .object({
    title: z
      .string({ error: "title must be a string" })
      .trim()
      .min(1, "title must not be empty")
      .max(120, "title must be at most 120 characters")
      .optional(),
    flashcards: z.array(generatedFlashcardRawSchema),
  })
  .strict();

/**
 * Validate and normalize parsed Gemini flashcard JSON using strict Zod schemas
 * plus domain checks: exact count, valid `sourceChunkId` provenance in `chunkMap`,
 * no duplicate `front` concept stems within the same deck, and no difficulty fields.
 *
 * @param {unknown} rawPayload
 * @param {{
 *   totalCards: number,
 *   chunkMap: Map<string, { refId: string, chunkId: string | null, pageStart: number | null, pageEnd: number | null }>,
 *   fallbackTitle?: string,
 * }} context
 * @returns {{ ok: true, title: string, flashcards: Array<Object> } | { ok: false, errors: string[] }}
 */
export function validateGeneratedFlashcardsPayload(
  rawPayload,
  { totalCards, chunkMap, fallbackTitle = "Study Flashcards" },
) {
  const parsed = generatedFlashcardDeckPayloadSchema.safeParse(rawPayload);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map((issue) => {
        const path = issue.path.length > 0 ? issue.path.join(".") : "root";
        return `${path}: ${issue.message}`;
      }),
    };
  }

  const errors = [];
  const rawCards = parsed.data.flashcards;

  if (rawCards.length !== totalCards) {
    errors.push(`Expected ${totalCards} flashcards, received ${rawCards.length}.`);
  }

  const seenFronts = new Set();
  const normalizedCards = [];

  for (let i = 0; i < rawCards.length; i += 1) {
    const card = rawCards[i];
    const label = `flashcards[${i}]`;

    const stemKey = card.front.toLowerCase().replace(/\s+/g, " ");
    if (seenFronts.has(stemKey)) {
      errors.push(`${label}: Duplicate flashcard front detected within the same deck.`);
    }
    seenFronts.add(stemKey);

    const mappedChunk = chunkMap.get(card.sourceChunkId);
    if (!mappedChunk) {
      errors.push(
        `${label}: sourceChunkId "${card.sourceChunkId}" does not match any provided context chunk.`,
      );
    }

    normalizedCards.push({
      cardIndex: i,
      front: card.front,
      back: card.back,
      sourceRef: card.sourceChunkId,
      sourceChunkId: mappedChunk?.chunkId ?? null,
      sourcePageStart: mappedChunk?.pageStart ?? null,
      sourcePageEnd: mappedChunk?.pageEnd ?? null,
    });
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const title = parsed.data.title || (fallbackTitle || "Study Flashcards").trim().slice(0, 120);
  return {
    ok: true,
    title,
    flashcards: normalizedCards,
  };
}
