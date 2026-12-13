import test from "node:test";
import assert from "node:assert/strict";

import { hashPassword, verifyPassword } from "../src/utils/password.js";

test("generates a bcrypt hash", async () => {
  const hash = await hashPassword("test-password");

  assert.equal(typeof hash, "string");
  assert.match(hash, /^\$2[aby]\$/);
});

test("verifies the correct password", async () => {
  const hash = await hashPassword("test-password");

  assert.equal(await verifyPassword("test-password", hash), true);
});

test("rejects an incorrect password", async () => {
  const hash = await hashPassword("test-password");

  assert.equal(await verifyPassword("wrong-password", hash), false);
});

test("uses a different salt for repeated hashes", async () => {
  const firstHash = await hashPassword("test-password");
  const secondHash = await hashPassword("test-password");

  assert.notEqual(firstHash, secondHash);
});

test("rejects an empty password", async () => {
  await assert.rejects(hashPassword(""));
  await assert.rejects(verifyPassword("", "$2b$12$invalid"));
});

test("rejects invalid password types", async () => {
  await assert.rejects(hashPassword(null), TypeError);
  await assert.rejects(verifyPassword(123, "$2b$12$invalid"), TypeError);
});

test("rejects passwords exceeding 72 UTF-8 bytes", async () => {
  await assert.rejects(
    hashPassword("a".repeat(73)),
    (error) => error instanceof RangeError,
  );
  await assert.rejects(
    verifyPassword("a".repeat(73), "$2b$12$invalid"),
    (error) => error instanceof RangeError,
  );
});

test("counts Unicode passwords by UTF-8 bytes", async () => {
  const asciiAtLimit = "a".repeat(72);
  const unicodeOverLimit = "\u00E9".repeat(37); // 74 UTF-8 bytes

  assert.equal(typeof await hashPassword(asciiAtLimit), "string");
  await assert.rejects(
    hashPassword(unicodeOverLimit),
    (error) => error instanceof RangeError,
  );
});

test("returns false for an invalid stored hash", async () => {
  assert.equal(await verifyPassword("test-password", "not-a-bcrypt-hash"), false);
  assert.equal(await verifyPassword("test-password", ""), false);
});

test("validates invalid stored hash types", async () => {
  await assert.rejects(
    verifyPassword("test-password", null),
    TypeError,
  );
});

test("uses configurable bcrypt cost", async () => {
  const previousCost = process.env.BCRYPT_COST;
  process.env.BCRYPT_COST = "10";

  try {
    const hash = await hashPassword("test-password");
    assert.match(hash, /^\$2[aby]\$10\$/);
  } finally {
    if (previousCost === undefined) {
      delete process.env.BCRYPT_COST;
    } else {
      process.env.BCRYPT_COST = previousCost;
    }
  }
});

test("uses the default bcrypt cost of 12", async () => {
  const previousCost = process.env.BCRYPT_COST;
  delete process.env.BCRYPT_COST;

  try {
    const hash = await hashPassword("test-password");
    assert.match(hash, /^\$2[aby]\$12\$/);
  } finally {
    if (previousCost !== undefined) {
      process.env.BCRYPT_COST = previousCost;
    }
  }
});
