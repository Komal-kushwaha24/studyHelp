import { z } from "zod";
import { createEmailField, createPasswordField } from "./password.rules.js";

/**
 * Validates forgot-password email requests strictly at the server boundary.
 */
export const forgotPasswordSchema = z
  .object({
    email: createEmailField(),
  })
  .strict();

/**
 * Validates password-reset submissions strictly: requires the opaque token
 * and a new password matching StudyHelp's 8-72 char / 72 UTF-8 byte policy.
 */
export const resetPasswordSchema = z
  .object({
    token: z
      .string({
        error: "Reset token must be a string",
      })
      .trim()
      .min(1, "Reset token is required"),
    password: createPasswordField(),
  })
  .strict();
