import test from "node:test";
import assert from "node:assert/strict";

import {
  createGetMeController,
  createUpdateMeController,
} from "../src/controllers/auth.controller.js";
import { createAuthenticateMiddleware } from "../src/middleware/authenticate.js";
import { errorHandler } from "../src/middleware/errorHandler.js";
import { signAccessToken, verifyAccessToken } from "../src/utils/tokens.js";
import { updateProfileSchema } from "../src/validation/updateProfile.schema.js";

function createResponse() {
  return {
    statusCode: null,
    body: null,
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

async function runMePipeline({ req, authenticate, getMe }) {
  const res = createResponse();
  let nextError;
  let passedAuth = false;

  authenticate(req, res, (error) => {
    if (error) {
      nextError = error;
      return;
    }
    passedAuth = true;
  });

  if (!passedAuth || nextError) {
    return { res, nextError, passedAuth };
  }

  await getMe(req, res, (error) => {
    nextError = error;
  });

  return { res, nextError, passedAuth };
}

test("GET /api/auth/me returns public user fields for a valid JWT", async () => {
  const secret = "me-test-secret";
  const token = signAccessToken(
    { userId: "user-uuid-1", sessionId: "session-uuid-1" },
    { secret },
  );

  const authenticate = createAuthenticateMiddleware({
    verifyToken: (raw) => verifyAccessToken(raw, { secret }),
  });
  const getMe = createGetMeController({
    executeQuery: async (sql, params) => {
      assert.equal(sql.includes("password_hash"), false);
      assert.deepEqual(params, ["user-uuid-1"]);
      return [
        {
          id: "user-uuid-1",
          name: "John Doe",
          email: "john@example.com",
          created_at: "2026-12-14T10:00:00.000Z",
        },
      ];
    },
  });

  const { res, nextError, passedAuth } = await runMePipeline({
    req: {
      headers: { authorization: `Bearer ${token}` },
      query: { userId: "spoofed-user" },
    },
    authenticate,
    getMe,
  });

  assert.equal(passedAuth, true);
  assert.equal(nextError, undefined);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, {
    success: true,
    user: {
      id: "user-uuid-1",
      name: "John Doe",
      email: "john@example.com",
      created_at: "2026-12-14T10:00:00.000Z",
    },
  });
});

test("GET /api/auth/me rejects missing access token with HTTP 401", async () => {
  let dbQueried = false;
  const authenticate = createAuthenticateMiddleware({
    verifyToken: (raw) => verifyAccessToken(raw, { secret: "me-test-secret" }),
  });
  const getMe = createGetMeController({
    executeQuery: async () => {
      dbQueried = true;
      return [];
    },
  });

  const { res, passedAuth } = await runMePipeline({
    req: { headers: {} },
    authenticate,
    getMe,
  });

  assert.equal(passedAuth, false);
  assert.equal(dbQueried, false);
  assert.equal(res.statusCode, 401);
  assert.deepEqual(res.body, {
    success: false,
    message: "Authentication required.",
  });
});

test("GET /api/auth/me rejects invalid access token with HTTP 401", async () => {
  let dbQueried = false;
  const authenticate = createAuthenticateMiddleware({
    verifyToken: (raw) => verifyAccessToken(raw, { secret: "me-test-secret" }),
  });
  const getMe = createGetMeController({
    executeQuery: async () => {
      dbQueried = true;
      return [];
    },
  });

  const { res, passedAuth } = await runMePipeline({
    req: { headers: { authorization: "Bearer invalid.jwt.token" } },
    authenticate,
    getMe,
  });

  assert.equal(passedAuth, false);
  assert.equal(dbQueried, false);
  assert.equal(res.statusCode, 401);
  assert.deepEqual(res.body, {
    success: false,
    message: "Invalid or expired access token.",
  });
});

test("GET /api/auth/me returns HTTP 404 when authenticated user no longer exists", async () => {
  const secret = "me-test-secret";
  const token = signAccessToken(
    { userId: "deleted-user-id", sessionId: "session-uuid-1" },
    { secret },
  );

  const authenticate = createAuthenticateMiddleware({
    verifyToken: (raw) => verifyAccessToken(raw, { secret }),
  });
  const getMe = createGetMeController({
    executeQuery: async () => [],
  });

  const { res, nextError } = await runMePipeline({
    req: { headers: { authorization: `Bearer ${token}` } },
    authenticate,
    getMe,
  });

  assert.equal(nextError, undefined);
  assert.equal(res.statusCode, 404);
  assert.deepEqual(res.body, {
    success: false,
    message: "User not found.",
  });
});

test("GET /api/auth/me never exposes password_hash or secrets in response", async () => {
  const secret = "me-test-secret";
  const token = signAccessToken(
    { userId: "user-uuid-1", sessionId: "session-uuid-1" },
    { secret },
  );

  const authenticate = createAuthenticateMiddleware({
    verifyToken: (raw) => verifyAccessToken(raw, { secret }),
  });
  const getMe = createGetMeController({
    executeQuery: async () => [
      {
        id: "user-uuid-1",
        name: "John Doe",
        email: "john@example.com",
        created_at: "2026-12-14T10:00:00.000Z",
        password_hash: "$2b$12$shouldNeverLeak",
      },
    ],
  });

  const { res } = await runMePipeline({
    req: { headers: { authorization: `Bearer ${token}` } },
    authenticate,
    getMe,
  });

  assert.equal(res.statusCode, 200);
  const serialized = JSON.stringify(res.body);
  assert.equal(serialized.includes("password_hash"), false);
  assert.equal(serialized.includes("shouldNeverLeak"), false);
  assert.equal(serialized.includes(secret), false);
});

test("GET /api/auth/me forwards unexpected database errors to centralized handler", async () => {
  const secret = "me-test-secret";
  const token = signAccessToken(
    { userId: "user-uuid-1", sessionId: "session-uuid-1" },
    { secret },
  );

  const authenticate = createAuthenticateMiddleware({
    verifyToken: (raw) => verifyAccessToken(raw, { secret }),
  });
  const getMe = createGetMeController({
    executeQuery: async () => {
      throw new Error("Database query failed.");
    },
  });

  const req = { headers: { authorization: `Bearer ${token}` } };
  const { res, nextError } = await runMePipeline({ req, authenticate, getMe });

  errorHandler(nextError, req, res, () => {
    assert.fail("errorHandler should handle database failure");
  });

  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.body, {
    success: false,
    message: "An unexpected error occurred.",
  });
});

