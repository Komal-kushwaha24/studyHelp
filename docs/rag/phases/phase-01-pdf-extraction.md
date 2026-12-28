# Phase 1 — PDF Text Extraction & Page Metadata

**Status:** Done and unit-tested (`2026-12-28`, `148 / 148` backend tests passing; `155 / 155` after Phase 2)

---

## What this phase does (in plain English)

Before StudyHelp can search or answer questions from an uploaded PDF, it needs to download that PDF from private Supabase Storage and pull out the text **page by page**.

Phase 1 adds two small backend modules:
1. [storage.provider.js](../../../backend/src/providers/storage.provider.js) — downloads the PDF file bytes from Supabase Storage.
2. [pdfExtraction.service.js](../../../backend/src/services/rag/pdfExtraction.service.js) — reads those bytes with `unpdf@3.1.0` and returns an array of pages (`pageNumber` starting at `1`) plus basic PDF info (title, author, format version).

```text
Supabase Storage (private study-materials bucket)
  -> storage.provider.js : downloadDocumentBuffer(storagePath) -> Buffer
  -> pdfExtraction.service.js : extractPdfPages(buffer)
  -> { pageCount, pages: [{ pageNumber, text, charCount }], totalCharCount, metadata }
```

Raw text is returned **as-is** here. Cleaning happens separately in [Phase 2](phase-02-text-cleaning.md).

---

## Why keeping page numbers matters

If we dumped the whole PDF into one giant string, we could never tell the student *"this answer came from page 7"*. Keeping `{ pageNumber, text, charCount }` per page protects accurate page citations in later phases.

---

## How `extractPdfPages()` works step by step

1. **Check input:** Rejects non-binary inputs (`InvalidPdfError`), empty `0`-byte files (`EmptyPdfError`), and files over `20 MB` (`PdfLimitError`).
2. **Copy to a plain `Uint8Array`:** PDF.js can detach or reject Node `Buffer` subclasses, so we slice a clean copy first.
3. **Open the PDF once:** Uses `getDocumentProxy(bytes)` once instead of re-parsing the file multiple times. Password-protected or corrupt files map safely to `InvalidPdfError`.
4. **Check page count early:** Fails fast on `0` pages (`EmptyPdfError`) or `> 200` pages (`PdfLimitError`) **before** extracting text from every page (saves memory).
5. **Extract each page:** Runs `extractText(pdf, { mergePages: false })` and confirms the returned array length equals `numPages` so page numbers can never shift.
6. **Catch scanned/blank PDFs:** Only when extracted text is empty (`totalCharCount < 1`), runs `inspectPages(pdf)`:
   - If pages contain images → throws `ScannedPdfError` (*OCR not yet supported*).
   - Otherwise → throws `EmptyPdfError` (*no extractable text*).
7. **Read metadata safely:** Calls `getMeta(pdf)` inside `try/catch`; broken optional metadata never fails a readable PDF.
8. **Clean up memory:** Always runs `pdf.destroy()` inside `finally`.

---

## Files changed

- **Updated:** `backend/package.json` & `backend/package-lock.json` — installed `unpdf@3.1.0` (`0` runtime deps, `0` vulnerabilities).
- **Added:** [storage.provider.js](../../../backend/src/providers/storage.provider.js) — `downloadDocumentBuffer()`, `createStorageProvider()`, `StorageDownloadError`.
- **Added:** [pdfExtraction.service.js](../../../backend/src/services/rag/pdfExtraction.service.js) — `extractPdfPages()`, `createPdfExtractor()`, typed errors (`InvalidPdfError`, `EmptyPdfError`, `ScannedPdfError`, `PdfLimitError`).
- **Added:** [pdf-extraction.test.js](../../../backend/test/pdf-extraction.test.js) — `8` unit tests (including real `unpdf` parsing of a generated 3-page PDF 1.4 buffer).

*(No database changes, no new `.env` keys, no HTTP routes yet — wired in Phase 6.)*

---

## Tests actually run (`2026-12-28`)

- **Command:** `Push-Location backend; npm test; Pop-Location` (`Node v25.2.1`)
- **Result at end of Phase 1:** **`148 / 148` passed, `0` failed (`6.86s`)** (`140` existing tests + `8` new Phase 1 tests):
  1. Real 3-page PDF extracts 1-indexed pages and metadata (`title`, `author`, `pdfFormatVersion`)
  2. Non-buffer input, `0`-byte buffer, and corrupted bytes rejected safely
  3. Blank 2-page PDF throws `EmptyPdfError`
  4. `maxBytes` and `maxPages` enforced before text extraction; `pdf.destroy()` still runs
  5. Image-only mock PDF throws `ScannedPdfError` via `inspectPages()`
  6. `PasswordException` mapped safely; broken `getMeta()` does not break a readable PDF
  7. Mismatched `text.length !== numPages` throws `InvalidPdfError`
  8. `storage.provider.js` converts `Blob` → `Buffer`, trims key, rejects blank key, keeps `statusCode`
- Benign PDF.js notice observed on the synthetic fixture: `Warning: Indexing all PDF objects`.

---

## Current limits (honest notes)

- Not yet connected to an API endpoint or live Supabase Storage download (Phase 6 wires that).
- Scanned image-only PDFs fail explicitly with `ScannedPdfError`.
- A blank page with even a tiny decorative logo image (`imageCount > 0`) throws `ScannedPdfError` instead of `EmptyPdfError` (both fail safely).
- `DEFAULT_MIN_TOTAL_CHARS = 1` catches totally blank PDFs; a scanned PDF containing only `"1"` page numbers will need a stronger threshold tuned on real PDFs later.

---

## Quick interview recap (60 seconds)

> *"In Phase 1, I added two small ES-module files: `storage.provider.js` to download PDF bytes from our private Supabase bucket, and `pdfExtraction.service.js` wrapping `unpdf@3.1.0`. The extractor clones the Buffer into a standalone `Uint8Array`, opens one shared PDF proxy, checks the 20 MB and 200-page limits before reading page streams, extracts strict 1-indexed per-page text for accurate citations, checks for images lazily only when text is empty to detect scanned PDFs, ignores broken optional metadata, and always destroys the proxy in `finally`. Tested with 8 unit tests including real multi-page PDF 1.4 parsing."*
