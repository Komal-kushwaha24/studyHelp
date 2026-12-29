import test from "node:test";
import assert from "node:assert/strict";
import express from "express";

import { createRagControllers } from "../src/controllers/rag.controller.js";
import { createAuthenticateMiddleware } from "../src/middleware/authenticate.js";
import { errorHandler } from "../src/middleware/errorHandler.js";
import { validateRequest } from "../src/middleware/validate.js";
import { GeminiApiError } from "../src/providers/gemini.provider.js";
import { signAccessToken, verifyAccessToken } from "../src/utils/tokens.js";
import {
  conversationIdParamSchema,
  createConversationSchema,
  sendMessageSchema,
} from "../src/validation/tutor.schema.js";

const JWT_SECRET = "tutor-api-test-secret";
const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const DOC_READY = "33333333-3333-4333-8333-333333333333";
const DOC_UPLOADED = "44444444-4444-4444-8444-444444444444";

function auth(userId = USER_A) {
  return `Bearer ${signAccessToken({ userId, sessionId: "55555555-5555-4555-8555-555555555555" }, { secret: JWT_SECRET })}`;
}

async function withTutorApp({ tutorRepo, rag }, fn) {
  const app = express();
  app.use(express.json());
  const authenticate = createAuthenticateMiddleware({
    verifyToken: (t) => verifyAccessToken(t, { secret: JWT_SECRET }),
  });
  const controllers = createRagControllers({ tutorRepo, rag, maxHistoryTurns: 6 });
  const router = express.Router();
  router.use(authenticate);
  router.get("/conversations", controllers.listConversations);
  router.post("/conversations", validateRequest(createConversationSchema), controllers.createConversation);
  router.get("/conversations/:id/messages", validateRequest(conversationIdParamSchema, "params"), controllers.getConversationMessages);
  router.post("/conversations/:id/messages", validateRequest(conversationIdParamSchema, "params"), validateRequest(sendMessageSchema), controllers.sendMessage);
  router.delete("/conversations/:id", validateRequest(conversationIdParamSchema, "params"), controllers.deleteConversation);
  app.use("/api/tutor", router);
  app.use(errorHandler);

  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const { port } = server.address();
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("tutor routes enforce auth, strict Zod, 409 not-ready, CRUD persistence, cross-user 404, and safe Gemini error mapping", async () => {
  const docs = new Map([
    [DOC_READY, { id: DOC_READY, userId: USER_A, title: "OS Notes", status: "ready", page_count: 12 }],
    [DOC_UPLOADED, { id: DOC_UPLOADED, userId: USER_A, title: "Raw PDF", status: "uploaded", page_count: null }],
  ]);
  const convs = new Map();
  const msgs = new Map();
  let seq = 0;

  const tutorRepo = {
    async findOwnedDocument({ userId, documentId }) {
      const d = docs.get(documentId);
      return d && d.userId === userId ? d : null;
    },
    async listConversationsByDocument({ userId, documentId }) {
      return [...convs.values()].filter((c) => c.userId === userId && c.documentId === documentId);
    },
    async findConversationById({ userId, conversationId }) {
      const c = convs.get(conversationId);
      if (!c || c.userId !== userId) return null;
      const d = docs.get(c.documentId);
      return { ...c, documentTitle: d.title, documentStatus: d.status, pageCount: d.page_count };
    },
    async createConversation({ userId, documentId, title }) {
      const id = `66666666-6666-4666-8666-${String(++seq).padStart(12, "0")}`;
      const row = { id, userId, documentId, title: title || "New conversation", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      convs.set(id, row);
      msgs.set(id, []);
      return row;
    },
    async deleteConversation({ userId, conversationId }) {
      const c = convs.get(conversationId);
      if (!c || c.userId !== userId) return false;
      convs.delete(conversationId);
      msgs.delete(conversationId);
      return true;
    },
    async listMessagesByConversation({ conversationId }) {
      return msgs.get(conversationId) || [];
    },
    async listRecentMessagesForPrompt({ conversationId, limit }) {
      return (msgs.get(conversationId) || []).slice(-limit).map((m) => ({ role: m.role, content: m.content }));
    },
    async appendMessagePair({ conversationId, userQuestion, assistantAnswer, sources, insufficientContext, ungroundedWarning }) {
      const u = { id: `u-${++seq}`, conversationId, role: "user", text: userQuestion, content: userQuestion, sources: [], insufficientContext: false, ungroundedWarning: false };
      const a = { id: `a-${++seq}`, conversationId, role: "assistant", text: assistantAnswer, content: assistantAnswer, sources, insufficientContext, ungroundedWarning };
      msgs.get(conversationId).push(u, a);
      const conv = convs.get(conversationId);
      if (conv.title === "New conversation") conv.title = userQuestion.slice(0, 72);
      return { userMessage: u, assistantMessage: a, conversation: { ...conv } };
    },
  };

  let failWith = null;
  const rag = {
    async answerDocumentQuestion({ question }) {
      if (failWith) throw failWith;
      return {
        answer: `Answer for ${question} [C1].`,
        insufficientContext: false,
        ungroundedWarning: false,
        sources: [{ citationId: "C1", chunkId: "ch1", documentId: DOC_READY, documentName: "OS Notes", pageNumber: 3, pageStart: 3, pageEnd: 3, excerpt: "Deadlocks..." }],
      };
    },
  };

  await withTutorApp({ tutorRepo, rag }, async (baseUrl) => {
    // Missing auth -> 401.
    assert.equal((await fetch(`${baseUrl}/api/tutor/conversations?documentId=${DOC_READY}`)).status, 401);

    // Invalid query UUID -> 400 (Express 5 read-only req.query safe).
    assert.equal(
      (await fetch(`${baseUrl}/api/tutor/conversations?documentId=not-a-uuid`, { headers: { Authorization: auth() } })).status,
      400,
    );

    // Strict Zod rejects injected fields like fake `sources`.
    assert.equal(
      (await fetch(`${baseUrl}/api/tutor/conversations`, {
        method: "POST",
        headers: { Authorization: auth(), "Content-Type": "application/json" },
        body: JSON.stringify({ documentId: DOC_READY, userId: USER_B }),
      })).status,
      400,
    );

    // Unprocessed PDF -> 409.
    assert.equal(
      (await fetch(`${baseUrl}/api/tutor/conversations`, {
        method: "POST",
        headers: { Authorization: auth(), "Content-Type": "application/json" },
        body: JSON.stringify({ documentId: DOC_UPLOADED }),
      })).status,
      409,
    );

    // User A creates conversation on ready PDF.
    const createRes = await fetch(`${baseUrl}/api/tutor/conversations`, {
      method: "POST",
      headers: { Authorization: auth(), "Content-Type": "application/json" },
      body: JSON.stringify({ documentId: DOC_READY }),
    });
    assert.equal(createRes.status, 201);
    const { conversation } = await createRes.json();

    // User B cannot list, read, message, or delete User A's conversation (404).
    assert.equal(
      (await fetch(`${baseUrl}/api/tutor/conversations?documentId=${DOC_READY}`, { headers: { Authorization: auth(USER_B) } })).status,
      404,
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/tutor/conversations/${conversation.id}/messages`, { headers: { Authorization: auth(USER_B) } })).status,
      404,
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/tutor/conversations/${conversation.id}/messages`, {
        method: "POST",
        headers: { Authorization: auth(USER_B), "Content-Type": "application/json" },
        body: JSON.stringify({ question: "steal" }),
      })).status,
      404,
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/tutor/conversations/${conversation.id}`, { method: "DELETE", headers: { Authorization: auth(USER_B) } })).status,
      404,
    );

    // User A sends question -> persisted + auto-titled + verified citations returned.
    const msgRes = await fetch(`${baseUrl}/api/tutor/conversations/${conversation.id}/messages`, {
      method: "POST",
      headers: { Authorization: auth(), "Content-Type": "application/json" },
      body: JSON.stringify({ question: "What is a deadlock?" }),
    });
    assert.equal(msgRes.status, 200);
    const msgJson = await msgRes.json();
    assert.equal(msgJson.conversation.title, "What is a deadlock?");
    assert.equal(msgJson.sources[0].pageNumber, 3);

    // Reload messages -> persists both turns.
    const histRes = await fetch(`${baseUrl}/api/tutor/conversations/${conversation.id}/messages`, {
      headers: { Authorization: auth() },
    });
    const histJson = await histRes.json();
    assert.equal(histJson.messages.length, 2);

    // Timeout / 429 mapped cleanly without leaking internals.
    failWith = new GeminiApiError("timed out", { code: "GEMINI_TIMEOUT", statusCode: 504, retryable: true });
    assert.equal(
      (await fetch(`${baseUrl}/api/tutor/conversations/${conversation.id}/messages`, {
        method: "POST",
        headers: { Authorization: auth(), "Content-Type": "application/json" },
        body: JSON.stringify({ question: "Again?" }),
      })).status,
      504,
    );

    // Delete works for owner.
    assert.equal(
      (await fetch(`${baseUrl}/api/tutor/conversations/${conversation.id}`, { method: "DELETE", headers: { Authorization: auth() } })).status,
      200,
    );
  });
});
