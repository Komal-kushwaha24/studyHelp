import test from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";

import { createLoginController } from "../src/controllers/auth.controller.js";
import { errorHandler } from "../src/middleware/errorHandler.js";
import { validateRequest } from "../src/middleware/validate.js";
import {
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_COOKIE_NAME,
  REFRESH_TOKEN_TTL_MS,
  SESSION_TTL_MS,
  hashRefreshToken,
  signAccessToken,
} from "../src/utils/tokens.js";
import { loginSchema } from "../src/validation/login.schema.js";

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

test("loginSchema normalizes email and rejects invalid or unexpected fields", () => {
  const valid = loginSchema.safeParse({
    email: "  USER@Example.COM ",
    password: "AnyValidPassword123",
  });
  assert.equal(valid.success, true);
  assert.equal(valid.data.email, "user@example.com");

  const unexpected = loginSchema.safeParse({
    email: "user@example.com",
    password: "AnyValidPassword123",
    role: "admin",
  });
  assert.equal(unexpected.success, false);

  const over72Bytes = loginSchema.safeParse({
    email: "user@example.com",
    password: "😀".repeat(19),
  });
  assert.equal(over72Bytes.success, false);
});

test("login validation middleware returns structured 400 response", () => {
  const middleware = validateRequest(loginSchema);
  const req = {
    body: {
      email: "not-an-email",
      password: "",
    },
  };
  const res = createResponse();

  middleware(req, res, () => {
    assert.fail("next should not be called");
  });

  assert.equal(res.statusCode, 400);
  assert.equal(res.body.success, false);
  assert.equal(res.body.message, "Validation failed");
  assert.equal(Array.isArray(res.body.errors), true);
});

