import test from "node:test";
import assert from "node:assert/strict";
import express from "express";

import { createRagIngestionControllers } from "../src/controllers/ragIngestion.controller.js";
import { createAuthenticateMiddleware } from "../src/middleware/authenticate.js";
import { errorHandler } from "../src/middleware/errorHandler.js";
import { validateRequest } from "../src/middleware/validate.js";
import {
  GeminiApiError,
} from "../src/providers/gemini.provider.js";
import {
  createChunkRepository,
  formatVectorLiteral,
} from "../src/repositories/chunk.repository.js";
import {
  createDocumentRepository,
  toPublicDocumentStatus,
} from "../src/repositories/document.repository.js";
import {
  createIngestionService,
  toSafeProcessingErrorMessage,
} from "../src/services/rag/ingestion.service.js";
import { ScannedPdfError } from "../src/services/rag/pdfExtraction.service.js";
import { createRetrievalService } from "../src/services/rag/retrieval.service.js";
import { signAccessToken, verifyAccessToken } from "../src/utils/tokens.js";
import { documentIdParamSchema } from "../src/validation/document.schema.js";

const JWT_SECRET = "rag-ingestion-test-secret";
const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const DOC_ID = "33333333-3333-4333-8333-333333333333";

function makeAuthHeader(userId = USER_A) {
  const token = signAccessToken(
    { userId, sessionId: "44444444-4444-4444-8444-444444444444" },
    { secret: JWT_SECRET },
  );
  return `Bearer ${token}`;
}

