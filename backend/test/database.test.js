import test from "node:test";
import assert from "node:assert/strict";

import {
  checkDatabaseHealth,
  closePostgresPool,
  createPostgresPool,
  getPostgresPool,
  query,
  withTransaction,
} from "../src/config/database.js";

test("database health check accepts SELECT 1 response", async () => {
  const fakePool = {
    async query(sql) {
      assert.equal(sql, "SELECT 1 AS connected");
      return { rows: [{ connected: 1 }] };
    },
  };

  assert.deepEqual(await checkDatabaseHealth(fakePool), { connected: true });
});

test("database health check hides unexpected pool errors", async () => {
  const fakePool = {
    async query() {
      throw new Error("postgres://user:secret@private-host/database");
    },
  };

  await assert.rejects(
    checkDatabaseHealth(fakePool),
    (error) =>
      error instanceof Error &&
      error.message === "Database health check failed.",
  );
});

test("database health check rejects unexpected result shapes", async () => {
  await assert.rejects(
    checkDatabaseHealth({
      async query() {
        return { rows: [] };
      },
    }),
    (error) =>
      error instanceof Error &&
      error.message === "Database health check failed.",
  );
});

test("parameterized queries are forwarded with bound values", async () => {
  const fakePool = {
    async query(sql, params) {
      assert.equal(sql, "SELECT $1::integer AS value");
      assert.deepEqual(params, [42]);
      return { rows: [{ value: 42 }] };
    },
  };

  assert.deepEqual(
    await query("SELECT $1::integer AS value", [42], fakePool),
    [{ value: 42 }],
  );
});

test("query failures hide database details", async () => {
  await assert.rejects(
    query("SELECT secret", [], {
      async query() {
        throw new Error("postgres://user:secret@private-host/database");
      },
    }),
    (error) =>
      error instanceof Error &&
      error.message === "Database query failed.",
  );
});

test("query preserves PostgreSQL unique violation code without details", async () => {
  await assert.rejects(
    query("INSERT INTO users VALUES ($1)", ["test@example.com"], {
      async query() {
        const error = new Error(
          "duplicate key value violates unique constraint users_email_unique_idx",
        );
        error.code = "23505";
        throw error;
      },
    }),
    (error) =>
      error instanceof Error &&
      error.message === "Database query failed." &&
      error.code === "23505" &&
      !error.message.includes("users_email_unique_idx"),
  );
});

test("database pool creation rejects an empty connection string", () => {
  assert.throws(
    () => createPostgresPool(""),
    (error) => error.message === "DATABASE_URL is not configured.",
  );
});

test("missing DATABASE_URL returns a credential-safe pool error", () => {
  assert.throws(
    () => getPostgresPool(null),
    (error) => error.message === "DATABASE_URL is not configured.",
  );
});

test("pool shutdown closes the supplied pool", async () => {
  let ended = false;
  await closePostgresPool({
    async end() {
      ended = true;
    },
  });
  assert.equal(ended, true);
});

test("database pool enables certificate verification and resilience settings", async () => {
  const pool = createPostgresPool("postgresql://test:test@localhost:5432/test");

  try {
    assert.equal(pool.options.ssl.rejectUnauthorized, true);
    assert.equal(typeof pool.options.ssl.ca, "string");
    assert.equal(pool.options.max, 10);
    assert.equal(pool.options.idleTimeoutMillis, 20_000);
    assert.equal(pool.options.connectionTimeoutMillis, 10_000);
    assert.equal(pool.options.keepAlive, true);
    assert.equal(pool.options.keepAliveInitialDelayMillis, 10_000);
  } finally {
    await pool.end();
  }
});

test("withTransaction commits on success and releases client", async () => {
  const executed = [];
  let released = false;

  const fakePool = {
    async connect() {
      return {
        async query(sql, params) {
          executed.push({ sql, params });
          if (sql.startsWith("INSERT")) {
            return { rows: [{ id: "row-1" }] };
          }
          return { rows: [] };
        },
        release() {
          released = true;
        },
      };
    },
  };

  const result = await withTransaction(async (txQuery) => {
    const rows = await txQuery("INSERT INTO sessions VALUES ($1)", ["u1"]);
    return rows[0];
  }, fakePool);

  assert.deepEqual(result, { id: "row-1" });
  assert.equal(released, true);
  assert.deepEqual(
    executed.map((entry) => entry.sql),
    ["BEGIN", "INSERT INTO sessions VALUES ($1)", "COMMIT"],
  );
});

test("withTransaction rolls back, hides raw DB details, and releases client on error", async () => {
  const executed = [];
  let released = false;

  const fakePool = {
    async connect() {
      return {
        async query(sql) {
          executed.push(sql);
          if (sql.startsWith("INSERT INTO refresh_tokens")) {
            const error = new Error("secret postgres://user:pw@host error");
            error.code = "23503";
            throw error;
          }
          return { rows: [] };
        },
        release() {
          released = true;
        },
      };
    },
  };

  await assert.rejects(
    withTransaction(async (txQuery) => {
      await txQuery("INSERT INTO sessions VALUES ($1)", ["u1"]);
      await txQuery("INSERT INTO refresh_tokens VALUES ($1)", ["s1"]);
    }, fakePool),
    (error) =>
      error instanceof Error &&
      error.message === "Database query failed." &&
      error.code === "23503" &&
      !error.message.includes("secret postgres"),
  );

  assert.equal(released, true);
  assert.deepEqual(executed, [
    "BEGIN",
    "INSERT INTO sessions VALUES ($1)",
    "INSERT INTO refresh_tokens VALUES ($1)",
    "ROLLBACK",
  ]);
});

test("withTransaction hides connection errors safely", async () => {
  const fakePool = {
    async connect() {
      throw new Error("postgres://user:secret@host:5432/db");
    },
  };

  await assert.rejects(
    withTransaction(async () => {}, fakePool),
    (error) =>
      error instanceof Error &&
      error.message === "Database connection failed." &&
      !error.message.includes("secret"),
  );
});
