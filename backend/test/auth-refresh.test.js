import test from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";

import { withTransaction } from "../src/config/database.js";
import { createRefreshController } from "../src/controllers/auth.controller.js";
import { errorHandler } from "../src/middleware/errorHandler.js";
import {
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_COOKIE_NAME,
  REFRESH_TOKEN_TTL_MS,
  hashRefreshToken,
  signAccessToken,
} from "../src/utils/tokens.js";

function createResponse() {
  return {
    statusCode: null,
    body: null,
    cookies: [],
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
  };
}

function createFakeRowLockPool({ session, tokens }) {
  let locked = false;
  const waiters = [];

  async function acquireLock() {
    while (locked) {
      await new Promise((resolve) => waiters.push(resolve));
    }
    locked = true;
  }

  function releaseLock() {
    locked = false;
    const next = waiters.shift();
    if (next) {
      next();
    }
  }

  return {
    async connect() {
      let inTx = false;
      let holdsLock = false;
      let snapshotTokens = null;
      let snapshotSession = null;

      return {
        async query(sql, params = []) {
          if (sql === "BEGIN") {
            inTx = true;
            snapshotTokens = tokens.map((row) => ({ ...row }));
            snapshotSession = { ...session };
            return { rows: [] };
          }

          if (sql === "COMMIT") {
            if (inTx) {
              tokens.splice(0, tokens.length, ...snapshotTokens);
              Object.assign(session, snapshotSession);
            }
            inTx = false;
            if (holdsLock) {
              holdsLock = false;
              releaseLock();
            }
            return { rows: [] };
          }

          if (sql === "ROLLBACK") {
            inTx = false;
            snapshotTokens = null;
            snapshotSession = null;
            if (holdsLock) {
              holdsLock = false;
              releaseLock();
            }
            return { rows: [] };
          }

          if (sql.includes("FROM refresh_tokens AS rt")) {
            if (!holdsLock) {
              await acquireLock();
              holdsLock = true;
              // Re-read committed state once row lock is acquired, matching PostgreSQL READ COMMITTED.
              snapshotTokens = tokens.map((row) => ({ ...row }));
              snapshotSession = { ...session };
            }
            const token = snapshotTokens.find((row) => row.token_hash === params[0]);
            if (!token) {
              return { rows: [] };
            }
            return {
              rows: [
                {
                  ...token,
                  user_id: snapshotSession.user_id,
                  session_expires_at: snapshotSession.expires_at,
                  session_revoked_at: snapshotSession.revoked_at,
                },
              ],
            };
          }

          if (sql.includes("INSERT INTO refresh_tokens")) {
            const newId = `token-${snapshotTokens.length + 1}`;
            snapshotTokens.push({
              id: newId,
              session_id: params[0],
              token_hash: params[1],
              expires_at: params[2],
              used_at: null,
              revoked_at: null,
              replaced_by_token_id: null,
            });
            return { rows: [{ id: newId }] };
          }

          if (sql.includes("UPDATE refresh_tokens") && sql.includes("replaced_by_token_id")) {
            const target = snapshotTokens.find(
              (row) =>
                row.id === params[0] &&
                row.used_at === null &&
                row.revoked_at === null,
            );
            if (!target) {
              return { rows: [] };
            }
            const stamp = new Date();
            target.used_at = stamp;
            target.revoked_at = stamp;
            target.replaced_by_token_id = params[1];
            return { rows: [{ id: target.id }] };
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

          if (sql.includes("UPDATE sessions") && sql.includes("revoked_at")) {
            if (snapshotSession.id === params[0] && snapshotSession.revoked_at === null) {
              snapshotSession.revoked_at = new Date();
            }
            return { rows: [] };
          }

          if (sql.includes("UPDATE sessions") && sql.includes("last_used_at")) {
            if (snapshotSession.id === params[0]) {
              snapshotSession.last_used_at = new Date();
            }
            return { rows: [] };
          }

          return { rows: [] };
        },
        release() {
          if (holdsLock) {
            holdsLock = false;
            releaseLock();
          }
        },
      };
    },
  };
}

test("successful refresh rotates token in transaction, revokes old token, updates cookie, and returns new JWT", async () => {
  const fixedNow = Date.UTC(2026, 11, 14, 12, 0, 0);
  const jwtSecret = "refresh-test-secret";
  const oldRawToken = "1".repeat(64);
  const newRawToken = "2".repeat(64);

  const session = {
    id: "session-uuid-1",
    user_id: "user-uuid-1",
    expires_at: new Date(fixedNow + 6 * 24 * 60 * 60 * 1000),
    revoked_at: null,
    last_used_at: null,
  };
  const tokens = [
    {
      id: "token-1",
      session_id: "session-uuid-1",
      token_hash: hashRefreshToken(oldRawToken),
      expires_at: new Date(fixedNow + 6 * 24 * 60 * 60 * 1000),
      used_at: null,
      revoked_at: null,
      replaced_by_token_id: null,
    },
  ];
  const fakePool = createFakeRowLockPool({ session, tokens });

  const refresh = createRefreshController({
    runInTransaction: (cb) => withTransaction(cb, fakePool),
    createAccessToken: (claims) => signAccessToken(claims, { secret: jwtSecret }),
    createRefreshToken: () => newRawToken,
    hashToken: hashRefreshToken,
    getCookieOptions: () => ({
      httpOnly: true,
      secure: false,
      sameSite: "lax",
      path: "/api/auth",
      maxAge: REFRESH_TOKEN_TTL_MS,
    }),
    now: () => fixedNow,
  });

  const req = { headers: { cookie: `${REFRESH_COOKIE_NAME}=${oldRawToken}` } };
  const res = createResponse();
  let nextError;

  await refresh(req, res, (error) => {
    nextError = error;
  });

  assert.equal(nextError, undefined);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.message, "Token refreshed.");
  assert.equal(res.body.expiresIn, ACCESS_TOKEN_TTL_SECONDS);
  assert.equal(JSON.stringify(res.body).includes(newRawToken), false);
  assert.equal(JSON.stringify(res.body).includes(oldRawToken), false);

  const decoded = jwt.verify(res.body.accessToken, jwtSecret);
  assert.equal(decoded.sub, "user-uuid-1");
  assert.equal(decoded.sid, "session-uuid-1");
  assert.equal(decoded.exp - decoded.iat, 900);

  // Old token is revoked & linked; only new token's SHA-256 hash is stored.
  assert.equal(tokens.length, 2);
  assert.notEqual(tokens[0].used_at, null);
  assert.notEqual(tokens[0].revoked_at, null);
  assert.equal(tokens[0].replaced_by_token_id, "token-2");
  assert.equal(tokens[1].token_hash, hashRefreshToken(newRawToken));
  assert.notEqual(tokens[1].token_hash, newRawToken);
  assert.equal(tokens[1].expires_at.getTime(), fixedNow + REFRESH_TOKEN_TTL_MS);
  assert.equal(session.revoked_at, null);
  assert.notEqual(session.last_used_at, null);

  assert.equal(res.cookies.length, 1);
  assert.equal(res.cookies[0].name, REFRESH_COOKIE_NAME);
  assert.equal(res.cookies[0].value, newRawToken);
  assert.equal(res.cookies[0].options.httpOnly, true);
});

