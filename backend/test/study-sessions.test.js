import test from "node:test";
import assert from "node:assert/strict";
import express from "express";

import {
  createAttachDocumentToStudySessionController,
  createCreateStudySessionController,
  createDeleteStudySessionController,
  createDetachDocumentFromStudySessionController,
  createGetDashboardStatsController,
  createGetStudySessionController,
  createListStudySessionsController,
  createUpdateStudySessionController,
} from "../src/controllers/studySession.controller.js";
import { createAuthenticateMiddleware } from "../src/middleware/authenticate.js";
import { errorHandler } from "../src/middleware/errorHandler.js";
import { validateRequest } from "../src/middleware/validate.js";
import { signAccessToken, verifyAccessToken } from "../src/utils/tokens.js";
import {
  attachStudySessionDocumentSchema,
  createStudySessionSchema,
  studySessionDocumentParamsSchema,
  studySessionIdParamSchema,
  updateStudySessionSchema,
} from "../src/validation/studySession.schema.js";

const JWT_SECRET = "study-sessions-test-secret";
const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "99999999-9999-4999-8999-999999999999";
const DOC_A_1 = "22222222-2222-4222-8222-222222222222";
const DOC_A_2 = "33333333-3333-4333-8333-333333333333";

function makeAuthHeader(userId = USER_A) {
  const token = signAccessToken(
    { userId, sessionId: "44444444-4444-4444-8444-444444444444" },
    { secret: JWT_SECRET },
  );
  return `Bearer ${token}`;
}

/**
 * In-memory PostgreSQL fake supporting study_sessions, study_session_documents,
 * and documents ownership checks with transactional rollback behavior.
 */
