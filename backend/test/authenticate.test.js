import test from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";

import { createAuthenticateMiddleware } from "../src/middleware/authenticate.js";
import { errorHandler } from "../src/middleware/errorHandler.js";
import { signAccessToken, verifyAccessToken } from "../src/utils/tokens.js";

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

test("missing Authorization header returns HTTP 401", () => {
  const authenticate = createAuthenticateMiddleware({
    verifyToken: (token) => verifyAccessToken(token, { secret: "test-secret" }),
  });

  const req = { headers: {} };
  const res = createResponse();
  let nextCalled = false;

  authenticate(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(req.user, undefined);
  assert.equal(res.statusCode, 401);
  assert.deepEqual(res.body, {
    success: false,
    message: "Authentication required.",
  });
});

test("malformed Bearer headers return HTTP 401", () => {
  const authenticate = createAuthenticateMiddleware({
    verifyToken: (token) => verifyAccessToken(token, { secret: "test-secret" }),
  });

  const malformedHeaders = [
    "",
    "Bearer",
    "Bearer   ",
    "Basic dXNlcjpwYXNz",
    "token-without-scheme",
    "Bearer part1 part2",
  ];

  for (const headerValue of malformedHeaders) {
    const req = { headers: { authorization: headerValue } };
    const res = createResponse();
    let nextCalled = false;

    authenticate(req, res, () => {
      nextCalled = true;
    });

    assert.equal(nextCalled, false);
    assert.equal(req.user, undefined);
    assert.equal(res.statusCode, 401);
    assert.deepEqual(res.body, {
      success: false,
      message: "Authentication required.",
    });
  }
});

test("invalid JWT string returns HTTP 401", () => {
  const authenticate = createAuthenticateMiddleware({
    verifyToken: (token) => verifyAccessToken(token, { secret: "test-secret" }),
  });

  const req = { headers: { authorization: "Bearer not.a.valid.jwt" } };
  const res = createResponse();
  let nextCalled = false;

  authenticate(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(req.user, undefined);
  assert.equal(res.statusCode, 401);
  assert.deepEqual(res.body, {
    success: false,
    message: "Invalid or expired access token.",
  });
});

test("expired JWT returns HTTP 401", () => {
  const secret = "test-secret";
  const expiredToken = jwt.sign(
    { sub: "user-1", sid: "session-1" },
    secret,
    { algorithm: "HS256", expiresIn: -10 },
  );

  const authenticate = createAuthenticateMiddleware({
    verifyToken: (token) => verifyAccessToken(token, { secret }),
  });

  const req = { headers: { authorization: `Bearer ${expiredToken}` } };
  const res = createResponse();
  let nextCalled = false;

  authenticate(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(req.user, undefined);
  assert.equal(res.statusCode, 401);
  assert.deepEqual(res.body, {
    success: false,
    message: "Invalid or expired access token.",
  });
});

test("JWT with incorrect signature returns HTTP 401", () => {
  const wrongSecretToken = signAccessToken(
    { userId: "user-1", sessionId: "session-1" },
    { secret: "wrong-secret" },
  );

  const authenticate = createAuthenticateMiddleware({
    verifyToken: (token) => verifyAccessToken(token, { secret: "expected-secret" }),
  });

  const req = { headers: { authorization: `Bearer ${wrongSecretToken}` } };
  const res = createResponse();
  let nextCalled = false;

  authenticate(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(req.user, undefined);
  assert.equal(res.statusCode, 401);
  assert.deepEqual(res.body, {
    success: false,
    message: "Invalid or expired access token.",
  });
});

test("JWT missing sub claim returns HTTP 401", () => {
  const secret = "test-secret";
  const tokenWithoutSub = jwt.sign({ sid: "session-1" }, secret, {
    algorithm: "HS256",
    expiresIn: 900,
  });

  const authenticate = createAuthenticateMiddleware({
    verifyToken: (token) => verifyAccessToken(token, { secret }),
  });

  const req = { headers: { authorization: `Bearer ${tokenWithoutSub}` } };
  const res = createResponse();
  let nextCalled = false;

  authenticate(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(req.user, undefined);
  assert.equal(res.statusCode, 401);
  assert.deepEqual(res.body, {
    success: false,
    message: "Invalid or expired access token.",
  });
});

test("JWT missing sid claim returns HTTP 401", () => {
  const secret = "test-secret";
  const tokenWithoutSid = jwt.sign({ sub: "user-1" }, secret, {
    algorithm: "HS256",
    expiresIn: 900,
  });

  const authenticate = createAuthenticateMiddleware({
    verifyToken: (token) => verifyAccessToken(token, { secret }),
  });

  const req = { headers: { authorization: `Bearer ${tokenWithoutSid}` } };
  const res = createResponse();
  let nextCalled = false;

  authenticate(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(req.user, undefined);
  assert.equal(res.statusCode, 401);
  assert.deepEqual(res.body, {
    success: false,
    message: "Invalid or expired access token.",
  });
});

test("valid JWT attaches req.user from verified claims and calls next", () => {
  const secret = "test-secret";
  const validToken = signAccessToken(
    { userId: "user-uuid-1", sessionId: "session-uuid-1" },
    { secret },
  );

  const authenticate = createAuthenticateMiddleware({
    verifyToken: (token) => verifyAccessToken(token, { secret }),
  });

  const req = {
    headers: { authorization: `Bearer ${validToken}` },
    body: { userId: "spoofed-body-user" },
    query: { userId: "spoofed-query-user" },
  };
  const res = createResponse();
  let nextError = "not-called";

  authenticate(req, res, (error) => {
    nextError = error;
  });

  assert.equal(nextError, undefined);
  assert.equal(res.statusCode, null);
  assert.deepEqual(req.user, {
    id: "user-uuid-1",
    sessionId: "session-uuid-1",
  });
});

test("missing JWT_SECRET forwards to centralized error handler as safe HTTP 500", () => {
  const previous = process.env.JWT_SECRET;
  delete process.env.JWT_SECRET;

  try {
    const authenticate = createAuthenticateMiddleware();
    const req = { headers: { authorization: "Bearer some.jwt.token" } };
    const res = createResponse();
    let forwardedError;

    authenticate(req, res, (error) => {
      forwardedError = error;
    });

    assert.equal(res.statusCode, null);
    errorHandler(forwardedError, req, res, () => {
      assert.fail("errorHandler should handle configuration failure");
    });

    assert.equal(res.statusCode, 500);
    assert.deepEqual(res.body, {
      success: false,
      message: "An unexpected error occurred.",
    });
  } finally {
    if (previous !== undefined) {
      process.env.JWT_SECRET = previous;
    }
  }
});
