import test from "node:test";
import assert from "node:assert/strict";

import { withTransaction } from "../src/config/database.js";
import {
  createForgotPasswordController,
  createResetPasswordController,
} from "../src/controllers/auth.controller.js";
import { errorHandler } from "../src/middleware/errorHandler.js";
import { createRateLimiter } from "../src/middleware/rateLimit.js";
import { createPasswordResetMailer } from "../src/utils/mailer.js";
import {
  PASSWORD_RESET_TOKEN_TTL_MS,
  hashOpaqueToken,
} from "../src/utils/tokens.js";
import {
  forgotPasswordSchema,
  resetPasswordSchema,
} from "../src/validation/passwordReset.schema.js";

function createResponse() {
  return {
    statusCode: null,
    body: null,
    headers: {},
    set(name, value) {
      this.headers[name] = value;
      return this;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

function createFakeResetPool({
  users,
  resetTokens,
  sessions = [],
  refreshTokens = [],
  failOnUpdate = false,
}) {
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
    if (next) next();
  }

  return {
    async connect() {
      let holdsLock = false;
      let snapUsers = null;
      let snapTokens = null;
      let snapSessions = null;
      let snapRefresh = null;

      return {
        async query(sql, params = []) {
          if (sql === "BEGIN") {
            snapUsers = users.map((u) => ({ ...u }));
            snapTokens = resetTokens.map((t) => ({ ...t }));
            snapSessions = sessions.map((s) => ({ ...s }));
            snapRefresh = refreshTokens.map((r) => ({ ...r }));
            return { rows: [] };
          }

          if (sql === "COMMIT") {
            users.splice(0, users.length, ...snapUsers);
            resetTokens.splice(0, resetTokens.length, ...snapTokens);
            sessions.splice(0, sessions.length, ...snapSessions);
            refreshTokens.splice(0, refreshTokens.length, ...snapRefresh);
            if (holdsLock) {
              holdsLock = false;
              releaseLock();
            }
            return { rows: [] };
          }

          if (sql === "ROLLBACK") {
            if (holdsLock) {
              holdsLock = false;
              releaseLock();
            }
            return { rows: [] };
          }

          if (sql.includes("FROM password_reset_tokens")) {
            if (!holdsLock) {
              await acquireLock();
              holdsLock = true;
              snapUsers = users.map((u) => ({ ...u }));
              snapTokens = resetTokens.map((t) => ({ ...t }));
              snapSessions = sessions.map((s) => ({ ...s }));
              snapRefresh = refreshTokens.map((r) => ({ ...r }));
            }
            const found = snapTokens.find((t) => t.token_hash === params[0]);
            return { rows: found ? [found] : [] };
          }

          if (sql.includes("UPDATE password_reset_tokens") && sql.includes("WHERE user_id = $1")) {
            const stamp = new Date();
            for (const row of snapTokens) {
              if (
                row.user_id === params[0] &&
                row.used_at === null &&
                row.revoked_at === null
              ) {
                row.revoked_at = stamp;
              }
            }
            return { rows: [] };
          }

          if (sql.includes("INSERT INTO password_reset_tokens")) {
            const id = `prt-${snapTokens.length + 1}`;
            snapTokens.push({
              id,
              user_id: params[0],
              token_hash: params[1],
              expires_at: params[2],
              used_at: null,
              revoked_at: null,
            });
            return { rows: [{ id }] };
          }

          if (sql.includes("UPDATE users") && sql.includes("SET password_hash = $1")) {
            const target = snapUsers.find((u) => u.id === params[1]);
            if (!target) return { rows: [] };
            target.password_hash = params[0];
            return { rows: [{ id: target.id }] };
          }

          if (sql.includes("UPDATE password_reset_tokens") && sql.includes("SET used_at = CURRENT_TIMESTAMP")) {
            if (failOnUpdate) {
              throw new Error("postgres://user:secret@host/db error");
            }
            const target = snapTokens.find(
              (t) =>
                t.id === params[0] &&
                t.used_at === null &&
                t.revoked_at === null,
            );
            if (!target) return { rows: [] };
            target.used_at = new Date();
            return { rows: [{ id: target.id }] };
          }

          if (sql.includes("UPDATE sessions") && sql.includes("WHERE user_id = $1")) {
            const stamp = new Date();
            for (const s of snapSessions) {
              if (s.user_id === params[0] && s.revoked_at === null) {
                s.revoked_at = stamp;
              }
            }
            return { rows: [] };
          }

          if (sql.includes("UPDATE refresh_tokens") && sql.includes("WHERE session_id IN")) {
            const stamp = new Date();
            const userSessionIds = new Set(
              snapSessions.filter((s) => s.user_id === params[0]).map((s) => s.id),
            );
            for (const r of snapRefresh) {
              if (userSessionIds.has(r.session_id) && r.revoked_at === null) {
                r.revoked_at = stamp;
              }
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

test("forgotPasswordSchema and resetPasswordSchema enforce strict validation and 8-72 byte password rules", () => {
  const validForgot = forgotPasswordSchema.safeParse({ email: " USER@Example.COM " });
  assert.equal(validForgot.success, true);
  assert.equal(validForgot.data.email, "user@example.com");

  assert.equal(
    forgotPasswordSchema.safeParse({ email: "user@example.com", extra: true }).success,
    false,
  );

  assert.equal(
    resetPasswordSchema.safeParse({ token: "abc", password: "ValidPass" }).success,
    true,
  );
  assert.equal(
    resetPasswordSchema.safeParse({ token: "abc", password: "1234567" }).success,
    false,
  );
  assert.equal(
    resetPasswordSchema.safeParse({ token: "abc", password: "😀".repeat(19) }).success,
    false,
  );
  assert.equal(
    resetPasswordSchema.safeParse({
      token: "abc",
      password: "ValidPass",
      confirm: "ValidPass",
    }).success,
    false,
  );
});

test("rate limiter enforces window limit with 429 and resets after window expires", () => {
  let currentTime = 1_000_000;
  const limiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 2,
    now: () => currentTime,
  });

  const makeReq = () => ({ ip: "127.0.0.1" });

  let passed = 0;
  limiter(makeReq(), createResponse(), () => {
    passed += 1;
  });
  limiter(makeReq(), createResponse(), () => {
    passed += 1;
  });
  assert.equal(passed, 2);

  const blockedRes = createResponse();
  limiter(makeReq(), blockedRes, () => {
    assert.fail("3rd request should be rate limited");
  });
  assert.equal(blockedRes.statusCode, 429);
  assert.equal(Number(blockedRes.headers["Retry-After"]) > 0, true);

  currentTime += 15 * 60 * 1000 + 1;
  limiter(makeReq(), createResponse(), () => {
    passed += 1;
  });
  assert.equal(passed, 3);
});

test("password reset mailer sends via SMTP transporter and fails safely in production if unconfigured", async () => {
  const sent = [];
  const smtpMailer = createPasswordResetMailer({
    createTransport: () => ({
      async sendMail(options) {
        sent.push(options);
      },
    }),
    env: { SMTP_FROM: "StudyHelp <auth@studyhelp.app>" },
  });

  const smtpResult = await smtpMailer({
    to: "user@example.com",
    resetUrl: "http://localhost:5173/reset-password?token=abc",
  });
  assert.equal(smtpResult.delivered, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, "user@example.com");
  assert.equal(sent[0].text.includes("token=abc"), true);

  const prodMailer = createPasswordResetMailer({
    createTransport: () => null,
    env: { NODE_ENV: "production" },
  });
  await assert.rejects(
    prodMailer({ to: "user@example.com", resetUrl: "https://app/reset?token=abc" }),
    (err) => err.message === "SMTP_HOST is not configured.",
  );
});

test("forgotPassword stores SHA-256 hash, revokes prior unused tokens, sends link, and hides token from HTTP response", async () => {
  const fixedNow = Date.UTC(2026, 11, 15, 10, 0, 0);
  const rawToken = "f".repeat(64);
  const resetTokens = [
    {
      id: "prt-old",
      user_id: "user-1",
      token_hash: "old-hash",
      expires_at: new Date(fixedNow + 60_000),
      used_at: null,
      revoked_at: null,
    },
  ];
  const fakePool = createFakeResetPool({
    users: [{ id: "user-1", email: "john@example.com", password_hash: "old" }],
    resetTokens,
  });

  const emailed = [];
  const forgotPassword = createForgotPasswordController({
    executeQuery: async () => [{ id: "user-1", email: "john@example.com" }],
    runInTransaction: (cb) => withTransaction(cb, fakePool),
    createToken: () => rawToken,
    sendResetEmail: async (payload) => {
      emailed.push(payload);
    },
    getAppBaseUrl: () => "http://localhost:5173/",
    now: () => fixedNow,
  });

  const res = createResponse();
  await forgotPassword({ body: { email: "john@example.com" } }, res, () =>
    assert.fail("next should not be called"),
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
  assert.equal(JSON.stringify(res.body).includes(rawToken), false);

  assert.equal(resetTokens.length, 2);
  assert.notEqual(resetTokens[0].revoked_at, null);
  assert.equal(resetTokens[1].token_hash, hashOpaqueToken(rawToken));
  assert.notEqual(resetTokens[1].token_hash, rawToken);
  assert.equal(
    resetTokens[1].expires_at.getTime(),
    fixedNow + PASSWORD_RESET_TOKEN_TTL_MS,
  );
  assert.equal(emailed.length, 1);
  assert.equal(
    emailed[0].resetUrl,
    `http://localhost:5173/reset-password?token=${rawToken}`,
  );
});

test("forgotPassword returns identical generic 200 for unknown email without creating tokens or sending email", async () => {
  let txCalled = false;
  let mailCalled = false;

  const forgotPassword = createForgotPasswordController({
    executeQuery: async () => [],
    runInTransaction: async () => {
      txCalled = true;
    },
    sendResetEmail: async () => {
      mailCalled = true;
    },
  });

  const res = createResponse();
  await forgotPassword({ body: { email: "nobody@example.com" } }, res, () =>
    assert.fail("next should not be called"),
  );

  assert.equal(txCalled, false);
  assert.equal(mailCalled, false);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
});

test("forgotPassword revokes created token and forwards 500 if email delivery fails", async () => {
  const fixedNow = Date.UTC(2026, 11, 15, 10, 0, 0);
  const rawToken = "e".repeat(64);
  const resetTokens = [];
  const fakePool = createFakeResetPool({
    users: [{ id: "user-1", email: "john@example.com", password_hash: "old" }],
    resetTokens,
  });

  let revokedTokenId = null;
  const forgotPassword = createForgotPasswordController({
    executeQuery: async (sql, params) => {
      if (sql.includes("FROM users")) {
        return [{ id: "user-1", email: "john@example.com" }];
      }
      if (sql.includes("UPDATE password_reset_tokens")) {
        revokedTokenId = params[0];
      }
      return [];
    },
    runInTransaction: (cb) => withTransaction(cb, fakePool),
    createToken: () => rawToken,
    sendResetEmail: async () => {
      throw new Error("SMTP connection refused");
    },
    now: () => fixedNow,
  });

  const req = { body: { email: "john@example.com" } };
  const res = createResponse();
  let forwardedError;

  await forgotPassword(req, res, (error) => {
    forwardedError = error;
  });

  assert.equal(revokedTokenId, "prt-1");
  errorHandler(forwardedError, req, res, () =>
    assert.fail("errorHandler should handle email failure"),
  );
  assert.equal(res.statusCode, 500);
  assert.equal(res.body.message, "An unexpected error occurred.");
});

test("resetPassword updates password hash, marks token used, and revokes all sessions for that user only", async () => {
  const fixedNow = Date.UTC(2026, 11, 15, 10, 0, 0);
  const rawToken = "a".repeat(64);
  const users = [
    { id: "user-1", password_hash: "$2b$12$old-hash" },
    { id: "user-2", password_hash: "$2b$12$other-user-hash" },
  ];
  const resetTokens = [
    {
      id: "prt-1",
      user_id: "user-1",
      token_hash: hashOpaqueToken(rawToken),
      expires_at: new Date(fixedNow + 10 * 60 * 1000),
      used_at: null,
      revoked_at: null,
    },
  ];
  const sessions = [
    { id: "s1", user_id: "user-1", revoked_at: null },
    { id: "s2", user_id: "user-1", revoked_at: null },
    { id: "s3", user_id: "user-2", revoked_at: null },
  ];
  const refreshTokens = [
    { id: "r1", session_id: "s1", revoked_at: null },
    { id: "r2", session_id: "s2", revoked_at: null },
    { id: "r3", session_id: "s3", revoked_at: null },
  ];
  const fakePool = createFakeResetPool({
    users,
    resetTokens,
    sessions,
    refreshTokens,
  });

  const resetPassword = createResetPasswordController({
    runInTransaction: (cb) => withTransaction(cb, fakePool),
    createPasswordHash: async (pw) => `hashed:${pw}`,
    now: () => fixedNow,
  });

  const res = createResponse();
  await resetPassword(
    { body: { token: rawToken, password: "NewPassword123" } },
    res,
    () => assert.fail("next should not be called"),
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
  assert.equal(users[0].password_hash, "hashed:NewPassword123");
  assert.notEqual(resetTokens[0].used_at, null);
  assert.notEqual(sessions[0].revoked_at, null);
  assert.notEqual(sessions[1].revoked_at, null);
  assert.notEqual(refreshTokens[0].revoked_at, null);
  assert.notEqual(refreshTokens[1].revoked_at, null);

  // Another user's sessions and password remain unaffected.
  assert.equal(users[1].password_hash, "$2b$12$other-user-hash");
  assert.equal(sessions[2].revoked_at, null);
  assert.equal(refreshTokens[2].revoked_at, null);
});

test("resetPassword rejects expired, used, revoked, and unknown tokens with HTTP 400", async () => {
  const fixedNow = Date.UTC(2026, 11, 15, 10, 0, 0);
  const expiredRaw = "1".repeat(64);
  const usedRaw = "2".repeat(64);
  const revokedRaw = "3".repeat(64);
  const users = [{ id: "user-1", password_hash: "unchanged" }];
  const resetTokens = [
    {
      id: "prt-exp",
      user_id: "user-1",
      token_hash: hashOpaqueToken(expiredRaw),
      expires_at: new Date(fixedNow - 1000),
      used_at: null,
      revoked_at: null,
    },
    {
      id: "prt-used",
      user_id: "user-1",
      token_hash: hashOpaqueToken(usedRaw),
      expires_at: new Date(fixedNow + 60_000),
      used_at: new Date(fixedNow - 1000),
      revoked_at: null,
    },
    {
      id: "prt-rev",
      user_id: "user-1",
      token_hash: hashOpaqueToken(revokedRaw),
      expires_at: new Date(fixedNow + 60_000),
      used_at: null,
      revoked_at: new Date(fixedNow - 1000),
    },
  ];
  const fakePool = createFakeResetPool({ users, resetTokens });
  const resetPassword = createResetPasswordController({
    runInTransaction: (cb) => withTransaction(cb, fakePool),
    createPasswordHash: async () => assert.fail("should not hash password"),
    now: () => fixedNow,
  });

  for (const token of [expiredRaw, usedRaw, revokedRaw, "4".repeat(64)]) {
    const res = createResponse();
    await resetPassword(
      { body: { token, password: "NewPassword123" } },
      res,
      () => assert.fail("next should not be called"),
    );
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.success, false);
  }
  assert.equal(users[0].password_hash, "unchanged");
});

test("concurrent resetPassword requests allow only one consumption of a reset token", async () => {
  const fixedNow = Date.UTC(2026, 11, 15, 10, 0, 0);
  const rawToken = "c".repeat(64);
  const users = [{ id: "user-1", password_hash: "old-hash" }];
  const resetTokens = [
    {
      id: "prt-1",
      user_id: "user-1",
      token_hash: hashOpaqueToken(rawToken),
      expires_at: new Date(fixedNow + 60_000),
      used_at: null,
      revoked_at: null,
    },
  ];
  const fakePool = createFakeResetPool({ users, resetTokens });
  const resetPassword = createResetPasswordController({
    runInTransaction: (cb) => withTransaction(cb, fakePool),
    createPasswordHash: async (pw) => `hashed:${pw}`,
    now: () => fixedNow,
  });

  const res1 = createResponse();
  const res2 = createResponse();

  await Promise.all([
    resetPassword({ body: { token: rawToken, password: "FirstPassword1" } }, res1, () =>
      assert.fail("next should not be called"),
    ),
    resetPassword({ body: { token: rawToken, password: "SecondPassword2" } }, res2, () =>
      assert.fail("next should not be called"),
    ),
  ]);

  assert.equal(res1.statusCode, 200);
  assert.equal(res2.statusCode, 400);
  assert.equal(users[0].password_hash, "hashed:FirstPassword1");
});

test("resetPassword rolls back password update and session revocation on database failure", async () => {
  const fixedNow = Date.UTC(2026, 11, 15, 10, 0, 0);
  const rawToken = "d".repeat(64);
  const users = [{ id: "user-1", password_hash: "old-hash" }];
  const resetTokens = [
    {
      id: "prt-1",
      user_id: "user-1",
      token_hash: hashOpaqueToken(rawToken),
      expires_at: new Date(fixedNow + 60_000),
      used_at: null,
      revoked_at: null,
    },
  ];
  const sessions = [{ id: "s1", user_id: "user-1", revoked_at: null }];
  const fakePool = createFakeResetPool({
    users,
    resetTokens,
    sessions,
    failOnUpdate: true,
  });

  const resetPassword = createResetPasswordController({
    runInTransaction: (cb) => withTransaction(cb, fakePool),
    createPasswordHash: async (pw) => `hashed:${pw}`,
    now: () => fixedNow,
  });

  const req = { body: { token: rawToken, password: "NewPassword123" } };
  const res = createResponse();
  let forwardedError;

  await resetPassword(req, res, (error) => {
    forwardedError = error;
  });

  errorHandler(forwardedError, req, res, () =>
    assert.fail("errorHandler should handle transaction failure"),
  );

  assert.equal(res.statusCode, 500);
  assert.equal(res.body.message, "An unexpected error occurred.");
  assert.equal(users[0].password_hash, "old-hash");
  assert.equal(resetTokens[0].used_at, null);
  assert.equal(sessions[0].revoked_at, null);
});
