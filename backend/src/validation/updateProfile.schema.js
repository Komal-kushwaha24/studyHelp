import { z } from "zod";

export const PROFILE_NAME_MAX_LENGTH = 100;

/**
 * Validates PATCH /api/auth/me payloads.
 * .strict() ensures users can update only their display name and never inject
 * email, role, userId, or password fields.
 */
export const updateProfileSchema = z
  .object({
    name: z
      .string({
        error: "Display name is required",
      })
      .trim()
      .min(1, "Display name cannot be empty")
      .max(
        PROFILE_NAME_MAX_LENGTH,
        `Display name must be at most ${PROFILE_NAME_MAX_LENGTH} characters`,
      ),
  })
  .strict();
