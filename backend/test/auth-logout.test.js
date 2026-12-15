import test from "node:test";
import assert from "node:assert/strict";

import { withTransaction } from "../src/config/database.js";
import {
  createLogoutController,
  createRefreshController,
} from "../src/controllers/auth.controller.js";
import { errorHandler } from "../src/middleware/errorHandler.js";
import {
  REFRESH_COOKIE_NAME,
  getClearRefreshCookieOptions,
  hashRefreshToken,
} from "../src/utils/tokens.js";

function createResponse() {
  return {
    statusCode: null,
    body: null,
    cookies: [],
    clearedCookies: [],
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
    cookie(name, value, options) {
      this.cookies.push({ name, value, options });
      return this;
    },
    clearCookie(name, options) {
      this.clearedCookies.push({ name, options });
      return this;
    },
  };
}

/**
 * In-memory PostgreSQL pool double supporting BEGIN/COMMIT/ROLLBACK and
 * multiple sessions/tokens to verify session-scoped revocation and isolation.
 */
function createFakeAuthPool({ sessions, tokens, failOnUpdate = false }) {
  return {
    async connect() {
      let snapshotSessions = null;
      let snapshotTokens = null;

      return {
        async query(sql, params = []) {
          if (sql === "BEGIN") {
            snapshotSessions = sessions.map((row) => ({ ...row }));
            snapshotTokens = tokens.map((row) => ({ ...row }));
            return { rows: [] };
          }

          if (sql === "COMMIT") {
            sessions.splice(0, sessions.length, ...snapshotSessions);
            tokens.splice(0, tokens.length, ...snapshotTokens);
            return { rows: [] };
          }

          if (sql === "ROLLBACK") {
            snapshotSessions = null;
            snapshotTokens = null;
            return { rows: [] };
          }

          if (sql.includes("FROM refresh_tokens AS rt")) {
            const token = snapshotTokens.find((row) => row.token_hash === params[0]);
            if (!token) {
              return { rows: [] };
            }
            const session = snapshotSessions.find(
              (row) => row.id === token.session_id,
            );
            return {
              rows: [
                {
                  ...token,
                  user_id: session.user_id,
                  session_expires_at: session.expires_at,
                  session_revoked_at: session.revoked_at,
                },
              ],
            };
          }

          if (sql.includes("UPDATE sessions") && sql.includes("revoked_at")) {
            if (failOnUpdate) {
              throw new Error("postgres://user:secret@host/db update failed");
            }
            const session = snapshotSessions.find((row) => row.id === params[0]);
            if (session && session.revoked_at === null) {
              session.revoked_at = new Date();
            }
            return { rows: [] };
          }

          if (sql.includes("UPDATE refresh_tokens") && sql.includes("session_id = $1")) {
            const stamp = new Date();
            for (const row of snapshotTokens) {
              if (row.session_id === params[0] && row.revoked_at === null) {
                row.revoked_at = stamp;
              }
            }
            return { rows: [] };
          }

          return { rows: [] };
        },
        release() {},
      };
    },
  };
}

test("successful logout revokes target session and all its refresh tokens without affecting other user sessions", async () => {
  const future = new Date(Date.now() + 60 * 60 * 1000);
  const session1TokenA = "1".repeat(64);
  const session1TokenB = "2".repeat(64);
  const session2Token = "3".repeat(64);

  const sessions = [
    { id: "session-1", user_id: "user-1", expires_at: future, revoked_at: null },
    { id: "session-2", user_id: "user-1", expires_at: future, revoked_at: null },
  ];
  const tokens = [
    {
      id: "t1",
      session_id: "session-1",
      token_hash: hashRefreshToken(session1TokenA),
      expires_at: future,
      used_at: null,
      revoked_at: null,
      replaced_by_token_id: null,
    },
    {
      id: "t2",
      session_id: "session-1",
      token_hash: hashRefreshToken(session1TokenB),
      expires_at: future,
      used_at: null,
      revoked_at: null,
      replaced_by_token_id: null,
    },
    {
      id: "t3",
      session_id: "session-2",
      token_hash: hashRefreshToken(session2Token),
      expires_at: future,
      used_at: null,
      revoked_at: null,
      replaced_by_token_id: null,
    },
  ];
  const fakePool = createFakeAuthPool({ sessions, tokens });

  const logout = createLogoutController({
    runInTransaction: (cb) => withTransaction(cb, fakePool),
    getClearCookieOptions: () => getClearRefreshCookieOptions(false),
  });
  const refresh = createRefreshController({
    runInTransaction: (cb) => withTransaction(cb, fakePool),
  });

  const res = createResponse();
  await logout(
    { headers: { cookie: `${REFRESH_COOKIE_NAME}=${session1TokenA}` } },
    res,
    () => assert.fail("next should not be called"),
  );

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, {
    success: true,
    message: "Logout successful.",
  });
  assert.equal(JSON.stringify(res.body).includes(session1TokenA), false);

  // Target session and every token in that session are revoked.
  assert.notEqual(sessions[0].revoked_at, null);
  assert.notEqual(tokens[0].revoked_at, null);
  assert.notEqual(tokens[1].revoked_at, null);

  // Another active session for the same user stays untouched.
  assert.equal(sessions[1].revoked_at, null);
  assert.equal(tokens[2].revoked_at, null);

  // Refresh cookie is cleared with matching path and security attributes.
  assert.equal(res.clearedCookies.length, 1);
  assert.deepEqual(res.clearedCookies[0], {
    name: REFRESH_COOKIE_NAME,
    options: {
      httpOnly: true,
      secure: false,
      sameSite: "lax",
      path: "/api/auth",
    },
  });

  // Logged-out session cannot be refreshed afterwards.
  const refreshRes = createResponse();
  await refresh(
    { headers: { cookie: `${REFRESH_COOKIE_NAME}=${session1TokenB}` } },
    refreshRes,
    () => assert.fail("next should not be called"),
  );
  assert.equal(refreshRes.statusCode, 401);
});

