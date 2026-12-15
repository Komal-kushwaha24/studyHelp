import { verifyAccessToken } from "../utils/tokens.js";

/**
 * Extract a Bearer token from an HTTP Authorization header.
 * Rejects missing headers, non-Bearer schemes, empty tokens, and extra segments.
 *
 * @param {unknown} authorizationHeader
 * @returns {string | null} Extracted JWT string or null if missing/malformed.
 */
function extractBearerToken(authorizationHeader) {
  if (typeof authorizationHeader !== "string") {
    return null;
  }

  const parts = authorizationHeader.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0].toLowerCase() !== "bearer" || !parts[1]) {
    return null;
  }

  return parts[1];
}

/**
 * Create reusable Express middleware that authenticates requests using a
 * Bearer JWT access token and attaches { id, sessionId } to req.user.
 *
 * For simplicity and low latency, this initial middleware verifies the JWT
 * signature, expiration, and required claims (sub, sid) without querying
 * PostgreSQL on every request. Because access tokens expire after 15 minutes,
 * an already-issued access token remains accepted until it expires even if
 * the user logs out earlier.
 *
 * @param {{verifyToken?: (token: string) => import("jsonwebtoken").JwtPayload}} [deps]
 * @returns {import("express").RequestHandler}
 */
export function createAuthenticateMiddleware({
  verifyToken = verifyAccessToken,
} = {}) {
  return function authenticate(req, res, next) {
    const authorizationHeader =
      req?.headers?.authorization ?? req?.headers?.Authorization;
    const token = extractBearerToken(authorizationHeader);

    if (!token) {
      return res.status(401).json({
        success: false,
        message: "Authentication required.",
      });
    }

    let decoded;
    try {
      decoded = verifyToken(token);
    } catch (error) {
      // Missing server configuration is an unexpected 500, not a client 401.
      if (error?.message === "JWT_SECRET is not configured.") {
        return next(error);
      }

      return res.status(401).json({
        success: false,
        message: "Invalid or expired access token.",
      });
    }

    // Require both user ID (sub) and session ID (sid) from the verified token;
    // never trust user identifiers supplied in request bodies or query params.
    if (
      typeof decoded?.sub !== "string" ||
      decoded.sub.trim() === "" ||
      typeof decoded?.sid !== "string" ||
      decoded.sid.trim() === ""
    ) {
      return res.status(401).json({
        success: false,
        message: "Invalid or expired access token.",
      });
    }

    req.user = {
      id: decoded.sub,
      sessionId: decoded.sid,
    };

    return next();
  };
}

export const authenticate = createAuthenticateMiddleware();
