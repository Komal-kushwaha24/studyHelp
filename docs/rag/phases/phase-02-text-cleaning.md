# Phase 2 — Text Cleaning & Normalization

**Status:** Done and unit-tested (`2026-12-28`, `155 / 155` backend tests passing)

---

## What this phase does (in plain English)

When we read text out of a PDF in Phase 1, the text is messy. It has broken words across lines, weird symbols like `ﬁ`, invisible junk characters, extra spaces, and the same header or footer repeated on every page.

Phase 2 cleans each page **without losing its page number, formulas, code indentation, or real headings**.

```text
Phase 1 output (raw pages)
  -> textCleaning.service.js
Phase 2 output (clean pages, same pageNumber values)
```

---

## Before vs. After example

**Raw text from Phase 1:**
```text
CS301 Operating Systems
1.   Deﬁnition  of  Flow
Algorithm uses algo-
rithms.



T(n) <= O(n log n) -> ∑ x_i
    if (x > 0) {
        return x -
y;
    }
Notes - Page 1 of 4
```

**Clean text after Phase 2:**
```text
1. Definition of Flow
Algorithm uses algorithms.

T(n) <= O(n log n) -> ∑ x_i
    if (x > 0) {
        return x -
y;
    }
```

Notice what stayed safe:
- `T(n) <= O(n log n) -> ∑ x_i` (math symbols kept)
- `    if (x > 0) {` (code indentation kept)
- `return x -\ny;` (subtraction NOT wrongly joined)
- `"Notes - Page 1 of 4"` and repeated top header removed (only when the PDF has 4+ pages and the line repeats on 60%+ of pages)

---

## Why custom deterministic JS cleaning (and not the alternatives)

| Option | Pros | Cons | Why chosen / skipped |
| --- | --- | --- | --- |
| **Custom deterministic JS cleaner (chosen)** | Free (\$0 API cost), runs in milliseconds, 100% repeatable and easy to unit test, keeps academic notation safe. | Simple rules can miss unusual multi-line or changing headers. | Gives clean text safely with zero cost or hallucination risk. |
| **Skip cleaning (pass raw PDF text)** | Zero code to maintain, zero chance of deleting real words. | Broken words (`algo-\nrithm`) hurt matching and repeated headers waste chunk tokens. | Skipped because basic PDF noise hurts search quality and wastes tokens. |
| **Use an LLM to clean every page** | Can fix messy layouts and tables well. | Slow, expensive on whole textbooks, and can accidentally rewrite or hallucinate academic text. | Skipped — cleaning text should be predictable and free, never guessed. |

**Key trade-off:** We keep rules **conservative** — leaving a little harmless noise behind is much safer than writing aggressive regexes that delete formulas, code, or headings like `Theorem 1`.

---

## How it works step by step

File: [textCleaning.service.js](../../../backend/src/services/rag/textCleaning.service.js)

1. **Fix line endings & Unicode:** Turns `\r\n` / `\r` into `\n` and applies `.normalize("NFC")`.
2. **Fix PDF ligatures:** Converts `ﬀ`, `ﬁ`, `ﬂ`, `ﬃ`, `ﬄ`, `ﬅ`, `ﬆ` back to normal letters (`ff`, `fi`, `fl`, etc.).
3. **Remove invisible junk:** Turns non-breaking spaces into normal spaces and deletes zero-width and control characters (keeps `\n` and `\t`).
4. **Tidy spaces without breaking code:** Removes trailing spaces at the end of lines and collapses extra spaces inside prose, while leaving **leading indentation** untouched.
5. **Rejoin broken hyphenated words safely:** Joins `algo-\nrithm` → `algorithm`, only when a letter is followed by `-\n` and a lowercase letter. Leaves `Self-\nAttention`, `- bullet`, and `x -\ny` alone.
6. **Remove repeated headers and footers carefully:**
   - Skips PDFs with **1–3 pages** completely.
   - Only looks at the **top 2 non-empty lines** (header) and **bottom 2 non-empty lines** (footer), with zero overlap on short pages.
   - Only deletes a line if it appears in the **same zone** on at least **60%** of pages.
   - Matches page-number patterns (`Page 1 of 4`, `2/4`, `Footer - 3`) without blurring real headings like `Theorem 1`, `Theorem 2`, `Theorem 3`.
