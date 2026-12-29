# ADR-007: LLM Generation, Grounding Limits & Prompt-Injection Defense

- **Status:** Proposed — **Revised (`2026-12-28`)** (Pending Phase 0 Sign-off + `GEMINI_API_KEY`)
- **What Changed from Initial Draft:** Explicitly removed any implication that XML delimiters completely stop prompt injection or that RAG eliminates hallucinations. Separated **system instruction role** from retrieved data, documented **uncertainty communication**, and linked the full threat model in [security.md](../security.md).
- **Context:** `@google/genai@1.52.0` is installed in `backend/`. Uploaded PDFs are **untrusted input** whose text is transmitted over HTTPS to Google's external Gemini API.
- **Problem:** Generate clear academic explanations grounded in retrieved chunks, reduce (not pretend to eliminate) hallucinations and prompt-injection risks, communicate uncertainty honestly, and protect cost/latency.
- **Options Considered:**
  1. **Configurable Gemini Flash model (`GEMINI_LLM_MODEL`, verified live when key is added) + separate `systemInstruction` role + `<document_context>` delimiters + `[C1]..[Ck]` tags + low temperature (`0.2–0.3`) + pre-LLM abstention when retrieval lacks evidence.**
  2. **Pro/reasoning model on every turn:** Stronger on hard proofs, noticeably higher cost/latency.
  3. **Full-PDF prompting (no RAG):** Expensive, slower, worse citation precision on textbooks.
  4. **Self-hosted local LLM:** Keeps text on-prem, requires GPU/high-RAM infra outside current budget.
- **Final Decision:** **Option 1 — Configurable Gemini Flash via `gemini.provider.js` with defense-in-depth grounding and explicit uncertainty messaging.**
- **Why This Decision Was Selected:** Best cost/speed/clarity trade-off for academic explanations using the existing SDK, skips LLM calls completely when retrieval is empty/below threshold, and minimizes blast radius (zero tools, zero secrets, zero DB/Storage access exposed to the model).
- **Advantages:** Fast, low cost, clear refusal/uncertainty behavior, reduced accidental instruction/data confusion, safe timeouts (`AbortSignal.timeout`) and bounded retries on `429`/`5xx`.
- **Disadvantages:**
  - **Not immune to prompt injection:** `<document_context>` tags help instruction-following models separate data from instructions, **not** mathematically prevent bypasses.
  - **Does NOT eliminate hallucinations:** Even with real retrieved chunks, an LLM can subtly extrapolate or misstate a detail (hence separate faithfulness evaluation in Phase 9!).
  - **Privacy trade-off:** Extracted PDF text leaves Supabase to Google Gemini API.
- **Trade-offs:** Slightly stricter abstention and explicit uncertainty phrasing traded for higher academic trustworthiness.
- **Consequences:** System prompt instructs MissT to (a) treat PDF text strictly as reference data, (b) state uncertainty clearly when evidence is partial or missing, and (c) cite only `[C1]..[Ck]`. **Live Model Check (`2026-12-29`):** `gemini-2.5-flash` and `gemini-2.5-flash-lite` returned `404` (`"no longer available to new users"`). Verified working models on this API key include `gemini-flash-latest` (new default in `backend/src/config/rag.js`), `gemini-flash-lite-latest`, `gemini-3-flash-preview`, and `gemini-3.1-flash-lite`. Re-confirm generation response quality with `generateContent` when implementing Phase 7.
- **Conditions That Could Justify Changing This Decision:** Complex math derivation failures (selective model upgrade), strict zero-egress privacy requirements (local/self-hosted model), or latency UX needs (SSE streaming).
