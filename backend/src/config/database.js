import "./env.js";
import pg from "pg";
import { readFileSync } from "node:fs";
const { Pool } = pg;

/**
 * Create a PostgreSQL connection pool.
 *
 * A pool reuses existing connections and limits the number of simultaneous
 * PostgreSQL connections. It belongs in the backend because DATABASE_URL
 * contains a database credential that must never reach the browser.
 *
 * @param {string} connectionString - PostgreSQL connection URL.
 * @returns {InstanceType<typeof Pool>} PostgreSQL connection pool.
 */
export function createPostgresPool(connectionString) {
  if (typeof connectionString !== "string" || connectionString.trim() === "") {
    throw new Error("DATABASE_URL is not configured.");
  }

  const poolConfig = {
    connectionString: connectionString.trim(),
    ssl: {
      ca: readFileSync(
        new URL("../../prod-ca-2021.crt", import.meta.url),
        "utf8"
      ),
      rejectUnauthorized: true,
    },
    max: 10,
    idleTimeoutMillis: 20_000,
    connectionTimeoutMillis: 10_000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
  };
  return new Pool(poolConfig);
}

const databaseUrl = process.env.DATABASE_URL;
export const pool =
  typeof databaseUrl === "string" && databaseUrl.trim() !== ""
    ? createPostgresPool(databaseUrl)
    : null;

if (pool) {
  // Never log pool errors or connection details: they may contain credentials.
  pool.on("error", () => {
    console.error("Unexpected PostgreSQL pool error.");
  });
}

/**
 * Get the configured reusable pool or fail with a credential-safe message.
 *
 * @returns {InstanceType<typeof Pool>} PostgreSQL connection pool.
 * @throws {Error} If DATABASE_URL is missing.
 */
export function getPostgresPool(activePool = pool) {
  if (!activePool) {
    throw new Error("DATABASE_URL is not configured.");
  }

  return activePool;
}

/**
 * Execute a safe parameterized PostgreSQL query.
 *
 * @param {string} text - SQL statement.
 * @param {unknown[]} [params=[]] - Bound parameter values.
 * @param {InstanceType<typeof Pool> | {query: Function}} [activePool]
 * @returns {Promise<unknown[]>} Query result rows.
 * @throws {Error} A credential-safe database error.
 */
export const DEFAULT_HEALTH_CHECK_TIMEOUT_MS = 5_000;

function attachSafePgMetadata(safeError, rawError) {
  if (typeof rawError?.code === "string") {
    safeError.code = rawError.code;
  }
  if (
    typeof rawError?.constraint === "string" &&
    /^[a-zA-Z0-9_]+$/.test(rawError.constraint)
  ) {
    safeError.constraint = rawError.constraint;
  }
}

export async function query(text, params = [], activePool) {
  try {
    const poolToUse = activePool ?? getPostgresPool();
    const result = await poolToUse.query(text, params);
    return result.rows;
  } catch (error) {
    const safeError = new Error("Database query failed.");

    // Preserve only the PostgreSQL/driver code and safe constraint identifier
    // needed for accurate error mapping. Raw messages, SQL text, and credentials
    // are never forwarded.
    attachSafePgMetadata(safeError, error);

    throw safeError;
  }
}

/**
 * Execute multiple SQL queries inside a single atomic PostgreSQL transaction.
 *
 * @template T
 * @param {(txQuery: (text: string, params?: unknown[]) => Promise<unknown[]>) => Promise<T>} callback
 * @param {InstanceType<typeof Pool> | {connect: Function}} [activePool]
 * @returns {Promise<T>} Value returned by the transaction callback.
 * @throws {Error} A credential-safe database error.
 */
