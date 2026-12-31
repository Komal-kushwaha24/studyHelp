import test from "node:test";
import assert from "node:assert/strict";
import express from "express";

import {
  createGracefulShutdown,
  createHealthController,
} from "../src/utils/gracefulShutdown.js";

function createFakeServer() {
  let closeCalls = 0;
  return {
    get closeCalls() {
      return closeCalls;
    },
    close(cb) {
      closeCalls += 1;
      setImmediate(() => cb());
    },
  };
}

test("SIGTERM and SIGINT perform graceful shutdown and close pool after HTTP server", async () => {
  for (const signal of ["SIGTERM", "SIGINT"]) {
    const events = [];
    const exitCodes = [];
    const server = {
      close(cb) {
        events.push("server.close");
        setImmediate(() => cb());
      },
    };

    const shutdown = createGracefulShutdown({
      server,
      closePool: async () => {
        events.push("pool.end");
      },
      stopTimers: () => {
        events.push("stopTimers");
      },
      onExit: (code) => {
        exitCodes.push(code);
      },
      logger: { log() {}, error() {} },
    });

    await shutdown(signal);
    assert.deepEqual(events, ["stopTimers", "server.close", "pool.end"]);
    assert.deepEqual(exitCodes, [0]);
  }
});

test("graceful shutdown ignores duplicate simultaneous calls", async () => {
  let timerStops = 0;
  let poolCloses = 0;
  const exitCodes = [];
  const server = createFakeServer();

  const shutdown = createGracefulShutdown({
    server,
    closePool: async () => {
      poolCloses += 1;
    },
    stopTimers: () => {
      timerStops += 1;
    },
    onExit: (code) => {
      exitCodes.push(code);
    },
    logger: { log() {}, error() {} },
  });

  await Promise.all([
    shutdown("SIGTERM"),
    shutdown("SIGINT"),
    shutdown("SIGTERM"),
  ]);

  assert.equal(timerStops, 1);
  assert.equal(server.closeCalls, 1);
  assert.equal(poolCloses, 1);
  assert.deepEqual(exitCodes, [0]);
});

test("graceful shutdown forces exit with code 1 when timeout expires", async () => {
  const exitCodes = [];
  const errors = [];
  const hangingServer = {
    close() {
      // Intentionally never calls callback.
    },
  };

  const shutdown = createGracefulShutdown({
    server: hangingServer,
    closePool: async () => {},
    timeoutMs: 25,
    onExit: (code) => {
      exitCodes.push(code);
    },
    logger: {
      log() {},
      error(msg) {
        errors.push(msg);
      },
    },
  });

  await shutdown("SIGTERM");
  assert.deepEqual(exitCodes, [1]);
  assert.match(errors[0] || "", /timed out/i);
});

test("GET /api/health returns 200 when database is available and 503 without leaking details when unavailable", async () => {
  let dbHealthy = true;
  const app = express();
  app.get(
    "/api/health",
    createHealthController({
      verifyDatabaseHealth: async () => {
        if (!dbHealthy) {
          throw new Error("postgres://secret-user:secret-pass@db.internal:5432/prod");
        }
        return { connected: true };
      },
    }),
  );

  const server = await new Promise((resolve) => {
    const started = app.listen(0, "127.0.0.1", () => resolve(started));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const okRes = await fetch(`${baseUrl}/api/health`);
    const okBody = await okRes.json();
    assert.equal(okRes.status, 200);
    assert.deepEqual(okBody, {
      success: true,
      status: "ok",
      database: "connected",
    });

    dbHealthy = false;
    const failRes = await fetch(`${baseUrl}/api/health`);
    const failBody = await failRes.json();
    assert.equal(failRes.status, 503);
    assert.deepEqual(failBody, {
      success: false,
      status: "degraded",
      database: "unavailable",
    });
    assert.equal(JSON.stringify(failBody).includes("secret"), false);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
});

test("graceful shutdown drains an active HTTP request, closes idle keep-alive sockets, and stops timers before closing pool", async () => {
  const events = [];
  const exitCodes = [];
  let shutdownStarted = false;
  let timerFiredAfterShutdown = false;

  let markRequestStarted;
  const requestStarted = new Promise((resolve) => {
    markRequestStarted = resolve;
  });

  const app = express();
  app.get("/slow", async (_req, res) => {
    events.push("request.start");
    markRequestStarted();
    await new Promise((r) => setTimeout(r, 80));
    events.push("request.end");
    res.status(200).json({ ok: true });
  });
  app.get("/fast", (_req, res) => {
    res.status(200).json({ ok: true });
  });

  const server = await new Promise((resolve) => {
    const started = app.listen(0, "127.0.0.1", () => resolve(started));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const intervalId = setInterval(() => {
    if (shutdownStarted) {
      timerFiredAfterShutdown = true;
    }
  }, 40);

  // Open an idle keep-alive connection first.
  const fastRes = await fetch(`${baseUrl}/fast`, {
    headers: { Connection: "keep-alive" },
  });
  assert.equal(fastRes.status, 200);
  await fastRes.json();

  const shutdown = createGracefulShutdown({
    server,
    closePool: async () => {
      events.push("pool.end");
    },
    stopTimers: () => {
      shutdownStarted = true;
      events.push("stopTimers");
      clearInterval(intervalId);
    },
    timeoutMs: 1000,
    onExit: (code) => {
      exitCodes.push(code);
    },
    logger: { log() {}, error() {} },
  });

  // Start an active request, trigger shutdown mid-flight, and verify full drain.
  const slowPromise = fetch(`${baseUrl}/slow`).then(async (res) => ({
    status: res.status,
    body: await res.json(),
  }));

  // Wait until /slow is genuinely active inside the server before triggering shutdown.
  await requestStarted;
  const startMs = Date.now();
  await shutdown("SIGTERM");
  const elapsedMs = Date.now() - startMs;
  const slowResult = await slowPromise;

  assert.equal(slowResult.status, 200);
  assert.deepEqual(slowResult.body, { ok: true });
  assert.deepEqual(exitCodes, [0]);
  assert.ok(events.indexOf("stopTimers") < events.indexOf("request.end"));
  assert.ok(events.indexOf("request.end") < events.indexOf("pool.end"));
  assert.ok(elapsedMs < 800, `Expected fast idle-socket close, took ${elapsedMs}ms`);

  await new Promise((r) => setTimeout(r, 60));
  assert.equal(timerFiredAfterShutdown, false);
});

test("GET /api/health returns 503 cleanly on database connection timeout without leaking details", async () => {
  const app = express();
  app.get(
    "/api/health",
    createHealthController({
      verifyDatabaseHealth: async () => {
        await new Promise((r) => setTimeout(r, 40));
        throw new Error("Connection terminated due to connection timeout");
      },
    }),
  );

  const server = await new Promise((resolve) => {
    const started = app.listen(0, "127.0.0.1", () => resolve(started));
  });
  const { port } = server.address();

  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`);
    const body = await res.json();
    assert.equal(res.status, 503);
    assert.deepEqual(body, {
      success: false,
      status: "degraded",
      database: "unavailable",
    });
  } finally {
    await new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
});
