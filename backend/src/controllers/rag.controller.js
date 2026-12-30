import { ragConfig } from "../config/rag.js";
import {
  GeminiApiError,
  GeminiConfigError,
} from "../providers/gemini.provider.js";
import { tutorRepository } from "../repositories/tutor.repository.js";
import { ragService } from "../services/rag/rag.service.js";
import { listConversationsQuerySchema } from "../validation/tutor.schema.js";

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

function sendGeminiError(res, error) {
  if (error instanceof GeminiConfigError) {
    return res.status(503).json({
      success: false,
      message: "AI assistant service is not configured right now.",
    });
  }
  if (error instanceof GeminiApiError) {
    if (error.code === "GEMINI_RATE_LIMITED" || error.statusCode === 429) {
      return res.status(429).json({
        success: false,
        message: "AI assistant is temporarily busy. Please try again shortly.",
      });
    }
    if (error.code === "GEMINI_TIMEOUT" || error.statusCode === 504) {
      return res.status(504).json({
        success: false,
        message: "AI assistant timed out while answering. Please try again.",
      });
    }
    if (error.code === "GEMINI_BLOCKED_RESPONSE") {
      return res.status(502).json({
        success: false,
        message:
          "AI assistant could not complete this response due to content safety restrictions.",
      });
    }
    return res.status(502).json({
      success: false,
      message: "AI assistant failed to generate a response. Please try again.",
    });
  }
  return null;
}

/**
 * Create Express handlers for `/api/tutor/*` (persistent MissT Tutor Q&A).
 * Reads `req.query` directly instead of mutating it for Express 5 compatibility.
 */
export function createRagControllers({
  tutorRepo = tutorRepository,
  rag = ragService,
  maxHistoryTurns = ragConfig.generation.maxHistoryTurns,
} = {}) {
  async function listConversations(req, res, next) {
    try {
      const userId = requireUserId(req, res);
      if (!userId) return undefined;

      const parsed = listConversationsQuerySchema.safeParse({
        documentId: req.query?.documentId,
      });
      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          message: parsed.error.issues[0]?.message || "Invalid query parameters.",
        });
      }

      const doc = await tutorRepo.findOwnedDocument({
        userId,
        documentId: parsed.data.documentId,
      });
      if (!doc) {
        return res.status(404).json({
          success: false,
          message: "Document not found.",
        });
      }

      const conversations = await tutorRepo.listConversationsByDocument({
        userId,
        documentId: doc.id,
      });

      return res.status(200).json({
        success: true,
        conversations,
      });
    } catch (error) {
      return next(error);
    }
  }

  async function createConversation(req, res, next) {
    try {
      const userId = requireUserId(req, res);
      if (!userId) return undefined;

      const doc = await tutorRepo.findOwnedDocument({
        userId,
        documentId: req.body.documentId,
      });
      if (!doc) {
        return res.status(404).json({
          success: false,
          message: "Document not found.",
        });
      }
      if (doc.status !== "ready") {
        return res.status(409).json({
          success: false,
          message: "Process this PDF until it is ready before starting a chat.",
        });
      }

      const conversation = await tutorRepo.createConversation({
        userId,
        documentId: doc.id,
        title: req.body.title,
      });

      return res.status(201).json({
        success: true,
        conversation: {
          ...conversation,
          documentTitle: doc.title,
          documentStatus: doc.status,
          pageCount: doc.page_count ?? null,
        },
      });
    } catch (error) {
      return next(error);
    }
  }

  async function getConversationMessages(req, res, next) {
    try {
      const userId = requireUserId(req, res);
      if (!userId) return undefined;

      const conversation = await tutorRepo.findConversationById({
        userId,
        conversationId: req.params.id,
      });
      if (!conversation) {
        return res.status(404).json({
          success: false,
          message: "Conversation not found.",
        });
      }

      const messages = await tutorRepo.listMessagesByConversation({
        userId,
        conversationId: conversation.id,
      });

      return res.status(200).json({
        success: true,
        conversation,
        messages,
      });
    } catch (error) {
      return next(error);
    }
  }

  async function sendMessage(req, res, next) {
    try {
      const userId = requireUserId(req, res);
      if (!userId) return undefined;

      const conversation = await tutorRepo.findConversationById({
        userId,
        conversationId: req.params.id,
      });
      if (!conversation) {
        return res.status(404).json({
          success: false,
          message: "Conversation not found.",
        });
      }
      if (conversation.documentStatus !== "ready") {
        return res.status(409).json({
          success: false,
          message: "This PDF must be ready before asking MissT Tutor questions.",
        });
      }

      const history = await tutorRepo.listRecentMessagesForPrompt({
        userId,
        conversationId: conversation.id,
        limit: maxHistoryTurns,
      });

      let ragResult;
      try {
        ragResult = await rag.answerDocumentQuestion({
          userId,
          documentId: conversation.documentId,
          question: req.body.question,
          history,
          pageCount: conversation.pageCount,
        });
      } catch (aiError) {
        const handled = sendGeminiError(res, aiError);
        if (handled) return handled;
        throw aiError;
      }

      if (ragResult.truncated) {
        // Log non-secret token metadata only so truncated responses are observable.
        console.warn("MissT Tutor response truncated:", {
          documentId: conversation.documentId,
          finishReason: ragResult.finishReason,
          usageMetadata: ragResult.usageMetadata,
          maxOutputTokens: ragConfig.generation.maxOutputTokens,
        });
      }

      const persisted = await tutorRepo.appendMessagePair({
        userId,
        conversationId: conversation.id,
        userQuestion: req.body.question,
        assistantAnswer: ragResult.answer,
        sources: ragResult.sources,
        insufficientContext: ragResult.insufficientContext,
        ungroundedWarning: ragResult.ungroundedWarning,
      });

      return res.status(200).json({
        success: true,
        conversation: persisted.conversation,
        userMessage: persisted.userMessage,
        assistantMessage: {
          ...persisted.assistantMessage,
          finishReason: ragResult.finishReason ?? null,
          truncated: Boolean(ragResult.truncated),
        },
        sources: ragResult.sources,
        insufficientContext: ragResult.insufficientContext,
        ungroundedWarning: ragResult.ungroundedWarning,
        finishReason: ragResult.finishReason ?? null,
        truncated: Boolean(ragResult.truncated),
        usageMetadata: ragResult.usageMetadata ?? null,
      });
    } catch (error) {
      return next(error);
    }
  }

  async function deleteConversation(req, res, next) {
    try {
      const userId = requireUserId(req, res);
      if (!userId) return undefined;

      const deleted = await tutorRepo.deleteConversation({
        userId,
        conversationId: req.params.id,
      });
      if (!deleted) {
        return res.status(404).json({
          success: false,
          message: "Conversation not found.",
        });
      }

      return res.status(200).json({
        success: true,
        message: "Conversation deleted successfully.",
      });
    } catch (error) {
      return next(error);
    }
  }

  return {
    listConversations,
    createConversation,
    getConversationMessages,
    sendMessage,
    deleteConversation,
  };
}

export const {
  listConversations,
  createConversation,
  getConversationMessages,
  sendMessage,
  deleteConversation,
} = createRagControllers();
