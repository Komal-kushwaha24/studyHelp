
import { query, withTransaction } from "../config/database.js";
import { hashPassword, verifyPassword } from "../utils/password.js";
import {
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_COOKIE_NAME,
  REFRESH_TOKEN_TTL_MS,
  SESSION_TTL_MS,
  generateRefreshToken,
  getClearRefreshCookieOptions,
  getRefreshCookieOptions,
  getRefreshTokenFromRequest,
  hashRefreshToken,
  signAccessToken,
} from "../utils/tokens.js";

// Valid bcrypt cost-12 hash of a non-secret dummy string used when an email is
// not found so password comparison timing stays consistent across responses.
const DUMMY_BCRYPT_HASH =
  "$2b$12$yxP1dd93y8aJl7B3U1d5neNTjNYQvUZCJezdd5iX19XsxaDJu.dqu";

/**
 * Create the Express handler for POST /api/auth/register.
 * Dependencies are injectable so unit tests can run without a live database.
 */
export function createRegisterController({
  executeQuery = query,
  createPasswordHash = hashPassword,
} = {}) {
  return async function register(req, res, next) {
    try {
      const { name, email, password } = req.body;

      // A pre-check gives a fast duplicate response, while the users.email
      // unique constraint remains the final protection against concurrent inserts.
      const existingUsers = await executeQuery(
        "SELECT id FROM users WHERE email = $1",
        [email],
      );

      if (existingUsers.length > 0) {
        const duplicateError = new Error("Email is already registered.");
        duplicateError.code = "23505";
        throw duplicateError;
      }

      const passwordHash = await createPasswordHash(password);

      // Return only public user fields; never return password_hash.
      const users = await executeQuery(
        `INSERT INTO users (name, email, password_hash)
         VALUES ($1, $2, $3)
         RETURNING id, name, email, created_at`,
        [name, email, passwordHash],
      );

      return res.status(201).json({
        success: true,
        message: "Registration successful.",
        user: users[0],
      });
    } catch (error) {
      return next(error);
    }
  };
}

export const register = createRegisterController();

/**
 * Compare a candidate password against a bcrypt hash while treating bcrypt's
 * 72-byte RangeError as a safe mismatch instead of an unhandled 500 error.
 */
async function safeComparePassword(comparePassword, password, passwordHash) {
  try {
    return await comparePassword(password, passwordHash);
  } catch (error) {
    if (error instanceof RangeError) {
      return false;
    }
    throw error;
  }
}

/**
 * Create the Express handler for POST /api/auth/login.
 * Verifies credentials, creates a session and hashed refresh token atomically
 * in PostgreSQL, issues a short-lived JWT access token, and sets the raw
 * refresh token in an HttpOnly cookie.
 */
export function createLoginController({
  executeQuery = query,
  runInTransaction = withTransaction,
  comparePassword = verifyPassword,
  createAccessToken = signAccessToken,
  createRefreshToken = generateRefreshToken,
  hashToken = hashRefreshToken,
  getCookieOptions = getRefreshCookieOptions,
  now = () => Date.now(),
} = {}) {
  return async function login(req, res, next) {
    try {
      const { email, password } = req.body;

      // Query by lower(email) so PostgreSQL can use users_email_unique_idx.
      const users = await executeQuery(
        `SELECT id, name, email, password_hash
         FROM users
         WHERE lower(email) = $1`,
        [email],
      );

      const user = users[0];
      if (!user) {
        // Run a dummy bcrypt check so missing accounts do not respond noticeably faster.
        await safeComparePassword(comparePassword, password, DUMMY_BCRYPT_HASH);
        return res.status(401).json({
          success: false,
          message: "Invalid email or password.",
        });
      }

      const isPasswordValid = await safeComparePassword(
        comparePassword,
        password,
        user.password_hash,
      );

      if (!isPasswordValid) {
        return res.status(401).json({
          success: false,
          message: "Invalid email or password.",
        });
      }

      const currentTime = now();
      const sessionExpiresAt = new Date(currentTime + SESSION_TTL_MS);
      const refreshExpiresAt = new Date(currentTime + REFRESH_TOKEN_TTL_MS);
      const rawRefreshToken = createRefreshToken();
      // Only the SHA-256 digest is persisted; the raw token stays in the cookie.
      const refreshTokenHash = hashToken(rawRefreshToken);

      const { accessToken } = await runInTransaction(async (txQuery) => {
        const sessions = await txQuery(
          `INSERT INTO sessions (user_id, expires_at)
           VALUES ($1, $2)
           RETURNING id`,
          [user.id, sessionExpiresAt],
        );

        const session = sessions[0];
        if (!session?.id) {
          throw new Error("Failed to create session.");
        }

        await txQuery(
          `INSERT INTO refresh_tokens (session_id, token_hash, expires_at)
           VALUES ($1, $2, $3)`,
          [session.id, refreshTokenHash, refreshExpiresAt],
        );

        // Sign inside the transaction so a missing/invalid JWT_SECRET rolls back the session.
        const signedAccessToken = createAccessToken({
          userId: user.id,
          sessionId: session.id,
        });

        return { accessToken: signedAccessToken };
      });

      // Deliver the raw refresh token only via HttpOnly cookie, never in JSON.
      res.cookie(REFRESH_COOKIE_NAME, rawRefreshToken, getCookieOptions());

      return res.status(200).json({
        success: true,
        message: "Login successful.",
        accessToken,
        expiresIn: ACCESS_TOKEN_TTL_SECONDS,
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
        },
      });
    } catch (error) {
      return next(error);
    }
  };
}