7. **Collapse huge blank gaps:** Turns 3+ empty lines into a single blank line (`\n\n`).
8. **Keep every page entry:** Recalculates `charCount` (non-whitespace chars). Even if a page becomes empty after removing a header, the entry stays with its original `pageNumber` so later page citations stay exact.

---

## Files changed

- **Added:** [textCleaning.service.js](../../../backend/src/services/rag/textCleaning.service.js)
  - `createTextCleaner({ minPagesForHeaderFooter, headerFooterFrequency })` — lets tests or future configs override defaults (`4` pages, `0.6` frequency).
  - `cleanExtractedPages(pages)` — default ready-to-use function.
- **Added:** [text-cleaning.test.js](../../../backend/test/text-cleaning.test.js) — `7` unit tests.

### Return shape

```js
{
  pages: [{ pageNumber: 1, text: "...", charCount: 42 }],
  totalCharCount: 42,
  stats: {
    removedControlChars: 2,
    normalizedLigatures: 1,
    joinedHyphenWords: 1,
    removedHeaderFooterLines: 8,
  },
}
```

*(No database changes, no new packages, no API changes, no new `.env` keys.)*

---

## Real bug caught & fixed during testing

Our first draft replaced **every** digit in a candidate header line with `#` to match page numbers.
- **What went wrong:** `"Body 1"`, `"Body 2"`, `"Body 3"`, `"Body 4"` (or `"Theorem 1"` .. `"Theorem 4"`) all turned into the same fingerprint and got deleted!
- **Fix:** Normalize only **real page-number patterns** (`page 1 of 4`, `2/4`, trailing `- 3` / `| 3`), and exclude header-zone lines from the footer zone on short 1–2 line pages.
- **Proof:** Added a dedicated test verifying `Theorem 1..4` stay intact while `Footer - 1..4` is removed.

---

## Tests actually run

- **Command:** `Push-Location backend; npm test; Pop-Location` (`Node v25.2.1`)
- **Result:** **`155 / 155` passed, `0` failed (`4.93s`)** (`148` previous tests + `7` new cleaning tests):
  1. Line endings, ligatures, control chars, extra spaces, math symbols, code indent, and `x -\ny` preserved
  2. Repeated headers/footers removed on 4-page PDF without touching matching words inside body text
  3. Skips header/footer removal on 1–3 page PDFs
  4. Keeps empty page entry with its original `pageNumber` after chrome removal
  5. Custom frequency threshold (`0.75`) works and invalid non-array input throws `TypeError`
  6. `Theorem 1..4` headings stay intact while `Footer - 1..4` is deleted
  7. `Self-\nAttention` (uppercase continuation) is NOT wrongly merged

---

## Current limits (honest notes)

- Runs only on in-memory page arrays right now — connected to the real upload/ingestion flow in Phase 6.
- Multi-line or very inconsistent headers (e.g., changing chapter titles on every even page) may remain; we can refine only if Phase 9 testing shows they hurt search quality.
- Complex multi-column layouts or messy tables come from extraction order, not text cleaning.

---

## Quick interview recap (60 seconds)

> *"After Phase 1 pulls raw 1-indexed pages out of a PDF, Phase 2 cleans them with a small deterministic JavaScript module (`textCleaning.service.js`). It fixes PDF noise like `ﬁ` ligatures, invisible control characters, broken line wraps (`algo-\nrithm`), and repeated headers/footers—while keeping math symbols, leading code indentation, and exact page numbers safe. Two careful details: it skips header removal on short 1–3 page PDFs, and it only normalizes real page-number patterns (`Page 1 of 4`, `- 3`) so headings like `Theorem 1` and `Theorem 2` don't get deleted by mistake. It returns cleanup stats alongside the cleaned pages and passed 7 unit tests (155/155 backend suite)."*
