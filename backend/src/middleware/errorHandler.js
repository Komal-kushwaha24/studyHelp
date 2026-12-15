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

  return res.status(500).json({
    success: false,
    message: "An unexpected error occurred.",
  });
}