test("missing refresh cookie returns HTTP 401 without starting a transaction", async () => {
  let txCalled = false;
  const refresh = createRefreshController({
    runInTransaction: async () => {
      txCalled = true;
    },
  });

  const res = createResponse();
  await refresh({ headers: {} }, res, () => {
    assert.fail("next should not be called");
  });

  assert.equal(txCalled, false);
  assert.equal(res.cookies.length, 0);
  assert.equal(res.statusCode, 401);
  assert.deepEqual(res.body, {
    success: false,
    message: "Refresh token is required.",
  });
});

test("invalid refresh token not found in PostgreSQL returns HTTP 401", async () => {
  const fakePool = createFakeRowLockPool({
    session: { id: "s1", user_id: "u1", expires_at: new Date(), revoked_at: null },
    tokens: [],
  });

  const refresh = createRefreshController({
    runInTransaction: (cb) => withTransaction(cb, fakePool),
  });

  const res = createResponse();
  await refresh(
    { headers: { cookie: `${REFRESH_COOKIE_NAME}=unknown-token` } },
    res,
    () => assert.fail("next should not be called"),
  );

  assert.equal(res.statusCode, 401);
  assert.equal(res.cookies.length, 0);
  assert.deepEqual(res.body, {
    success: false,
    message: "Invalid or expired refresh token.",
  });
});

