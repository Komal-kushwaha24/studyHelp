const MAX_TRACKED_KEYS = 10_000;

/**
 * Create a lightweight in-memory fixed-window rate limiter middleware.
 *
 * Suitable for single-instance student/small-scale Express deployments without
 * requiring Redis. Production multi-instance deployments should swap this store
 * for a shared store (e.g. Redis) behind a reverse proxy.
 *
 * @param {{
 *   windowMs: number,
 *   maxRequests: number,
 *   message?: string,
 *   keyGenerator?: (req: import("express").Request) => string,
 *   now?: () => number,
 * }} options
 * @returns {import("express").RequestHandler}
 */
export function createRateLimiter({
  windowMs,
  maxRequests,
  message = "Too many requests. Please try again later.",
  keyGenerator = (req) => req.ip || req.socket?.remoteAddress || "unknown",
  now = () => Date.now(),
}) {
  if (!Number.isInteger(windowMs) || windowMs <= 0) {
    throw new RangeError("windowMs must be a positive integer.");
  }

  if (!Number.isInteger(maxRequests) || maxRequests <= 0) {
    throw new RangeError("maxRequests must be a positive integer.");
  }

  const hits = new Map();

  function pruneExpired(currentTime) {
    for (const [key, entry] of hits.entries()) {
      if (entry.resetAt <= currentTime) {
        hits.delete(key);
      }
    }
  }

  return function rateLimiter(req, res, next) {
    const currentTime = now();
    const key = String(keyGenerator(req) || "unknown");

    // Bound memory growth if many unique keys appear within a window.
    if (hits.size >= MAX_TRACKED_KEYS) {
      pruneExpired(currentTime);
    }

    const existing = hits.get(key);
    if (!existing || existing.resetAt <= currentTime) {
      hits.set(key, { count: 1, resetAt: currentTime + windowMs });
      return next();
    }

    if (existing.count >= maxRequests) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((existing.resetAt - currentTime) / 1000),
      );
      res.set("Retry-After", String(retryAfterSeconds));
      return res.status(429).json({
        success: false,
        message,
      });
    }

    existing.count += 1;
    return next();
  };
}