export const login = createLoginController();

/**
 * Revoke a session and all of its unrevoked refresh tokens inside the active
 * transaction when refresh-token reuse is detected.
 */
async function revokeSessionAndTokens(txQuery, sessionId) {
  await txQuery(
    `UPDATE sessions
     SET revoked_at = COALESCE(revoked_at, CURRENT_TIMESTAMP)
     WHERE id = $1`,
    [sessionId],
  );

  await txQuery(
    `UPDATE refresh_tokens
     SET revoked_at = COALESCE(revoked_at, CURRENT_TIMESTAMP)
     WHERE session_id = $1
       AND revoked_at IS NULL`,
    [sessionId],
  );
}

/**
 * Create the Express handler for POST /api/auth/refresh.
 * Validates the HttpOnly refresh cookie, rotates the refresh token atomically
 * with row-level locking, revokes the session on token reuse, and issues a
 * fresh JWT access token and rotated HttpOnly cookie.
 */
export function createRefreshController({
  runInTransaction = withTransaction,
  getRefreshToken = getRefreshTokenFromRequest,
  createAccessToken = signAccessToken,
  createRefreshToken = generateRefreshToken,
  hashToken = hashRefreshToken,
  getCookieOptions = getRefreshCookieOptions,
  now = () => Date.now(),
} = {}) {
  return async function refresh(req, res, next) {
    try {
      const rawRefreshToken = getRefreshToken(req);
      if (!rawRefreshToken) {
        return res.status(401).json({
          success: false,
          message: "Refresh token is required.",
        });
      }

      const presentedTokenHash = hashToken(rawRefreshToken);

      const outcome = await runInTransaction(async (txQuery) => {
        const currentTime = now();

        // Row-level locks prevent concurrent refresh requests from rotating
        // the same refresh token or racing against session revocation.
        const rows = await txQuery(
          `SELECT
             rt.id,
             rt.session_id,
             rt.expires_at,
             rt.used_at,
             rt.revoked_at,
             rt.replaced_by_token_id,
             s.user_id,
             s.expires_at AS session_expires_at,
             s.revoked_at AS session_revoked_at
           FROM refresh_tokens AS rt
           INNER JOIN sessions AS s ON s.id = rt.session_id
           WHERE rt.token_hash = $1
           FOR UPDATE OF rt, s`,
          [presentedTokenHash],
        );

        const tokenRecord = rows[0];
        if (!tokenRecord) {
          return {
            status: 401,
            body: {
              success: false,
              message: "Invalid or expired refresh token.",
            },
          };
        }

        // Presenting an already-rotated token indicates potential token theft
        // or replay; revoke the entire session and all active refresh tokens,
        // then return normally so the transaction commits the revocation.
        if (
          tokenRecord.used_at !== null ||
          tokenRecord.replaced_by_token_id !== null
        ) {
          await revokeSessionAndTokens(txQuery, tokenRecord.session_id);
          return {
            status: 401,
            body: {
              success: false,
              message: "Invalid or expired refresh token.",
            },
          };
        }

        const isTokenRevoked = tokenRecord.revoked_at !== null;
        const isSessionRevoked = tokenRecord.session_revoked_at !== null;
        const isTokenExpired =
          new Date(tokenRecord.expires_at).getTime() <= currentTime;
        const isSessionExpired =
          new Date(tokenRecord.session_expires_at).getTime() <= currentTime;

        if (
          isTokenRevoked ||
          isSessionRevoked ||
          isTokenExpired ||
          isSessionExpired
        ) {
          return {
            status: 401,
            body: {
              success: false,
              message: "Invalid or expired refresh token.",
            },
          };
        }

        const newRawRefreshToken = createRefreshToken();
        const newRefreshTokenHash = hashToken(newRawRefreshToken);
        const newRefreshExpiresAt = new Date(currentTime + REFRESH_TOKEN_TTL_MS);

        // Insert the successor row before updating replaced_by_token_id to
        // satisfy the same-session foreign key and replacement trigger.
        const insertedTokens = await txQuery(
          `INSERT INTO refresh_tokens (session_id, token_hash, expires_at)
           VALUES ($1, $2, $3)
           RETURNING id`,
          [tokenRecord.session_id, newRefreshTokenHash, newRefreshExpiresAt],
        );

        const newToken = insertedTokens[0];
        if (!newToken?.id) {
          throw new Error("Failed to store rotated refresh token.");
        }

        // Guard the update with used_at/revoked_at IS NULL as an atomic safety check.
        const updatedTokens = await txQuery(
          `UPDATE refresh_tokens
           SET
             used_at = CURRENT_TIMESTAMP,
             revoked_at = CURRENT_TIMESTAMP,
             replaced_by_token_id = $2
           WHERE id = $1
             AND used_at IS NULL
             AND revoked_at IS NULL
           RETURNING id`,
          [tokenRecord.id, newToken.id],
        );

        if (updatedTokens.length !== 1) {
          throw new Error("Refresh token state changed concurrently.");
        }

        await txQuery(
          `UPDATE sessions
           SET last_used_at = CURRENT_TIMESTAMP
           WHERE id = $1`,
          [tokenRecord.session_id],
        );

        // Sign inside the transaction so signing failures roll back token rotation.
        const accessToken = createAccessToken({
          userId: tokenRecord.user_id,
          sessionId: tokenRecord.session_id,
        });

        return {
          status: 200,
          newRawRefreshToken,
          body: {
            success: true,
            message: "Token refreshed.",
            accessToken,
            expiresIn: ACCESS_TOKEN_TTL_SECONDS,
          },
        };
      });

      if (outcome.status !== 200) {
        return res.status(outcome.status).json(outcome.body);
      }

      // Replace the HttpOnly cookie only after the transaction has committed.
      res.cookie(
        REFRESH_COOKIE_NAME,
        outcome.newRawRefreshToken,
        getCookieOptions(),
      );

      return res.status(200).json(outcome.body);
    } catch (error) {
      return next(error);
    }
  };
}