function createInMemorySessionDb(initialDocs = []) {
  let seq = 1;
  let state = {
    documents: [...initialDocs],
    sessions: [],
    links: [],
    quizzes: [],
    flashcardDecks: [],
  };

  function hydrateSession(session) {
    const attached = state.links
      .filter((l) => l.study_session_id === session.id)
      .sort((a, b) => b.added_at.localeCompare(a.added_at))
      .map((l) => state.documents.find((d) => d.id === l.document_id && d.user_id === session.user_id))
      .filter(Boolean);

    return {
      id: session.id,
      title: session.title,
      description: session.description,
      created_at: session.created_at,
      updated_at: session.updated_at,
      document_count: attached.length,
      documents: attached,
    };
  }

  function makeExecutor(working) {
    return async function execute(sql, params = []) {
      if (sql.includes("FROM documents") && sql.includes("ANY($1::uuid[])")) {
        const [docIds, userId] = params;
        return working.documents
          .filter((d) => docIds.includes(d.id) && d.user_id === userId)
          .map((d) => ({ id: d.id }));
      }

      if (sql.includes("FROM documents") && sql.includes("WHERE id = $1")) {
        const [docId, userId] = params;
        return working.documents
          .filter((d) => d.id === docId && d.user_id === userId)
          .map((d) => ({ id: d.id }));
      }

      if (sql.includes("INSERT INTO study_sessions")) {
        const [userId, title, description, clientRequestId = null] = params;
        const id = `55555555-5555-4555-8555-${String(seq++).padStart(12, "0")}`;
        const now = new Date(1700000000000 + seq * 1000).toISOString();
        working.sessions.push({
          id,
          user_id: userId,
          title,
          description: description ?? null,
          client_request_id: clientRequestId ?? null,
          created_at: now,
          updated_at: now,
        });
        return [{ id }];
      }

      if (sql.includes("INSERT INTO study_session_documents")) {
        const [sessionId, docId] = params;
        const exists = working.links.some(
          (l) => l.study_session_id === sessionId && l.document_id === docId,
        );
        if (!exists) {
          working.links.push({
            study_session_id: sessionId,
            document_id: docId,
            added_at: new Date(1700000000000 + seq++ * 1000).toISOString(),
          });
        }
        return [];
      }

      if (sql.includes("FROM study_sessions AS s") && sql.includes("WHERE s.user_id = $1")) {
        const [userId] = params;
        return working.sessions
          .filter((s) => s.user_id === userId)
          .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
          .map((s) => {
            const attached = working.links
              .filter((l) => l.study_session_id === s.id)
              .map((l) => working.documents.find((d) => d.id === l.document_id && d.user_id === s.user_id))
              .filter(Boolean);
            return {
              ...s,
              document_count: attached.length,
              documents: attached,
            };
          });
      }

      if (sql.includes("FROM study_sessions AS s") && sql.includes("WHERE s.id = $1")) {
        const [sessionId, userId] = params;
        const found = working.sessions.find((s) => s.id === sessionId && s.user_id === userId);
        if (!found) return [];
        const attached = working.links
          .filter((l) => l.study_session_id === found.id)
          .map((l) => working.documents.find((d) => d.id === l.document_id && d.user_id === found.user_id))
          .filter(Boolean);
        return [{ ...found, document_count: attached.length, documents: attached }];
      }

      if (
        sql.includes("SELECT id") &&
        sql.includes("FROM study_sessions") &&
        sql.includes("client_request_id = $2")
      ) {
        const [userId, clientRequestId] = params;
        return working.sessions
          .filter(
            (s) =>
              s.user_id === userId &&
              s.client_request_id === clientRequestId,
          )
          .map((s) => ({ id: s.id }));
      }

      if (
        sql.includes("SELECT") &&
        sql.includes("FROM study_sessions") &&
        sql.includes("WHERE id = $1")
      ) {
        const [sessionId, userId] = params;
        return working.sessions
          .filter((s) => s.id === sessionId && s.user_id === userId)
          .map((s) => ({ id: s.id }));
      }

      if (sql.includes("UPDATE study_sessions") && sql.includes("SET updated_at = CURRENT_TIMESTAMP")) {
        const [sessionId, userId] = params;
        const target = working.sessions.find((s) => s.id === sessionId && s.user_id === userId);
        if (target) {
          target.updated_at = new Date(1700000000000 + seq++ * 1000).toISOString();
        }
        return [];
      }

      if (sql.includes("UPDATE study_sessions")) {
        const id = params[params.length - 2];
        const userId = params[params.length - 1];
        const target = working.sessions.find((s) => s.id === id && s.user_id === userId);
        if (!target) return [];
        let pIdx = 0;
        if (sql.includes("title = $")) {
          target.title = params[pIdx++];
        }
        if (sql.includes("description = $")) {
          target.description = params[pIdx++];
        }
        target.updated_at = new Date(1700000000000 + seq++ * 1000).toISOString();
        return [{ id: target.id }];
      }

      if (
        sql.includes("SELECT document_id") &&
        sql.includes("FROM study_session_documents") &&
        sql.includes("WHERE study_session_id = $1")
      ) {
        const [sessionId] = params;
        return working.links
          .filter((l) => l.study_session_id === sessionId)
          .map((l) => ({ document_id: l.document_id }));
      }

      if (
        sql.includes("FROM documents AS d") &&
        sql.includes("NOT EXISTS")
      ) {
        const [userId, docIds] = params;
        return working.documents
          .filter(
            (d) =>
              d.user_id === userId &&
              docIds.includes(d.id) &&
              !working.links.some((l) => l.document_id === d.id),
          )
          .map((d) => ({ id: d.id, storage_path: d.storage_path }));
      }

      if (sql.includes("DELETE FROM documents") && sql.includes("ANY($2::uuid[])")) {
        const [userId, docIds] = params;
        working.documents = working.documents.filter(
          (d) => !(d.user_id === userId && docIds.includes(d.id)),
        );
        return [];
      }

      if (sql.includes("DELETE FROM study_sessions")) {
        const [sessionId, userId] = params;
        const idx = working.sessions.findIndex((s) => s.id === sessionId && s.user_id === userId);
        if (idx === -1) return [];
        working.sessions.splice(idx, 1);
        working.links = working.links.filter((l) => l.study_session_id !== sessionId);
        // Simulate PostgreSQL ON DELETE CASCADE for session-linked quizzes and flashcard decks.
        working.quizzes = working.quizzes.filter(
          (q) => !(q.user_id === userId && q.study_session_id === sessionId),
        );
        working.flashcardDecks = working.flashcardDecks.filter(
          (f) => !(f.user_id === userId && f.study_session_id === sessionId),
        );
        return [{ id: sessionId }];
      }

      if (sql.includes("DELETE FROM study_session_documents")) {
        const [sessionId, docId] = params;
        working.links = working.links.filter(
          (l) => !(l.study_session_id === sessionId && l.document_id === docId),
        );
        return [];
      }

      return [];
    };
  }

  return {
    get state() {
      return state;
    },
    executeQuery: (...args) => makeExecutor(state)(...args),
    runInTransaction: async (cb) => {
      const snapshot = structuredClone(state);
      try {
        const result = await cb(makeExecutor(snapshot));
        state = snapshot;
        return result;
      } catch (err) {
        throw err;
      }
    },
    hydrateSession,
  };
}