test("successful login creates session and hashed refresh token in transaction, sets HttpOnly cookie, and returns access token", async () => {
  const fixedNow = Date.UTC(2026, 11, 14, 0, 0, 0);
  const jwtSecret = "unit-test-jwt-secret";
  const txCalls = [];
  const rawRefreshToken = "a".repeat(64);
  let transactionCount = 0;

  const login = createLoginController({
    executeQuery: async (sql, params) => {
      assert.equal(sql.includes("lower(email)"), true);
      assert.deepEqual(params, ["john@example.com"]);
      return [
        {
          id: "user-uuid-1",
          name: "John Doe",
          email: "john@example.com",
          password_hash: "$2b$12$stored-hash",
        },
      ];
    },
    runInTransaction: async (callback) => {
      transactionCount += 1;
      return callback(async (sql, params) => {
        txCalls.push({ sql, params });
        if (sql.includes("INSERT INTO sessions")) {
          return [{ id: "session-uuid-1" }];
        }
        return [];
      });
    },
    comparePassword: async (password, hash) => {
      assert.equal(password, "StrongPassword123");
      assert.equal(hash, "$2b$12$stored-hash");
      return true;
    },
    createAccessToken: (claims) => signAccessToken(claims, { secret: jwtSecret }),
    createRefreshToken: () => rawRefreshToken,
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

  const req = {
    body: {
      email: "john@example.com",
      password: "StrongPassword123",
    },
  };
  const res = createResponse();
  let nextError;

  await login(req, res, (error) => {
    nextError = error;
  });

  assert.equal(nextError, undefined);
  assert.equal(transactionCount, 1);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.message, "Login successful.");
  assert.equal(res.body.expiresIn, ACCESS_TOKEN_TTL_SECONDS);
  assert.deepEqual(res.body.user, {
    id: "user-uuid-1",
    name: "John Doe",
    email: "john@example.com",
  });

  // Ensure sensitive credentials are never returned in JSON body.
  const serialized = JSON.stringify(res.body);
  assert.equal(serialized.includes("password_hash"), false);
  assert.equal(serialized.includes(rawRefreshToken), false);

  // Verify JWT access token claims and 15-minute lifetime.
  const decoded = jwt.verify(res.body.accessToken, jwtSecret);
  assert.equal(decoded.sub, "user-uuid-1");
  assert.equal(decoded.sid, "session-uuid-1");
  assert.equal(decoded.exp - decoded.iat, 900);

  // Verify session and hashed refresh token persistence inside transaction.
  assert.equal(txCalls.length, 2);
  assert.equal(txCalls[0].params[0], "user-uuid-1");
  assert.equal(
    txCalls[0].params[1].getTime(),
    fixedNow + SESSION_TTL_MS,
  );
  assert.equal(txCalls[1].params[0], "session-uuid-1");
  assert.equal(txCalls[1].params[1], hashRefreshToken(rawRefreshToken));
  assert.notEqual(txCalls[1].params[1], rawRefreshToken);
  assert.equal(
    txCalls[1].params[2].getTime(),
    fixedNow + REFRESH_TOKEN_TTL_MS,
  );

  // Verify HttpOnly cookie carries the raw refresh token.
  assert.equal(res.cookies.length, 1);
  assert.equal(res.cookies[0].name, REFRESH_COOKIE_NAME);
  assert.equal(res.cookies[0].value, rawRefreshToken);
  assert.equal(res.cookies[0].options.httpOnly, true);
  assert.equal(res.cookies[0].options.maxAge, REFRESH_TOKEN_TTL_MS);
});

test("unknown email runs dummy comparison and returns generic HTTP 401 without cookie or transaction", async () => {
  let comparedWithDummy = false;
  let transactionCalled = false;

  const login = createLoginController({
    executeQuery: async () => [],
    runInTransaction: async () => {
      transactionCalled = true;
    },
    comparePassword: async (password, hash) => {
      assert.equal(password, "WrongPassword123");
      assert.match(hash, /^\$2b\$12\$/);
      comparedWithDummy = true;
      return false;
    },
  });

  const res = createResponse();
  await login(
    { body: { email: "missing@example.com", password: "WrongPassword123" } },
    res,
    () => assert.fail("next should not be called"),
  );

  assert.equal(comparedWithDummy, true);
  assert.equal(transactionCalled, false);
  assert.equal(res.cookies.length, 0);
  assert.equal(res.statusCode, 401);
  assert.deepEqual(res.body, {
    success: false,
    message: "Invalid email or password.",
  });
});

test("incorrect password returns generic HTTP 401 without cookie or transaction", async () => {
  let transactionCalled = false;

  const login = createLoginController({
    executeQuery: async () => [
      {
        id: "user-uuid-1",
        name: "John Doe",
        email: "john@example.com",
        password_hash: "$2b$12$stored-hash",
      },
    ],
    runInTransaction: async () => {
      transactionCalled = true;
    },
    comparePassword: async () => false,
  });

  const res = createResponse();
  await login(
    { body: { email: "john@example.com", password: "WrongPassword123" } },
    res,
    () => assert.fail("next should not be called"),
  );

  assert.equal(transactionCalled, false);
  assert.equal(res.cookies.length, 0);
  assert.equal(res.statusCode, 401);
  assert.deepEqual(res.body, {
    success: false,
    message: "Invalid email or password.",
  });
});

test("RangeError during password verification returns HTTP 401 rather than 500", async () => {
  const login = createLoginController({
    executeQuery: async () => [
      {
        id: "user-uuid-1",
        name: "John Doe",
        email: "john@example.com",
        password_hash: "$2b$12$stored-hash",
      },
    ],
    comparePassword: async () => {
      throw new RangeError("Password exceeds bcrypt's 72-byte limit.");
    },
  });

  const res = createResponse();
  await login(
    { body: { email: "john@example.com", password: "x".repeat(80) } },
    res,
    () => assert.fail("next should not be called"),
  );

  assert.equal(res.statusCode, 401);
});

test("transaction failure forwards error to centralized handler and sets no cookie", async () => {
  const login = createLoginController({
    executeQuery: async () => [
      {
        id: "user-uuid-1",
        name: "John Doe",
        email: "john@example.com",
        password_hash: "$2b$12$stored-hash",
      },
    ],
    comparePassword: async () => true,
    createRefreshToken: () => "raw-token",
    hashToken: hashRefreshToken,
    runInTransaction: async () => {
      throw new Error("Database transaction failed.");
    },
  });

  const req = {
    body: { email: "john@example.com", password: "StrongPassword123" },
  };
  const res = createResponse();
  let forwardedError;

  await login(req, res, (error) => {
    forwardedError = error;
  });

  assert.equal(res.cookies.length, 0);
  errorHandler(forwardedError, req, res, () => {
    assert.fail("unexpected error should be handled");
  });

  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.body, {
    success: false,
    message: "An unexpected error occurred.",
  });
});

