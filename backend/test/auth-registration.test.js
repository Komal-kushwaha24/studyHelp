import test from "node:test";
import assert from "node:assert/strict";

import { createRegisterController } from "../src/controllers/auth.controller.js";
import { errorHandler } from "../src/middleware/errorHandler.js";
import { validateRequest } from "../src/middleware/validate.js";
import { registrationSchema } from "../src/validation/registration.schema.js";

function createResponse() {
  return {
    statusCode: null,
    body: null,
    headersSent: false,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

test("successful registration hashes and inserts the normalized user", async () => {
  const calls = [];
  const register = createRegisterController({
    executeQuery: async (sql, params) => {
      calls.push({ sql, params });
      if (sql.includes("SELECT id")) {
        return [];
      }

      return [{
        id: "test-user-id",
        name: params[0],
        email: params[1],
        created_at: "2026-12-14T00:00:00Z",
      }];
    },
    createPasswordHash: async (password) => {
      assert.equal(password, "StrongPassword123");
      return "$2b$test-password-hash";
    },
  });

  const req = {
    body: {
      name: "John Doe",
      email: "john@example.com",
      password: "StrongPassword123",
    },
  };
  const res = createResponse();
  let nextError;

  await register(req, res, (error) => {
    nextError = error;
  });

  assert.equal(nextError, undefined);
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.success, true);
  assert.equal(res.body.user.email, "john@example.com");
  assert.equal("passwordHash" in res.body.user, false);
  assert.equal("password" in res.body.user, false);
  assert.equal(
    JSON.stringify(res.body).includes("$2b$test-password-hash"),
    false,
  );
  assert.equal(calls[1].params[2], "$2b$test-password-hash");
  assert.equal(calls[1].params[0], "John Doe");
  assert.equal(calls[1].params[1], "john@example.com");
});

test("invalid registration input returns structured 400 response", () => {
  const middleware = validateRequest(registrationSchema);
  const req = {
    body: {
      name: "",
      email: "invalid",
      password: "",
    },
  };
  const res = createResponse();

  middleware(req, res, () => {
    assert.fail("next should not be called");
  });

  assert.equal(res.statusCode, 400);
  assert.equal(res.body.success, false);
  assert.equal(res.body.message, "Validation failed");
  assert.equal(Array.isArray(res.body.errors), true);
});

test("duplicate email is handled as HTTP 409", async () => {
  const register = createRegisterController({
    executeQuery: async (sql) =>
      sql.includes("SELECT id") ? [{ id: "existing-user-id" }] : [],
    createPasswordHash: async () => "$2b$test-password-hash",
  });
  const req = {
    body: {
      name: "John Doe",
      email: "john@example.com",
      password: "StrongPassword123",
    },
  };
  const res = createResponse();
  let receivedError;

  await register(req, res, (error) => {
    receivedError = error;
  });

  assert.equal(receivedError.code, "23505");
  errorHandler(receivedError, req, res, () => {
    assert.fail("duplicate error should not be forwarded");
  });
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.message, "Email is already registered.");
});

test("concurrent duplicate insert is mapped to HTTP 409", async () => {
  const register = createRegisterController({
    executeQuery: async (sql) => {
      if (sql.includes("SELECT id")) {
        return [];
      }

      const error = new Error("duplicate key value violates users_email_unique_idx");
      error.code = "23505";
      throw error;
    },
    createPasswordHash: async () => "$2b$test-password-hash",
  });
  const req = {
    body: {
      name: "John Doe",
      email: "john@example.com",
      password: "StrongPassword123",
    },
  };
  const res = createResponse();
  let receivedError;

  await register(req, res, (error) => {
    receivedError = error;
  });

  errorHandler(receivedError, req, res, () => {
    assert.fail("duplicate error should not be forwarded");
  });

  assert.equal(res.statusCode, 409);
  assert.equal(JSON.stringify(res.body).includes("users_email_unique_idx"), false);
});

test("unexpected database errors return safe HTTP 500", async () => {
  const register = createRegisterController({
    executeQuery: async (sql) => {
      if (sql.includes("SELECT id")) {
        return [];
      }
      throw new Error("secret database host and SQL");
    },
    createPasswordHash: async () => "$2b$test-password-hash",
  });
  const req = {
    body: {
      name: "John Doe",
      email: "john@example.com",
      password: "StrongPassword123",
    },
  };
  const res = createResponse();
  let receivedError;

  await register(req, res, (error) => {
    receivedError = error;
  });

  errorHandler(receivedError, req, res, () => {
    assert.fail("unexpected error should be handled");
  });

  assert.equal(res.statusCode, 500);
  assert.equal(res.body.message, "An unexpected error occurred.");
  assert.equal(JSON.stringify(res.body).includes("secret database"), false);
});

test("error handler forwards errors after headers are sent", () => {
  const res = createResponse();
  res.headersSent = true;
  let forwardedError;

  errorHandler(
    new Error("Unexpected"),
    {},
    res,
    (error) => {
      forwardedError = error;
    },
  );

  assert.equal(forwardedError.message, "Unexpected");
});
