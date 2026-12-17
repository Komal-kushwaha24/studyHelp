/**
 * Central Express error handler.
 *
 * PostgreSQL unique violations are represented by code 23505. This handler
 * maps that code to a safe duplicate-resource response. Unexpected errors
 * return a generic 500 response and never expose database details.
 *
 * @param {Error & {code?: string}} error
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
    return res.status(409).json({
      success: false,
      message: "Email is already registered.",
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
