/**
 * Shared AI helper utilities reused across Quiz, Flashcards, and future
 * document-grounded generators so prompt escaping, token accounting, and
 * duplicate-generation guards stay consistent in one place.
 */

/**
 * Neutralize both opening and closing XML-style fence tags inside untrusted
 * PDF text (case-insensitive, allowing optional whitespace or attributes) so
 * document text cannot break out of `<document_context>...</document_context>`.
 *
 * @param {unknown} text
 * @param {string} [tagName="document_context"]
 * @returns {string}
 */
export function neutralizeBoundaryTags(text, tagName = "document_context") {
  const safeTag = String(tagName).replace(/[^a-zA-Z0-9_-]/g, "");
  if (!safeTag) return String(text ?? "");
  const pattern = new RegExp(`<(\\/)?\\s*${safeTag}(?=[\\s/>])[^>]*>`, "gi");
  return String(text ?? "").replace(pattern, (_match, isClosing) =>
    isClosing ? `&lt;/${safeTag}&gt;` : `&lt;${safeTag}&gt;`,
  );
}

/**
 * Sum nullable SDK token counters across retry attempts without ever
 * fabricating counts when a provider omits usage metadata.
 *
 * @param {{
 *   inputTokens: number | null,
 *   outputTokens: number | null,
 *   thoughtsTokenCount: number | null,
 *   totalTokens: number | null,
 * }} current
 * @param {Record<string, unknown> | null | undefined} nextUsage
 */
export function accumulateTokenUsage(current, nextUsage) {
  if (!nextUsage || typeof nextUsage !== "object") return current;

  const addNullable = (a, b) => {
    if (typeof b === "number" && Number.isFinite(b)) {
      return (typeof a === "number" ? a : 0) + b;
    }
    return a;
  };

  const nextInput = nextUsage.inputTokens ?? nextUsage.promptTokenCount;
  const nextOutput = nextUsage.outputTokens ?? nextUsage.candidatesTokenCount;
  const nextThoughts = nextUsage.thoughtsTokenCount;
  const nextTotal = nextUsage.totalTokens ?? nextUsage.totalTokenCount;

  return {
    inputTokens: addNullable(current.inputTokens, nextInput),
    outputTokens: addNullable(current.outputTokens, nextOutput),
    thoughtsTokenCount: addNullable(current.thoughtsTokenCount, nextThoughts),
    totalTokens: addNullable(current.totalTokens, nextTotal),
  };
}

/**
 * Zero-migration in-process concurrency guard to prevent double-clicks from
 * triggering duplicate simultaneous Gemini generation calls for the same key.
 * Single-instance deployments only; distributed setups should back this with
 * a database lease or shared lock.
 */
export function createInFlightGuard() {
  const activeKeys = new Set();

  return {
    tryAcquire(key) {
      if (activeKeys.has(key)) {
        return false;
      }
      activeKeys.add(key);
      return true;
    },
    release(key) {
      activeKeys.delete(key);
    },
    has(key) {
      return activeKeys.has(key);
    },
  };
}
