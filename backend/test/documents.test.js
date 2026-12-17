import test from "node:test";
import assert from "node:assert/strict";
import express from "express";

import { withTransaction } from "../src/config/database.js";
import {
  createDeleteDocumentController,
  createGetDocumentController,
  createListDocumentsController,
  createUploadDocumentController,
} from "../src/controllers/document.controller.js";
import { createAuthenticateMiddleware } from "../src/middleware/authenticate.js";
import { errorHandler } from "../src/middleware/errorHandler.js";
import { uploadSinglePdf } from "../src/middleware/upload.js";
import { validateRequest } from "../src/middleware/validate.js";
import { signAccessToken, verifyAccessToken } from "../src/utils/tokens.js";
import {
  documentIdParamSchema,
  uploadDocumentSchema,
} from "../src/validation/document.schema.js";

const JWT_SECRET = "documents-test-secret";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const DOC_ID = "22222222-2222-4222-8222-222222222222";

function makeAuthHeader(userId = USER_ID) {
  const token = signAccessToken(
    { userId, sessionId: "33333333-3333-4333-8333-333333333333" },
    { secret: JWT_SECRET },
  );
  return `Bearer ${token}`;
}

async function withDocumentApp(
  {
    executeQuery = async () => [],
    runInTransaction = async (cb) => cb(async () => []),
    storageBucket = {
      async upload() {
        return { error: null };
      },
      async remove() {
        return { error: null };
      },
    },
  },
  fn,
) {
  const app = express();
  const authenticate = createAuthenticateMiddleware({
    verifyToken: (token) => verifyAccessToken(token, { secret: JWT_SECRET }),
  });
  const getStorageClient = () => ({
    storage: {
      from() {
        return storageBucket;
      },
    },
  });

  app.use("/api/documents", authenticate);
  app.post(
    "/api/documents",
    uploadSinglePdf,
    validateRequest(uploadDocumentSchema),
    createUploadDocumentController({
      executeQuery,
      getStorageClient,
      generateId: () => DOC_ID,
      bucketName: "study-materials",
    }),
  );
  app.get(
    "/api/documents",
    createListDocumentsController({ executeQuery }),
  );
  app.get(
    "/api/documents/:id",
    validateRequest(documentIdParamSchema, "params"),
    createGetDocumentController({ executeQuery }),
  );
  app.delete(
    "/api/documents/:id",
    validateRequest(documentIdParamSchema, "params"),
    createDeleteDocumentController({
      runInTransaction,
      getStorageClient,
      bucketName: "study-materials",
    }),
  );
  app.use(errorHandler);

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

test("POST /api/documents rejects unauthenticated requests with HTTP 401", async () => {
  await withDocumentApp({}, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/documents`, { method: "POST" });
    assert.equal(res.status, 401);
  });
});

test("POST /api/documents rejects missing file with HTTP 400", async () => {
  await withDocumentApp({}, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/documents`, {
      method: "POST",
      headers: { Authorization: makeAuthHeader() },
      body: new FormData(),
    });
    const body = await res.json();
    assert.equal(res.status, 400);
    assert.equal(body.message, "PDF file is required.");
  });
});

test("POST /api/documents rejects spoofed PDF MIME with non-PDF magic bytes", async () => {
  let uploadCalled = false;
  await withDocumentApp(
    {
      storageBucket: {
        async upload() {
          uploadCalled = true;
          return { error: null };
        },
        async remove() {
          return { error: null };
        },
      },
    },
    async (baseUrl) => {
      const form = new FormData();
      form.append(
        "file",
        new Blob(["Not a PDF binary"], { type: "application/pdf" }),
        "fake.pdf",
      );

      const res = await fetch(`${baseUrl}/api/documents`, {
        method: "POST",
        headers: { Authorization: makeAuthHeader() },
        body: form,
      });
      const body = await res.json();

      assert.equal(res.status, 400);
      assert.equal(body.message, "File content is not a valid PDF.");
      assert.equal(uploadCalled, false);
    },
  );
});

test("POST /api/documents rejects unexpected body fields like userId via strict schema", async () => {
  await withDocumentApp({}, async (baseUrl) => {
    const form = new FormData();
    form.append("userId", "attacker-id");
    form.append(
      "file",
      new Blob(["%PDF-1.4\n%%EOF\n"], { type: "application/pdf" }),
      "notes.pdf",
    );

    const res = await fetch(`${baseUrl}/api/documents`, {
      method: "POST",
      headers: { Authorization: makeAuthHeader() },
      body: form,
    });
    const body = await res.json();

    assert.equal(res.status, 400);
    assert.equal(body.message, "Validation failed");
  });
});

