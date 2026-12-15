import { z } from "zod";

/**
 * Convert Zod validation issues into a safe, consistent API error shape.
 * Submitted passwords are never copied into this response.
 *
 * @param {z.ZodIssue[]} issues - Zod validation issues.
 * @returns {{field: string, message: string}[]} Normalized validation errors.
 */
export function formatValidationErrors(issues) {
  return issues.map((issue) => {
    let field = issue.path.length > 0 ? issue.path.join(".") : "body";

    if (issue.code === "unrecognized_keys") {
      const unexpectedFields = issue.keys ?? [];
      return {
        field: unexpectedFields.length === 1 ? unexpectedFields[0] : "body",
        message:
          unexpectedFields.length === 1
            ? `Unexpected field: ${unexpectedFields[0]}`
            : "Unexpected fields are not allowed",
      };
    }

    return {
      field,
      message: issue.message,
    };
  });
}

/**
 * Create reusable Express middleware for a Zod schema.
 *
 * Validation is kept separate from business logic: this middleware only
 * validates and replaces request data with Zod's normalized output.
 * Unexpected runtime failures are passed to centralized Express error handling.
 *
 * @param {import("zod").ZodType} schema - Zod schema to validate.
 * @param {"body"|"params"|"query"} source - Request property to validate.
 * @returns {import("express").RequestHandler} Express validation middleware.
 */
export function validateRequest(schema, source = "body") {
  if (!(schema instanceof z.ZodType)) {
    throw new TypeError("Validation middleware requires a Zod schema.");
  }

  return (req, res, next) => {
    let result;
    try {
      result = schema.safeParse(req[source]);
    } catch (error) {
      return next(error);
    }

    if (!result.success) {
      return res.status(400).json({
        success: false,
        message: "Validation failed",
        errors: formatValidationErrors(result.error.issues),
      });
    }

    req[source] = result.data;
    return next();
  };
}
