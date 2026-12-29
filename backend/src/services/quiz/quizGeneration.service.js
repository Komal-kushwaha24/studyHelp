import { geminiProvider } from "../../providers/gemini.provider.js";
import {
  DEFAULT_QUIZ_DIFFICULTY,
  QUIZ_RESPONSE_JSON_SCHEMA,
  buildQuizGenerationPrompt,
  computeQuestionDistribution,
} from "./promptConfig.js";

export class QuizGenerationError extends Error {
  constructor(
    message,
    { code = "QUIZ_GENERATION_FAILED", statusCode = 502 } = {},
  ) {
    super(message);
    this.name = "QuizGenerationError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

/**
 * Create the Gemini quiz question generation service.
 * Consumes pre-selected chunks (controlled test chunks in Phase 3; RAG section
 * chunks in Phase 5) and returns structured questions mapped to chunk provenance
 * plus non-fabricated Gemini SDK telemetry.
 */
export function createQuizGenerationService({
  gemini = geminiProvider,
  now = () => Date.now(),
} = {}) {
  /**
   * Generate structured MCQ and True/False quiz questions grounded in supplied chunks.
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
    const prompt = buildQuizGenerationPrompt({
      chunks: nonEmptyChunks,
      totalQuestions,
      distribution,
      difficulty,
    });

    const startedAt = now();
    const response = await gemini.generateStructuredJson({
      systemInstruction: prompt.systemInstruction,
      contents: prompt.contents,
      responseJsonSchema: QUIZ_RESPONSE_JSON_SCHEMA,
      maxOutputTokens,
    });
    const latencyMs = Math.max(0, now() - startedAt);

    let parsed;
    try {
      parsed = JSON.parse(response.text);
    } catch {
      throw new QuizGenerationError("Gemini returned invalid JSON for quiz questions.", {
        code: "MALFORMED_QUIZ_JSON",
        statusCode: 502,
      });
    }

    const rawQuestions = Array.isArray(parsed?.questions) ? parsed.questions : null;
    if (!rawQuestions) {
      throw new QuizGenerationError(
        "Gemini quiz response did not contain a questions array.",
        { code: "INVALID_QUIZ_SHAPE", statusCode: 502 },
      );
    }

    // Resolve symbolic chunk labels ("C1", "C2", ...) back to real chunk IDs and pages.
    const questions = rawQuestions.map((item) => {
      const refKey =
        typeof item?.sourceChunkId === "string" ? item.sourceChunkId.trim() : "";
      const mapped = prompt.chunkMap.get(refKey) ?? null;

      return {
        questionText: typeof item?.questionText === "string" ? item.questionText.trim() : "",
        questionType: item?.questionType,
        options: Array.isArray(item?.options)
          ? item.options.map((opt) => (typeof opt === "string" ? opt.trim() : opt))
          : [],
        correctAnswer:
          typeof item?.correctAnswer === "string" ? item.correctAnswer.trim() : "",
        explanation:
          typeof item?.explanation === "string" ? item.explanation.trim() : "",
        sourceRef: refKey,
        sourceChunkId: mapped?.chunkId ?? null,
        sourcePageStart: mapped?.pageStart ?? null,
        sourcePageEnd: mapped?.pageEnd ?? null,
      };
    });

    return {
      questions,
      distribution,
      difficulty,
      totalQuestions,
      telemetry: {
        model: response.model ?? null,
        inputTokens: response.usageMetadata?.inputTokens ?? null,
        outputTokens: response.usageMetadata?.outputTokens ?? null,
        totalTokens: response.usageMetadata?.totalTokens ?? null,
        latencyMs,
        retries: 0,
      },
    };
  }

  return {
    generateQuizQuestions,
  };
}

export const quizGenerationService = createQuizGenerationService();
