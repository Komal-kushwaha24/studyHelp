import {
  GeminiApiError,
  GeminiConfigError,
} from "../providers/gemini.provider.js";
import { notesService } from "../services/rag/notes.service.js";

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
      message: "AI notes service is not configured right now.",
    });
  }
  if (error instanceof GeminiApiError) {
    if (error.code === "GEMINI_RATE_LIMITED" || error.statusCode === 429) {
      return res.status(429).json({
        success: false,
        message: "AI notes generator is temporarily busy. Please try again shortly.",
      });
    }
    if (error.code === "GEMINI_TIMEOUT" || error.statusCode === 504) {
      return res.status(504).json({
        success: false,
        message: "AI notes generation timed out. Please try again.",
      });
    }
    if (error.code === "GEMINI_BLOCKED_RESPONSE") {
      return res.status(502).json({
        success: false,
        message:
          "AI notes could not be generated due to content safety restrictions.",
      });
    }
    return res.status(502).json({
      success: false,
      message: "AI notes generation failed. Please try again.",
    });
  }
  return null;
}

/**
 * Create Express handlers for chapter-wise AI Notes:
 * - GET   /api/documents/:id/notes
 * - POST  /api/documents/:id/notes/generate
 * - PATCH /api/documents/:id/notes/:chapterKey
 */
export function createNotesControllers({ service = notesService } = {}) {
  async function getNotes(req, res, next) {
    try {
      const userId = requireUserId(req, res);
      if (!userId) return undefined;

      const result = await service.getDocumentNotes({
        userId,
        documentId: req.params.id,
      });

      if (result.outcome === "not_found") {
        return res.status(404).json({
          success: false,
          message: "Document not found.",
        });
      }

      return res.status(200).json({
        success: true,
        document: result.document,
        chapters: result.chapters,
        notes: result.notes,
        hasStaleNotes: result.hasStaleNotes,
      });
    } catch (error) {
      return next(error);
    }
  }

  async function generateNotes(req, res, next) {
    try {
      const userId = requireUserId(req, res);
      if (!userId) return undefined;

      let result;
      try {
        result = await service.generateChapterNotes({
          userId,
          documentId: req.params.id,
          chapterKey: req.body.chapterKey,
          confirmOverwrite: Boolean(req.body.confirmOverwrite),
        });
      } catch (aiError) {
        const handled = sendGeminiError(res, aiError);
        if (handled) return handled;
        throw aiError;
      }

      if (result.outcome === "not_found") {
        return res.status(404).json({
          success: false,
          message: "Document not found.",
        });
      }
      if (result.outcome === "not_ready") {
        return res.status(409).json({
          success: false,
          code: "DOCUMENT_NOT_READY",
          message: "Process this PDF until it is ready before generating AI Notes.",
        });
      }
      if (result.outcome === "chapter_not_found") {
        return res.status(404).json({
          success: false,
          code: "CHAPTER_NOT_FOUND",
          message: "Selected chapter was not found in the active PDF chunks.",
        });
      }
      if (result.outcome === "edits_exist") {
        return res.status(409).json({
          success: false,
          code: "USER_EDITS_EXIST",
          requiresConfirmation: true,
          message:
            "This chapter has saved edits. Confirm overwrite before regenerating notes.",
          note: result.note,
        });
      }
      if (result.outcome === "generation_in_progress" || result.outcome === "lease_lost") {
        return res.status(409).json({
          success: false,
          code: "GENERATION_IN_PROGRESS",
          message:
            "Notes generation is already running for this chapter. Please wait for it to finish.",
          note: result.note ?? null,
        });
      }

      if (result.note?.truncated) {
        console.warn("AI Notes chapter generation truncated:", {
          documentId: req.params.id,
          chapterKey: req.body.chapterKey,
          batchCount: result.batchCount,
        });
      }

      return res.status(200).json({
        success: true,
        message: result.note?.truncated
          ? "Notes generated partially — some content hit output limits. Review or regenerate."
          : "Notes generated successfully.",
        chapter: result.chapter,
        note: result.note,
        batchCount: result.batchCount,
      });
    } catch (error) {
      return next(error);
    }
  }

  async function updateNotes(req, res, next) {
    try {
      const userId = requireUserId(req, res);
      if (!userId) return undefined;

      const result = await service.saveEditedChapterNotes({
        userId,
        documentId: req.params.id,
        chapterKey: req.params.chapterKey,
        editedMarkdown: req.body.editedMarkdown,
      });

      if (result.outcome === "not_found") {
        return res.status(404).json({
          success: false,
          message: "Document not found.",
        });
      }
      if (result.outcome === "note_not_found") {
        return res.status(404).json({
          success: false,
          message: "Chapter notes not found. Generate notes first.",
        });
      }
      if (result.outcome === "generation_in_progress") {
        return res.status(409).json({
          success: false,
          code: "GENERATION_IN_PROGRESS",
          message: "Wait for active chapter generation to finish before saving edits.",
          note: result.note,
        });
      }

      return res.status(200).json({
        success: true,
        message:
          req.body.editedMarkdown === null
            ? "Reverted to generated AI notes."
            : "Notes saved.",
        note: result.note,
      });
    } catch (error) {
      return next(error);
    }
  }

  return {
    getNotes,
    generateNotes,
    updateNotes,
  };
}

export const { getNotes, generateNotes, updateNotes } = createNotesControllers();
