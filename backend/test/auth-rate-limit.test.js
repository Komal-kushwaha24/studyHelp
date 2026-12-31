import test from "node:test";
import assert from "node:assert/strict";
import express from "express";

import authRoutes from "../src/routes/auth.routes.js";

async function withAuthApp(fn) {
  const app = express();
  app.use(express.json());
  app.use("/api/auth", authRoutes);

  const server = await new Promise((resolve) => {
    const started = app.listen(0, "127.0.0.1", () => resolve(started));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

test("POST /api/auth/login and POST /api/auth/register enforce 10 req / 15 min rate limit", async () => {
  await withAuthApp(async (baseUrl) => {
    for (const [endpoint, expectedMessage] of [
      ["/api/auth/login", "Too many login attempts. Please try again later."],
      [
        "/api/auth/register",
        "Too many registration attempts. Please try again later.",
      ],
    ]) {
      for (let i = 0; i < 10; i += 1) {
        const res = await fetch(`${baseUrl}${endpoint}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        });
        assert.equal(res.status, 400, `${endpoint} attempt ${i + 1} should hit validation`);
      }

      const blocked = await fetch(`${baseUrl}${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const body = await blocked.json();

      assert.equal(blocked.status, 429, `${endpoint} attempt 11 should be rate-limited`);
      assert.ok(Number(blocked.headers.get("retry-after")) >= 1);
      assert.deepEqual(body, {
        success: false,
        message: expectedMessage,
      });
    }
  });
});