test("POST /api/documents uploads PDF to user-scoped path, sanitizes filename, and saves metadata", async () => {
  const uploads = [];
  const dbCalls = [];

  await withDocumentApp(
    {
      storageBucket: {
        async upload(path, buffer, opts) {
          uploads.push({ path, buffer, opts });
          return { error: null };
        },
        async remove() {
          return { error: null };
        },
      },
      executeQuery: async (sql, params) => {
        dbCalls.push({ sql, params });
        return [
          {
            id: params[0],
            title: params[2],
            original_filename: params[3],
            file_size: params[5],
            mime_type: params[6],
            status: "uploaded",
            error_message: null,
            created_at: "2026-12-16T14:00:00Z",
            updated_at: "2026-12-16T14:00:00Z",
          },
        ];
      },
    },
    async (baseUrl) => {
      const pdfBytes = "%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n";
      const form = new FormData();
      form.append(
        "file",
        new Blob([pdfBytes], { type: "application/pdf" }),
        "../../Lecture 01?.pdf",
      );

      const res = await fetch(`${baseUrl}/api/documents`, {
        method: "POST",
        headers: { Authorization: makeAuthHeader() },
        body: form,
      });
      const body = await res.json();

      assert.equal(res.status, 201);
      assert.equal(body.success, true);
      assert.equal(body.document.id, DOC_ID);
      assert.equal(body.document.title, "Lecture_01_");
      assert.equal(body.document.original_filename, "Lecture_01_.pdf");
      assert.equal(body.document.status, "uploaded");
      assert.equal("storage_path" in body.document, false);

      assert.equal(uploads.length, 1);
      assert.equal(uploads[0].path, `${USER_ID}/${DOC_ID}/Lecture_01_.pdf`);
      assert.equal(uploads[0].opts.contentType, "application/pdf");
      assert.equal(uploads[0].opts.upsert, false);

      assert.equal(dbCalls[0].params[1], USER_ID);
      assert.equal(dbCalls[0].params[4], `${USER_ID}/${DOC_ID}/Lecture_01_.pdf`);
    },
  );
});

test("POST /api/documents cleans up uploaded Storage file if PostgreSQL insert fails", async () => {
  const removedPaths = [];

  await withDocumentApp(
    {
      storageBucket: {
        async upload() {
          return { error: null };
        },
        async remove(paths) {
          removedPaths.push(...paths);
          return { error: null };
        },
      },
      executeQuery: async () => {
        throw new Error("Database query failed.");
      },
    },
    async (baseUrl) => {
      const form = new FormData();
      form.append(
        "file",
        new Blob(["%PDF-1.4\n%%EOF\n"], { type: "application/pdf" }),
        "notes.pdf",
      );

      const res = await fetch(`${baseUrl}/api/documents`, {
        method: "POST",
        headers: { Authorization: makeAuthHeader() },
        body: form,
      });

      assert.equal(res.status, 500);
      assert.deepEqual(removedPaths, [`${USER_ID}/${DOC_ID}/notes.pdf`]);
    },
  );
});

test("POST /api/documents returns 401 and cleans up Storage if JWT user no longer exists (23503)", async () => {
  const removedPaths = [];

  await withDocumentApp(
    {
      storageBucket: {
        async upload() {
          return { error: null };
        },
        async remove(paths) {
          removedPaths.push(...paths);
          return { error: null };
        },
      },
      executeQuery: async () => {
        const error = new Error("Database query failed.");
        error.code = "23503";
        throw error;
      },
    },
    async (baseUrl) => {
      const form = new FormData();
      form.append(
        "file",
        new Blob(["%PDF-1.4\n%%EOF\n"], { type: "application/pdf" }),
        "notes.pdf",
      );

      const res = await fetch(`${baseUrl}/api/documents`, {
        method: "POST",
        headers: { Authorization: makeAuthHeader() },
        body: form,
      });

      assert.equal(res.status, 401);
      assert.deepEqual(removedPaths, [`${USER_ID}/${DOC_ID}/notes.pdf`]);
    },
  );
});

