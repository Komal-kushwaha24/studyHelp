
import { query } from "../config/database.js";
import { hashPassword } from "../utils/password.js";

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