test("logout with missing refresh cookie clears cookie and succeeds without starting a transaction", async () => {
  let txCalled = false;
  const logout = createLogoutController({
    runInTransaction: async () => {
      txCalled = true;
    },
    getClearCookieOptions: () => getClearRefreshCookieOptions(false),
  });

  const res = createResponse();
  await logout({ headers: {} }, res, () =>
    assert.fail("next should not be called"),
  );

  assert.equal(txCalled, false);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, {
    success: true,
    message: "Logout successful.",
  });
  assert.equal(res.clearedCookies.length, 1);
  assert.equal(res.clearedCookies[0].name, REFRESH_COOKIE_NAME);
});

test("logout with invalid refresh token clears cookie and returns safe HTTP 200", async () => {
  const fakePool = createFakeAuthPool({ sessions: [], tokens: [] });
  const logout = createLogoutController({
    runInTransaction: (cb) => withTransaction(cb, fakePool),
    getClearCookieOptions: () => getClearRefreshCookieOptions(false),
  });

  const res = createResponse();
  await logout(
    { headers: { cookie: `${REFRESH_COOKIE_NAME}=invalid-or-unknown-token` } },
    res,
    () => assert.fail("next should not be called"),
  );

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, {
    success: true,
    message: "Logout successful.",
  });
  assert.equal(res.clearedCookies.length, 1);
});

test("logout is idempotent for already-revoked tokens and repeated logout requests", async () => {
  const initialRevokedAt = new Date(Date.now() - 60_000);
  const future = new Date(Date.now() + 60 * 60 * 1000);
  const rawToken = "a".repeat(64);
  const sessions = [
    {
      id: "session-1",
      user_id: "user-1",
      expires_at: future,
      revoked_at: initialRevokedAt,
    },
  ];
  const tokens = [
    {
      id: "t1",
      session_id: "session-1",
      token_hash: hashRefreshToken(rawToken),
      expires_at: future,
      used_at: null,
      revoked_at: initialRevokedAt,
      replaced_by_token_id: null,
    },
  ];
  const fakePool = createFakeAuthPool({ sessions, tokens });
  const logout = createLogoutController({
    runInTransaction: (cb) => withTransaction(cb, fakePool),
    getClearCookieOptions: () => getClearRefreshCookieOptions(false),
  });

  const res1 = createResponse();
  await logout(
    { headers: { cookie: `${REFRESH_COOKIE_NAME}=${rawToken}` } },
    res1,
    () => assert.fail("next should not be called"),
  );

  const res2 = createResponse();
  await logout(
    { headers: { cookie: `${REFRESH_COOKIE_NAME}=${rawToken}` } },
    res2,
    () => assert.fail("next should not be called"),
  );

  assert.equal(res1.statusCode, 200);
  assert.equal(res2.statusCode, 200);
  assert.equal(sessions[0].revoked_at.getTime(), initialRevokedAt.getTime());
  assert.equal(tokens[0].revoked_at.getTime(), initialRevokedAt.getTime());
  assert.equal(res1.clearedCookies.length, 1);
  assert.equal(res2.clearedCookies.length, 1);
});

test("logout rolls back transaction on database error and forwards safe 500 without clearing cookie", async () => {
  const future = new Date(Date.now() + 60 * 60 * 1000);
  const rawToken = "b".repeat(64);
  const sessions = [
    { id: "session-1", user_id: "user-1", expires_at: future, revoked_at: null },
  ];
  const tokens = [
    {
      id: "t1",
      session_id: "session-1",
      token_hash: hashRefreshToken(rawToken),
      expires_at: future,
      used_at: null,
      revoked_at: null,
      replaced_by_token_id: null,
    },
  ];
  const fakePool = createFakeAuthPool({
    sessions,
    tokens,
    failOnUpdate: true,
  });

  const logout = createLogoutController({
    runInTransaction: (cb) => withTransaction(cb, fakePool),
  });

  const req = { headers: { cookie: `${REFRESH_COOKIE_NAME}=${rawToken}` } };
  const res = createResponse();
  let forwardedError;

  await logout(req, res, (error) => {
    forwardedError = error;
  });

  assert.equal(res.clearedCookies.length, 0);
  errorHandler(forwardedError, req, res, () => {
    assert.fail("errorHandler should handle unexpected error");
  });

  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.body, {
    success: false,
    message: "An unexpected error occurred.",
  });
  assert.equal(sessions[0].revoked_at, null);
  assert.equal(tokens[0].revoked_at, null);
});
