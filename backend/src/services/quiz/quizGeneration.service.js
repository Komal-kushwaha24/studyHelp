import { accumulateTokenUsage } from "../ai/helpers.js";
import { geminiProvider } from "../../providers/gemini.provider.js";
import { documentRepository } from "../../repositories/document.repository.js";
import { quizRepository } from "../../repositories/quiz.repository.js";
import { validateGeneratedQuizPayload } from "../../validation/quiz.schema.js";
import {
  DEFAULT_QUIZ_CONTEXT_TOKEN_BUDGET,
  selectRepresentativeChunks,
} from "./contextSelection.service.js";
import {
  DEFAULT_QUIZ_DIFFICULTY,
  QUIZ_RESPONSE_JSON_SCHEMA,
  buildQuizGenerationPrompt,
  computeQuestionDistribution,
} from "./promptConfig.js";

export const DEFAULT_MAX_VALIDATION_RETRIES = 1;
export const DEFAULT_QUIZ_GENERATION_TIMEOUT_MS = 60_000;

/**
 * Select lightweight thinking settings for structured quiz JSON so reasoning
 * models do not burn 20-45s on internal chain-of-thought before emitting JSON.
 */
export function resolveQuizThinkingConfig(model, difficulty = DEFAULT_QUIZ_DIFFICULTY) {
  if (typeof model !== "string" || model.trim() === "") {
    return undefined;
  }
  if (/^gemini-3/i.test(model)) {
    return { thinkingLevel: difficulty === "hard" ? "LOW" : "MINIMAL" };
  }
  if (/^gemini-2\.5/i.test(model)) {
    return { thinkingBudget: difficulty === "hard" ? 512 : 0 };
  }
  return undefined;
}

function resolveDefaultContextBudget(totalQuestions) {
  if (totalQuestions <= 10) return Math.min(DEFAULT_QUIZ_CONTEXT_TOKEN_BUDGET, 2400);
  if (totalQuestions <= 15) return Math.min(DEFAULT_QUIZ_CONTEXT_TOKEN_BUDGET, 3000);
  if (totalQuestions <= 20) return Math.min(DEFAULT_QUIZ_CONTEXT_TOKEN_BUDGET, 3600);
  return DEFAULT_QUIZ_CONTEXT_TOKEN_BUDGET;
}

