import { extractText, getDocumentProxy, getMeta, inspectPages } from "unpdf";
import { MAX_PDF_FILE_SIZE_BYTES } from "../../middleware/upload.js";

export const DEFAULT_MAX_PDF_PAGES = 200;
export const DEFAULT_MIN_TOTAL_CHARS = 1;
const SCAN_IMAGE_COVERAGE_THRESHOLD = 0.25;

/**
 * Base typed error for PDF extraction failures so ingestion workers can map
 * failure reasons into clear, safe `documents.error_message` values without
 * leaking parser internals.
 */
export class PdfExtractionError extends Error {
  constructor(message, code = "PDF_EXTRACTION_FAILED") {
    super(message);
    this.name = "PdfExtractionError";
    this.code = code;
  }
}

export class InvalidPdfError extends PdfExtractionError {
  constructor(message = "File is not a valid or readable PDF.") {
    super(message, "INVALID_PDF");
    this.name = "InvalidPdfError";
  }
}

export class EmptyPdfError extends PdfExtractionError {
  constructor(message = "PDF contains no extractable text.") {
    super(message, "EMPTY_PDF");
    this.name = "EmptyPdfError";
  }
}

export class ScannedPdfError extends PdfExtractionError {
  constructor(
    message = "This PDF appears to be scanned or image-only. OCR is not yet supported.",
  ) {
    super(message, "SCANNED_PDF");
    this.name = "ScannedPdfError";
  }
}

export class PdfLimitError extends PdfExtractionError {
  constructor(message = "PDF exceeds configured processing limits.") {
    super(message, "PDF_LIMIT_EXCEEDED");
    this.name = "PdfLimitError";
  }
}

/**
 * Copy a Buffer or Uint8Array into a standalone Uint8Array.
 * PDF.js may reject Node.js Buffer subclasses or detach the underlying
 * ArrayBuffer during parsing, so slicing avoids mutating caller memory.
 */
function toStandaloneUint8Array(input) {
  if (input instanceof Uint8Array) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength).slice();
  }
  return null;
}

/**
 * Return a trimmed non-empty string or null for optional PDF metadata fields.
 */
