import test from "node:test";
import assert from "node:assert/strict";
import express from "express";

import {
  ALLOWED_PDF_MIME_TYPE,
  MAX_PDF_FILE_SIZE_BYTES,
  createPdfUploadMiddleware,
  validatePdfBinarySignature,
} from "../src/middleware/upload.js";

async function withUploadServer(fn) {
  const app = express();
  app.post("/upload", createPdfUploadMiddleware("file"), (req, res) => {
    res.status(200).json({
      success: true,
      hasFile: Boolean(req.file),
      mimetype: req.file?.mimetype ?? null,
      size: req.file?.size ?? 0,
      isBuffer: Buffer.isBuffer(req.file?.buffer),
    });
  });

  const server = await new Promise((resolve) => {
    const started = app.listen(0, "127.0.0.1", () => resolve(started));
  });

  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

test("upload middleware constants enforce 20 MB limit and application/pdf MIME type", () => {
  assert.equal(MAX_PDF_FILE_SIZE_BYTES, 20 * 1024 * 1024);
  assert.equal(ALLOWED_PDF_MIME_TYPE, "application/pdf");
});

test("upload middleware accepts one PDF file into memoryStorage", async () => {
  await withUploadServer(async (baseUrl) => {
    const formData = new FormData();
    formData.append(
      "file",
      new Blob(["%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n"], {
        type: "application/pdf",
      }),
      "notes.pdf",
    );

    const response = await fetch(`${baseUrl}/upload`, {
      method: "POST",
      body: formData,
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.success, true);
    assert.equal(body.hasFile, true);
    assert.equal(body.mimetype, "application/pdf");
    assert.equal(body.isBuffer, true);
    assert.equal(body.size > 0, true);
  });
});

test("upload middleware rejects non-PDF MIME types with HTTP 400", async () => {
  await withUploadServer(async (baseUrl) => {
    const formData = new FormData();
    formData.append(
      "file",
      new Blob(["plain text"], { type: "text/plain" }),
      "notes.txt",
    );

    const response = await fetch(`${baseUrl}/upload`, {
      method: "POST",
      body: formData,
    });
    const body = await response.json();

    assert.equal(response.status, 400);
    assert.deepEqual(body, {
      success: false,
      message: "Only PDF files (application/pdf) are allowed.",
    });
  });
});

test("upload middleware rejects files exceeding 20 MB with HTTP 413", async () => {
  await withUploadServer(async (baseUrl) => {
    const oversizedBuffer = Buffer.alloc(MAX_PDF_FILE_SIZE_BYTES + 1, 0x25);
    const formData = new FormData();
    formData.append(
      "file",
      new Blob([oversizedBuffer], { type: "application/pdf" }),
      "too-large.pdf",
    );

    const response = await fetch(`${baseUrl}/upload`, {
      method: "POST",
      body: formData,
    });
    const body = await response.json();

    assert.equal(response.status, 413);
    assert.deepEqual(body, {
      success: false,
      message: "File size exceeds the 20 MB limit.",
    });
  });
});

test("upload middleware rejects multiple files and unexpected field names with HTTP 400", async () => {
  await withUploadServer(async (baseUrl) => {
    const multiForm = new FormData();
    multiForm.append(
      "file",
      new Blob(["%PDF-1.4\n"], { type: "application/pdf" }),
      "a.pdf",
    );
    multiForm.append(
      "file",
      new Blob(["%PDF-1.4\n"], { type: "application/pdf" }),
      "b.pdf",
    );

    const multiRes = await fetch(`${baseUrl}/upload`, {
      method: "POST",
      body: multiForm,
    });
    const multiBody = await multiRes.json();
    assert.equal(multiRes.status, 400);
    assert.equal(multiBody.success, false);

    const wrongFieldForm = new FormData();
    wrongFieldForm.append(
      "document",
      new Blob(["%PDF-1.4\n"], { type: "application/pdf" }),
      "a.pdf",
    );

    const wrongFieldRes = await fetch(`${baseUrl}/upload`, {
      method: "POST",
      body: wrongFieldForm,
    });
    const wrongFieldBody = await wrongFieldRes.json();
    assert.equal(wrongFieldRes.status, 400);
    assert.equal(wrongFieldBody.success, false);
    assert.match(wrongFieldBody.message, /Unexpected file field/);
  });
});

test("validatePdfBinarySignature verifies actual PDF magic bytes separately from MIME type", async () => {
  const validPdfBytes = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n");
  const validResult = await validatePdfBinarySignature(validPdfBytes);
  assert.deepEqual(validResult, {
    valid: true,
    mimeType: "application/pdf",
  });

  const spoofedBytes = Buffer.from("Not actually a PDF file");
  const spoofedResult = await validatePdfBinarySignature(spoofedBytes);
  assert.deepEqual(spoofedResult, {
    valid: false,
    reason: "File content is not a valid PDF.",
  });

  const emptyResult = await validatePdfBinarySignature(Buffer.alloc(0));
  assert.deepEqual(emptyResult, {
    valid: false,
    reason: "Uploaded file is empty.",
  });
});
