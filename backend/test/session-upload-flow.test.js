import test from "node:test";
import assert from "node:assert/strict";

import {
  clearPendingSessionDraft,
  createSessionWithPendingUploads,
  loadPendingSessionDraft,
  reconcilePendingSessionDraft,
  savePendingSessionDraft,
} from "../../frontend/src/lib/study-sessions-api.js";

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

test("successful upload + successful session creation verifies linked document", async () => {
  const uploads = [];
  const sessionCalls = [];

  const result = await createSessionWithPendingUploads({
    pdfItems: [{ key: "k1", name: "cn.pdf", rawFile: { name: "cn.pdf" } }],
    selectedLibraryIds: ["lib-1"],
    title: "CN",
    description: "  Unit 1  ",
    uploadPdf: async ({ file }) => {
      uploads.push(file.name);
      return { id: "doc-1" };
    },
    createStudySession: async (payload) => {
      sessionCalls.push(payload);
      return {
        id: "sess-1",
        documents: payload.documentIds.map((id) => ({ id })),
      };
    },
  });

  assert.equal(result.ok, true);
  assert.deepEqual(uploads, ["cn.pdf"]);
  assert.deepEqual(sessionCalls, [
    {
      title: "CN",
      description: "Unit 1",
      documentIds: ["doc-1", "lib-1"],
      clientRequestId: null,
    },
  ]);
  assert.deepEqual(result.uploadedByKey, { k1: "doc-1" });
});

test("successful upload + failed session creation preserves documentId and retry does NOT re-upload", async () => {
  let uploadCount = 0;
  let sessionAttempt = 0;

  const pdfItems = [{ key: "k1", name: "os.pdf", rawFile: { name: "os.pdf" } }];

  const firstAttempt = await createSessionWithPendingUploads({
    pdfItems,
    existingUploadedByKey: {},
    selectedLibraryIds: [],
    title: "OS",
    uploadPdf: async () => {
      uploadCount += 1;
      return { id: "doc-os" };
    },
    createStudySession: async () => {
      sessionAttempt += 1;
      throw new Error("Database connection failed.");
    },
  });

  assert.equal(firstAttempt.ok, false);
  assert.equal(firstAttempt.stage, "session");
  assert.deepEqual(firstAttempt.uploadedByKey, { k1: "doc-os" });
  assert.deepEqual(firstAttempt.uploadedDocumentIds, ["doc-os"]);
  assert.equal(uploadCount, 1);
  assert.equal(sessionAttempt, 1);

  // Retry reusing uploadedByKey must NOT call uploadPdf again.
  const retryAttempt = await createSessionWithPendingUploads({
    pdfItems,
    existingUploadedByKey: firstAttempt.uploadedByKey,
    selectedLibraryIds: [],
    title: "OS",
    uploadPdf: async () => {
      uploadCount += 1;
      return { id: "doc-os-dup" };
    },
    createStudySession: async (payload) => {
      sessionAttempt += 1;
      return { id: "sess-os", documents: payload.documentIds.map((id) => ({ id })) };
    },
  });

  assert.equal(retryAttempt.ok, true);
  assert.equal(retryAttempt.session.id, "sess-os");
  assert.equal(uploadCount, 1);
  assert.equal(sessionAttempt, 2);
});

test("partial multi-PDF upload failure keeps first uploaded ID and only retries remaining PDF", async () => {
  const uploaded = [];
  const pdfItems = [
    { key: "k1", name: "a.pdf", rawFile: { name: "a.pdf" } },
    { key: "k2", name: "b.pdf", rawFile: { name: "b.pdf" } },
  ];

  const firstAttempt = await createSessionWithPendingUploads({
    pdfItems,
    existingUploadedByKey: {},
    selectedLibraryIds: [],
    title: "Mixed",
    uploadPdf: async ({ file }) => {
      uploaded.push(file.name);
      if (file.name === "b.pdf") {
        throw new Error("Temporary upload failure");
      }
      return { id: "doc-a" };
    },
    createStudySession: async () => {
      throw new Error("Should not run when upload fails");
    },
  });

  assert.equal(firstAttempt.ok, false);
  assert.equal(firstAttempt.stage, "upload");
  assert.deepEqual(firstAttempt.uploadedByKey, { k1: "doc-a" });
  assert.deepEqual(uploaded, ["a.pdf", "b.pdf"]);

  const retryAttempt = await createSessionWithPendingUploads({
    pdfItems,
    existingUploadedByKey: firstAttempt.uploadedByKey,
    selectedLibraryIds: ["doc-a"],
    title: "Mixed",
    uploadPdf: async ({ file }) => {
      uploaded.push(file.name);
      return { id: "doc-b" };
    },
    createStudySession: async (payload) => {
      // Deduplicates doc-a even if also selected from library.
      assert.deepEqual(payload.documentIds, ["doc-a", "doc-b"]);
      return { id: "sess-mix", documents: payload.documentIds.map((id) => ({ id })) };
    },
  });

  assert.equal(retryAttempt.ok, true);
  assert.deepEqual(uploaded, ["a.pdf", "b.pdf", "b.pdf"]);
});

