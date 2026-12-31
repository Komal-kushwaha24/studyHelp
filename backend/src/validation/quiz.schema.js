import { z } from "zod";
import {
  DEFAULT_QUIZ_DIFFICULTY,
  QUIZ_DIFFICULTIES,
  QUIZ_QUESTION_COUNTS,
  QUIZ_QUESTION_TYPES,
} from "../services/quiz/promptConfig.js";

/**
 * Normalize True/False text labels (`"true"` / `"FALSE"`) to canonical `"True"` / `"False"`.
 */
function normalizeTrueFalseLabel(value) {
  if (typeof value !== "string") return null;
  const lower = value.trim().toLowerCase();
  if (lower === "true") return "True";
  if (lower === "false") return "False";
  return null;
}

/**
 * Strict request schema for POST /api/quizzes/generate.
 */
export const generateQuizRequestSchema = z
  .object({
    documentId: z.string().uuid("Invalid document ID"),
    studySessionId: z.string().uuid("Invalid study session ID").optional(),
    totalQuestions: z
      .number({ error: "totalQuestions must be a number" })
      .int("totalQuestions must be an integer")
      .refine(
        (count) => QUIZ_QUESTION_COUNTS.includes(count),
        `totalQuestions must be one of ${QUIZ_QUESTION_COUNTS.join(", ")}`,
      ),
    questionTypes: z
      .array(z.enum(QUIZ_QUESTION_TYPES))
      .min(1, "At least one question type is required")
      .max(2)
      .transform((types) => Array.from(new Set(types)))
      .optional()
      .default(["mcq", "true_false"]),
    difficulty: z
      .enum(QUIZ_DIFFICULTIES)
      .optional()
      .default(DEFAULT_QUIZ_DIFFICULTY),
  })
  .strict();

export const quizIdParamSchema = z
  .object({
    quizId: z.string().uuid("Invalid quiz ID"),
  })
  .strict();

export const documentIdParamForQuizSchema = z
  .object({
    documentId: z.string().uuid("Invalid document ID"),
  })
  .strict();

export const quizResultQuerySchema = z
  .object({
    attemptId: z.string().uuid("Invalid attempt ID").optional(),
  })
  .strict();

export const quizHistoryQuerySchema = z
  .object({
    studySessionId: z.string().uuid("Invalid study session ID").optional(),
  })
  .strict();

export const submitQuizAnswersSchema = z
  .object({
    answers: z
      .record(z.string().uuid("Invalid question ID"), z.string().trim().max(500))
      .default({}),
  })
  .strict();

/**
 * Raw item schema applied to each question returned by Gemini before semantic
 * option/provenance/distribution cross-checks.
 */
const generatedQuestionRawSchema = z
  .object({
    questionText: z
      .string({ error: "questionText must be a string" })
      .trim()
      .min(5, "questionText must not be empty"),
    questionType: z.enum(QUIZ_QUESTION_TYPES),
    options: z.array(z.string({ error: "Option must be a string" }).trim().min(1)),
    correctAnswer: z
      .string({ error: "correctAnswer must be a string" })
      .trim()
      .min(1, "correctAnswer must not be empty"),
    explanation: z
      .string({ error: "explanation must be a string" })
      .trim()
      .min(5, "explanation must not be empty"),
    sourceChunkId: z
      .string({ error: "sourceChunkId must be a string" })
      .trim()
      .min(1, "sourceChunkId must not be empty"),
  })
  .strict();

const generatedQuizPayloadSchema = z
  .object({
    questions: z.array(generatedQuestionRawSchema),
  })
  .strict();

/**
 * Validate and normalize parsed Gemini quiz JSON using Zod + domain invariants:
 * - exact total count & exact MCQ / True-False distribution
 * - 4 distinct MCQ options with verbatim `correctAnswer` membership
 * - valid True/False options (`["True", "False"]`) & boolean answer
 * - non-empty explanation and valid `sourceChunkId` provenance in `chunkMap`
 * - no duplicate question stems inside the same quiz
 *
 * @param {unknown} rawPayload
 * @param {{
 *   distribution: { mcq: number, true_false: number },
 *   chunkMap: Map<string, { refId: string, chunkId: string | null, pageStart: number | null, pageEnd: number | null }>,
 * }} context
 * @returns {{ ok: true, questions: Array<Object> } | { ok: false, errors: string[] }}
 */