export const refresh = createRefreshController();

/**
 * Create the Express handler for POST /api/auth/logout.
 * Reads the HttpOnly refreshToken cookie, revokes only the associated session
 * and its refresh tokens atomically in PostgreSQL, clears the cookie with
 * matching options, and returns an idempotent success response.
 */
export function createLogoutController({
  runInTransaction = withTransaction,
  getRefreshToken = getRefreshTokenFromRequest,
  hashToken = hashRefreshToken,
  getClearCookieOptions = getClearRefreshCookieOptions,
} = {}) {
  return async function logout(req, res, next) {
    try {
      const rawRefreshToken = getRefreshToken(req);

      if (rawRefreshToken) {
        const presentedTokenHash = hashToken(rawRefreshToken);

        await runInTransaction(async (txQuery) => {
          // Lock the token and its session to serialize with any concurrent refresh.
          const rows = await txQuery(
            `SELECT rt.session_id
             FROM refresh_tokens AS rt
             INNER JOIN sessions AS s ON s.id = rt.session_id
             WHERE rt.token_hash = $1
             FOR UPDATE OF rt, s`,
            [presentedTokenHash],
          );

          const tokenRecord = rows[0];
          if (tokenRecord?.session_id) {
            // Revoke only this session and its refresh tokens; other user sessions remain active.
            await revokeSessionAndTokens(txQuery, tokenRecord.session_id);
          }
        });
      }

      // Always clear the client cookie with the same path and flags used when setting it.
      res.clearCookie(REFRESH_COOKIE_NAME, getClearCookieOptions());

      return res.status(200).json({
        success: true,
        message: "Logout successful.",
      });
    } catch (error) {
      return next(error);
    }
  };
}

export const logout = createLogoutController();

/**
 * Create the Express handler for GET /api/auth/me.
 * Reads the verified user ID from req.user.id (set by authenticate middleware)
 * and returns only public profile fields from PostgreSQL.
 */
export function createGetMeController({ executeQuery = query } = {}) {
  return async function getMe(req, res, next) {
    try {
      const userId = req.user?.id;
      if (typeof userId !== "string" || userId.trim() === "") {
        return res.status(401).json({
          success: false,
          message: "Authentication required.",
        });
      }

      // Select only safe public columns; never fetch or expose password_hash.
      const users = await executeQuery(
        `SELECT id, name, email, created_at
         FROM users
         WHERE id = $1`,
        [userId],
      );

      const user = users[0];
      if (!user) {
        return res.status(404).json({
          success: false,
          message: "User not found.",
        });
      }

      return res.status(200).json({
        success: true,
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          created_at: user.created_at,
        },
      });
    } catch (error) {
      return next(error);
    }
  };
}

export const getMe = createGetMeController();