test("returns session failure when returned study session is missing linked document association", async () => {
  const result = await createSessionWithPendingUploads({
    pdfItems: [{ key: "k1", name: "dbms.pdf", rawFile: { name: "dbms.pdf" } }],
    title: "DBMS",
    uploadPdf: async () => ({ id: "doc-dbms" }),
    createStudySession: async () => ({
      id: "sess-dbms",
      documents: [],
    }),
  });

  assert.equal(result.ok, false);
  assert.equal(result.stage, "session");
  assert.deepEqual(result.uploadedByKey, { k1: "doc-dbms" });
  assert.match(result.error, /not all selected PDFs were linked/i);
});

test("reconcilePendingSessionDraft detects refresh after upload before session creation", () => {
  const storage = createMemoryStorage();
  const userId = "user-1";
  savePendingSessionDraft(
    userId,
    {
      stage: "uploaded_pending_session",
      title: "Recovered CN",
      clientRequestId: "req-1",
      uploadedByKey: { k1: "doc-cn" },
      selectedLibraryIds: [],
      pendingFileNames: [],
    },
    storage,
  );

  const loaded = loadPendingSessionDraft(userId, storage);
  const recovery = reconcilePendingSessionDraft({
    draft: loaded,
    documents: [{ id: "doc-cn", title: "CN" }, { id: "global-1", title: "Global" }],
    studySessions: [],
  });

  assert.equal(recovery.status, "uploaded_pending_session");
  assert.deepEqual(recovery.confirmedDocumentIds, ["doc-cn"]);

  clearPendingSessionDraft(userId, storage);
  assert.equal(loadPendingSessionDraft(userId, storage), null);
});

test("reconcilePendingSessionDraft detects refresh while upload is in progress", () => {
  const recovery = reconcilePendingSessionDraft({
    draft: {
      stage: "uploading",
      title: "In Progress",
      clientRequestId: "req-2",
      uploadedByKey: {},
      selectedLibraryIds: [],
      pendingFileNames: ["networks.pdf"],
    },
    documents: [{ id: "global-only", title: "Existing Global PDF" }],
    studySessions: [],
  });

  assert.equal(recovery.status, "uploading");
  assert.deepEqual(recovery.pendingFileNames, ["networks.pdf"]);
  assert.deepEqual(recovery.confirmedDocumentIds, []);
});

test("reconcilePendingSessionDraft detects completed session when response was lost", () => {
  const recovery = reconcilePendingSessionDraft({
    draft: {
      stage: "creating_session",
      title: "Lost Response",
      clientRequestId: "req-3",
      uploadedByKey: { k1: "doc-1" },
      selectedLibraryIds: [],
    },
    documents: [{ id: "doc-1" }],
    studySessions: [
      {
        id: "sess-3",
        title: "Lost Response",
        client_request_id: "req-3",
        documents: [{ id: "doc-1" }],
      },
    ],
  });

  assert.equal(recovery.status, "completed");
  assert.equal(recovery.session.id, "sess-3");
});

test("reconcilePendingSessionDraft detects incomplete document association", () => {
  const recovery = reconcilePendingSessionDraft({
    draft: {
      stage: "association_incomplete",
      title: "Partial Link",
      clientRequestId: "req-4",
      uploadedByKey: { k1: "doc-1", k2: "doc-2" },
      selectedLibraryIds: [],
    },
    documents: [{ id: "doc-1" }, { id: "doc-2" }],
    studySessions: [
      {
        id: "sess-4",
        title: "Partial Link",
        client_request_id: "req-4",
        documents: [{ id: "doc-1" }],
      },
    ],
  });

  assert.equal(recovery.status, "association_incomplete");
  assert.deepEqual(recovery.missingDocumentIds, ["doc-2"]);
});

test("existing global documents without a pending draft are never treated as incomplete uploads", () => {
  const recovery = reconcilePendingSessionDraft({
    draft: null,
    documents: [{ id: "global-doc-1", title: "Global Syllabus" }],
    studySessions: [],
  });

  assert.equal(recovery.status, "none");
});
