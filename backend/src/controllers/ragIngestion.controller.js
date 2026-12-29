import { toPublicDocumentStatus } from "../repositories/document.repository.js";
import { ingestionService } from "../services/rag/ingestion.service.js";

function requireUserId(req, res) {
  const userId = req.user?.id;
  if (typeof userId !== "string" || userId.trim() === "") {
    res.status(401).json({
      success: false,
      message: "Authentication required.",
    });
    return null;
  }
  return userId;
}

function sendClaimOutcome(res, result, { conflictMessage, acceptedMessage }) {
  if (result.outcome === "not_found") {
    return res.status(404).json({
      success: false,
      message: "Document not found.",
    });
  }

  if (result.outcome === "busy") {
    return res.status(503).json({
      success: false,
      message: "Processing queue is temporarily busy. Please try again shortly.",
    });
  }

  if (result.outcome === "attempts_exhausted") {
    return res.status(409).json({
      success: false,
      message:
        "Maximum automatic processing retry attempts reached for this document.",
      document: toPublicDocumentStatus(result.document),
    });
  }

  if (result.outcome === "conflict") {
    return res.status(409).json({
      success: false,
      message: conflictMessage,
      document: toPublicDocumentStatus(result.document),
    });
  }

  return res.status(202).json({
    success: true,
    message: acceptedMessage,
    document: toPublicDocumentStatus(result.document),
  });
}

/**
 * Create Express handlers for strict state-separated ingestion endpoints:
 * - POST /api/documents/:id/process   (`uploaded` only)
 * - POST /api/documents/:id/retry     (`failed` initial ingestion only)
 * - POST /api/documents/:id/reprocess (`ready` only)
 * - GET  /api/documents/:id/status    (owned status DTO)
 */
export function createRagIngestionControllers({ service = ingestionService } = {}) {
  async function processDocument(req, res, next) {
    try {
      const userId = requireUserId(req, res);
      if (!userId) return undefined;

      const result = await service.startInitialProcessing({
        documentId: req.params.id,
        userId,
      });
      return sendClaimOutcome(res, result, {
        conflictMessage:
          "Only uploaded documents that are not currently processing can be started with /process.",
        acceptedMessage: "Document processing started.",
      });
    } catch (error) {
      return next(error);
    }
  }

  async function retryDocument(req, res, next) {
    try {
      const userId = requireUserId(req, res);
      if (!userId) return undefined;

      const result = await service.startRetryProcessing({
        documentId: req.params.id,
        userId,
      });
      return sendClaimOutcome(res, result, {
        conflictMessage:
          "Only failed initial document ingestions can be retried with /retry.",
        acceptedMessage: "Document processing retry started.",
      });
    } catch (error) {
      return next(error);
    }
  }

  async function reprocessDocument(req, res, next) {
    try {
      const userId = requireUserId(req, res);
      if (!userId) return undefined;

      const result = await service.startReprocessing({
        documentId: req.params.id,
        userId,
      });
      return sendClaimOutcome(res, result, {
        conflictMessage:
          "Only ready documents that are not already reprocessing can be started with /reprocess.",
        acceptedMessage:
          "Document reprocessing started. Existing chunks remain available until completion.",
      });
    } catch (error) {
      return next(error);
    }
  }

  async function getDocumentStatus(req, res, next) {
    try {
      const userId = requireUserId(req, res);
      if (!userId) return undefined;

      const doc = await service.getDocumentStatus({
        documentId: req.params.id,
        userId,
      });
      if (!doc) {
        return res.status(404).json({
          success: false,
          message: "Document not found.",
        });
      }

      return res.status(200).json({
        success: true,
        document: toPublicDocumentStatus(doc),
      });
    } catch (error) {
      return next(error);
    }
  }

  return {
    processDocument,
    retryDocument,
    reprocessDocument,
    getDocumentStatus,
  };
}

export const {
  processDocument,
  retryDocument,
  reprocessDocument,
  getDocumentStatus,
} = createRagIngestionControllers();
