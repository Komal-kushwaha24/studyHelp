import { z } from "zod";

export const EMAIL_MAX_LENGTH = 254;
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_CHAR_LENGTH = 72;
export const BCRYPT_MAX_BYTE_LENGTH = 72;

/**
 * Shared normalized email field used across registration, login, and password reset.
 */
export function createEmailField() {
  return z
    .string({
      error: "Email must be a string",
    })
    .trim()
    .min(1, "Email is required")
    .max(EMAIL_MAX_LENGTH, `Email must be at most ${EMAIL_MAX_LENGTH} characters`)
    .email("Invalid email address")
    .toLowerCase();
}

/**
 * Shared password field enforcing StudyHelp's 8-72 character policy and
 * bcrypt's hard 72 UTF-8 byte limit without truncating input.
 */
export function createPasswordField() {
  return z
    .string({
      error: "Password must be a string",
    })
    .min(1, "Password is required")
    .min(
      PASSWORD_MIN_LENGTH,
      `Password must be at least ${PASSWORD_MIN_LENGTH} characters`,
    )
    .max(
      PASSWORD_MAX_CHAR_LENGTH,
      `Password must be at most ${PASSWORD_MAX_CHAR_LENGTH} characters`,
    )
    .refine(
      (password) => Buffer.byteLength(password, "utf8") <= BCRYPT_MAX_BYTE_LENGTH,
      "Password exceeds bcrypt's 72-byte limit",
    );
}
