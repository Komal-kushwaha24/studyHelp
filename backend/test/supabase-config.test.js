import test from "node:test";
import assert from "node:assert/strict";

import {
  STUDY_MATERIALS_BUCKET,
  createSupabaseClient,
  getSupabaseClient,
  validateSupabaseConfig,
} from "../src/config/supabase.js";

test("STUDY_MATERIALS_BUCKET defaults to study-materials", () => {
  assert.equal(STUDY_MATERIALS_BUCKET, "study-materials");
});

test("validateSupabaseConfig rejects missing or invalid configuration without leaking secrets", () => {
  assert.throws(
    () => validateSupabaseConfig("", "secret-key-value"),
    (error) =>
      error.message === "SUPABASE_URL is not configured." &&
      !error.message.includes("secret-key-value"),
  );

  assert.throws(
    () => validateSupabaseConfig("ftp://bad-url.example.com", "secret-key-value"),
    (error) =>
      error.message === "SUPABASE_URL must be a valid HTTP or HTTPS URL." &&
      !error.message.includes("bad-url") &&
      !error.message.includes("secret-key-value"),
  );

  assert.throws(
    () => validateSupabaseConfig("https://example.supabase.co", "   "),
    (error) =>
      error.message === "SUPABASE_SERVICE_ROLE_KEY is not configured." &&
      !error.message.includes("example.supabase.co"),
  );

  assert.throws(
    () =>
      validateSupabaseConfig(
        "https://secret-ref.supabase.co/rest/v1/",
        "secret-key-value",
      ),
    (error) =>
      error.message ===
        "SUPABASE_URL must be the Supabase project root URL without a path, query, or hash." &&
      !error.message.includes("secret-ref") &&
      !error.message.includes("secret-key-value"),
  );

  assert.throws(
    () =>
      validateSupabaseConfig(
        "https://secret-ref.supabase.co?foo=bar",
        "secret-key-value",
      ),
    (error) =>
      error.message ===
        "SUPABASE_URL must be the Supabase project root URL without a path, query, or hash." &&
      !error.message.includes("secret-ref"),
  );
});

test("validateSupabaseConfig strips trailing slash from project root URL", () => {
  const result = validateSupabaseConfig(
    "https://example-project.supabase.co/",
    "test-service-role-key",
  );
  assert.equal(result.url, "https://example-project.supabase.co");
});

test("createSupabaseClient initializes Storage-ready client with auth persistence disabled", () => {
  const dummyKey = "test-service-role-key-not-a-secret";
  const client = createSupabaseClient({
    url: "https://example-project.supabase.co",
    serviceRoleKey: dummyKey,
  });

  assert.equal(typeof client.storage?.from, "function");
  assert.equal(client.auth?.autoRefreshToken, false);
  assert.equal(client.auth?.persistSession, false);
});

test("getSupabaseClient throws credential-safe error when client is unconfigured", () => {
  assert.throws(
    () => getSupabaseClient(null),
    (error) =>
      error.message ===
      "SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not configured.",
  );
});
