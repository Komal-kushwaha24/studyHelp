import test from "node:test";
import assert from "node:assert/strict";

import { registrationSchema } from "../src/validation/registration.schema.js";
import { validateRequest } from "../src/middleware/validate.js";

test("accepts valid registration data", () => {
  const result = registrationSchema.safeParse({
    name: "John Doe",
    email: "john@example.com",
    password: "StrongPassword123",
  });

  assert.equal(result.success, true);
  assert.deepEqual(result.data, {
    name: "John Doe",
    email: "john@example.com",
    password: "StrongPassword123",
  });
});

test("rejects missing name", () => {
  const result = registrationSchema.safeParse({
    email: "john@example.com",
    password: "StrongPassword123",
  });

  assert.equal(result.success, false);
  assert.equal(result.error.issues[0].path[0], "name");
});

test("rejects an empty name", () => {
  const result = registrationSchema.safeParse({
    name: "   ",
    email: "john@example.com",
    password: "StrongPassword123",
  });

  assert.equal(result.success, false);
});

test("trims surrounding name whitespace", () => {
  const result = registrationSchema.safeParse({
    name: "  John Doe  ",
    email: "john@example.com",
    password: "StrongPassword123",
  });

  assert.equal(result.success, true);
  assert.equal(result.data.name, "John Doe");
});

test("rejects an invalid email", () => {
  const result = registrationSchema.safeParse({
    name: "John Doe",
    email: "not-an-email",
    password: "StrongPassword123",
  });

  assert.equal(result.success, false);
  assert.equal(result.error.issues[0].path[0], "email");
});

test("trims and normalizes email to lowercase", () => {
  const result = registrationSchema.safeParse({
    name: "John Doe",
    email: "  JOHN.DOE@Example.COM ",
    password: "StrongPassword123",
  });

  assert.equal(result.success, true);
  assert.equal(result.data.email, "john.doe@example.com");
});

test("rejects an empty password", () => {
  const result = registrationSchema.safeParse({
    name: "John Doe",
    email: "john@example.com",
    password: "",
  });

  assert.equal(result.success, false);
});

test("accepts an 8-character minimum-length password", () => {
  const result = registrationSchema.safeParse({
    name: "John Doe",
    email: "john@example.com",
    password: "ValidPass",
  });

  assert.equal(result.success, true);
});

test("rejects a password below the minimum length", () => {
  const result = registrationSchema.safeParse({
    name: "John Doe",
    email: "john@example.com",
    password: "1234567",
  });

  assert.equal(result.success, false);
});

test("rejects a password over 72 UTF-8 bytes", () => {
  const result = registrationSchema.safeParse({
    name: "John Doe",
    email: "john@example.com",
    password: "a".repeat(73),
  });

  assert.equal(result.success, false);
  assert.equal(
    result.error.issues.some((issue) =>
      issue.message.includes("72-byte"),
    ),
    true,
  );
});

test("enforces Unicode password byte length", () => {
  const result = registrationSchema.safeParse({
    name: "John Doe",
    email: "john@example.com",
    password: "\u00E9".repeat(37),
  });

  assert.equal(result.success, false);
  assert.equal(
    result.error.issues.some((issue) =>
      issue.message.includes("72-byte"),
    ),
    true,
  );
});

test("rejects unexpected privileged fields", () => {
  for (const field of ["id", "passwordHash", "role", "isAdmin", "createdAt"]) {
    const result = registrationSchema.safeParse({
      name: "John Doe",
      email: "john@example.com",
      password: "StrongPassword123",
      [field]: "untrusted",
    });

    assert.equal(result.success, false);
  }
});

test("rejects invalid data types", () => {
  const result = registrationSchema.safeParse({
    name: 123,
    email: ["john@example.com"],
    password: false,
  });

  assert.equal(result.success, false);
  assert.equal(result.error.issues.length >= 3, true);
});

test("validation middleware replaces normalized body data", () => {
  const middleware = validateRequest(registrationSchema);
  const req = {
    body: {
      name: "  John Doe ",
      email: " JOHN@Example.COM ",
      password: "StrongPassword123",
    },
  };
  let nextCalled = false;

  middleware(req, {}, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
  assert.equal(req.body.name, "John Doe");
  assert.equal(req.body.email, "john@example.com");
});

test("validation middleware returns a structured 400 response", () => {
  const middleware = validateRequest(registrationSchema);
  const req = {
    body: {
      name: "",
      email: "invalid",
      password: "SubmittedSecretThatMustNotLeak",
    },
  };
  let statusCode;
  let responseBody;
  const res = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(body) {
      responseBody = body;
      return this;
    },
  };

  middleware(req, res, () => {
    assert.fail("next should not be called");
  });

  assert.equal(statusCode, 400);
  assert.equal(responseBody.success, false);
  assert.equal(responseBody.message, "Validation failed");
  assert.equal(Array.isArray(responseBody.errors), true);
  assert.equal(responseBody.errors.length >= 2, true);
  assert.equal(
    JSON.stringify(responseBody).includes("SubmittedSecretThatMustNotLeak"),
    false,
  );
});

test("unexpected middleware values are passed to next", () => {
  class UnexpectedSchema {
  }

  assert.throws(
    () => validateRequest(new UnexpectedSchema()),
    TypeError,
  );
});

test("unexpected validation errors are passed to next", () => {
  const throwingSchema = registrationSchema;
  const originalSafeParse = throwingSchema.safeParse;
  throwingSchema.safeParse = () => {
    throw new Error("Unexpected validation failure");
  };

  try {
    const middleware = validateRequest(throwingSchema);
    const req = { body: {} };
    let receivedError;

    middleware(req, {}, (error) => {
      receivedError = error;
    });

    assert.match(receivedError.message, /Unexpected validation failure/);
  } finally {
    throwingSchema.safeParse = originalSafeParse;
  }
});
