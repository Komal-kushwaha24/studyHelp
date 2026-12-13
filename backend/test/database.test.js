import test from "node:test";
import assert from "node:assert/strict";

import {
  checkDatabaseHealth,
  closePostgresPool,
  createPostgresPool,
  getPostgresPool,
  query,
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

test("database pool enables certificate verification", async () => {
  const pool = createPostgresPool("postgresql://test:test@localhost:5432/test");

  try {
    assert.equal(pool.options.ssl.rejectUnauthorized, true);
    assert.equal(typeof pool.options.ssl.ca, "string");
  } finally {
    await pool.end();
  }
});
