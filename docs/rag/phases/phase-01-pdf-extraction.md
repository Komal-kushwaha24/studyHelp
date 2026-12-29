# Phase 1 — PDF Text Extraction & Page Metadata

**Status:** Done and unit-tested (`2026-12-28`, `148 / 148` at end of Phase 1)

---

## 1. What this phase does (in plain English)

Before StudyHelp can search or answer questions from an uploaded PDF, it needs to:
1. Download the PDF bytes from our private Supabase Storage bucket (`study-materials`).
2. Pull readable text out of the PDF **one page at a time**, keeping each page's exact 1-based `pageNumber`.

```text
Supabase Storage (private study-materials bucket)
  -> storage.provider.js : downloadDocumentBuffer(storagePath) -> Buffer
  -> pdfExtraction.service.js : extractPdfPages(buffer)
  -> { pageCount, pages: [{ pageNumber, text, charCount }], totalCharCount, metadata }
```

This phase returns **raw text only**. Cleaning happens separately in [Phase 2](phase-02-text-cleaning.md) so each step stays small, easy to debug, and easy to test.

---

## 2. Why a PDF is harder than reading a `.txt` file

- A PDF does **not** store plain paragraphs. Internally it stores drawing instructions like: *"pick Helvetica, size 12, move to x=72 y=720, draw `(Hello)`"*.
- **Born-digital PDFs** (exported from Word, Google Docs, LaTeX, PPT) contain real text operators, so libraries can read the text directly.
- **Scanned PDFs** (photos/scans of paper notes) contain only images with no text layer. Reading text gives an empty string unless OCR is added later.

---

## 3. Why we chose `unpdf@3.1.0` (and not the alternatives)

| Option | What's good about it | Why we picked / didn't pick it |
| --- | --- | --- |
| **`unpdf@3.1.0` (chosen)** | Pure ES module wrapper around PDF.js. **`0` runtime dependencies**, no native C++/canvas installs on Windows or cloud servers. Gives clean per-page array output (`extractText(pdf, { mergePages: false })`). Also includes `inspectPages()`, `extractOutline()`, and `extractTextItems()`. | Best balance of clean per-page API, easy setup, zero native build pain, and enough power for academic PDFs. |
| **`pdfjs-dist` (direct)** | Raw Mozilla PDF.js with full low-level control over page streams, fonts, rendering, and coordinates. | Too much setup boilerplate for Node (workers, CMaps, font paths, frequent breaking upgrades) for what we need right now. Since `unpdf` sits behind our own adapter file, we can switch later by editing only `pdfExtraction.service.js`. |
| **`pdf-parse`** | Very short API — one function call returns `{ text, numpages, info }`. | Built primarily for dumping the whole PDF into one big text string. Harder to maintain clean, strict per-page text boundaries without extra hooks/workarounds. |

**Key trade-off:** We trade slightly less raw PDF.js internal access for dramatically cleaner code, zero native build failures on Windows/Linux, and faster setup.

---

## 4. Every important design choice (and why we made it)