export function validateGeneratedQuizPayload(rawPayload, { distribution, chunkMap }) {
  const parsed = generatedQuizPayloadSchema.safeParse(rawPayload);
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
  const expectedTotal = distribution.mcq + distribution.true_false;
  const rawQuestions = parsed.data.questions;

  if (rawQuestions.length !== expectedTotal) {
    errors.push(
      `Expected ${expectedTotal} questions, received ${rawQuestions.length}.`,
    );
  }

  let mcqCount = 0;
  let trueFalseCount = 0;
  const seenQuestions = new Set();
  const normalizedQuestions = [];

  for (let i = 0; i < rawQuestions.length; i += 1) {
    const q = rawQuestions[i];
    const label = `questions[${i}]`;

    const stemKey = q.questionText.toLowerCase().replace(/\s+/g, " ");
    if (seenQuestions.has(stemKey)) {
      errors.push(`${label}: Duplicate question detected within the same quiz.`);
    }
    seenQuestions.add(stemKey);

    const mappedChunk = chunkMap.get(q.sourceChunkId);
    if (!mappedChunk) {
      errors.push(
        `${label}: sourceChunkId "${q.sourceChunkId}" does not match any provided context chunk.`,
      );
    }

    if (q.questionType === "mcq") {
      mcqCount += 1;

      if (q.options.length !== 4) {
        errors.push(`${label}: MCQ must have exactly 4 options.`);
      }

      const distinctOptions = new Set(q.options.map((opt) => opt.toLowerCase()));
      if (distinctOptions.size !== q.options.length) {
        errors.push(`${label}: MCQ options must be distinct.`);
      }

      if (!q.options.includes(q.correctAnswer)) {
        errors.push(`${label}: MCQ correctAnswer must match one of the 4 options.`);
      }

      normalizedQuestions.push({
        questionIndex: i,
        questionText: q.questionText,
        questionType: "mcq",
        options: q.options,
        correctAnswer: q.correctAnswer,
        explanation: q.explanation,
        sourceRef: q.sourceChunkId,
        sourceChunkId: mappedChunk?.chunkId ?? null,
        sourcePageStart: mappedChunk?.pageStart ?? null,
        sourcePageEnd: mappedChunk?.pageEnd ?? null,
      });
    } else {
      trueFalseCount += 1;

      const normalizedOptions = q.options.map(normalizeTrueFalseLabel);
      if (
        q.options.length !== 2 ||
        normalizedOptions.some((opt) => opt === null) ||
        new Set(normalizedOptions).size !== 2
      ) {
        errors.push(
          `${label}: True/False question must have ["True", "False"] options.`,
        );
      }

      const normalizedAnswer = normalizeTrueFalseLabel(q.correctAnswer);
      if (!normalizedAnswer) {
        errors.push(
          `${label}: True/False correctAnswer must be "True" or "False".`,
        );
      }

      normalizedQuestions.push({
        questionIndex: i,
        questionText: q.questionText,
        questionType: "true_false",
        options: ["True", "False"],
        correctAnswer: normalizedAnswer ?? q.correctAnswer,
        explanation: q.explanation,
        sourceRef: q.sourceChunkId,
        sourceChunkId: mappedChunk?.chunkId ?? null,
        sourcePageStart: mappedChunk?.pageStart ?? null,
        sourcePageEnd: mappedChunk?.pageEnd ?? null,
      });
    }
  }

  if (mcqCount !== distribution.mcq || trueFalseCount !== distribution.true_false) {
    errors.push(
      `Question type distribution mismatch: expected ${distribution.mcq} mcq and ${distribution.true_false} true_false, received ${mcqCount} mcq and ${trueFalseCount} true_false.`,
    );
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return { ok: true, questions: normalizedQuestions };
}
