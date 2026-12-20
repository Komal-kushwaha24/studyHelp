import { z } from "zod";
import { createEmailField, createPasswordField } from "./password.rules.js";

const NAME_MAX_LENGTH = 100;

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
    email: createEmailField(),
    password: createPasswordField(),
  })
  .strict();