| Choice in Code | Why it matters | What goes wrong without it |
| --- | --- | --- |
| **Separate `storage.provider.js`** | Keeps Supabase Storage SDK calls out of the PDF parser and out of Express controllers. | Testing PDF parsing would require mocking Supabase everywhere, and swapping storage later would touch extraction logic. |
| **Separate `pdfExtraction.service.js`** | Isolates `unpdf` behind our own return shape and typed errors. | If `unpdf` ever changes its API or we switch to `pdfjs-dist`, every caller would break. |
| **1-indexed `pages[]` array** | Preserves exact `pageNumber` (`1, 2, 3...`) for every page. | Flattening the whole PDF into one string makes `"Source: Page 7"` citations impossible later. |
| **Copy `Buffer` to plain `Uint8Array`** | `new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength).slice()` creates an independent copy. | PDF.js can reject Node `Buffer` subclasses or detach the caller's underlying `ArrayBuffer`. |
| **Open one `PDFDocumentProxy` (`getDocumentProxy`)** | Parses the PDF **once** and reuses the handle for `numPages`, `extractText`, optional `inspectPages`, and `getMeta`. | Passing the raw buffer into each helper separately would parse the same PDF 2–3 times. |
| **Check `numPages > 200` *before* `extractText`** | Stops giant PDFs immediately after reading the page tree header. | Extracting text from a 1,000-page PDF first could spike RAM before rejecting it. |
| **Verify `rawPages.length === pageCount`** | Guarantees every page lines up with its true 1-based page number. | A partial/broken parse could silently shift page numbers by 1 and produce wrong citations. |
| **Lazy `inspectPages()` only when text is empty** | Born-digital PDFs skip image-decoder loading completely; only textless PDFs pay the extra check to tell *scanned image* apart from *blank page*. | Calling `inspectPages()` on every PDF slows down normal textbooks for no reason. |
| **Best-effort `getMeta()` (`try/catch`)** | Optional fields (`Title`, `Author`, etc.) default to `null` if metadata is broken. | A readable textbook with a malformed XMP header would wrongly fail completely. |
| **`await pdf.destroy()` in `finally`** | Releases PDF.js memory even when an error is thrown mid-parse. | Repeated failed/large uploads gradually leak RAM. |
| **Typed errors (`InvalidPdfError`, `EmptyPdfError`, `ScannedPdfError`, `PdfLimitError`)** | Downstream ingestion knows *why* parsing failed and can save a clean, safe message for the student. | Generic `"Something failed"` messages hide whether the user uploaded a corrupt PDF, an empty PDF, or a scanned image. |
| **Factory DI (`createPdfExtractor`, `createStorageProvider`)** | Lets tests inject fake proxies/clients cleanly without touching real Supabase Storage. | Hardcoding singletons makes edge-case tests (`PasswordException`, `destroy()`, page-limit hit) painful to write. |

---

## 5. Step-by-step data flow

1. `storage.provider.js` downloads `storagePath` from private bucket `study-materials`, converts `Blob` / `ArrayBuffer` / `Uint8Array` / `Buffer` into a Node `Buffer`, and rejects blank keys or empty downloads (`StorageDownloadError` keeps `statusCode`).
2. `pdfExtraction.service.js`:
   - Rejects non-binary inputs (`InvalidPdfError`), `0`-byte files (`EmptyPdfError`), and files `> 20 MB` (`PdfLimitError`).
   - Copies bytes to a standalone `Uint8Array`.
   - Opens `pdf = await getProxy(bytes)` (maps `PasswordException` or corrupt parse failures to `InvalidPdfError`).
   - Checks `pageCount === 0` (`EmptyPdfError`) and `pageCount > 200` (`PdfLimitError`).
   - Calls `extractText(pdf, { mergePages: false })` and confirms array length matches `pageCount`.
   - Computes non-whitespace `charCount` per page and `totalCharCount`.
   - If `totalCharCount < 1`: runs `inspectPages(pdf)` → throws `ScannedPdfError` if pages contain images, otherwise `EmptyPdfError`.
   - Reads optional metadata via `getMeta(pdf)` safely.
   - Destroys `pdf` in `finally`.

---

## 6. Files changed

- **Updated:** [backend/package.json](../../../backend/package.json) & `backend/package-lock.json` — added `unpdf@3.1.0` (`0` runtime deps, `0` vulnerabilities).
- **Added:** [storage.provider.js](../../../backend/src/providers/storage.provider.js) — `downloadDocumentBuffer()`, `createStorageProvider()`, `StorageDownloadError`.
- **Added:** [pdfExtraction.service.js](../../../backend/src/services/rag/pdfExtraction.service.js) — `extractPdfPages()`, `createPdfExtractor()`, typed error classes.
- **Added:** [pdf-extraction.test.js](../../../backend/test/pdf-extraction.test.js) — `8` tests (including real `unpdf` parsing of a programmatically generated 3-page PDF 1.4 buffer).

*(No database changes, no new `.env` keys, no HTTP routes yet — wired in Phase 6.)*

---

## 7. Security, performance & cost

