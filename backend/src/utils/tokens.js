import crypto from "node:crypto";
import jwt from "jsonwebtoken";

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
export const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const PASSWORD_RESET_TOKEN_TTL_MS = 15 * 60 * 1000;
export const REFRESH_COOKIE_NAME = "refreshToken";

const OPAQUE_TOKEN_BYTE_LENGTH = 32;

function getJwtSecret(secret) {
  const resolved = secret ?? process.env.JWT_SECRET;
  if (typeof resolved !== "string" || resolved.trim() === "") {
    throw new Error("JWT_SECRET is not configured.");
  }

  return resolved;
}

/**
 * Sign a short-lived JWT access token bound to a user and session.
 *
 * Protected endpoints verify both the JWT signature/claims and that the
 * referenced session remains active in PostgreSQL.
 *
 * @param {{userId: string, sessionId: string}} claims
 * @param {{secret?: string}} [options]
 * @returns {string} Signed JWT access token.
 */
export function signAccessToken({ userId, sessionId }, { secret } = {}) {
  if (typeof userId !== "string" || userId.trim() === "") {
    throw new TypeError("userId must be a non-empty string.");
  }

  if (typeof sessionId !== "string" || sessionId.trim() === "") {
    throw new TypeError("sessionId must be a non-empty string.");
  }

  const signingSecret = getJwtSecret(secret);

  return jwt.sign(
    {
      sub: userId,
      sid: sessionId,
    },
    signingSecret,
    {
      algorithm: "HS256",
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
    },
  );
}

/**
 * Verify a short-lived HS256 JWT access token using the configured JWT_SECRET.
 * Rejects expired tokens, invalid signatures, and unexpected algorithms.
 *
 * @param {string} token - Raw JWT string from the Authorization header.
 * @param {{secret?: string}} [options]
 * @returns {import("jsonwebtoken").JwtPayload} Verified JWT claims payload.
 */
export function verifyAccessToken(token, { secret } = {}) {
  if (typeof token !== "string" || token.trim() === "") {
    throw new TypeError("Access token must be a non-empty string.");
  }

  const signingSecret = getJwtSecret(secret);

  // Pin HS256 to match signAccessToken and prevent algorithm-confusion attacks.
  const payload = jwt.verify(token, signingSecret, {
    algorithms: ["HS256"],
  });

  if (!payload || typeof payload !== "object") {
    throw new Error("Invalid access token payload.");
  }

  return payload;
}

/**
 * Generate a cryptographically random 256-bit opaque token (hex-encoded).
 * Reused for both refresh tokens and single-use password reset tokens.
 *
 * @returns {string} High-entropy hex token string.
 */
export function generateOpaqueToken() {
  return crypto.randomBytes(OPAQUE_TOKEN_BYTE_LENGTH).toString("hex");
}

/**
 * Hash a high-entropy opaque token with SHA-256 before database storage or lookup.
 *
 * @param {string} rawToken
 * @param {string} [label] - Human-readable token name for argument errors.
 * @returns {string} Hex-encoded SHA-256 digest.
 */
export function hashOpaqueToken(rawToken, label = "Token") {
  if (typeof rawToken !== "string") {
    throw new TypeError(`${label} must be a string.`);
  }

  if (rawToken.length === 0) {
    throw new RangeError(`${label} must not be empty.`);
  }

  return crypto.createHash("sha256").update(rawToken, "utf8").digest("hex");
}

/**
 * Generate a cryptographically random opaque refresh token.
 *
 * @returns {string} High-entropy hex refresh token string.
 */
export function generateRefreshToken() {
  return generateOpaqueToken();
}

/**
 * Hash a raw refresh token with SHA-256 before database storage or lookup.
 *
 * Refresh tokens already have 256 bits of random entropy and require fast
 * deterministic lookup by unique hash index, unlike low-entropy passwords.
 *
 * @param {string} rawToken
 * @returns {string} Hex-encoded SHA-256 digest.
 */
export function hashRefreshToken(rawToken) {
  return hashOpaqueToken(rawToken, "Refresh token");
}

/**
 * Build cookie options for delivering the refresh token as an HttpOnly cookie.
 *
 * @param {boolean} [isProduction]
 * @returns {import("express").CookieOptions}
 */
export function getRefreshCookieOptions(
  isProduction = process.env.NODE_ENV === "production",
) {
  return {
    httpOnly: true,
    secure: Boolean(isProduction),
    sameSite: "lax",
    path: "/api/auth",
    maxAge: REFRESH_TOKEN_TTL_MS,
  };
}

/**
 * Build cookie options for clearing the refreshToken cookie on logout.
 * Preserves the exact path and security flags while omitting maxAge so
 * Express res.clearCookie() expires the matching cookie cleanly.
 *
 * @param {boolean} [isProduction]
 * @returns {import("express").CookieOptions}
 */
export function getClearRefreshCookieOptions(
  isProduction = process.env.NODE_ENV === "production",
) {
  const { maxAge: _maxAge, ...clearOptions } =
    getRefreshCookieOptions(isProduction);
  return clearOptions;
}

/**
 * Extract a named cookie value from an HTTP Cookie header without extra dependencies.
 *
 * @param {string | undefined} cookieHeader
 * @param {string} cookieName
 * @returns {string | null} Decoded non-empty cookie value or null.
 */
export function extractCookieValue(cookieHeader, cookieName) {
  if (typeof cookieHeader !== "string" || cookieHeader.trim() === "") {
    return null;
  }

  const pairs = cookieHeader.split(";");
  for (const pair of pairs) {
    const separatorIndex = pair.indexOf("=");
    if (separatorIndex <= 0) {
      continue;
    }

    const name = pair.slice(0, separatorIndex).trim();
    if (name !== cookieName) {
      continue;
    }

    const rawValue = pair.slice(separatorIndex + 1).trim();
    if (rawValue === "") {
      return null;
    }

    try {
      const decoded = decodeURIComponent(rawValue);
      return decoded.trim() === "" ? null : decoded;
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * Read the refresh token from parsed cookies or the raw Cookie header.
 *
 * @param {{cookies?: Record<string, unknown>, headers?: Record<string, unknown>}} req
 * @returns {string | null}
 */
export function getRefreshTokenFromRequest(req) {
  const parsedValue = req?.cookies?.[REFRESH_COOKIE_NAME];
  if (typeof parsedValue === "string" && parsedValue.trim() !== "") {
    return parsedValue;
  }

  return extractCookieValue(req?.headers?.cookie, REFRESH_COOKIE_NAME);
}

