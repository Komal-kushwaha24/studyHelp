
import { query, withTransaction } from "../config/database.js";
import { hashPassword, verifyPassword } from "../utils/password.js";
import {
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_COOKIE_NAME,
  REFRESH_TOKEN_TTL_MS,
  SESSION_TTL_MS,
  generateRefreshToken,
  getRefreshCookieOptions,
  hashRefreshToken,
  signAccessToken,
} from "../utils/tokens.js";

// Valid bcrypt cost-12 hash of a non-secret dummy string used when an email is
// not found so password comparison timing stays consistent across responses.
const DUMMY_BCRYPT_HASH =
  "$2b$12$yxP1dd93y8aJl7B3U1d5neNTjNYQvUZCJezdd5iX19XsxaDJu.dqu";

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

      const users = await executeQuery(
        `SELECT id, name, email, password_hash
         FROM users
         WHERE lower(email) = $1`,
        [email],
      );

      const user = users[0];
      if (!user) {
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

        const signedAccessToken = createAccessToken({
          userId: user.id,
          sessionId: session.id,
        });

        return { accessToken: signedAccessToken };
      });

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