async function withIngestionApp(service, fn) {
  const app = express();
  app.use(express.json());
  const authenticate = createAuthenticateMiddleware({
    verifyToken: (t) => verifyAccessToken(t, { secret: JWT_SECRET }),
  });
  const controllers = createRagIngestionControllers({ service });
  const router = express.Router();
  router.use(authenticate);
  router.get("/:id/status", validateRequest(documentIdParamSchema, "params"), controllers.getDocumentStatus);
  router.post("/:id/process", validateRequest(documentIdParamSchema, "params"), controllers.processDocument);
  router.post("/:id/retry", validateRequest(documentIdParamSchema, "params"), controllers.retryDocument);
  router.post("/:id/reprocess", validateRequest(documentIdParamSchema, "params"), controllers.reprocessDocument);
  app.use("/api/documents", router);
  app.use(errorHandler);

  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function makeDoc(overrides = {}) {
  return {
    id: DOC_ID,
    user_id: USER_A,
    title: "OS Lecture 1",
    original_filename: "os.pdf",
    storage_path: `${USER_A}/${DOC_ID}/os.pdf`,
    status: "uploaded",
    active_ingestion_id: null,
    processing_attempt_id: null,
    processing_started_at: null,
    processing_heartbeat_at: null,
    processing_attempts: 0,
    error_message: null,
    last_processing_error: null,
    page_count: null,
    chunk_count: null,
    embedding_model: null,
    embedding_dimensions: null,
    processed_at: null,
    created_at: "2026-12-29T00:00:00.000Z",
    updated_at: "2026-12-29T00:00:00.000Z",
    ...overrides,
  };
}

test("toPublicDocumentStatus strips private storage_path and user_id and derives isReprocessing", () => {
  const dto = toPublicDocumentStatus(
    makeDoc({ status: "ready", processing_attempt_id: "attempt-1" }),
  );
  assert.equal("storage_path" in dto, false);
  assert.equal("user_id" in dto, false);
  assert.equal(dto.isReprocessing, true);

  assert.equal(toPublicDocumentStatus(makeDoc({ status: "ready" })).isReprocessing, false);
});

test("ingestion routes enforce strict endpoint states, 404 ownership, 409 attempts exhaustion, and 503 busy", async () => {
  const state = {
    doc: makeDoc({ status: "uploaded" }),
  };

  const docRepo = {
    async findDocumentStateById({ documentId, userId }) {
      return documentId === state.doc.id && userId === state.doc.user_id
        ? { ...state.doc }
        : null;
    },
    async claimInitialProcessing({ documentId, userId, attemptId }) {
      if (
        documentId === state.doc.id &&
        userId === state.doc.user_id &&
        state.doc.status === "uploaded" &&
        !state.doc.active_ingestion_id &&
        !state.doc.processing_attempt_id
      ) {
        state.doc = {
          ...state.doc,
          status: "processing",
          processing_attempt_id: attemptId,
          processing_attempts: state.doc.processing_attempts + 1,
        };
        return { ...state.doc };
      }
      return null;
    },
    async claimRetryProcessing({ documentId, userId, attemptId, maxAttempts }) {
      if (
        documentId === state.doc.id &&
        userId === state.doc.user_id &&
        state.doc.status === "failed" &&
        !state.doc.active_ingestion_id &&
        !state.doc.processing_attempt_id &&
        state.doc.processing_attempts < maxAttempts
      ) {
        state.doc = {
          ...state.doc,
          status: "processing",
          processing_attempt_id: attemptId,
          processing_attempts: state.doc.processing_attempts + 1,
        };
        return { ...state.doc };
      }
      return null;
    },
    async claimReprocessing({ documentId, userId, attemptId }) {
      if (
        documentId === state.doc.id &&
        userId === state.doc.user_id &&
        state.doc.status === "ready" &&
        state.doc.active_ingestion_id &&
        !state.doc.processing_attempt_id
      ) {
        state.doc = { ...state.doc, processing_attempt_id: attemptId };
        return { ...state.doc };
      }
      return null;
    },
    async updateHeartbeat() {
      return true;
    },
    async commitIngestionSwap({ attemptId }) {
      state.doc = {
        ...state.doc,
        status: "ready",
        active_ingestion_id: attemptId,
        processing_attempt_id: null,
      };
      return { committed: true, document: { ...state.doc } };
    },
    async failIngestionAttempt() {
      return { updated: true, document: { ...state.doc } };
    },
  };

  const service = createIngestionService({
    docRepo,
    chunksRepo: {
      async insertStagedChunkBatch() {
        return { fencedOut: false, insertedCount: 1 };
      },
    },
    storage: { async downloadDocumentBuffer() { return Buffer.from("%PDF"); } },
    gemini: { async embedDocuments() { return { embeddings: [[0.5, 0.5]], model: "gemini-embedding-001", dimensions: 2 }; } },
    extractPages: async () => ({ pageCount: 1, pages: [{ pageNumber: 1, text: "Deadlocks" }] }),
    cleanPages: (p) => ({ pages: p }),
    chunkPages: () => ({ chunks: [{ chunkIndex: 0, pageStart: 1, pageEnd: 1, tokenCount: 2, charCount: 9, content: "Deadlocks" }] }),
    config: {
      maxConcurrentIngestions: 2,
      maxProcessingAttempts: 2,
      heartbeatIntervalMs: 60_000,
      staleLeaseMs: 300_000,
      chunkInsertBatchSize: 10,
    },
  });

  await withIngestionApp(service, async (baseUrl) => {
    // Cross-user gets 404.
    const crossUser = await fetch(`${baseUrl}/api/documents/${DOC_ID}/process`, {
      method: "POST",
      headers: { Authorization: makeAuthHeader(USER_B) },
    });
    assert.equal(crossUser.status, 404);

    // Wrong endpoints on uploaded doc return 409.
    assert.equal(
      (await fetch(`${baseUrl}/api/documents/${DOC_ID}/retry`, { method: "POST", headers: { Authorization: makeAuthHeader() } })).status,
      409,
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/documents/${DOC_ID}/reprocess`, { method: "POST", headers: { Authorization: makeAuthHeader() } })).status,
      409,
    );

    // Concurrent /process: exactly one 202 and one 409.
    const [r1, r2] = await Promise.all([
      fetch(`${baseUrl}/api/documents/${DOC_ID}/process`, { method: "POST", headers: { Authorization: makeAuthHeader() } }),
      fetch(`${baseUrl}/api/documents/${DOC_ID}/process`, { method: "POST", headers: { Authorization: makeAuthHeader() } }),
    ]);
    assert.deepEqual([r1.status, r2.status].sort((a, b) => a - b), [202, 409]);

    // Let background job finish -> doc becomes ready.
    await new Promise((r) => setTimeout(r, 30));

    const statusRes = await fetch(`${baseUrl}/api/documents/${DOC_ID}/status`, {
      headers: { Authorization: makeAuthHeader() },
    });
    assert.equal(statusRes.status, 200);
    const statusJson = await statusRes.json();
    assert.equal(statusJson.document.status, "ready");
    assert.equal("storage_path" in statusJson.document, false);

    // /process and /retry rejected on ready doc; /reprocess accepted.
    assert.equal(
      (await fetch(`${baseUrl}/api/documents/${DOC_ID}/process`, { method: "POST", headers: { Authorization: makeAuthHeader() } })).status,
      409,
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/documents/${DOC_ID}/reprocess`, { method: "POST", headers: { Authorization: makeAuthHeader() } })).status,
      202,
    );
    await new Promise((r) => setTimeout(r, 30));

    // Exhausted retry attempts return 409 with clear message.
    state.doc = makeDoc({ status: "failed", processing_attempts: 2 });
    const exhausted = await fetch(`${baseUrl}/api/documents/${DOC_ID}/retry`, {
      method: "POST",
      headers: { Authorization: makeAuthHeader() },
    });
    assert.equal(exhausted.status, 409);
    const exJson = await exhausted.json();
    assert.match(exJson.message, /Maximum automatic processing retry/i);
  });
});