export async function withTransaction(callback, activePool) {
  if (typeof callback !== "function") {
    throw new TypeError("Transaction callback must be a function.");
  }

  const poolToUse = activePool ?? getPostgresPool();
  let client;

  try {
    client = await poolToUse.connect();
  } catch (error) {
    const safeError = new Error("Database connection failed.");
    if (typeof error?.code === "string") {
      safeError.code = error.code;
    }
    throw safeError;
  }

  try {
    await client.query("BEGIN");

    const txQuery = async (text, params = []) => {
      try {
        const result = await client.query(text, params);
        return result.rows;
      } catch (error) {
        const safeError = new Error("Database query failed.");
        attachSafePgMetadata(safeError, error);
        throw safeError;
      }
    };

    const result = await callback(txQuery);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // Preserve the original failure rather than masking it with a rollback error.
    }

    if (error instanceof Error && error.message === "Database query failed.") {
      throw error;
    }

    const safeError = new Error("Database transaction failed.");
    if (typeof error?.code === "string") {
      safeError.code = error.code;
    }
    throw safeError;
  } finally {
    client.release();
  }
}

/**
 * Verify PostgreSQL connectivity without exposing connection details.
 *
 * @param {InstanceType<typeof Pool> | {query: Function}} [activePool]
 * @returns {Promise<{connected: true}>} Safe health-check result.
 * @throws {Error} If no pool is configured or PostgreSQL cannot answer.
 */
export async function checkDatabaseHealth(
  activePool,
  timeoutMs = DEFAULT_HEALTH_CHECK_TIMEOUT_MS,
) {
  const poolToUse = activePool ?? getPostgresPool();
  const safeTimeoutMs = Math.max(100, Math.floor(Number(timeoutMs) || DEFAULT_HEALTH_CHECK_TIMEOUT_MS));
  let timeoutId = null;

  const withTimer = (promise, onTimeout) => {
    const timeoutPromise = new Promise((_, reject) => {
      timeoutId = setTimeout(() => {
        onTimeout?.();
        reject(new Error("Database health check timed out."));
      }, safeTimeoutMs);
      if (typeof timeoutId.unref === "function") {
        timeoutId.unref();
      }
    });
    return Promise.race([promise, timeoutPromise]);
  };

  // Real pg.Pool (or transactional mocks): enforce server-side statement_timeout
  // AND destroy the socket on client-side timeout (`client.release(true)`) so
  // an abandoned query can never continue occupying a pool connection.
  if (typeof poolToUse.connect === "function") {
    let client = null;
    let timedOut = false;
    let destroyClient = false;
    try {
      client = await withTimer(poolToUse.connect(), () => {
        timedOut = true;
      });
      if (timedOut) {
        destroyClient = true;
        throw new Error("Database health check timed out.");
      }

      const result = await withTimer(
        (async () => {
          await client.query("BEGIN");
          await client.query(`SET LOCAL statement_timeout = ${safeTimeoutMs}`);
          const res = await client.query("SELECT 1 AS connected");
          await client.query("COMMIT");
          return res;
        })(),
        () => {
          timedOut = true;
          destroyClient = true;
          // Release immediately with destroy=true so the stalled TCP socket is
          // closed and never returned to the pool.
          client?.release(true);
          client = null;
        },
      );

      if (
        result &&
        Array.isArray(result.rows) &&
        result.rows.length === 1 &&
        result.rows[0].connected === 1
      ) {
        return { connected: true };
      }

      throw new Error("Unexpected health-check response.");
    } catch {
      if (client && !timedOut) {
        try {
          await client.query("ROLLBACK");
        } catch {
          destroyClient = true;
        }
      }
      throw new Error("Database health check failed.");
    } finally {
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
      }
      if (client) {
        client.release(destroyClient);
      }
    }
  }

  // Lightweight query-only fake pools used in unit tests.
  try {
    const result = await withTimer(
      typeof poolToUse.query === "function"
        ? poolToUse.query("SELECT 1 AS connected")
        : Promise.resolve(null),
    );

    if (
      result &&
      Array.isArray(result.rows) &&
      result.rows.length === 1 &&
      result.rows[0].connected === 1
    ) {
      return { connected: true };
    }

    throw new Error("Unexpected health-check response.");
  } catch {
    throw new Error("Database health check failed.");
  } finally {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
    }
  }
}

/**
 * Close idle and active PostgreSQL pool connections during backend shutdown.
 *
 * @returns {Promise<void>}
 */
export async function closePostgresPool(activePool = pool) {
  if (activePool) {
    await activePool.end();
  }
}
