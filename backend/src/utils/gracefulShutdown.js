const DEFAULT_SHUTDOWN_TIMEOUT_MS = 10_000;

/**
 * Build a single-flight graceful shutdown handler for Express + PostgreSQL.
 *
 * - Stops background timers immediately.
 * - Stops accepting new HTTP connections while allowing in-flight requests to drain.
 * - Closes the PostgreSQL pool after the HTTP server drains.
 * - Enforces a bounded timeout so shutdown cannot hang indefinitely.
 * - Ignores duplicate invocations while shutdown is already in progress.
 */
export function createGracefulShutdown({
  server,
  closePool,
  stopTimers = () => {},
  timeoutMs = DEFAULT_SHUTDOWN_TIMEOUT_MS,
  onExit = (code) => process.exit(code),
  logger = console,
}) {
  let shutdownPromise = null;

  return function shutdown(signal = "SIGTERM") {
    if (shutdownPromise) {
      return shutdownPromise;
    }

    shutdownPromise = (async () => {
      let forceExitTimer = null;
      let timedOut = false;

      try {
        logger.log?.(`Received ${signal}. Starting graceful shutdown...`);
        stopTimers();

        const timeoutPromise = new Promise((_, reject) => {
          forceExitTimer = setTimeout(() => {
            timedOut = true;
            reject(new Error(`Graceful shutdown timed out after ${timeoutMs}ms.`));
          }, timeoutMs);
        });

        const drainPromise = (async () => {
          if (server && typeof server.close === "function") {
            let idleSweepTimer = null;
            const closePromise = new Promise((resolve, reject) => {
              server.close((error) => {
                if (error && error.code !== "ERR_SERVER_NOT_RUNNING") {
                  reject(error);
                  return;
                }
                resolve();
              });
            });
            // Close idle HTTP keep-alive sockets immediately and re-sweep as
            // active requests finish so newly-idle sockets do not hang shutdown.
            if (typeof server.closeIdleConnections === "function") {
              server.closeIdleConnections();
              idleSweepTimer = setInterval(() => {
                server.closeIdleConnections();
              }, 100);
              if (typeof idleSweepTimer.unref === "function") {
                idleSweepTimer.unref();
              }
            }
            try {
              await closePromise;
            } finally {
              if (idleSweepTimer) {
                clearInterval(idleSweepTimer);
              }
            }
          }

          if (typeof closePool === "function") {
            await closePool();
          }
        })();

        await Promise.race([drainPromise, timeoutPromise]);
        if (forceExitTimer) {
          clearTimeout(forceExitTimer);
        }
        onExit(0);
      } catch (error) {
        if (forceExitTimer) {
          clearTimeout(forceExitTimer);
        }
        logger.error?.(
          timedOut
            ? error.message
            : `Graceful shutdown error: ${error?.message || "Unknown error"}`,
        );
        onExit(1);
      }
    })();

    return shutdownPromise;
  };
}

/**
 * Create a lightweight GET /api/health handler that checks Express responsiveness
 * and PostgreSQL connectivity without exposing raw errors or credentials.
 */
export function createHealthController({ verifyDatabaseHealth }) {
  return async function healthCheck(_req, res) {
    try {
      await verifyDatabaseHealth();
      return res.status(200).json({
        success: true,
        status: "ok",
        database: "connected",
      });
    } catch {
      return res.status(503).json({
        success: false,
        status: "degraded",
        database: "unavailable",
      });
    }
  };
}
