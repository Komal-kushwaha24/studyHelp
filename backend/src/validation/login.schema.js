import { z } from "zod";

const EMAIL_MAX_LENGTH = 254;
const BCRYPT_MAX_BYTE_LENGTH = 72;

/**
 * Validates and normalizes login input at the server boundary.
 *
 * Email is trimmed and lower-cased to match stored normalized values.
 * Password is checked against bcrypt's 72-byte limit without trimming.
 */
export const loginSchema = z
  .object({
    email: z
      .string({
        error: "Email must be a string",
      })
      .trim()
      .min(1, "Email is required")
      .max(EMAIL_MAX_LENGTH, `Email must be at most ${EMAIL_MAX_LENGTH} characters`)
      .email("Invalid email address")
      .toLowerCase(),
    password: z
      .string({
        error: "Password must be a string",
      })
      .min(1, "Password is required")
      .refine(
        (password) => Buffer.byteLength(password, "utf8") <= BCRYPT_MAX_BYTE_LENGTH,
        "Password exceeds bcrypt's 72-byte limit",
      ),
  })
  .strict();