test("GET /api/documents and GET /api/documents/:id enforce ownership and UUID validation", async () => {
  const sampleDoc = {
    id: DOC_ID,
    title: "Algorithms",
    original_filename: "algorithms.pdf",
    file_size: 1024,
    mime_type: "application/pdf",
    status: "uploaded",
    error_message: null,
    created_at: "2026-12-16T14:00:00Z",
    updated_at: "2026-12-16T14:00:00Z",
  };

  await withDocumentApp(
    {
      executeQuery: async (sql, params) => {
        if (sql.includes("WHERE id = $1")) {
          assert.equal(params[1], USER_ID);
          return params[0] === DOC_ID ? [sampleDoc] : [];
        }
        assert.deepEqual(params, [USER_ID]);
        return [sampleDoc];
      },
    },
    async (baseUrl) => {
      const listRes = await fetch(`${baseUrl}/api/documents`, {
        headers: { Authorization: makeAuthHeader() },
      });
      const listBody = await listRes.json();
      assert.equal(listRes.status, 200);
      assert.equal(listBody.documents.length, 1);

      const invalidIdRes = await fetch(`${baseUrl}/api/documents/not-a-uuid`, {
        headers: { Authorization: makeAuthHeader() },
      });
      assert.equal(invalidIdRes.status, 400);

      const missingRes = await fetch(
        `${baseUrl}/api/documents/99999999-9999-4999-8999-999999999999`,
        { headers: { Authorization: makeAuthHeader() } },
      );
      assert.equal(missingRes.status, 404);

      const getRes = await fetch(`${baseUrl}/api/documents/${DOC_ID}`, {
        headers: { Authorization: makeAuthHeader() },
      });
      const getBody = await getRes.json();
      assert.equal(getRes.status, 200);
      assert.equal(getBody.document.id, DOC_ID);
    },
  );
});

test("DELETE /api/documents/:id deletes owned document and rolls back if Storage removal fails", async () => {
  const docs = [
    {
      id: DOC_ID,
      user_id: USER_ID,
      storage_path: `${USER_ID}/${DOC_ID}/notes.pdf`,
    },
  ];
  const fakePool = {
    async connect() {
      let snapshot = null;
      return {
        async query(sql, params = []) {
          if (sql === "BEGIN") {
            snapshot = docs.map((d) => ({ ...d }));
            return { rows: [] };
          }
          if (sql === "COMMIT") {
            docs.splice(0, docs.length, ...snapshot);
            return { rows: [] };
          }
          if (sql === "ROLLBACK") {
            return { rows: [] };
          }
          if (sql.includes("DELETE FROM documents")) {
            const idx = snapshot.findIndex(
              (d) => d.id === params[0] && d.user_id === params[1],
            );
            if (idx === -1) return { rows: [] };
            const [removed] = snapshot.splice(idx, 1);
            return { rows: [removed] };
          }
          return { rows: [] };
        },
        release() {},
      };
    },
  };

  let failStorageRemove = true;
  const removedPaths = [];

  await withDocumentApp(
    {
      runInTransaction: (cb) => withTransaction(cb, fakePool),
      storageBucket: {
        async upload() {
          return { error: null };
        },
        async remove(paths) {
          if (failStorageRemove) {
            return { error: { message: "Storage outage" } };
          }
          removedPaths.push(...paths);
          return { error: null };
        },
      },
    },
    async (baseUrl) => {
      const failedDelete = await fetch(`${baseUrl}/api/documents/${DOC_ID}`, {
        method: "DELETE",
        headers: { Authorization: makeAuthHeader() },
      });
      assert.equal(failedDelete.status, 500);
      assert.equal(docs.length, 1);

      failStorageRemove = false;
      const okDelete = await fetch(`${baseUrl}/api/documents/${DOC_ID}`, {
        method: "DELETE",
        headers: { Authorization: makeAuthHeader() },
      });
      assert.equal(okDelete.status, 200);
      assert.equal(docs.length, 0);
      assert.deepEqual(removedPaths, [`${USER_ID}/${DOC_ID}/notes.pdf`]);
    },
  );
});

test("uploadDocument forwards Supabase Storage error details to errorHandler while returning safe 500 JSON", async () => {
  const uploadHandler = createUploadDocumentController({
    getStorageClient: () => ({
      storage: {
        from() {
          return {
            async upload() {
              return {
                error: {
                  statusCode: "404",
                  message: "Bucket not found",
                },
              };
            },
            async remove() {
              return { error: null };
            },
          };
        },
      },
    }),
    detectPdfSignature: async () => ({
      valid: true,
      mimeType: "application/pdf",
    }),
  });

  let forwardedError = null;
  await uploadHandler(
    {
      user: { id: USER_ID },
      file: {
        originalname: "notes.pdf",
        buffer: Buffer.from("%PDF-1.4\n%%EOF\n"),
        size: 16,
      },
      body: {},
    },
    {},
    (err) => {
      forwardedError = err;
    },
  );

  assert.equal(
    forwardedError?.message,
    "Failed to upload file to storage: Bucket not found",
  );
  assert.equal(forwardedError?.statusCode, "404");
});