async function withStudySessionApp(db, fn, { storageRemove } = {}) {
  const app = express();
  app.use(express.json());
  const authenticate = createAuthenticateMiddleware({
    verifyToken: (token) => verifyAccessToken(token, { secret: JWT_SECRET }),
  });
  const removedPaths = [];
  const defaultStorageRemove = async (paths) => {
    removedPaths.push(...paths);
    return { error: null };
  };
  const getStorageClient = () => ({
    storage: {
      from: () => ({
        remove: storageRemove || defaultStorageRemove,
      }),
    },
  });

  app.use("/api/study-sessions", authenticate);
  app.get(
    "/api/study-sessions",
    createListStudySessionsController({ executeQuery: db.executeQuery }),
  );
  app.post(
    "/api/study-sessions",
    validateRequest(createStudySessionSchema),
    createCreateStudySessionController({ runInTransaction: db.runInTransaction }),
  );
  app.get(
    "/api/study-sessions/:id",
    validateRequest(studySessionIdParamSchema, "params"),
    createGetStudySessionController({ executeQuery: db.executeQuery }),
  );
  app.patch(
    "/api/study-sessions/:id",
    validateRequest(studySessionIdParamSchema, "params"),
    validateRequest(updateStudySessionSchema),
    createUpdateStudySessionController({
      executeQuery: db.executeQuery,
      runInTransaction: db.runInTransaction,
    }),
  );
  app.delete(
    "/api/study-sessions/:id",
    validateRequest(studySessionIdParamSchema, "params"),
    createDeleteStudySessionController({
      runInTransaction: db.runInTransaction,
      getStorageClient,
    }),
  );
  app.post(
    "/api/study-sessions/:id/documents",
    validateRequest(studySessionIdParamSchema, "params"),
    validateRequest(attachStudySessionDocumentSchema),
    createAttachDocumentToStudySessionController({ runInTransaction: db.runInTransaction }),
  );
  app.delete(
    "/api/study-sessions/:id/documents/:documentId",
    validateRequest(studySessionDocumentParamsSchema, "params"),
    createDetachDocumentFromStudySessionController({ runInTransaction: db.runInTransaction }),
  );
  app.use(errorHandler);

  const server = await new Promise((resolve) => {
    const started = app.listen(0, "127.0.0.1", () => resolve(started));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    await fn(baseUrl, { removedPaths });
  } finally {
    await new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

function makeDoc(id, userId, title) {
  return {
    id,
    user_id: userId,
    title,
    original_filename: `${title}.pdf`,
    storage_path: `${userId}/${id}/${title}.pdf`,
    file_size: 2048,
    mime_type: "application/pdf",
    status: "uploaded",
    error_message: null,
    created_at: "2026-12-21T10:00:00Z",
    updated_at: "2026-12-21T10:00:00Z",
  };
}

test("POST/GET /api/study-sessions rejects unauthenticated and invalid payloads", async () => {
  const db = createInMemorySessionDb([]);
  await withStudySessionApp(db, async (baseUrl) => {
    const unauth = await fetch(`${baseUrl}/api/study-sessions`);
    assert.equal(unauth.status, 401);

    const blankTitle = await fetch(`${baseUrl}/api/study-sessions`, {
      method: "POST",
      headers: {
        Authorization: makeAuthHeader(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ title: "   ", userId: USER_B }),
    });
    assert.equal(blankTitle.status, 400);

    const tooLongDesc = await fetch(`${baseUrl}/api/study-sessions`, {
      method: "POST",
      headers: {
        Authorization: makeAuthHeader(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ title: "OS", description: "x".repeat(241) }),
    });
    assert.equal(tooLongDesc.status, 400);
  });
});

test("POST /api/study-sessions creates session with optional nullable description and attached docs", async () => {
  const db = createInMemorySessionDb([makeDoc(DOC_A_1, USER_A, "OS Notes")]);
  await withStudySessionApp(db, async (baseUrl) => {
    const blankDescRes = await fetch(`${baseUrl}/api/study-sessions`, {
      method: "POST",
      headers: {
        Authorization: makeAuthHeader(USER_A),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        title: "  Operating Systems  ",
        description: "   ",
        documentIds: [DOC_A_1, DOC_A_1],
      }),
    });
    const blankDescBody = await blankDescRes.json();

    assert.equal(blankDescRes.status, 201);
    assert.equal(blankDescBody.studySession.title, "Operating Systems");
    assert.equal(blankDescBody.studySession.description, null);
    assert.equal(blankDescBody.studySession.document_count, 1);
    assert.equal(blankDescBody.studySession.documents[0].id, DOC_A_1);

    const withDescRes = await fetch(`${baseUrl}/api/study-sessions`, {
      method: "POST",
      headers: {
        Authorization: makeAuthHeader(USER_A),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        title: "Computer Networks",
        description: "Midterm prep chapters 1-4",
      }),
    });
    const withDescBody = await withDescRes.json();
    assert.equal(withDescRes.status, 201);
    assert.equal(withDescBody.studySession.description, "Midterm prep chapters 1-4");
    assert.equal(withDescBody.studySession.document_count, 0);
  });
});

test("PATCH, attach/detach, and DELETE /api/study-sessions update and clean up cleanly", async () => {
  const db = createInMemorySessionDb([
    makeDoc(DOC_A_1, USER_A, "Chapter 1"),
    makeDoc(DOC_A_2, USER_A, "Chapter 2"),
  ]);
  await withStudySessionApp(db, async (baseUrl) => {
    const created = await (
      await fetch(`${baseUrl}/api/study-sessions`, {
        method: "POST",
        headers: {
          Authorization: makeAuthHeader(USER_A),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          title: "DBMS",
          description: "Normalization unit",
          documentIds: [DOC_A_1],
        }),
      })
    ).json();
    const sessionId = created.studySession.id;

    // Empty patch is rejected cleanly.
    const emptyPatch = await fetch(`${baseUrl}/api/study-sessions/${sessionId}`, {
      method: "PATCH",
      headers: {
        Authorization: makeAuthHeader(USER_A),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    });
    assert.equal(emptyPatch.status, 400);

    // Clear description to null via empty string and rename title.
    const patchRes = await fetch(`${baseUrl}/api/study-sessions/${sessionId}`, {
      method: "PATCH",
      headers: {
        Authorization: makeAuthHeader(USER_A),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ title: "DBMS Final", description: "  " }),
    });
    const patchBody = await patchRes.json();
    assert.equal(patchRes.status, 200);
    assert.equal(patchBody.studySession.title, "DBMS Final");
    assert.equal(patchBody.studySession.description, null);

    // Attach second PDF (and verify idempotency on duplicate attach).
    const attach1 = await fetch(`${baseUrl}/api/study-sessions/${sessionId}/documents`, {
      method: "POST",
      headers: {
        Authorization: makeAuthHeader(USER_A),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ documentId: DOC_A_2 }),
    });
    const attach1Body = await attach1.json();
    assert.equal(attach1.status, 200);
    assert.equal(attach1Body.studySession.document_count, 2);

    const attachDup = await fetch(`${baseUrl}/api/study-sessions/${sessionId}/documents`, {
      method: "POST",
      headers: {
        Authorization: makeAuthHeader(USER_A),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ documentId: DOC_A_2 }),
    });
    const attachDupBody = await attachDup.json();
    assert.equal(attachDup.status, 200);
    assert.equal(attachDupBody.studySession.document_count, 2);

    // Detach DOC_A_1 while leaving uploaded PDF intact in documents.
    const detachRes = await fetch(
      `${baseUrl}/api/study-sessions/${sessionId}/documents/${DOC_A_1}`,
      {
        method: "DELETE",
        headers: { Authorization: makeAuthHeader(USER_A) },
      },
    );
    const detachBody = await detachRes.json();
    assert.equal(detachRes.status, 200);
    assert.equal(detachBody.studySession.document_count, 1);
    assert.equal(db.state.documents.length, 2);

    // Deleting study session deletes session and its exclusive orphan PDF (DOC_A_2),
    // while keeping DOC_A_1 (already detached earlier).
    const deleteRes = await fetch(`${baseUrl}/api/study-sessions/${sessionId}`, {
      method: "DELETE",
      headers: { Authorization: makeAuthHeader(USER_A) },
    });
    const deleteBody = await deleteRes.json();
    assert.equal(deleteRes.status, 200);
    assert.equal(deleteBody.deletedOrphanDocumentCount, 1);
    assert.equal(deleteBody.preservedSharedDocumentCount, 0);
    assert.equal(db.state.sessions.length, 0);
    assert.deepEqual(db.state.documents.map((d) => d.id), [DOC_A_1]);
  });
});

