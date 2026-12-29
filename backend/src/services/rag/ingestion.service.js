import crypto from "node:crypto";
import { ragConfig } from "../../config/rag.js";
import {
  EmbeddingValidationError,
  GeminiApiError,
  GeminiConfigError,
  geminiProvider,
} from "../../providers/gemini.provider.js";
import {
  StorageDownloadError,
  storageProvider,
} from "../../providers/storage.provider.js";
import { chunkRepository } from "../../repositories/chunk.repository.js";
import { documentRepository } from "../../repositories/document.repository.js";
import { chunkCleanedPages } from "./chunking.service.js";
import {
  EmptyPdfError,
  PdfExtractionError,
  extractPdfPages,
} from "./pdfExtraction.service.js";
import { cleanExtractedPages } from "./textCleaning.service.js";

/**
 * Translate internal pipeline errors into safe, student-readable messages
 * without exposing API keys, stack traces, SQL, or storage object paths.
 */
export function toSafeProcessingErrorMessage(error) {
  if (error instanceof PdfExtractionError) {
    return error.message;
  }
  if (error instanceof StorageDownloadError) {
    return "Unable to download the PDF file for processing. Please try again.";
  }
  if (error instanceof GeminiConfigError) {
    return "Embedding service is not configured on the server.";
  }
  if (error instanceof GeminiApiError) {
    if (error.code === "GEMINI_RATE_LIMITED") {
      return "Embedding service is temporarily busy. Please retry in a moment.";
    }
    if (error.code === "GEMINI_TIMEOUT") {
      return "Embedding generation timed out. Please retry.";
    }
    return "Embedding service failed while processing this PDF. Please retry.";
  }
  if (error instanceof EmbeddingValidationError) {
    return "Generated embeddings failed validation. Please retry.";
  }
  return "Document processing failed unexpectedly. Please retry.";
}

function chunkList(items, size) {
  const batches = [];
  for (let i = 0; i < items.length; i += size) {
    batches.push(items.slice(i, i + size));
  }
  return batches;
}

/**
 * Create a worker-extractable ingestion orchestration service.
 * Runs in-process today behind a clean `runClaimedJob()` interface so a future
 * queue worker can reuse the exact same logic without rewriting RAG stages.
 */
