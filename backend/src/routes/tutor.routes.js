import { Router } from "express";
import {
  createConversation,
  deleteConversation,
  getConversationMessages,
  listConversations,
  sendMessage,
} from "../controllers/rag.controller.js";
import { authenticate } from "../middleware/authenticate.js";
import { createRateLimiter } from "../middleware/rateLimit.js";
import { validateRequest } from "../middleware/validate.js";
import {
  conversationIdParamSchema,
  createConversationSchema,
  sendMessageSchema,
} from "../validation/tutor.schema.js";

const router = Router();

// Protect Gemini generation quota per authenticated user.
const tutorMessageRateLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 20,
  message: "Too many questions sent. Please wait a minute and try again.",
  keyGenerator: (req) => req.user?.id || req.ip || "unknown",
});

// Every tutor route requires a verified Bearer JWT; ownership uses req.user.id.
router.use(authenticate);

router.get("/conversations", listConversations);

router.post(
  "/conversations",
  validateRequest(createConversationSchema),
  createConversation,
);

router.get(
  "/conversations/:id/messages",
  validateRequest(conversationIdParamSchema, "params"),
  getConversationMessages,
);

router.post(
  "/conversations/:id/messages",
  tutorMessageRateLimiter,
  validateRequest(conversationIdParamSchema, "params"),
  validateRequest(sendMessageSchema),
  sendMessage,
);

router.delete(
  "/conversations/:id",
  validateRequest(conversationIdParamSchema, "params"),
  deleteConversation,
);

export default router;