test("updateProfileSchema trims name and rejects blank or unexpected fields", () => {
  const valid = updateProfileSchema.safeParse({ name: "  Komal Kushwaha  " });
  assert.equal(valid.success, true);
  assert.equal(valid.data.name, "Komal Kushwaha");

  assert.equal(updateProfileSchema.safeParse({ name: "   " }).success, false);
  assert.equal(
    updateProfileSchema.safeParse({ name: "Komal", email: "evil@example.com" }).success,
    false,
  );
  assert.equal(
    updateProfileSchema.safeParse({ name: "x".repeat(101) }).success,
    false,
  );
});

test("PATCH /api/auth/me updates authenticated user's display name in PostgreSQL", async () => {
  const captured = [];
  const updateMe = createUpdateMeController({
    executeQuery: async (sql, params) => {
      captured.push({ sql, params });
      return [
        {
          id: "user-uuid-1",
          name: params[0],
          email: "komal@example.com",
          created_at: "2026-12-14T10:00:00.000Z",
        },
      ];
    },
  });

  const res = createResponse();
  await updateMe(
    { user: { id: "user-uuid-1" }, body: { name: "Komal K" } },
    res,
    (err) => {
      throw err;
    },
  );

  assert.equal(res.statusCode, 200);
  assert.deepEqual(captured[0].params, ["Komal K", "user-uuid-1"]);
  assert.deepEqual(res.body, {
    success: true,
    user: {
      id: "user-uuid-1",
      name: "Komal K",
      email: "komal@example.com",
      created_at: "2026-12-14T10:00:00.000Z",
    },
  });

  // Unauthenticated request returns 401.
  const unauthRes = createResponse();
  await updateMe({ user: null, body: { name: "X" } }, unauthRes, (err) => {
    throw err;
  });
  assert.equal(unauthRes.statusCode, 401);

  // Deleted/missing user returns 404.
  const missingHandler = createUpdateMeController({
    executeQuery: async () => [],
  });
  const missingRes = createResponse();
  await missingHandler(
    { user: { id: "missing" }, body: { name: "X" } },
    missingRes,
    (err) => {
      throw err;
    },
  );
  assert.equal(missingRes.statusCode, 404);
});