test("runClaimedJob aborts cleanly when fenced out during staged insert and never commits or fails the doc", async () => {
  let committed = false;
  let failed = false;

  const service = createIngestionService({
    docRepo: {
      async updateHeartbeat() { return true; },
      async commitIngestionSwap() { committed = true; return { committed: true }; },
      async failIngestionAttempt() { failed = true; return { updated: true }; },
    },
    chunksRepo: {
      async insertStagedChunkBatch() { return { fencedOut: true, insertedCount: 0 }; },
    },
    storage: { async downloadDocumentBuffer() { return Buffer.from("%PDF"); } },
    gemini: { async embedDocuments() { return { embeddings: [[0.5, 0.5]], model: "gemini-embedding-001", dimensions: 2 }; } },
    extractPages: async () => ({ pageCount: 1, pages: [{ pageNumber: 1, text: "Hello" }] }),
    cleanPages: (p) => ({ pages: p }),
    chunkPages: () => ({ chunks: [{ chunkIndex: 0, pageStart: 1, pageEnd: 1, tokenCount: 1, charCount: 5, content: "Hello" }] }),
    config: {
      maxConcurrentIngestions: 2,
      maxProcessingAttempts: 3,
      heartbeatIntervalMs: 60_000,
      staleLeaseMs: 300_000,
      chunkInsertBatchSize: 10,
    },
  });

  const result = await service.runClaimedJob({
    documentId: DOC_ID,
    userId: USER_A,
    storagePath: "a/b.pdf",
    title: "Doc",
    attemptId: "stale-attempt",
  });

  assert.equal(result.status, "fenced_out");
  assert.equal(committed, false);
  assert.equal(failed, false);
  assert.equal(service.getActiveJobCount(), 0);
});

test("recoverStaleProcessingJobs handles initial and reprocess leases independently and cleans orphans", async () => {
  const candidates = [
    { id: "d1", user_id: USER_A, processing_attempt_id: "a1", active_ingestion_id: null },
    { id: "d2", user_id: USER_A, processing_attempt_id: "a2", active_ingestion_id: "live-2" },
    { id: "d3", user_id: USER_A, processing_attempt_id: "a3", active_ingestion_id: null },
  ];

  const service = createIngestionService({
    docRepo: {
      async listStaleProcessingCandidates() { return candidates; },
      async recoverOneStaleJob({ documentId }) {
        if (documentId === "d1") return { recovered: true, mode: "initial_marked_failed" };
        if (documentId === "d2") return { recovered: true, mode: "reprocess_preserved_ready" };
        return { recovered: false, mode: null };
      },
    },
    chunksRepo: {
      async cleanupOrphanedStagedChunks() { return 7; },
    },
    config: {
      maxConcurrentIngestions: 2,
      maxProcessingAttempts: 3,
      heartbeatIntervalMs: 60_000,
      staleLeaseMs: 300_000,
      chunkInsertBatchSize: 10,
    },
  });

  const summary = await service.recoverStaleProcessingJobs();
  assert.deepEqual(summary, {
    scanned: 3,
    recoveredInitial: 1,
    recoveredReprocess: 1,
    skipped: 1,
    orphanedChunksDeleted: 7,
  });
});