function normalizeMetaString(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Detect whether a PDF parser error represents an encrypted/password-protected
 * document or malformed PDF bytes and translate it into a safe typed error.
 */
function mapParserError(error) {
  if (error instanceof PdfExtractionError) {
    return error;
  }

  const name = typeof error?.name === "string" ? error.name : "";
  const message = typeof error?.message === "string" ? error.message : "";

  if (
    name === "PasswordException" ||
    /password|encrypted/i.test(message)
  ) {
    return new InvalidPdfError(
      "Password-protected or encrypted PDFs are not supported.",
    );
  }

  return new InvalidPdfError("File is corrupted or cannot be parsed as a PDF.");
}

/**
 * Create a PDF text extractor service backed by `unpdf` (serverless PDF.js).
 * Keeping `unpdf` behind this adapter lets StudyHelp swap to direct `pdfjs-dist`
 * or an external OCR worker later without rewriting downstream RAG stages.
 *
 * Raw page text is intentionally returned WITHOUT Phase 2 cleaning so
 * extraction and normalization remain decoupled and independently testable.
 */
export function createPdfExtractor({
  getProxy = (data) => getDocumentProxy(data),
  extractPageText = (pdf) => extractText(pdf, { mergePages: false }),
  readMeta = (pdf) => getMeta(pdf),
  probePages = (pdf) => inspectPages(pdf),
  maxBytes = MAX_PDF_FILE_SIZE_BYTES,
  maxPages = DEFAULT_MAX_PDF_PAGES,
  minTotalChars = DEFAULT_MIN_TOTAL_CHARS,
} = {}) {
  /**
   * Extract 1-indexed per-page text and document metadata from a PDF buffer.
   *
   * @param {Buffer | Uint8Array} input
   * @returns {Promise<{
   *   pageCount: number,
   *   pages: Array<{ pageNumber: number, text: string, charCount: number }>,
   *   totalCharCount: number,
   *   metadata: {
   *     title: string | null,
   *     author: string | null,
   *     subject: string | null,
   *     keywords: string | null,
   *     creator: string | null,
   *     producer: string | null,
   *     pdfFormatVersion: string | null,
   *   },
   * }>}
   */
  async function extractPdfPages(input) {
    const bytes = toStandaloneUint8Array(input);
    if (!bytes) {
      throw new InvalidPdfError("PDF input must be a Buffer or Uint8Array.");
    }

    if (bytes.byteLength === 0) {
      throw new EmptyPdfError("PDF file is empty.");
    }

    if (bytes.byteLength > maxBytes) {
      throw new PdfLimitError(
        `PDF exceeds the maximum supported size of ${Math.round(maxBytes / (1024 * 1024))} MB.`,
      );
    }

    let pdf = null;
    try {
      try {
        pdf = await getProxy(bytes);
      } catch (error) {
        throw mapParserError(error);
      }

      const pageCount = Number(pdf?.numPages ?? 0);
      if (!Number.isInteger(pageCount) || pageCount < 0) {
        throw new InvalidPdfError("PDF returned an invalid page count.");
      }
      if (pageCount === 0) {
        throw new EmptyPdfError("PDF contains zero pages.");
      }
      if (pageCount > maxPages) {
        throw new PdfLimitError(
          `PDF has ${pageCount} pages, exceeding the ${maxPages}-page limit.`,
        );
      }

      let extracted;
      try {
        extracted = await extractPageText(pdf);
      } catch (error) {
        throw mapParserError(error);
      }

      const rawPages = Array.isArray(extracted?.text) ? extracted.text : null;
      if (!rawPages || rawPages.length !== pageCount) {
        throw new InvalidPdfError(
          "Extracted page array does not match the PDF page count.",
        );
      }

      let totalCharCount = 0;
      const pages = rawPages.map((raw, index) => {
        const text = typeof raw === "string" ? raw : "";
        const charCount = text.replace(/\s+/g, "").length;
        totalCharCount += charCount;
        return {
          pageNumber: index + 1,
          text,
          charCount,
        };
      });

      // Only run inspectPages when extracted text is absent/insufficient so
      // normal born-digital PDFs avoid loading optional image decoders.
      if (totalCharCount < minTotalChars) {
        let looksScanned = false;
        try {
          const inspection = await probePages(pdf);
          const inspectedPages = Array.isArray(inspection?.pages)
            ? inspection.pages
            : [];
          looksScanned = inspectedPages.some(
            (page) =>
              (page?.imageCount ?? 0) > 0 &&
              (page?.imageCoverage ?? 0) >= SCAN_IMAGE_COVERAGE_THRESHOLD,
          );
          if (!looksScanned) {
            looksScanned = inspectedPages.some(
              (page) => (page?.imageCount ?? 0) > 0,
            );
          }
        } catch {
          // Keep the classification clean even if image inspection fails.
          looksScanned = false;
        }

        if (looksScanned) {
          throw new ScannedPdfError();
        }
        throw new EmptyPdfError();
      }

      // Metadata is best-effort: malformed optional XMP/Info fields should not
      // fail an otherwise readable academic PDF.
      let info = {};
      try {
        const meta = await readMeta(pdf);
        info = meta?.info && typeof meta.info === "object" ? meta.info : {};
      } catch {
        info = {};
      }

      return {
        pageCount,
        pages,
        totalCharCount,
        metadata: {
          title: normalizeMetaString(info.Title),
          author: normalizeMetaString(info.Author),
          subject: normalizeMetaString(info.Subject),
          keywords: normalizeMetaString(info.Keywords),
          creator: normalizeMetaString(info.Creator),
          producer: normalizeMetaString(info.Producer),
          pdfFormatVersion: normalizeMetaString(info.PDFFormatVersion),
        },
      };
    } finally {
      if (pdf && typeof pdf.destroy === "function") {
        try {
          await pdf.destroy();
        } catch {
          // Never mask an extraction error with cleanup failure.
        }
      }
    }
  }

  return { extractPdfPages };
}

export const pdfExtractor = createPdfExtractor();
export const extractPdfPages = (input) => pdfExtractor.extractPdfPages(input);
