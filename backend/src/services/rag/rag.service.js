import { ragConfig } from "../../config/rag.js";
import { geminiProvider } from "../../providers/gemini.provider.js";
import { validateAndFormatCitations } from "./citation.service.js";
import { buildGroundedPrompt } from "./promptBuilder.service.js";
import { retrieveRelevantChunks } from "./retrieval.service.js";

export const HONEST_REFUSAL_MESSAGE =
  "I could not find sufficient relevant information in this uploaded PDF to answer your question accurately.";

/**
 * Create the Phase 7 RAG query orchestration service:
 * retrieve -> abstain (if zero qualifying chunks, skips LLM!) -> build prompt
 * -> generate via Gemini (zero tools) -> verify citation provenance.
 */
export function createRagService({
  retrieve = retrieveRelevantChunks,
  buildPrompt = buildGroundedPrompt,
  gemini = geminiProvider,
  validateCitations = validateAndFormatCitations,
  config = ragConfig.generation,
} = {}) {
  /**
   * Answer a student's question grounded strictly in one owned `ready` PDF.
   *
   * @param {{
   *   userId: string,
   *   documentId: string,
   *   question: string,
   *   history?: Array<{ role: string, content: string }>,
   *   pageCount?: number | null,
   *   topK?: number,
   *   minSimilarity?: number,
   * }} params
   */
  async function answerDocumentQuestion({
    userId,
    documentId,
    question,
    history = [],
    pageCount = null,
    topK,
    minSimilarity,
  }) {
    if (typeof userId !== "string" || userId.trim() === "") {
      throw new TypeError("userId is required.");
    }
    if (typeof documentId !== "string" || documentId.trim() === "") {
      throw new TypeError("documentId is required.");
    }
    if (typeof question !== "string" || question.trim() === "") {
      throw new TypeError("question must be a non-empty string.");
    }

    const retrieval = await retrieve({
      userId,
      documentId,
      question: question.trim(),
      ...(topK !== undefined ? { topK } : {}),
      ...(minSimilarity !== undefined ? { minSimilarity } : {}),
    });

    // Skip Gemini completely when retrieval finds zero qualifying chunks:
    // saves API cost, lowers latency, and avoids inviting hallucination.
    if (!Array.isArray(retrieval.chunks) || retrieval.chunks.length === 0) {
      return {
        answer: HONEST_REFUSAL_MESSAGE,
        insufficientContext: true,
        sources: [],
        droppedCitationIds: [],
        ungroundedWarning: false,
        truncated: false,
        finishReason: "STOP",
        usageMetadata: null,
        llmCalled: false,
        model: null,
        retrieval: {
          chunkCount: 0,
          topK: retrieval.topK,
          minSimilarity: retrieval.minSimilarity,
        },
      };
    }

    const prompt = buildPrompt({
      question: question.trim(),
      chunks: retrieval.chunks,
      history,
      maxContextTokens: config.maxContextTokens,
      maxHistoryTurns: config.maxHistoryTurns,
    });

    const generated = await gemini.generateGroundedAnswer({
      systemInstruction: prompt.systemInstruction,
      contents: prompt.contents,
      temperature: config.temperature,
      maxOutputTokens: config.maxOutputTokens,
      thinkingLevel: config.thinkingLevel,
      timeoutMs: config.timeoutMs,
    });

    const verified = validateCitations({
      answerText: generated.text,
      chunkMap: prompt.chunkMap,
      pageCount,
      maxExcerptChars: config.maxExcerptChars,
      question: question.trim(),
      truncated: Boolean(generated.truncated),
    });

    return {
      ...verified,
      finishReason: generated.finishReason ?? null,
      truncated: Boolean(generated.truncated),
      usageMetadata: generated.usageMetadata ?? null,
      llmCalled: true,
      model: generated.model,
      retrieval: {
        chunkCount: prompt.includedChunks.length,
        topK: retrieval.topK,
        minSimilarity: retrieval.minSimilarity,
      },
    };
  }

  return { answerDocumentQuestion };
}

export const ragService = createRagService();
export const answerDocumentQuestion = (params) =>
  ragService.answerDocumentQuestion(params);