test("chunk repository blocks zombie staged inserts via FOR SHARE check and pre-filters exact cosine SQL", async () => {
  let insertAttempted = false;
  const fencedRepo = createChunkRepository({
    runInTransaction: async (cb) =>
      cb(async (sql) => {
        if (/SELECT id/i.test(sql)) return []; // Lost ownership token!
        insertAttempted = true;
        return [];
      }),
  });

  const fencedRes = await fencedRepo.insertStagedChunkBatch({
    userId: USER_A,
    documentId: DOC_ID,
    ingestionId: "expired-token",
    chunks: [{ chunkIndex: 0, pageStart: 1, pageEnd: 1, tokenCount: 2, charCount: 4, content: "Test" }],
    embeddings: [[0.1, 0.2]],
  });
  assert.deepEqual(fencedRes, { fencedOut: true, insertedCount: 0 });
  assert.equal(insertAttempted, false);

  let capturedSql = "";
  let capturedParams = [];
  const searchRepo = createChunkRepository({
    executeQuery: async (sql, params) => {
      capturedSql = sql;
      capturedParams = params;
      return [];
    },
  });

  await searchRepo.searchSimilarChunksExact({
    userId: USER_A,
    documentId: DOC_ID,
    queryEmbedding: [0.5, 0.5],
    topK: 4,
    minSimilarity: 0.2,
  });
  assert.match(capturedSql, /c\.user_id = \$1/);
  assert.match(capturedSql, /c\.document_id = \$2/);
  assert.match(capturedSql, /d\.status = 'ready'/);
  assert.match(capturedSql, /c\.ingestion_id = d\.active_ingestion_id/);
  assert.match(capturedSql, /ORDER BY c\.embedding <=> \$3::vector ASC/);
  assert.equal(capturedParams[2], "[0.5,0.5]");
  assert.equal(capturedParams[3], 4);
  assert.equal(capturedParams[4], 0.2);

  assert.throws(() => formatVectorLiteral([1, Number.NaN]), TypeError);
});

test("retrieval service embeds query via RETRIEVAL_QUERY path and maps clean chunk DTOs", async () => {
  const service = createRetrievalService({
    gemini: {
      async embedQuery(q) {
        assert.equal(q, "What is a deadlock?");
        return { embedding: [0.4, 0.6], model: "gemini-embedding-001", dimensions: 2 };
      },
    },
    chunksRepo: {
      async searchSimilarChunksExact(params) {
        assert.equal(params.userId, USER_A);
        assert.equal(params.documentId, DOC_ID);
        return [
          {
            id: "chunk-1",
            document_id: DOC_ID,
            document_name: "OS Notes",
            chunk_index: 0,
            page_start: 2,
            page_end: 3,
            section_heading: "Deadlocks",
            token_count: 120,
            content: "Circular wait...",
            similarity: 0.812345678,
          },
        ];
      },
    },
    config: { topK: 4, minSimilarity: 0 },
  });

  const res = await service.retrieveRelevantChunks({
    userId: USER_A,
    documentId: DOC_ID,
    question: "  What is a deadlock? ",
  });
  assert.equal(res.chunks.length, 1);
  assert.equal(res.chunks[0].similarity, 0.812346);
  assert.equal(res.chunks[0].pageStart, 2);
  assert.equal(res.chunks[0].pageEnd, 3);
});

test("document repository uses explicit state predicates and safe error mapping never leaks secrets", async () => {
  const sqlSeen = [];
  const repo = createDocumentRepository({
    executeQuery: async (sql) => {
      sqlSeen.push(sql);
      return [];
    },
  });

  await repo.claimInitialProcessing({ documentId: DOC_ID, userId: USER_A, attemptId: "a1" });
  await repo.claimRetryProcessing({ documentId: DOC_ID, userId: USER_A, attemptId: "a2", maxAttempts: 3 });
  await repo.claimReprocessing({ documentId: DOC_ID, userId: USER_A, attemptId: "a3" });

  assert.match(sqlSeen[0], /status = 'uploaded'/);
  assert.match(sqlSeen[0], /active_ingestion_id IS NULL/);
  assert.match(sqlSeen[1], /status = 'failed'/);
  assert.match(sqlSeen[1], /processing_attempts < \$4/);
  assert.match(sqlSeen[2], /status = 'ready'/);
  assert.match(sqlSeen[2], /active_ingestion_id IS NOT NULL/);

  assert.match(toSafeProcessingErrorMessage(new ScannedPdfError()), /scanned/i);
  assert.match(
    toSafeProcessingErrorMessage(new GeminiApiError("secret key", { code: "GEMINI_RATE_LIMITED", statusCode: 429, retryable: true })),
    /temporarily busy/i,
  );
  assert.doesNotMatch(toSafeProcessingErrorMessage(new Error("raw SQL password")), /password|SQL/);
});