test("multi-user isolation blocks User B from accessing or linking User A's study sessions and PDFs", async () => {
  const db = createInMemorySessionDb([makeDoc(DOC_A_1, USER_A, "Secret Notes")]);
  await withStudySessionApp(db, async (baseUrl) => {
    const userACreated = await (
      await fetch(`${baseUrl}/api/study-sessions`, {
        method: "POST",
        headers: {
          Authorization: makeAuthHeader(USER_A),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ title: "User A Session", documentIds: [DOC_A_1] }),
      })
    ).json();
    const sessionAId = userACreated.studySession.id;

    // User B lists zero sessions.
    const userBList = await (
      await fetch(`${baseUrl}/api/study-sessions`, {
        headers: { Authorization: makeAuthHeader(USER_B) },
      })
    ).json();
    assert.equal(userBList.studySessions.length, 0);

    // User B cannot create a session referencing User A's PDF UUID.
    const userBHijackDoc = await fetch(`${baseUrl}/api/study-sessions`, {
      method: "POST",
      headers: {
        Authorization: makeAuthHeader(USER_B),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ title: "Hijack", documentIds: [DOC_A_1] }),
    });
    assert.equal(userBHijackDoc.status, 404);
    assert.equal(db.state.sessions.length, 1);

    // User B cannot view, rename, attach to, detach from, or delete User A's session.
    assert.equal(
      (
        await fetch(`${baseUrl}/api/study-sessions/${sessionAId}`, {
          headers: { Authorization: makeAuthHeader(USER_B) },
        })
      ).status,
      404,
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/study-sessions/${sessionAId}`, {
          method: "PATCH",
          headers: {
            Authorization: makeAuthHeader(USER_B),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ title: "Hacked" }),
        })
      ).status,
      404,
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/study-sessions/${sessionAId}/documents`, {
          method: "POST",
          headers: {
            Authorization: makeAuthHeader(USER_B),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ documentId: DOC_A_1 }),
        })
      ).status,
      404,
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/study-sessions/${sessionAId}`, {
          method: "DELETE",
          headers: { Authorization: makeAuthHeader(USER_B) },
        })
      ).status,
      404,
    );
    assert.equal(db.state.sessions[0].title, "User A Session");
  });
});

test("GET /api/study-sessions/stats returns exact single-query counts for authenticated user", async () => {
  const captured = [];
  const handler = createGetDashboardStatsController({
    executeQuery: async (sql, params) => {
      captured.push({ sql, params });
      return [
        {
          study_session_count: 2,
          document_count: 5,
          quiz_count: 3,
          flashcard_deck_count: 4,
        },
      ];
    },
  });

  const makeRes = () => ({
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  });

  const unauthRes = makeRes();
  await handler({ user: null }, unauthRes, (err) => {
    throw err;
  });
  assert.equal(unauthRes.statusCode, 401);

  const authRes = makeRes();
  await handler({ user: { id: USER_A } }, authRes, (err) => {
    throw err;
  });
  assert.equal(authRes.statusCode, 200);
  assert.deepEqual(authRes.body, {
    success: true,
    stats: {
      studySessionCount: 2,
      documentCount: 5,
      quizCount: 3,
      flashcardDeckCount: 4,
    },
  });
  assert.equal(captured.length, 1);
  assert.deepEqual(captured[0].params, [USER_A]);
  assert.match(captured[0].sql, /COUNT\(\*\)::int FROM public\.quizzes WHERE user_id = \$1/);
  assert.match(captured[0].sql, /COUNT\(\*\)::int FROM public\.flashcard_decks WHERE user_id = \$1/);
});

test("DELETE /api/study-sessions/:id removes exclusive orphan PDF and cascades quizzes/flashcards", async () => {
  const doc = makeDoc(DOC_A_1, USER_A, "Exclusive");
  const db = createInMemorySessionDb([doc]);

  await withStudySessionApp(db, async (baseUrl, { removedPaths }) => {
    const created = await (
      await fetch(`${baseUrl}/api/study-sessions`, {
        method: "POST",
        headers: {
          Authorization: makeAuthHeader(USER_A),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ title: "Session Exclusive", documentIds: [DOC_A_1] }),
      })
    ).json();
    const sessionId = created.studySession.id;

    db.state.quizzes.push(
      { id: "q-1", user_id: USER_A, study_session_id: sessionId },
      { id: "q-legacy", user_id: USER_A, study_session_id: null },
    );
    db.state.flashcardDecks.push(
      { id: "f-1", user_id: USER_A, study_session_id: sessionId },
      { id: "f-legacy", user_id: USER_A, study_session_id: null },
    );

    const res = await fetch(`${baseUrl}/api/study-sessions/${sessionId}`, {
      method: "DELETE",
      headers: { Authorization: makeAuthHeader(USER_A) },
    });
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.deletedOrphanDocumentCount, 1);
    assert.equal(body.preservedSharedDocumentCount, 0);
    assert.deepEqual(removedPaths, [doc.storage_path]);
    assert.equal(db.state.sessions.length, 0);
    assert.equal(db.state.documents.length, 0);
    assert.deepEqual(db.state.quizzes.map((q) => q.id), ["q-legacy"]);
    assert.deepEqual(db.state.flashcardDecks.map((f) => f.id), ["f-legacy"]);
  });
});

test("DELETE /api/study-sessions/:id preserves shared PDF across two sessions", async () => {
  const sharedDoc = makeDoc(DOC_A_1, USER_A, "Shared");
  const db = createInMemorySessionDb([sharedDoc]);

  await withStudySessionApp(db, async (baseUrl, { removedPaths }) => {
    const s1 = (
      await (
        await fetch(`${baseUrl}/api/study-sessions`, {
          method: "POST",
          headers: {
            Authorization: makeAuthHeader(USER_A),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ title: "Session 1", documentIds: [DOC_A_1] }),
        })
      ).json()
    ).studySession;
    const s2 = (
      await (
        await fetch(`${baseUrl}/api/study-sessions`, {
          method: "POST",
          headers: {
            Authorization: makeAuthHeader(USER_A),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ title: "Session 2", documentIds: [DOC_A_1] }),
        })
      ).json()
    ).studySession;

    db.state.quizzes.push(
      { id: "q-s1", user_id: USER_A, study_session_id: s1.id },
      { id: "q-s2", user_id: USER_A, study_session_id: s2.id },
    );

    const res = await fetch(`${baseUrl}/api/study-sessions/${s1.id}`, {
      method: "DELETE",
      headers: { Authorization: makeAuthHeader(USER_A) },
    });
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.deletedOrphanDocumentCount, 0);
    assert.equal(body.preservedSharedDocumentCount, 1);
    assert.deepEqual(removedPaths, []);
    assert.equal(db.state.documents.length, 1);
    assert.deepEqual(db.state.quizzes.map((q) => q.id), ["q-s2"]);
  });
});

test("DELETE /api/study-sessions/:id handles mixed shared and exclusive PDFs", async () => {
  const sharedDoc = makeDoc(DOC_A_1, USER_A, "SharedMix");
  const exclusiveDoc = makeDoc(DOC_A_2, USER_A, "ExclusiveMix");
  const db = createInMemorySessionDb([sharedDoc, exclusiveDoc]);

  await withStudySessionApp(db, async (baseUrl, { removedPaths }) => {
    const s1 = (
      await (
        await fetch(`${baseUrl}/api/study-sessions`, {
          method: "POST",
          headers: {
            Authorization: makeAuthHeader(USER_A),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            title: "Session Mixed",
            documentIds: [DOC_A_1, DOC_A_2],
          }),
        })
      ).json()
    ).studySession;
    await fetch(`${baseUrl}/api/study-sessions`, {
      method: "POST",
      headers: {
        Authorization: makeAuthHeader(USER_A),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ title: "Session Other", documentIds: [DOC_A_1] }),
    });

    const res = await fetch(`${baseUrl}/api/study-sessions/${s1.id}`, {
      method: "DELETE",
      headers: { Authorization: makeAuthHeader(USER_A) },
    });
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.deletedOrphanDocumentCount, 1);
    assert.equal(body.preservedSharedDocumentCount, 1);
    assert.deepEqual(removedPaths, [exclusiveDoc.storage_path]);
    assert.deepEqual(db.state.documents.map((d) => d.id), [DOC_A_1]);
  });
});

test("DELETE /api/study-sessions/:id rolls back on Storage failure and succeeds on retry", async () => {
  const doc = makeDoc(DOC_A_1, USER_A, "RetryDoc");
  const db = createInMemorySessionDb([doc]);
  let failStorage = true;
  const removedPaths = [];

  await withStudySessionApp(
    db,
    async (baseUrl) => {
      const s1 = (
        await (
          await fetch(`${baseUrl}/api/study-sessions`, {
            method: "POST",
            headers: {
              Authorization: makeAuthHeader(USER_A),
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ title: "Rollback Session", documentIds: [DOC_A_1] }),
          })
        ).json()
      ).studySession;

      const failedRes = await fetch(`${baseUrl}/api/study-sessions/${s1.id}`, {
        method: "DELETE",
        headers: { Authorization: makeAuthHeader(USER_A) },
      });
      assert.equal(failedRes.status, 500);
      // Transaction rolled back: session, links, and document remain intact.
      assert.equal(db.state.sessions.length, 1);
      assert.equal(db.state.documents.length, 1);
      assert.equal(removedPaths.length, 0);

      // Retry after Storage recovers succeeds cleanly.
      failStorage = false;
      const retryRes = await fetch(`${baseUrl}/api/study-sessions/${s1.id}`, {
        method: "DELETE",
        headers: { Authorization: makeAuthHeader(USER_A) },
      });
      const retryBody = await retryRes.json();
      assert.equal(retryRes.status, 200);
      assert.equal(retryBody.deletedOrphanDocumentCount, 1);
      assert.equal(db.state.sessions.length, 0);
      assert.equal(db.state.documents.length, 0);
      assert.deepEqual(removedPaths, [doc.storage_path]);
    },
    {
      storageRemove: async (paths) => {
        if (failStorage) {
          return { error: { message: "Storage service unavailable" } };
        }
        removedPaths.push(...paths);
        return { error: null };
      },
    },
  );
});

test("POST /api/study-sessions is idempotent by clientRequestId and attaches missing documents without duplicating session", async () => {
  const db = createInMemorySessionDb([
    makeDoc(DOC_A_1, USER_A, "Doc 1"),
    makeDoc(DOC_A_2, USER_A, "Doc 2"),
  ]);
  const clientRequestId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

  await withStudySessionApp(db, async (baseUrl) => {
    const firstRes = await fetch(`${baseUrl}/api/study-sessions`, {
      method: "POST",
      headers: {
        Authorization: makeAuthHeader(USER_A),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        title: "Idempotent Session",
        clientRequestId,
        documentIds: [DOC_A_1],
      }),
    });
    const firstBody = await firstRes.json();

    assert.equal(firstRes.status, 201);
    assert.equal(firstBody.studySession.client_request_id, clientRequestId);
    assert.equal(db.state.sessions.length, 1);

    // Retry simulating lost response + completing second PDF association.
    const retryRes = await fetch(`${baseUrl}/api/study-sessions`, {
      method: "POST",
      headers: {
        Authorization: makeAuthHeader(USER_A),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        title: "Idempotent Session",
        clientRequestId,
        documentIds: [DOC_A_1, DOC_A_2],
      }),
    });
    const retryBody = await retryRes.json();

    assert.equal(retryRes.status, 200);
    assert.equal(retryBody.deduplicated, true);
    assert.equal(retryBody.studySession.id, firstBody.studySession.id);
    assert.equal(db.state.sessions.length, 1);
    assert.equal(retryBody.studySession.document_count, 2);
  });
});

test("POST /api/study-sessions recovers from concurrent 23505 unique-index race and does not swallow unrelated 23505 errors", async () => {
  const clientRequestId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const winningSession = {
    id: "55555555-5555-4555-8555-000000000099",
    user_id: USER_A,
    title: "Race Winner",
    description: null,
    client_request_id: clientRequestId,
    created_at: "2026-12-31T10:00:00Z",
    updated_at: "2026-12-31T10:00:00Z",
  };

  let txCount = 0;
  let linkedDocIds = [DOC_A_1];
  const makeRes = () => ({
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  });

  // 1. Concurrent 23505 caused by matching (user_id, client_request_id).
  const controller = createCreateStudySessionController({
    runInTransaction: async (cb) => {
      txCount += 1;
      const currentTx = txCount;
      return cb(async (sql, params) => {
        if (sql.includes("FROM documents")) {
          return params[0].map((id) => ({ id }));
        }
        if (sql.includes("client_request_id = $2")) {
          // First transaction misses before winner commits; recovery transaction finds winner.
          return currentTx === 1 ? [] : [{ id: winningSession.id }];
        }
        if (sql.includes("INSERT INTO study_sessions")) {
          const raceError = new Error("Database query failed.");
          raceError.code = "23505";
          throw raceError;
        }
        if (sql.includes("INSERT INTO study_session_documents")) {
          if (!linkedDocIds.includes(params[1])) {
            linkedDocIds.push(params[1]);
          }
          return [];
        }
        if (sql.includes("FROM study_sessions AS s")) {
          return [
            {
              ...winningSession,
              document_count: linkedDocIds.length,
              documents: linkedDocIds.map((id) => ({ id })),
            },
          ];
        }
        return [];
      });
    },
  });

  const raceRes = makeRes();
  await controller(
    {
      user: { id: USER_A },
      body: {
        title: "Race Winner",
        clientRequestId,
        documentIds: [DOC_A_1, DOC_A_2],
      },
    },
    raceRes,
    (err) => {
      throw err;
    },
  );

  assert.equal(txCount, 2);
  assert.equal(raceRes.statusCode, 200);
  assert.equal(raceRes.body.deduplicated, true);
  assert.equal(raceRes.body.studySession.id, winningSession.id);
  assert.deepEqual(linkedDocIds, [DOC_A_1, DOC_A_2]);

  // 2. Unrelated 23505 (no matching session row) must NOT be swallowed.
  const unrelatedController = createCreateStudySessionController({
    runInTransaction: async (cb) =>
      cb(async (sql) => {
        if (sql.includes("client_request_id = $2")) {
          return [];
        }
        if (sql.includes("INSERT INTO study_sessions")) {
          const err = new Error("Database query failed.");
          err.code = "23505";
          throw err;
        }
        return [];
      }),
  });

  let forwardedError = null;
  await unrelatedController(
    {
      user: { id: USER_A },
      body: {
        title: "Unrelated Unique Error",
        clientRequestId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        documentIds: [],
      },
    },
    makeRes(),
    (err) => {
      forwardedError = err;
    },
  );

  assert.equal(forwardedError?.code, "23505");
});
