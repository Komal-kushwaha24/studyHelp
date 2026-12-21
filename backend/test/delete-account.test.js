import test from "node:test";
import assert from "node:assert/strict";
import express from "express";

import { createDeleteAccountController } from "../src/controllers/auth.controller.js";
import { createAuthenticateMiddleware } from "../src/middleware/authenticate.js";
import { errorHandler } from "../src/middleware/errorHandler.js";
import { validateRequest } from "../src/middleware/validate.js";
import { hashPassword, verifyPassword } from "../src/utils/password.js";
import { REFRESH_COOKIE_NAME, signAccessToken, verifyAccessToken } from "../src/utils/tokens.js";
import { deleteAccountSchema } from "../src/validation/deleteAccount.schema.js";

const JWT_SECRET = "delete-account-test-secret";
const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "99999999-9999-4999-8999-999999999999";

function makeAuthHeader(userId = USER_A) {
  const token = signAccessToken(
    { userId, sessionId: "44444444-4444-4444-8444-444444444444" },
    { secret: JWT_SECRET },
  );
  return `Bearer ${token}`;
}

/**
 * In-memory PostgreSQL + Supabase Storage fake simulating ON DELETE CASCADE
 * across users, sessions, refresh_tokens, password_reset_tokens, documents,
 * study_sessions, and study_session_documents, plus transaction rollbacks.
 */
