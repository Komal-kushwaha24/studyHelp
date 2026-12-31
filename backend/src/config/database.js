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
export async function query(text, params = [], activePool) {
  try {
    const poolToUse = activePool ?? getPostgresPool();
    const result = await poolToUse.query(text, params);
    return result.rows;
  } catch (error) {
    const safeError = new Error("Database query failed.");

    // Preserve only the PostgreSQL/driver code needed for safe error mapping.
    // Raw database messages, SQL text, and credentials are never forwarded.
    if (typeof error?.code === "string") {
      safeError.code = error.code;
    }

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
        if (typeof error?.code === "string") {
          safeError.code = error.code;
        }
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
export async function checkDatabaseHealth(activePool) {
  const poolToUse = activePool ?? getPostgresPool();

  try {
    const result =
      typeof poolToUse.query === "function"
        ? await poolToUse.query("SELECT 1 AS connected")
        : null;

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
