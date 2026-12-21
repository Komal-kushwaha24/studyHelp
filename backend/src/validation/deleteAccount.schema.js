import { z } from "zod";

const BCRYPT_MAX_BYTE_LENGTH = 72;

/**
 * Validates current-password confirmation payloads for DELETE /api/auth/account.
 * Strict object mode rejects unexpected fields such as client-supplied user IDs.
 */
export const deleteAccountSchema = z
  .object({
    password: z
      .string({
        error: "Current password is required",
      })
      .min(1, "Current password is required")
      .refine(
        (password) => Buffer.byteLength(password, "utf8") <= BCRYPT_MAX_BYTE_LENGTH,
        "Password exceeds bcrypt's 72-byte limit",
      ),
  })
  .strict();
