import { z } from "zod";

const NAME_MAX_LENGTH = 100;
const EMAIL_MAX_LENGTH = 254;
const PASSWORD_MIN_LENGTH = 12;
const PASSWORD_MAX_CHAR_LENGTH = 72;
const BCRYPT_MAX_BYTE_LENGTH = 72;

/**
 * Validates and normalizes registration input at the server boundary.
 *
 * Validation is necessary because clients can send arbitrary data and database
 * constraints must not be the application's first line of input defense.
 * A strict schema prevents clients from choosing privileged or identity fields.
 */
export const registrationSchema = z
  .object({
    name: z
      .string({
        error: "Name must be a string",
      })
      .trim()
      .min(1, "Name is required")
      .max(NAME_MAX_LENGTH, `Name must be at most ${NAME_MAX_LENGTH} characters`),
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
      .min(PASSWORD_MIN_LENGTH, `Password must be at least ${PASSWORD_MIN_LENGTH} characters`)
      .max(PASSWORD_MAX_CHAR_LENGTH, `Password must be at most ${PASSWORD_MAX_CHAR_LENGTH} characters`)
      .refine(
        (password) => Buffer.byteLength(password, "utf8") <= BCRYPT_MAX_BYTE_LENGTH,
        "Password exceeds bcrypt's 72-byte limit",
      ),
  })
  .strict();
