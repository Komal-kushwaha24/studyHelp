import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import jwt from "jsonwebtoken";

import {
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_COOKIE_NAME,
  REFRESH_TOKEN_TTL_MS,
  SESSION_TTL_MS,
  extractCookieValue,
  generateRefreshToken,
  getClearRefreshCookieOptions,
  getRefreshCookieOptions,
  getRefreshTokenFromRequest,
  hashRefreshToken,
  signAccessToken,
  verifyAccessToken,
} from "../src/utils/tokens.js";

test("token and session TTL constants match approved lifetimes", () => {
  assert.equal(ACCESS_TOKEN_TTL_SECONDS, 15 * 60);
  assert.equal(REFRESH_TOKEN_TTL_MS, 7 * 24 * 60 * 60 * 1000);
  assert.equal(SESSION_TTL_MS, 7 * 24 * 60 * 60 * 1000);
});

test("signAccessToken signs a 15-minute HS256 JWT with sub and sid claims", () => {
  const secret = "test-jwt-secret-value";
  const token = signAccessToken(
    { userId: "user-123", sessionId: "session-456" },
    { secret },
  );

  const decoded = jwt.verify(token, secret, { algorithms: ["HS256"] });
  assert.equal(decoded.sub, "user-123");
  assert.equal(decoded.sid, "session-456");
  assert.equal(decoded.exp - decoded.iat, 900);
});

test("signAccessToken rejects missing JWT_SECRET", () => {
  const previous = process.env.JWT_SECRET;
  delete process.env.JWT_SECRET;

  try {
    assert.throws(
      () => signAccessToken({ userId: "user-123", sessionId: "session-456" }),
      (error) => error.message === "JWT_SECRET is not configured.",
    );
  } finally {
    if (previous !== undefined) {
      process.env.JWT_SECRET = previous;
    }
  }
});

test("verifyAccessToken verifies HS256 token and rejects invalid tokens or secrets", () => {
  const secret = "verify-test-secret";
  const token = signAccessToken(
    { userId: "user-123", sessionId: "session-456" },
    { secret },
  );

  const decoded = verifyAccessToken(token, { secret });
  assert.equal(decoded.sub, "user-123");
  assert.equal(decoded.sid, "session-456");

  assert.throws(() => verifyAccessToken("", { secret }), TypeError);
  assert.throws(() => verifyAccessToken(token, { secret: "wrong-secret" }));
});

test("generateRefreshToken produces distinct 256-bit hex tokens", () => {
  const first = generateRefreshToken();
  const second = generateRefreshToken();

  assert.match(first, /^[0-9a-f]{64}$/);
  assert.match(second, /^[0-9a-f]{64}$/);
  assert.notEqual(first, second);
});

test("hashRefreshToken produces deterministic SHA-256 hex digest", () => {
  const raw = "sample-refresh-token";
  const expected = crypto.createHash("sha256").update(raw, "utf8").digest("hex");

  assert.equal(hashRefreshToken(raw), expected);
  assert.notEqual(hashRefreshToken(raw), raw);
});

test("hashRefreshToken rejects invalid or empty values", () => {
  assert.throws(() => hashRefreshToken(null), TypeError);
  assert.throws(() => hashRefreshToken(""), RangeError);
});

test("getRefreshCookieOptions configures HttpOnly 7-day cookie options", () => {
  const devOptions = getRefreshCookieOptions(false);
  assert.deepEqual(devOptions, {
    httpOnly: true,
    secure: false,
    sameSite: "lax",
    path: "/api/auth",
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });

  const prodOptions = getRefreshCookieOptions(true);
  assert.equal(prodOptions.httpOnly, true);
  assert.equal(prodOptions.secure, true);
  assert.equal(prodOptions.sameSite, "lax");
  assert.equal(prodOptions.path, "/api/auth");
  assert.equal(prodOptions.maxAge, 7 * 24 * 60 * 60 * 1000);
});

test("getClearRefreshCookieOptions preserves path and flags while omitting maxAge", () => {
  assert.deepEqual(getClearRefreshCookieOptions(false), {
    httpOnly: true,
    secure: false,
    sameSite: "lax",
    path: "/api/auth",
  });
  assert.deepEqual(getClearRefreshCookieOptions(true), {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/api/auth",
  });
});

test("extractCookieValue and getRefreshTokenFromRequest parse refreshToken safely", () => {
  assert.equal(
    extractCookieValue(`theme=dark; ${REFRESH_COOKIE_NAME}=abc%20123; foo=bar`, REFRESH_COOKIE_NAME),
    "abc 123",
  );
  assert.equal(extractCookieValue(`${REFRESH_COOKIE_NAME}=%E0%A4%A`, REFRESH_COOKIE_NAME), null);
  assert.equal(extractCookieValue("other=value", REFRESH_COOKIE_NAME), null);
  assert.equal(getRefreshTokenFromRequest({ headers: {} }), null);
  assert.equal(
    getRefreshTokenFromRequest({
      headers: { cookie: `${REFRESH_COOKIE_NAME}=raw-hex-token` },
    }),
    "raw-hex-token",
  );
  assert.equal(
    getRefreshTokenFromRequest({
      cookies: { [REFRESH_COOKIE_NAME]: "parsed-token" },
      headers: {},
    }),
    "parsed-token",
  );
});

