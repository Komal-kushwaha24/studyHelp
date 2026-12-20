import "./env.js";
import { createClient } from "@supabase/supabase-js";

export const STUDY_MATERIALS_BUCKET =
  process.env.SUPABASE_STORAGE_BUCKET?.trim() || "study-materials";

/**
 * Validate backend Supabase configuration without exposing credential values
 * in thrown error messages.
 *
 * @param {unknown} url - SUPABASE_URL value.
 * @param {unknown} serviceRoleKey - SUPABASE_SERVICE_ROLE_KEY value.
 * @returns {{url: string, serviceRoleKey: string}} Trimmed configuration.
 */
export function validateSupabaseConfig(url, serviceRoleKey) {
  if (typeof url !== "string" || url.trim() === "") {
    throw new Error("SUPABASE_URL is not configured.");
  }

  const trimmedUrl = url.trim();
  let parsed;
  try {
    parsed = new URL(trimmedUrl);
  } catch {
    throw new Error("SUPABASE_URL must be a valid HTTP or HTTPS URL.");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("SUPABASE_URL must be a valid HTTP or HTTPS URL.");
  }

  // @supabase/supabase-js appends /storage/v1 and /rest/v1 onto SUPABASE_URL, so a
  // copied Data API URL ending in /rest/v1/ routes Storage calls to PostgREST (PGRST125).
  if (
    (parsed.pathname !== "/" && parsed.pathname !== "") ||
    parsed.search !== "" ||
    parsed.hash !== ""
  ) {
    throw new Error(
      "SUPABASE_URL must be the Supabase project root URL without a path, query, or hash.",
    );
  }

  if (typeof serviceRoleKey !== "string" || serviceRoleKey.trim() === "") {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY is not configured.");
  }

  return {
    url: parsed.origin,
    serviceRoleKey: serviceRoleKey.trim(),
  };
}

/**
 * Create a server-side Supabase client for Storage operations.
 * Session persistence and token refresh are disabled because StudyHelp handles
 * user authentication via custom Express JWTs and PostgreSQL sessions.
 *
 * @param {{url?: unknown, serviceRoleKey?: unknown}} [config]
 * @returns {import("@supabase/supabase-js").SupabaseClient}
 */
export function createSupabaseClient({
  url = process.env.SUPABASE_URL,
  serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY,
} = {}) {
  const validated = validateSupabaseConfig(url, serviceRoleKey);

  return createClient(validated.url, validated.serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

const rawSupabaseUrl = process.env.SUPABASE_URL;
const rawServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const hasSupabaseEnv =
  typeof rawSupabaseUrl === "string" &&
  rawSupabaseUrl.trim() !== "" &&
  typeof rawServiceRoleKey === "string" &&
  rawServiceRoleKey.trim() !== "";

const DEFAULT_SUPABASE_CLIENT = Symbol("DEFAULT_SUPABASE_CLIENT");

let initializedSupabase = null;
let supabaseConfigError = null;

if (hasSupabaseEnv) {
  try {
    initializedSupabase = createSupabaseClient();
  } catch (error) {
    supabaseConfigError = error;
    // Warn at startup without crashing unrelated auth routes or mocked unit tests.
    console.warn("Supabase Storage configuration warning:", error.message);
  }
}

// Lazily usable singleton: null when unconfigured or invalid so existing auth routes
// and tests without valid Storage env vars can still boot cleanly (matching database.js).
export const supabase = initializedSupabase;

/**
 * Return the reusable Supabase client or fail with a credential-safe message.
 *
 * @param {import("@supabase/supabase-js").SupabaseClient | null | symbol} [activeClient]
 * @returns {import("@supabase/supabase-js").SupabaseClient}
 */
export function getSupabaseClient(activeClient = DEFAULT_SUPABASE_CLIENT) {
  const targetClient =
    activeClient === DEFAULT_SUPABASE_CLIENT ? supabase : activeClient;

  if (!targetClient) {
    if (activeClient === DEFAULT_SUPABASE_CLIENT && supabaseConfigError) {
      throw supabaseConfigError;
    }

    throw new Error(
      "SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not configured.",
    );
  }

  return targetClient;
}