function createInMemoryAccountStore(passwordHashA, passwordHashB) {
  const state = {
    users: [
      { id: USER_A, email: "alice@example.com", password_hash: passwordHashA },
      { id: USER_B, email: "bob@example.com", password_hash: passwordHashB },
    ],
    sessions: [
      { id: "s-a1", user_id: USER_A },
      { id: "s-b1", user_id: USER_B },
    ],
    refresh_tokens: [
      { id: "rt-a1", session_id: "s-a1" },
      { id: "rt-b1", session_id: "s-b1" },
    ],
    password_reset_tokens: [
      { id: "prt-a1", user_id: USER_A },
      { id: "prt-b1", user_id: USER_B },
    ],
    documents: [
      {
        id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
        user_id: USER_A,
        storage_path: `${USER_A}/doc1/notes.pdf`,
      },
      {
        id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2",
        user_id: USER_A,
        storage_path: `${USER_A}/doc2/slides.pdf`,
      },
      {
        id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3",
        user_id: USER_A,
        storage_path: `${USER_A}/doc3/lab.pdf`,
      },
      {
        id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1",
        user_id: USER_B,
        storage_path: `${USER_B}/doc1/bob.pdf`,
      },
    ],
    study_sessions: [
      { id: "ss-a1", user_id: USER_A, title: "Alice Session" },
      { id: "ss-b1", user_id: USER_B, title: "Bob Session" },
    ],
    study_session_documents: [
      {
        study_session_id: "ss-a1",
        document_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
      },
      {
        study_session_id: "ss-b1",
        document_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1",
      },
    ],
    storageObjects: new Set([
      `${USER_A}/doc1/notes.pdf`,
      `${USER_A}/doc2/slides.pdf`,
      `${USER_A}/doc3/lab.pdf`,
      `${USER_B}/doc1/bob.pdf`,
    ]),
  };

  function cloneState(source) {
    return {
      users: source.users.map((r) => ({ ...r })),
      sessions: source.sessions.map((r) => ({ ...r })),
      refresh_tokens: source.refresh_tokens.map((r) => ({ ...r })),
      password_reset_tokens: source.password_reset_tokens.map((r) => ({ ...r })),
      documents: source.documents.map((r) => ({ ...r })),
      study_sessions: source.study_sessions.map((r) => ({ ...r })),
      study_session_documents: source.study_session_documents.map((r) => ({ ...r })),
      storageObjects: new Set(source.storageObjects),
    };
  }

  function makeExecutor(working, { failOnUserDelete = false } = {}) {
    return async function execute(sql, params = []) {
      if (sql.includes("SELECT id, password_hash") && sql.includes("FROM users")) {
        return working.users.filter((u) => u.id === params[0]).map((u) => ({ ...u }));
      }

      if (sql.includes("SELECT id") && sql.includes("FROM users") && sql.includes("FOR UPDATE")) {
        return working.users.filter((u) => u.id === params[0]).map((u) => ({ id: u.id }));
      }

      if (sql.includes("SELECT id, storage_path") && sql.includes("FROM documents")) {
        return working.documents.filter((d) => d.user_id === params[0]).map((d) => ({ ...d }));
      }

      if (sql.includes("DELETE FROM documents") && sql.includes("ANY($2::uuid[])")) {
        const [userId, ids] = params;
        const idSet = new Set(ids);
        working.documents = working.documents.filter((d) => {
          const remove = d.user_id === userId && idSet.has(d.id);
          if (remove) {
            working.study_session_documents = working.study_session_documents.filter(
              (l) => l.document_id !== d.id,
            );
          }
          return !remove;
        });
        return [];
      }

      if (sql.includes("DELETE FROM users")) {
        if (failOnUserDelete) {
          throw new Error("Simulated database failure on user delete.");
        }
        const [userId] = params;
        const target = working.users.find((u) => u.id === userId);
        if (!target) return [];

        // Simulate PostgreSQL ON DELETE CASCADE across user-owned tables.
        working.users = working.users.filter((u) => u.id !== userId);
        const userSessionIds = new Set(
          working.sessions.filter((s) => s.user_id === userId).map((s) => s.id),
        );
        working.sessions = working.sessions.filter((s) => s.user_id !== userId);
        working.refresh_tokens = working.refresh_tokens.filter(
          (rt) => !userSessionIds.has(rt.session_id),
        );
        working.password_reset_tokens = working.password_reset_tokens.filter(
          (prt) => prt.user_id !== userId,
        );
        const userDocIds = new Set(
          working.documents.filter((d) => d.user_id === userId).map((d) => d.id),
        );
        working.documents = working.documents.filter((d) => d.user_id !== userId);
        const userStudySessionIds = new Set(
          working.study_sessions.filter((ss) => ss.user_id === userId).map((ss) => ss.id),
        );
        working.study_sessions = working.study_sessions.filter((ss) => ss.user_id !== userId);
        working.study_session_documents = working.study_session_documents.filter(
          (link) =>
            !userDocIds.has(link.document_id) &&
            !userStudySessionIds.has(link.study_session_id),
        );

        return [{ id: target.id }];
      }

      throw new Error(`Unexpected SQL in test fake: ${sql}`);
    };
  }

  return {
    get state() {
      return state;
    },
    executeQuery(sql, params) {
      return makeExecutor(state)(sql, params);
    },
    createTransactionRunner({ failOnUserDelete = false } = {}) {
      return async function runInTransaction(work) {
        const snapshot = cloneState(state);
        try {
          const result = await work(makeExecutor(snapshot, { failOnUserDelete }));
          state.users = snapshot.users;
          state.sessions = snapshot.sessions;
          state.refresh_tokens = snapshot.refresh_tokens;
          state.password_reset_tokens = snapshot.password_reset_tokens;
          state.documents = snapshot.documents;
          state.study_sessions = snapshot.study_sessions;
          state.study_session_documents = snapshot.study_session_documents;
          return result;
        } catch (error) {
          throw error;
        }
      };
    },
    createStorageClient({ failOnPathsContaining = null } = {}) {
      const removedBatches = [];
      return {
        removedBatches,
        storage: {
          from() {
            return {
              async remove(paths) {
                removedBatches.push([...paths]);
                if (
                  failOnPathsContaining &&
                  paths.some((p) => p.includes(failOnPathsContaining))
                ) {
                  return { error: { message: "Storage service unavailable", statusCode: 503 } };
                }
                for (const p of paths) {
                  state.storageObjects.delete(p);
                }
                return { data: paths.map((name) => ({ name })), error: null };
              },
            };
          },
        },
      };
    },
  };
}