- **Security:** `20 MB` + `200`-page limits stop huge PDFs early; parser internals/stack traces are replaced with clean messages; `downloadDocumentBuffer()` must only be called after PostgreSQL confirms user ownership (enforced in Phase 6).
- **Cost:** **\$0** — runs 100% locally in Node.js with zero external AI calls.
- **Performance:** Parses each PDF once; skips `inspectPages()` on normal digital PDFs. *(Memory/latency on large real textbooks has not been benchmarked yet.)*

---

## 8. Tests actually run (`2026-12-28`)

- **Command:** `Push-Location backend; npm test; Pop-Location` (`Node v25.2.1`)
- **Result at end of Phase 1:** **`148 / 148` passed, `0` failed (`6.86s`)** (`140` existing + `8` new Phase 1 tests):
  1. Real 3-page PDF extracts 1-indexed pages and metadata (`title`, `author`, `pdfFormatVersion`)
  2. Non-buffer input, `0`-byte buffer, and corrupted bytes fail safely
  3. Blank 2-page born-digital PDF throws `EmptyPdfError`
  4. `maxBytes` and `maxPages` reject early before `extractText`; `pdf.destroy()` still runs
  5. Image-only mock PDF throws `ScannedPdfError` via `inspectPages()`
  6. `PasswordException` mapped safely; broken `getMeta()` does not break a readable PDF
  7. Mismatched `text.length !== numPages` throws `InvalidPdfError`
  8. `storage.provider.js` converts `Blob` → `Buffer`, trims path, rejects blank path, keeps `statusCode`
- Benign stderr warning observed on the minimal synthetic fixture: `Warning: Indexing all PDF objects`.

---

## 9. Trade-offs & honest limitations

- **No OCR yet:** Scanned image-only PDFs fail explicitly with `ScannedPdfError` instead of silently saving empty text.
- **Reading order on complex layouts:** Uses standard `extractText()` flow — multi-column magazines/academic papers or dense tables may read out of order (future upgrade: `unpdf`'s `extractTextItems()` with `x`/`y` coordinates).
- **Logo edge case:** A completely textless page containing even a small decorative logo (`imageCount > 0`) classifies as `ScannedPdfError` rather than `EmptyPdfError` (both fail safely).
- **Minimal `DEFAULT_MIN_TOTAL_CHARS = 1`:** Catches completely blank PDFs; a scanned PDF containing only `"1"` page numbers could slip past until tuned against real college PDFs.
- **Not wired to HTTP yet:** Phase 6 connects `storage.provider.js` + `pdfExtraction.service.js` to `/process`, `/retry`, `/reprocess`.

---

## 10. Common mistakes to avoid

1. Joining all pages into one string and throwing away `pageNumber`.
2. Passing Node `Buffer` directly to PDF.js without slicing a plain `Uint8Array`.
3. Forgetting `pdf.destroy()` in `finally` (leaks memory on failures).
4. Checking `numPages > MAX_PDF_PAGES` *after* calling `extractText`.
5. Letting a broken optional `getMeta()` crash an otherwise readable PDF.
6. Silently marking a scanned/empty PDF as ready.

---

## 11. Quick interview recap (60–90 seconds)

> *"In Phase 1, I built the first stage of StudyHelp's RAG ingestion pipeline using two focused ES-module files: `storage.provider.js` to download PDFs from private Supabase Storage, and `pdfExtraction.service.js` wrapping `unpdf@3.1.0`—a zero-dependency PDF.js build that avoids native canvas setup issues on Windows and cloud deploys. I chose `unpdf` over `pdf-parse` for clean per-page arrays and over raw `pdfjs-dist` to avoid heavy Node boilerplate, while keeping it behind an adapter so switching later changes only one file. Internally, it slices the `Buffer` into a standalone `Uint8Array`, opens one shared PDF proxy, enforces the 20 MB and 200-page limits before extracting text, verifies page-array length so citations never shift, lazily checks `inspectPages()` only on empty text to flag scanned PDFs explicitly, tolerates broken optional metadata, and always calls `pdf.destroy()` in `finally`. It's covered by 8 unit tests including real multi-page PDF 1.4 parsing."*