test("expired refresh token returns HTTP 401 without rotating", async () => {
  const fixedNow = Date.UTC(2026, 11, 14, 12, 0, 0);
  const rawToken = "e".repeat(64);
  const tokens = [
    {
      id: "token-1",
      session_id: "s1",
      token_hash: hashRefreshToken(rawToken),
      expires_at: new Date(fixedNow - 1000),
      used_at: null,
      revoked_at: null,
      replaced_by_token_id: null,
    },
  ];
  const fakePool = createFakeRowLockPool({
    session: {
      id: "s1",
      user_id: "u1",
      expires_at: new Date(fixedNow + 100000),
      revoked_at: null,
    },
    tokens,
  });

  const refresh = createRefreshController({
    runInTransaction: (cb) => withTransaction(cb, fakePool),
    now: () => fixedNow,
  });

  const res = createResponse();
  await refresh(
    { headers: { cookie: `${REFRESH_COOKIE_NAME}=${rawToken}` } },
    res,
    () => assert.fail("next should not be called"),
  );

  assert.equal(res.statusCode, 401);
  assert.equal(res.cookies.length, 0);
  assert.equal(tokens.length, 1);
});

test("revoked refresh token returns HTTP 401 without rotating", async () => {
  const fixedNow = Date.UTC(2026, 11, 14, 12, 0, 0);
  const rawToken = "r".repeat(64);
  const tokens = [
    {
      id: "token-1",
      session_id: "s1",
      token_hash: hashRefreshToken(rawToken),
      expires_at: new Date(fixedNow + 100000),
      used_at: null,
      revoked_at: new Date(fixedNow - 5000),
      replaced_by_token_id: null,
    },
  ];
  const fakePool = createFakeRowLockPool({
    session: {
      id: "s1",
      user_id: "u1",
      expires_at: new Date(fixedNow + 100000),
      revoked_at: null,
    },
    tokens,
  });

  const refresh = createRefreshController({
    runInTransaction: (cb) => withTransaction(cb, fakePool),
    now: () => fixedNow,
  });

  const res = createResponse();
  await refresh(
    { headers: { cookie: `${REFRESH_COOKIE_NAME}=${rawToken}` } },
    res,
    () => assert.fail("next should not be called"),
  );

  assert.equal(res.statusCode, 401);
  assert.equal(res.cookies.length, 0);
  assert.equal(tokens.length, 1);
});

test("expired session returns HTTP 401 without rotating", async () => {
  const fixedNow = Date.UTC(2026, 11, 14, 12, 0, 0);
  const rawToken = "s".repeat(64);
  const tokens = [
    {
      id: "token-1",
      session_id: "s1",
      token_hash: hashRefreshToken(rawToken),
      expires_at: new Date(fixedNow + 100000),
      used_at: null,
      revoked_at: null,
      replaced_by_token_id: null,
    },
  ];
  const fakePool = createFakeRowLockPool({
    session: {
      id: "s1",
      user_id: "u1",
      expires_at: new Date(fixedNow - 1000),
      revoked_at: null,
    },
    tokens,
  });

  const refresh = createRefreshController({
    runInTransaction: (cb) => withTransaction(cb, fakePool),
    now: () => fixedNow,
  });

  const res = createResponse();
  await refresh(
    { headers: { cookie: `${REFRESH_COOKIE_NAME}=${rawToken}` } },
    res,
    () => assert.fail("next should not be called"),
  );

  assert.equal(res.statusCode, 401);
  assert.equal(res.cookies.length, 0);
  assert.equal(tokens.length, 1);
});

test("reuse of an already rotated token revokes session and active tokens, commits revocation, and returns HTTP 401", async () => {
  const fixedNow = Date.UTC(2026, 11, 14, 12, 0, 0);
  const reusedRawToken = "a".repeat(64);
  const currentRawToken = "b".repeat(64);
  const session = {
    id: "s1",
    user_id: "u1",
    expires_at: new Date(fixedNow + 100000),
    revoked_at: null,
  };
  const tokens = [
    {
      id: "token-1",
      session_id: "s1",
      token_hash: hashRefreshToken(reusedRawToken),
      expires_at: new Date(fixedNow + 100000),
      used_at: new Date(fixedNow - 1000),
      revoked_at: new Date(fixedNow - 1000),
      replaced_by_token_id: "token-2",
    },
    {
      id: "token-2",
      session_id: "s1",
      token_hash: hashRefreshToken(currentRawToken),
      expires_at: new Date(fixedNow + 100000),
      used_at: null,
      revoked_at: null,
      replaced_by_token_id: null,
    },
  ];
  const fakePool = createFakeRowLockPool({ session, tokens });

  const refresh = createRefreshController({
    runInTransaction: (cb) => withTransaction(cb, fakePool),
    now: () => fixedNow,
  });

  const res = createResponse();
  await refresh(
    { headers: { cookie: `${REFRESH_COOKIE_NAME}=${reusedRawToken}` } },
    res,
    () => assert.fail("next should not be called"),
  );

  assert.equal(res.statusCode, 401);
  assert.equal(res.cookies.length, 0);
  assert.notEqual(session.revoked_at, null);
  assert.notEqual(tokens[1].revoked_at, null);
  assert.equal(tokens.length, 2);
});