async function startTestApp({
  store,
  storageClient,
  failOnUserDelete = false,
  storageRemoveBatchSize = 2,
}) {
  const app = express();
  app.use(express.json());

  const authenticate = createAuthenticateMiddleware({
    verifyToken: (token) => verifyAccessToken(token, { secret: JWT_SECRET }),
  });

  const deleteAccount = createDeleteAccountController({
    executeQuery: store.executeQuery,
    runInTransaction: store.createTransactionRunner({ failOnUserDelete }),
    comparePassword: verifyPassword,
    getStorageClient: () => storageClient,
    storageRemoveBatchSize,
  });

  app.delete(
    "/api/auth/account",
    authenticate,
    validateRequest(deleteAccountSchema),
    deleteAccount,
  );
  app.use(errorHandler);

  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test("DELETE /api/auth/account deletes user, batches Storage PDFs, cascades DB records, clears cookie, and isolates User B", async () => {
  const hashA = await hashPassword("AlicePass123!");
  const hashB = await hashPassword("BobPass123!");
  const store = createInMemoryAccountStore(hashA, hashB);
  const storageClient = store.createStorageClient();
  const { baseUrl, close } = await startTestApp({
    store,
    storageClient,
    storageRemoveBatchSize: 2,
  });

  try {
    const res = await fetch(`${baseUrl}/api/auth/account`, {
      method: "DELETE",
      headers: {
        Authorization: makeAuthHeader(USER_A),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ password: "AlicePass123!" }),
    });
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.success, true);

    // Cookie cleared
    const setCookie = res.headers.get("set-cookie") || "";
    assert.ok(setCookie.includes(`${REFRESH_COOKIE_NAME}=;`));

    // Storage removed in batches of 2 and never touched User B's object
    assert.equal(storageClient.removedBatches.length, 2);
    assert.deepEqual(storageClient.removedBatches[0], [
      `${USER_A}/doc1/notes.pdf`,
      `${USER_A}/doc2/slides.pdf`,
    ]);
    assert.deepEqual(storageClient.removedBatches[1], [`${USER_A}/doc3/lab.pdf`]);
    assert.equal(store.state.storageObjects.has(`${USER_B}/doc1/bob.pdf`), true);
    assert.equal(store.state.storageObjects.size, 1);

    // User A and all cascaded records deleted; User B untouched
    assert.deepEqual(store.state.users.map((u) => u.id), [USER_B]);
    assert.deepEqual(store.state.sessions.map((s) => s.id), ["s-b1"]);
    assert.deepEqual(store.state.refresh_tokens.map((r) => r.id), ["rt-b1"]);
    assert.deepEqual(store.state.password_reset_tokens.map((p) => p.id), ["prt-b1"]);
    assert.deepEqual(store.state.documents.map((d) => d.user_id), [USER_B]);
    assert.deepEqual(store.state.study_sessions.map((ss) => ss.id), ["ss-b1"]);
    assert.deepEqual(store.state.study_session_documents, [
      { study_session_id: "ss-b1", document_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1" },
    ]);

    // Repeated deletion request with still-unexpired JWT returns 404 safely
    const repeatRes = await fetch(`${baseUrl}/api/auth/account`, {
      method: "DELETE",
      headers: {
        Authorization: makeAuthHeader(USER_A),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ password: "AlicePass123!" }),
    });
    assert.equal(repeatRes.status, 404);
    assert.equal(store.state.users.length, 1);
  } finally {
    await close();
  }
});