export class QuizGenerationError extends Error {
  constructor(
    message,
    { code = "QUIZ_GENERATION_FAILED", statusCode = 502, details = [] } = {},
  ) {
    super(message);
    this.name = "QuizGenerationError";
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

const MAX_QUIZ_OUTPUT_TOKENS_CEILING = 16_384;

/**
 * Create the Gemini quiz question generation service with strict Zod validation
 * and bounded retries on malformed or structurally invalid LLM outputs.
 */
export function createQuizGenerationService({
  gemini = geminiProvider,
  documentRepo = documentRepository,
  quizRepo = quizRepository,
  selectContext = selectRepresentativeChunks,
  maxValidationRetries = DEFAULT_MAX_VALIDATION_RETRIES,
  now = () => Date.now(),
} = {}) {
  /**
   * Generate, validate, and normalize structured MCQ and True/False quiz questions
   * grounded in supplied chunks. Never returns unvalidated or partial output.
   *
   * @param {{
   *   chunks: Array<{
   *     id?: string,
   *     chunkId?: string,
   *     pageStart?: number,
   *     pageEnd?: number,
   *     sectionHeading?: string | null,
   *     content: string,
   *   }>,
   *   totalQuestions?: number,
   *   questionTypes?: string[],
   *   difficulty?: "easy" | "medium" | "hard",
   *   maxOutputTokens?: number,
   * }} params
   */
  async function generateQuizQuestions({
    chunks,
    totalQuestions = 10,
    questionTypes = ["mcq", "true_false"],
    difficulty = DEFAULT_QUIZ_DIFFICULTY,
    maxOutputTokens = 8192,
  }) {
    if (!Array.isArray(chunks) || chunks.length === 0) {
      throw new QuizGenerationError(
        "Document has no processed text chunks available for quiz generation.",
        { code: "EMPTY_DOCUMENT_CHUNKS", statusCode: 422 },
      );
    }

    const nonEmptyChunks = chunks.filter(
      (chunk) => typeof chunk?.content === "string" && chunk.content.trim().length > 0,
    );
    if (nonEmptyChunks.length === 0) {
      throw new QuizGenerationError(
        "Document content is empty and cannot be used for quiz generation.",
        { code: "EMPTY_DOCUMENT_CONTENT", statusCode: 422 },
      );
    }

    const distribution = computeQuestionDistribution(totalQuestions, questionTypes);
    const basePrompt = buildQuizGenerationPrompt({
      chunks: nonEmptyChunks,
      totalQuestions,
      distribution,
      difficulty,
    });

    const maxAttempts = 1 + Math.max(0, maxValidationRetries);
    let cumulativeUsage = {
      inputTokens: null,
      outputTokens: null,
      thoughtsTokenCount: null,
      totalTokens: null,
    };
    let lastModel = null;
    let lastFailure = null;
    let activeContents = basePrompt.contents;
    let attemptMaxOutputTokens = maxOutputTokens;
    const startedAt = now();

    const thinkingConfig = resolveQuizThinkingConfig(gemini?.llmModel, difficulty);

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const response = await gemini.generateStructuredJson({
        systemInstruction: basePrompt.systemInstruction,
        contents: activeContents,
        responseJsonSchema: QUIZ_RESPONSE_JSON_SCHEMA,
        maxOutputTokens: attemptMaxOutputTokens,
        timeoutMs: DEFAULT_QUIZ_GENERATION_TIMEOUT_MS,
        maxRetries: 1,
        ...(thinkingConfig ? { thinkingConfig } : {}),
      });

      lastModel = response.model ?? lastModel;
      cumulativeUsage = accumulateTokenUsage(cumulativeUsage, response.usageMetadata);

      if (response.truncated || response.finishReason === "MAX_TOKENS") {
        lastFailure = {
          code: "QUIZ_OUTPUT_TRUNCATED",
          message: "Generated quiz exceeded the output token limit.",
          details: ["Gemini stopped with MAX_TOKENS before finishing the quiz JSON."],
        };
        if (attempt + 1 < maxAttempts) {
          attemptMaxOutputTokens = Math.min(
            MAX_QUIZ_OUTPUT_TOKENS_CEILING,
            attemptMaxOutputTokens * 2,
          );
          activeContents = [
            ...basePrompt.contents,
            {
              role: "user",
              parts: [
                {
                  text: "Your previous response was truncated before completing valid JSON. Return the complete quiz JSON with more concise stems, options, and explanations.",
                },
              ],
            },
          ];
          continue;
        }
        break;
      }

      let parsed;
      try {
        parsed = JSON.parse(response.text);
      } catch {
        lastFailure = {
          code: "MALFORMED_QUIZ_JSON",
          message: "Gemini returned invalid JSON for quiz questions.",
          details: ["Response was not valid JSON."],
        };
        if (attempt + 1 < maxAttempts) {
          activeContents = [
            ...basePrompt.contents,
            {
              role: "user",
              parts: [
                {
                  text: "Your previous response was not valid JSON. Return ONLY valid JSON matching the exact schema.",
                },
              ],
            },
          ];
          continue;
        }
        break;
      }

      const validation = validateGeneratedQuizPayload(parsed, {
        distribution,
        chunkMap: basePrompt.chunkMap,
      });

      if (validation.ok) {
        return {
          questions: validation.questions,
          distribution,
          difficulty,
          totalQuestions,
          telemetry: {
            model: lastModel,
            inputTokens: cumulativeUsage.inputTokens,
            outputTokens: cumulativeUsage.outputTokens,
            thoughtsTokenCount: cumulativeUsage.thoughtsTokenCount,
            totalTokens: cumulativeUsage.totalTokens,
            latencyMs: Math.max(0, now() - startedAt),
            retries: attempt,
          },
        };
      }

      lastFailure = {
        code: "INVALID_QUIZ_OUTPUT",
        message: "Generated quiz failed validation rules.",
        details: validation.errors,
      };

      if (attempt + 1 < maxAttempts) {
        activeContents = [
          ...basePrompt.contents,
          {
            role: "user",
            parts: [
              {
                text: `Your previous response failed validation:\n- ${validation.errors.slice(0, 6).join("\n- ")}\nRegenerate the complete quiz JSON fixing every issue.`,
              },
            ],
          },
        ];
      }
    }

    throw new QuizGenerationError(
      lastFailure?.message || "Failed to generate a valid quiz.",
      {
        code: lastFailure?.code || "QUIZ_GENERATION_FAILED",
        statusCode: 502,
        details: lastFailure?.details ?? [],
      },
    );
  }

  /**
   * Fetch owned `ready` active chunks from PostgreSQL, apply cost-efficient
   * section-aware context selection within the token budget, and generate
   * grounded validated questions for the document.
   *
   * @param {{
   *   userId: string,
   *   documentId: string,
   *   totalQuestions?: number,
   *   questionTypes?: string[],
   *   difficulty?: "easy" | "medium" | "hard",
   *   maxContextTokens?: number,
   *   maxOutputTokens?: number,
   * }} params
   */
  async function generateQuizFromDocument({
    userId,
    documentId,
    totalQuestions = 10,
    questionTypes = ["mcq", "true_false"],
    difficulty = DEFAULT_QUIZ_DIFFICULTY,
    maxContextTokens,
    maxOutputTokens = 8192,
  }) {
    const doc = await documentRepo.findDocumentStateById({ documentId, userId });
    if (!doc) {
      throw new QuizGenerationError("Document not found.", {
        code: "DOCUMENT_NOT_FOUND",
        statusCode: 404,
      });
    }

    if (doc.status !== "ready" || !doc.active_ingestion_id) {
      throw new QuizGenerationError(
        "Document must finish processing before generating a quiz.",
        { code: "DOCUMENT_NOT_READY", statusCode: 409 },
      );
    }

    const activeChunks = await quizRepo.listActiveChunksForQuiz({
      userId,
      documentId,
    });

    const hasEnvContextBudget =
      typeof process.env.QUIZ_CONTEXT_TOKEN_BUDGET === "string" &&
      process.env.QUIZ_CONTEXT_TOKEN_BUDGET.trim() !== "";
    const effectiveMaxContextTokens =
      maxContextTokens !== undefined
        ? maxContextTokens
        : hasEnvContextBudget
          ? undefined
          : resolveDefaultContextBudget(totalQuestions);

    const selection = selectContext({
      chunks: activeChunks,
      ...(effectiveMaxContextTokens !== undefined
        ? { maxContextTokens: effectiveMaxContextTokens }
        : {}),
    });

    const generated = await generateQuizQuestions({
      chunks: selection.selectedChunks,
      totalQuestions,
      questionTypes,
      difficulty,
      maxOutputTokens,
    });

    return {
      document: {
        id: doc.id,
        title: doc.title,
        pageCount: doc.page_count ?? null,
      },
      sourceIngestionId: doc.active_ingestion_id,
      ...generated,
      contextSelection: selection.summary,
    };
  }

  return {
    generateQuizQuestions,
    generateQuizFromDocument,
  };
}

export const quizGenerationService = createQuizGenerationService();