test("concurrent refresh requests allow only one rotation and revoke session on second attempt", async () => {
  const fixedNow = Date.UTC(2026, 11, 14, 12, 0, 0);
  const jwtSecret = "concurrent-test-secret";
  const sharedRawToken = "c".repeat(64);
  let issuedCounter = 0;

  const session = {
    id: "s1",
    user_id: "u1",
    expires_at: new Date(fixedNow + 100000),
    revoked_at: null,
    last_used_at: null,
  };
  const tokens = [
    {
      id: "token-1",
      session_id: "s1",
      token_hash: hashRefreshToken(sharedRawToken),
      expires_at: new Date(fixedNow + 100000),
      used_at: null,
      revoked_at: null,
      replaced_by_token_id: null,
    },
  ];
  const fakePool = createFakeRowLockPool({ session, tokens });

  const refresh = createRefreshController({
    runInTransaction: (cb) => withTransaction(cb, fakePool),
    createAccessToken: (claims) => signAccessToken(claims, { secret: jwtSecret }),
    createRefreshToken: () => {
      issuedCounter += 1;
      return `${issuedCounter}`.repeat(64);
    },
    hashToken: hashRefreshToken,
    getCookieOptions: () => ({
      httpOnly: true,
      secure: false,
      sameSite: "lax",
      path: "/api/auth",
      maxAge: REFRESH_TOKEN_TTL_MS,
    }),
    now: () => fixedNow,
  });

  const res1 = createResponse();
  const res2 = createResponse();

  await Promise.all([
    refresh({ headers: { cookie: `${REFRESH_COOKIE_NAME}=${sharedRawToken}` } }, res1, () =>
      assert.fail("res1 next should not be called"),
    ),
    refresh({ headers: { cookie: `${REFRESH_COOKIE_NAME}=${sharedRawToken}` } }, res2, () =>
      assert.fail("res2 next should not be called"),
    ),
  ]);

  assert.equal(res1.statusCode, 200);
  assert.equal(res1.cookies.length, 1);

  assert.equal(res2.statusCode, 401);
  assert.equal(res2.cookies.length, 0);

  // Only one successor token was inserted, and session + successor were revoked on reuse.
  assert.equal(tokens.length, 2);
  assert.notEqual(session.revoked_at, null);
  assert.notEqual(tokens[1].revoked_at, null);
});

test("database or signing error mid-rotation rolls back transaction and returns safe HTTP 500 without setting cookie", async () => {
  const fixedNow = Date.UTC(2026, 11, 14, 12, 0, 0);
  const oldRawToken = "d".repeat(64);
  const session = {
    id: "s1",
    user_id: "u1",
    expires_at: new Date(fixedNow + 100000),
    revoked_at: null,
    last_used_at: null,
  };
  const tokens = [
    {
      id: "token-1",
      session_id: "s1",
      token_hash: hashRefreshToken(oldRawToken),
      expires_at: new Date(fixedNow + 100000),
      used_at: null,
      revoked_at: null,
      replaced_by_token_id: null,
    },
  ];
  const fakePool = createFakeRowLockPool({ session, tokens });

  const refresh = createRefreshController({
    runInTransaction: (cb) => withTransaction(cb, fakePool),
    createAccessToken: () => {
      throw new Error("JWT_SECRET is not configured.");
    },
    createRefreshToken: () => "f".repeat(64),
    now: () => fixedNow,
  });

  const req = { headers: { cookie: `${REFRESH_COOKIE_NAME}=${oldRawToken}` } };
  const res = createResponse();
  let forwardedError;

  await refresh(req, res, (error) => {
    forwardedError = error;
  });

  assert.equal(res.cookies.length, 0);
  errorHandler(forwardedError, req, res, () => {
    assert.fail("errorHandler should handle unexpected error");
  });

  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.body, {
    success: false,
    message: "An unexpected error occurred.",
  });

  // Transaction rolled back: original token remains intact and no successor was committed.
  assert.equal(tokens.length, 1);
  assert.equal(tokens[0].used_at, null);
  assert.equal(tokens[0].revoked_at, null);
  assert.equal(tokens[0].replaced_by_token_id, null);
  assert.equal(session.last_used_at, null);
});