test("DELETE /api/auth/account rejects missing auth, missing/invalid password, and strict extra fields like userId", async () => {
  const hashA = await hashPassword("AlicePass123!");
  const hashB = await hashPassword("BobPass123!");
  const store = createInMemoryAccountStore(hashA, hashB);
  const storageClient = store.createStorageClient();
  const { baseUrl, close } = await startTestApp({ store, storageClient });

  try {
    // Missing authentication
    const unauthRes = await fetch(`${baseUrl}/api/auth/account`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "AlicePass123!" }),
    });
    assert.equal(unauthRes.status, 401);

    // Missing password
    const missingPassRes = await fetch(`${baseUrl}/api/auth/account`, {
      method: "DELETE",
      headers: {
        Authorization: makeAuthHeader(USER_A),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    });
    assert.equal(missingPassRes.status, 400);

    // Reject client-supplied userId in strict schema
    const extraFieldRes = await fetch(`${baseUrl}/api/auth/account`, {
      method: "DELETE",
      headers: {
        Authorization: makeAuthHeader(USER_A),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ password: "AlicePass123!", userId: USER_B }),
    });
    assert.equal(extraFieldRes.status, 400);

    // Incorrect password returns 403 and touches neither Storage nor DB
    const wrongPassRes = await fetch(`${baseUrl}/api/auth/account`, {
      method: "DELETE",
      headers: {
        Authorization: makeAuthHeader(USER_A),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ password: "WrongPassword!" }),
    });
    assert.equal(wrongPassRes.status, 403);
    assert.equal(storageClient.removedBatches.length, 0);
    assert.equal(store.state.users.length, 2);
    assert.equal(store.state.documents.length, 4);
  } finally {
    await close();
  }
});

test("DELETE /api/auth/account aborts DB deletion on partial Storage failure and succeeds cleanly on retry", async () => {
  const hashA = await hashPassword("AlicePass123!");
  const hashB = await hashPassword("BobPass123!");
  const store = createInMemoryAccountStore(hashA, hashB);

  // Batch 1 removes doc1+doc2; Batch 2 fails on doc3
  let storageClient = store.createStorageClient({ failOnPathsContaining: "doc3" });
  const app1 = await startTestApp({
    store,
    storageClient,
    storageRemoveBatchSize: 2,
  });

  try {
    const failedRes = await fetch(`${app1.baseUrl}/api/auth/account`, {
      method: "DELETE",
      headers: {
        Authorization: makeAuthHeader(USER_A),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ password: "AlicePass123!" }),
    });
    assert.equal(failedRes.status, 500);

    // User A is STILL intact so retry is possible; batch 1 docs were pruned while doc3 remains
    assert.equal(store.state.users.length, 2);
    assert.equal(store.state.documents.filter((d) => d.user_id === USER_A).length, 1);
    assert.equal(store.state.storageObjects.has(`${USER_A}/doc3/lab.pdf`), true);
    assert.equal(store.state.storageObjects.has(`${USER_B}/doc1/bob.pdf`), true);
  } finally {
    await app1.close();
  }

  // Retry once Storage recovers
  storageClient = store.createStorageClient();
  const app2 = await startTestApp({
    store,
    storageClient,
    storageRemoveBatchSize: 2,
  });

  try {
    const retryRes = await fetch(`${app2.baseUrl}/api/auth/account`, {
      method: "DELETE",
      headers: {
        Authorization: makeAuthHeader(USER_A),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ password: "AlicePass123!" }),
    });
    assert.equal(retryRes.status, 200);
    // Only remaining doc3 is retried in Storage; no duplicate removal for doc1/doc2
    assert.deepEqual(storageClient.removedBatches, [[`${USER_A}/doc3/lab.pdf`]]);
    assert.deepEqual(store.state.users.map((u) => u.id), [USER_B]);
  } finally {
    await app2.close();
  }
});

test("DELETE /api/auth/account rolls back user deletion on database error without clearing cookie or affecting User B", async () => {
  const hashA = await hashPassword("AlicePass123!");
  const hashB = await hashPassword("BobPass123!");
  const store = createInMemoryAccountStore(hashA, hashB);
  const storageClient = store.createStorageClient();
  const { baseUrl, close } = await startTestApp({
    store,
    storageClient,
    failOnUserDelete: true,
  });

  try {
    const res = await fetch(`${baseUrl}/api/auth/account`, {
      method: "DELETE",
      headers: {
        Authorization: makeAuthHeader(USER_A),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ password: "AlicePass123!" }),
    });
    assert.equal(res.status, 500);
    assert.equal(res.headers.get("set-cookie"), null);
    assert.equal(store.state.users.length, 2);
    assert.equal(store.state.sessions.length, 2);
    assert.equal(store.state.study_sessions.length, 2);
    assert.equal(store.state.storageObjects.has(`${USER_B}/doc1/bob.pdf`), true);
  } finally {
    await close();
  }
});
