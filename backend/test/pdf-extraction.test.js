import test from "node:test";
import assert from "node:assert/strict";

import {
  StorageDownloadError,
  createStorageProvider,
} from "../src/providers/storage.provider.js";
import {
  EmptyPdfError,
  InvalidPdfError,
  PdfLimitError,
  ScannedPdfError,
  createPdfExtractor,
  extractPdfPages,
} from "../src/services/rag/pdfExtraction.service.js";

/**
 * Build a minimal valid PDF 1.4 binary buffer with exact byte-offset xref table.
 * Lets tests verify REAL `unpdf` parsing without checking binary fixture files
 * into Git or adding dev dependencies.
 *
 * @param {string[]} pageTexts - One text line per page (`""` creates a blank page).
 * @param {{ title?: string, author?: string }} [info]
 */
function buildMinimalPdfBuffer(pageTexts, info = {}) {
  const objects = [];
  const addObject = (body) => {
    objects.push(body);
    return objects.length;
  };

  const escapePdfText = (value) =>
    String(value)
      .replace(/\\/g, "\\\\")
      .replace(/\(/g, "\\(")
      .replace(/\)/g, "\\)");

  // Reserve catalog (1), pages (2), and Helvetica font (3).
  addObject(""); // 1: Catalog
  addObject(""); // 2: Pages
  addObject("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"); // 3: Font

  const pageIds = [];
  for (const text of pageTexts) {
    const stream = text
      ? `BT /F1 12 Tf 72 720 Td (${escapePdfText(text)}) Tj ET`
      : "";
    const contentId = addObject(
      `<< /Length ${Buffer.byteLength(stream, "utf8")} >>\nstream\n${stream}\nendstream`,
    );
    const pageId = addObject(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    pageIds.push(pageId);
  }

  let infoRef = "";
  if (info.title || info.author) {
    const parts = [];
    if (info.title) parts.push(`/Title (${escapePdfText(info.title)})`);
    if (info.author) parts.push(`/Author (${escapePdfText(info.author)})`);
    const infoId = addObject(`<< ${parts.join(" ")} >>`);
    infoRef = ` /Info ${infoId} 0 R`;
  }

  objects[0] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;

  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (let i = 0; i < objects.length; i += 1) {
    offsets.push(Buffer.byteLength(pdf, "utf8"));
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }

  const xrefOffset = Buffer.byteLength(pdf, "utf8");
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += "0000000000 65535 f \n";
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R${infoRef} >>\n`;
  pdf += `startxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(pdf, "utf8");
}

test("extractPdfPages extracts 1-indexed per-page text and metadata from a real multi-page PDF", async () => {
  const buffer = buildMinimalPdfBuffer(
    [
      "Page One: Operating System Deadlocks",
      "Page Two: Bankers Algorithm Avoidance",
      "Page Three: Resource Allocation Graphs",
    ],
    {
      title: "OS Lecture Notes",
      author: "StudyHelp Test",
    },
  );

  const result = await extractPdfPages(buffer);

  assert.equal(result.pageCount, 3);
  assert.equal(result.pages.length, 3);
  assert.deepEqual(
    result.pages.map((p) => p.pageNumber),
    [1, 2, 3],
  );
  assert.match(result.pages[0].text, /Page One: Operating System Deadlocks/);
  assert.match(result.pages[1].text, /Page Two: Bankers Algorithm Avoidance/);
  assert.match(result.pages[2].text, /Page Three: Resource Allocation Graphs/);
  assert.ok(result.pages.every((p) => p.charCount > 0));
  assert.equal(
    result.totalCharCount,
    result.pages.reduce((sum, p) => sum + p.charCount, 0),
  );
  assert.equal(result.metadata.title, "OS Lecture Notes");
  assert.equal(result.metadata.author, "StudyHelp Test");
  assert.equal(result.metadata.pdfFormatVersion, "1.4");
});

test("extractPdfPages rejects non-binary input, empty buffer, and corrupted bytes", async () => {
  await assert.rejects(
    () => extractPdfPages("not-a-buffer"),
    (err) => err instanceof InvalidPdfError && err.code === "INVALID_PDF",
  );

  await assert.rejects(
    () => extractPdfPages(Buffer.alloc(0)),
    (err) => err instanceof EmptyPdfError && err.code === "EMPTY_PDF",
  );

  await assert.rejects(
    () => extractPdfPages(Buffer.from("this is definitely not a pdf file")),
    (err) => err instanceof InvalidPdfError && err.code === "INVALID_PDF",
  );
});

test("extractPdfPages classifies a blank born-digital PDF as EmptyPdfError", async () => {
  const blankPdf = buildMinimalPdfBuffer(["", ""]);

  await assert.rejects(
    () => extractPdfPages(blankPdf),
    (err) => err instanceof EmptyPdfError && err.code === "EMPTY_PDF",
  );
});

test("extractPdfPages enforces size and page limits before full text extraction and always destroys proxy", async () => {
  let destroyCalls = 0;
  let extractCalls = 0;

  const extractor = createPdfExtractor({
    maxBytes: 100,
    maxPages: 5,
    async getProxy() {
      return {
        numPages: 6,
        async destroy() {
          destroyCalls += 1;
        },
      };
    },
    async extractPageText() {
      extractCalls += 1;
      return { totalPages: 6, text: [] };
    },
  });

  await assert.rejects(
    () => extractor.extractPdfPages(Buffer.alloc(101, 1)),
    (err) => err instanceof PdfLimitError && err.code === "PDF_LIMIT_EXCEEDED",
  );

  await assert.rejects(
    () => extractor.extractPdfPages(Buffer.alloc(20, 1)),
    (err) => err instanceof PdfLimitError && err.code === "PDF_LIMIT_EXCEEDED",
  );

  assert.equal(extractCalls, 0);
  assert.equal(destroyCalls, 1);
});

test("extractPdfPages classifies image-only PDFs as ScannedPdfError via inspectPages", async () => {
  let destroyCalls = 0;

  const extractor = createPdfExtractor({
    async getProxy() {
      return {
        numPages: 2,
        async destroy() {
          destroyCalls += 1;
        },
      };
    },
    async extractPageText() {
      return { totalPages: 2, text: ["", "   "] };
    },
    async probePages() {
      return {
        totalPages: 2,
        pages: [
          { textLength: 0, invisibleTextLength: 0, imageCount: 1, imageCoverage: 0.92 },
          { textLength: 0, invisibleTextLength: 0, imageCount: 1, imageCoverage: 0.88 },
        ],
      };
    },
  });

  await assert.rejects(
    () => extractor.extractPdfPages(Buffer.from("%PDF-1.4 mock")),
    (err) => err instanceof ScannedPdfError && err.code === "SCANNED_PDF",
  );
  assert.equal(destroyCalls, 1);
});

test("extractPdfPages maps PasswordException safely and keeps readable PDF when metadata throws", async () => {
  const pwExtractor = createPdfExtractor({
    async getProxy() {
      const err = new Error("No password given");
      err.name = "PasswordException";
      throw err;
    },
  });

  await assert.rejects(
    () => pwExtractor.extractPdfPages(Buffer.from("%PDF-1.4 locked")),
    (err) =>
      err instanceof InvalidPdfError &&
      /Password-protected/i.test(err.message),
  );

  const metaFailExtractor = createPdfExtractor({
    async getProxy() {
      return {
        numPages: 1,
        async destroy() {},
      };
    },
    async extractPageText() {
      return { totalPages: 1, text: ["Hello relational algebra"] };
    },
    async readMeta() {
      throw new Error("corrupt XMP");
    },
  });

  const result = await metaFailExtractor.extractPdfPages(Buffer.from("%PDF-1.4 ok"));
  assert.equal(result.pageCount, 1);
  assert.equal(result.pages[0].text, "Hello relational algebra");
  assert.equal(result.metadata.title, null);
});

test("extractPdfPages fails cleanly when extracted page array length mismatches numPages", async () => {
  const extractor = createPdfExtractor({
    async getProxy() {
      return { numPages: 3, async destroy() {} };
    },
    async extractPageText() {
      return { totalPages: 3, text: ["Page 1 only"] };
    },
  });

  await assert.rejects(
    () => extractor.extractPdfPages(Buffer.from("%PDF-1.4 mismatch")),
    (err) => err instanceof InvalidPdfError && /page count/i.test(err.message),
  );
});

test("storage provider downloads Blob payloads into Buffers and handles errors safely", async () => {
  const sampleBytes = Buffer.from("%PDF-1.4 sample payload");
  let downloadedKey = null;

  const provider = createStorageProvider({
    bucketName: "study-materials",
    getStorageClient: () => ({
      storage: {
        from(bucket) {
          assert.equal(bucket, "study-materials");
          return {
            async download(key) {
              downloadedKey = key;
              return { data: new Blob([sampleBytes]), error: null };
            },
          };
        },
      },
    }),
  });

  const buffer = await provider.downloadDocumentBuffer(" user-1/doc-1/notes.pdf ");
  assert.equal(downloadedKey, "user-1/doc-1/notes.pdf");
  assert.deepEqual(buffer, sampleBytes);

  await assert.rejects(
    () => provider.downloadDocumentBuffer("   "),
    (err) => err instanceof StorageDownloadError && err.code === "INVALID_STORAGE_PATH",
  );

  const failingProvider = createStorageProvider({
    getStorageClient: () => ({
      storage: {
        from: () => ({
          async download() {
            return {
              data: null,
              error: { message: "Object not found", statusCode: 404 },
            };
          },
        }),
      },
    }),
  });

  await assert.rejects(
    () => failingProvider.downloadDocumentBuffer("user-1/missing.pdf"),
    (err) =>
      err instanceof StorageDownloadError &&
      err.code === "STORAGE_DOWNLOAD_FAILED" &&
      err.statusCode === 404,
  );
});