export function createIngestionService({
  docRepo = documentRepository,
  chunksRepo = chunkRepository,
  storage = storageProvider,
  gemini = geminiProvider,
  extractPages = extractPdfPages,
  cleanPages = cleanExtractedPages,
  chunkPages = chunkCleanedPages,
  generateAttemptId = () => crypto.randomUUID(),
  config = ragConfig.ingestion,
  logger = console,
} = {}) {
  let activeJobs = 0;

  /**
   * Run all ingestion stages for an ALREADY-CLAIMED document attempt.
   * All external I/O (Storage download, PDF parsing, Gemini embeddings) runs
   * strictly outside PostgreSQL transactions.
   */
  async function runClaimedJob(
    { documentId, userId, storagePath, title, attemptId },
    { slotReserved = false } = {},
  ) {
    if (!slotReserved) {
      activeJobs += 1;
    }

    let leaseLost = false;
    let heartbeatInFlight = false;
    const heartbeatTimer = setInterval(async () => {
      if (leaseLost || heartbeatInFlight) return;
      heartbeatInFlight = true;
      try {
        const alive = await docRepo.updateHeartbeat({
          documentId,
          userId,
          attemptId,
        });
        if (!alive) {
          leaseLost = true;
        }
      } catch {
        // Transient heartbeat failure should not immediately abort local work;
        // if the lease actually expired, fenced writes will block stale commits.
      } finally {
        heartbeatInFlight = false;
      }
    }, config.heartbeatIntervalMs);
    if (typeof heartbeatTimer.unref === "function") {
      heartbeatTimer.unref();
    }

    try {
      // 1-4. External / CPU stages (zero open DB transactions).
      const pdfBuffer = await storage.downloadDocumentBuffer(storagePath);
      if (leaseLost) return { status: "fenced_out" };

      const extracted = await extractPages(pdfBuffer);
      const cleaned = cleanPages(extracted.pages);
      const chunked = chunkPages(cleaned.pages);

      if (!chunked.chunks || chunked.chunks.length === 0) {
        throw new EmptyPdfError("PDF contains no usable text after cleaning.");
      }

      if (leaseLost) return { status: "fenced_out" };

      const embedded = await gemini.embedDocuments(
        chunked.chunks.map((c) => c.content),
        { title },
      );

      if (leaseLost) return { status: "fenced_out" };

      // 5. Fenced batch staging inserts under `ingestion_id = attemptId`.
      const paired = chunked.chunks.map((chunk, idx) => ({
        chunk,
        embedding: embedded.embeddings[idx],
      }));

      for (const batch of chunkList(paired, config.chunkInsertBatchSize)) {
        if (leaseLost) return { status: "fenced_out" };
        const result = await chunksRepo.insertStagedChunkBatch({
          userId,
          documentId,
          ingestionId: attemptId,
          chunks: batch.map((p) => p.chunk),
          embeddings: batch.map((p) => p.embedding),
        });
        if (result.fencedOut) {
          leaseLost = true;
          return { status: "fenced_out" };
        }
      }

      // 6. Atomic fenced swap commit: activates new generation & clears old rows.
      const commit = await docRepo.commitIngestionSwap({
        documentId,
        userId,
        attemptId,
        pageCount: extracted.pageCount,
        chunkCount: chunked.chunks.length,
        embeddingModel: embedded.model,
        embeddingDimensions: embedded.dimensions,
      });

      if (!commit.committed) {
        leaseLost = true;
        return { status: "fenced_out" };
      }

      return {
        status: "ready",
        document: commit.document,
        chunkCount: chunked.chunks.length,
        pageCount: extracted.pageCount,
      };
    } catch (error) {
      if (leaseLost) {
        return { status: "fenced_out" };
      }

      const safeMessage = toSafeProcessingErrorMessage(error);
      try {
        await docRepo.failIngestionAttempt({
          documentId,
          userId,
          attemptId,
          errorMessage: safeMessage,
        });
      } catch (failErr) {
        logger.error("Failed to record document processing failure:", {
          documentId,
          code: failErr?.code,
        });
      }
      return { status: "failed", errorMessage: safeMessage };
    } finally {
      clearInterval(heartbeatTimer);
      activeJobs = Math.max(0, activeJobs - 1);
    }
  }

  function scheduleJob(claimed) {
    activeJobs += 1;
    setImmediate(() => {
      runClaimedJob(
        {
          documentId: claimed.id,
          userId: claimed.user_id,
          storagePath: claimed.storage_path,
          title: claimed.title,
          attemptId: claimed.processing_attempt_id,
        },
        { slotReserved: true },
      ).catch(() => {
        // Handled inside runClaimedJob; catch prevents unhandledRejection.
      });
    });
  }

  async function resolveUnclaimedOutcome({ documentId, userId, mode }) {
    const existing = await docRepo.findDocumentStateById({ documentId, userId });
    if (!existing) {
      return { outcome: "not_found", document: null };
    }
    if (
      mode === "retry" &&
      existing.status === "failed" &&
      !existing.active_ingestion_id &&
      !existing.processing_attempt_id &&
      existing.processing_attempts >= config.maxProcessingAttempts
    ) {
      return { outcome: "attempts_exhausted", document: existing };
    }
    return { outcome: "conflict", document: existing };
  }

  /**
   * POST /api/documents/:id/process — `uploaded` documents ONLY.
   */
  async function startInitialProcessing({ documentId, userId }) {
    if (activeJobs >= config.maxConcurrentIngestions) {
      return { outcome: "busy", document: null };
    }

    const attemptId = generateAttemptId();
    const claimed = await docRepo.claimInitialProcessing({
      documentId,
      userId,
      attemptId,
    });
    if (!claimed) {
      return resolveUnclaimedOutcome({ documentId, userId, mode: "process" });
    }

    scheduleJob(claimed);
    return { outcome: "accepted", document: claimed };
  }

  /**
   * POST /api/documents/:id/retry — `failed` initial ingestion ONLY.
   */
  async function startRetryProcessing({ documentId, userId }) {
    if (activeJobs >= config.maxConcurrentIngestions) {
      return { outcome: "busy", document: null };
    }

    const attemptId = generateAttemptId();
    const claimed = await docRepo.claimRetryProcessing({
      documentId,
      userId,
      attemptId,
      maxAttempts: config.maxProcessingAttempts,
    });
    if (!claimed) {
      return resolveUnclaimedOutcome({ documentId, userId, mode: "retry" });
    }

    scheduleJob(claimed);
    return { outcome: "accepted", document: claimed };
  }

  /**
   * POST /api/documents/:id/reprocess — `ready` documents ONLY.
   * Old valid chunks stay live until the new generation commits atomically.
   */
  async function startReprocessing({ documentId, userId }) {
    if (activeJobs >= config.maxConcurrentIngestions) {
      return { outcome: "busy", document: null };
    }

    const attemptId = generateAttemptId();
    const claimed = await docRepo.claimReprocessing({
      documentId,
      userId,
      attemptId,
    });
    if (!claimed) {
      return resolveUnclaimedOutcome({ documentId, userId, mode: "reprocess" });
    }

    scheduleJob(claimed);
    return { outcome: "accepted", document: claimed };
  }

  /**
   * Explicit, idempotent stale-lease recovery called on backend startup and
   * optionally on a periodic `.unref()`'d interval. Each candidate is recovered
   * inside its own isolated transaction so one bad row never blocks others.
   */
  async function recoverStaleProcessingJobs({ limit = 20 } = {}) {
    const candidates = await docRepo.listStaleProcessingCandidates({
      staleLeaseMs: config.staleLeaseMs,
      limit,
    });

    let recoveredInitial = 0;
    let recoveredReprocess = 0;
    let skipped = 0;

    for (const candidate of candidates) {
      try {
        const res = await docRepo.recoverOneStaleJob({
          documentId: candidate.id,
          userId: candidate.user_id,
          observedAttemptId: candidate.processing_attempt_id,
          staleLeaseMs: config.staleLeaseMs,
        });
        if (!res.recovered) {
          skipped += 1;
        } else if (res.mode === "reprocess_preserved_ready") {
          recoveredReprocess += 1;
        } else {
          recoveredInitial += 1;
        }
      } catch (err) {
        logger.error("Failed to recover stale processing job:", {
          documentId: candidate.id,
          code: err?.code,
        });
        skipped += 1;
      }
    }

    const orphanedChunksDeleted = await chunksRepo.cleanupOrphanedStagedChunks();

    return {
      scanned: candidates.length,
      recoveredInitial,
      recoveredReprocess,
      skipped,
      orphanedChunksDeleted,
    };
  }

  async function getDocumentStatus({ documentId, userId }) {
    return docRepo.findDocumentStateById({ documentId, userId });
  }

  return {
    startInitialProcessing,
    startRetryProcessing,
    startReprocessing,
    runClaimedJob,
    recoverStaleProcessingJobs,
    getDocumentStatus,
    getActiveJobCount: () => activeJobs,
  };
}

export const ingestionService = createIngestionService();
