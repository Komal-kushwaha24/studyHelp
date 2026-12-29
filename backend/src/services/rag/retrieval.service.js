import { ragConfig } from "../../config/rag.js";
import { geminiProvider } from "../../providers/gemini.provider.js";
import { chunkRepository } from "../../repositories/chunk.repository.js";

/**
 * Create a document-grounded exact cosine retrieval service.
 * Always filters in PostgreSQL by `(user_id, document_id, status='ready',
 * active_ingestion_id)` — never fetches globally or filters in JS.
 */
export function createRetrievalService({
  gemini = geminiProvider,
  chunksRepo = chunkRepository,
  config = ragConfig.retrieval,
} = {}) {
  /**
   * Embed a student question with `RETRIEVAL_QUERY` and return the Top-K
   * closest live chunks from the owned `ready` PDF.
   *
   * @param {{
   *   userId: string,
   *   documentId: string,
   *   question: string,
   *   topK?: number,
   *   minSimilarity?: number,
   * }} params
   */
  async function retrieveRelevantChunks({
    userId,
    documentId,
    question,
    topK = config.topK,
    minSimilarity = config.minSimilarity,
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

    const queryVec = await gemini.embedQuery(question.trim());
    const rows = await chunksRepo.searchSimilarChunksExact({
      userId,
      documentId,
      queryEmbedding: queryVec.embedding,
      topK,
      minSimilarity,
    });

    const chunks = rows.map((row) => ({
      chunkId: row.id,
      documentId: row.document_id,
      documentName: row.document_name,
      chunkIndex: row.chunk_index,
      pageStart: row.page_start,
      pageEnd: row.page_end,
      sectionHeading: row.section_heading ?? null,
      tokenCount: row.token_count,
      content: row.content,
      similarity:
        typeof row.similarity === "number"
          ? Number(row.similarity.toFixed(6))
          : 0,
    }));

    return {
      chunks,
      model: queryVec.model,
      dimensions: queryVec.dimensions,
      topK,
      minSimilarity,
    };
  }

  return { retrieveRelevantChunks };
}

export const retrievalService = createRetrievalService();
export const retrieveRelevantChunks = (params) =>
  retrievalService.retrieveRelevantChunks(params);
