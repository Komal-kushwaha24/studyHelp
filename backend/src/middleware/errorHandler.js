const TRANSIENT_DB_ERROR_CODES = new Set([
  "ENOTFOUND",
  "EAI_AGAIN",
  "ECONNRESET",
  "ETIMEDOUT",
  "ECONNREFUSED",
  "57P01", // admin_shutdown
  "57P02", // crash_shutdown
  "57P03", // cannot_connect_now
  "08001", // sqlclient_unable_to_establish_sqlconnection
  "08003", // connection_does_not_exist
  "08006", // connection_failure
]);

/**
 * Central Express error handler.
 *
 * Maps PostgreSQL unique violations (`23505`) accurately without falsely
 * labeling unrelated conflicts as duplicate emails, maps transient database
 * connectivity failures to HTTP 503, and hides raw DB/credential details.
 *
 * @param {Error & {code?: string, constraint?: string, statusCode?: number}} error
 * @param {import("express").Request} req
 * @param {import("express").Response} res
 * @param {import("express").NextFunction} next
 * @returns {import("express").Response | void}
 */
export function errorHandler(error, req, res, next) {
  if (res.headersSent) {
    return next(error);
  }

  if (error?.code === "23505") {
    const isEmailDuplicate =
      error?.constraint === "users_email_unique_idx" ||
      error?.message === "Email is already registered.";
    return res.status(409).json({
      success: false,
      code: isEmailDuplicate ? "EMAIL_EXISTS" : "CONFLICT",
      message: isEmailDuplicate
        ? "Email is already registered."
        : "A record with this value already exists.",
    });
  }

  if (typeof error?.code === "string" && TRANSIENT_DB_ERROR_CODES.has(error.code)) {
    console.warn("Transient database error:", {
      method: req?.method,
      path: req?.path,
      code: error.code,
    });
    return res.status(503).json({
      success: false,
      code: "SERVICE_UNAVAILABLE",
      message: "Database is temporarily unavailable. Please try again shortly.",
    });
  }

  // Log a safe server-side summary (never headers, cookies, body, or env secrets)
  // so 500 errors during local/live testing can be diagnosed from terminal logs.
  console.error("Unhandled request error:", {
    method: req?.method,
    path: req?.path,
    code: error?.code,
    statusCode: error?.statusCode,
    message: error?.message || "Unknown error",
  });

  return res.status(500).json({
    success: false,
    message: "An unexpected error occurred.",
  });
}
