# ADR-001: PDF Text Extraction Library (`unpdf` vs `pdfjs-dist` vs `pdf-parse`)

- **Status:** **Accepted (`2026-12-28`, implemented in Phase 1 with `unpdf@3.1.0`)**
- **Context:** StudyHelp already uploads validated digital PDFs (`<= 20 MB`, magic-byte checked via `file-type@22.3.0`) to private Supabase Storage (`study-materials`). `backend/package.json` has **no** PDF text extraction package installed yet. Runtime is Node.js `v25.2.1` (ES modules).
- **Problem:** We must extract reliable, **1-indexed per-page text** (never just one flattened string) plus page count and basic metadata in Node.js without native C++/canvas build dependencies that break Windows dev machines or cloud deployments.
- **Options Considered:**
  1. **`unpdf` (modern zero-canvas wrapper over PDF.js):** Clean ESM API (`extractText(data, { mergePages: false })`), returns array per page, bundles serverless-friendly PDF.js build without DOM/canvas polyfills.
  2. **`pdfjs-dist` (raw Mozilla PDF.js):** Maximum low-level control (exact coordinates, outline/bookmarks, font sizes, streams) directly maintained by Mozilla, but verbose boilerplate, worker/CMap/standard-font config in Node, and frequent breaking ESM updates.
  3. **`pdf-parse`:** Historically simplest single-call full-text dump (`{ text, numpages, info }`); less suited for strict per-page isolation without extra pagerender hooks/v2 API quirks.
- **Final Decision:** Recommend **`unpdf`** for Phase 1 Basic RAG (behind our own `pdfExtraction.service.js` adapter interface so swapping to `pdfjs-dist` later touches only 1 file).
- **Why This Decision Was Selected:** Delivers exact per-page text arrays (`pageNumber` preserved 1:1), zero native binary installs on Windows/Linux, pure ESM compatibility with Node 25, and minimal boilerplate — while still built on battle-tested PDF.js parsing.
- **Advantages:** Fast setup, clean per-page array output, low deployment friction, easy to mock/wrap behind `pdfExtraction.service.js`.
- **Disadvantages:** Less direct access to raw PDF.js internal stream/rendering APIs compared to `pdfjs-dist` directly. *(Verified in installed `unpdf@3.1.0/dist/index.d.mts`: `extractOutline()`, `extractTextItems()` with `x`/`y`/`fontSize`/`hasEOL`, and `inspectPages()` **are** built in!)*
- **Trade-offs:** Developer simplicity and cross-platform reliability traded against fine-grained layout/bounding-box extraction.
- **Consequences:** Scanned image-only PDFs yield near-zero text and must be explicitly detected and marked `status = 'failed'` with a clear user message (no silent success). Also add `MAX_PDF_PAGES` guard (e.g., `200`).
- **Conditions That Could Justify Changing This Decision:** If we later need PDF outline/bookmark extraction, font-size heading detection, coordinate-based multi-column reading order (switch to `pdfjs-dist`), complex academic table/LaTeX equation parsing, or OCR for scanned notes (add cloud OCR or Python Docling/Marker microservice — see [ADR-010](ADR-010-nodejs-vs-python.md)).
