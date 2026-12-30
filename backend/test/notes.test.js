import assert from "node:assert/strict";
import test from "node:test";
import { createNotesControllers } from "../src/controllers/notes.controller.js";
import { resolveNotesConfig } from "../src/config/rag.js";
import { GeminiApiError } from "../src/providers/gemini.provider.js";
import {
  batchChunksByTokenBudget,
  buildNotesBatchPrompt,
  createNotesService,
  detectChapters,
  parseAndVerifyBatchSections,
  stitchSectionsToMarkdown,
} from "../src/services/rag/notes.service.js";
import {
  generateNotesBodySchema,
  updateNotesBodySchema,
  updateNotesParamSchema,
} from "../src/validation/notes.schema.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const DOC_ID = "22222222-2222-4222-8222-222222222222";
const ING_OLD = "33333333-3333-4333-8333-333333333333";
const ING_NEW = "44444444-4444-4444-8444-444444444444";

function makeChunks(overrides = []) {
  const defaults = [
    {
      id: "aaaaaaaa-0000-4000-8000-000000000001",
      documentId: DOC_ID,
      ingestionId: ING_NEW,
      chunkIndex: 0,
      pageStart: 1,
      pageEnd: 2,
      tokenCount: 500,
      charCount: 2000,
      sectionHeading: null,
      content: "Network topologies include Star, Bus, Mesh, and Tree.",
    },
    {
      id: "aaaaaaaa-0000-4000-8000-000000000002",
      documentId: DOC_ID,
      ingestionId: ING_NEW,
      chunkIndex: 1,
      pageStart: 3,
      pageEnd: 4,
      tokenCount: 600,
      charCount: 2400,
      sectionHeading: null,
      content: "LAN, MAN, WAN, and GAN classify networks by coverage area.",
    },
    {
      id: "aaaaaaaa-0000-4000-8000-000000000003",
      documentId: DOC_ID,
      ingestionId: ING_NEW,
      chunkIndex: 2,
      pageStart: 5,
      pageEnd: 6,
      tokenCount: 650,
      charCount: 2600,
      sectionHeading: null,
      content: "OSI model divides networking into seven layers.",
    },
  ];
  return overrides.length > 0 ? overrides : defaults;
}

function makeMockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

test("resolveNotesConfig reuses RAG-FIX-005 generation defaults", () => {
  const cfg = resolveNotesConfig({});
  assert.equal(cfg.maxOutputTokens, 4096);
  assert.equal(cfg.thinkingLevel, "LOW");
  assert.equal(cfg.temperature, 0.2);
  assert.equal(cfg.batchInputTokens, 2200);
});

test("detectChapters groups by sectionHeading when present and falls back cleanly by token budget when null", () => {
  const headed = makeChunks().map((c, idx) => ({
    ...c,
    sectionHeading: idx < 2 ? "Chapter 1: Basics" : "Chapter 2: OSI",
  }));
  const chapters = detectChapters(headed);
  assert.equal(chapters.length, 2);
  assert.equal(chapters[0].title, "Chapter 1: Basics");
  assert.equal(chapters[0].isFallbackSection, false);
  assert.equal(chapters[0].chunkCount, 2);
  assert.equal(chapters[1].title, "Chapter 2: OSI");
  assert.equal(chapters[1].pageStart, 5);

  const fallback = detectChapters(makeChunks(), { fallbackSectionTokens: 1000 });
  assert.equal(fallback.length, 3);
  assert.equal(fallback[0].isFallbackSection, true);
  assert.equal(fallback[0].chapterKey, "pages-1-2");
  assert.equal(fallback[1].chapterKey, "pages-3-4");
  assert.equal(fallback[2].chapterKey, "pages-5-6");
});

test("batchChunksByTokenBudget packs consecutive chunks by token budget and never drops an oversized chunk", () => {
  const chunks = makeChunks([
    { ...makeChunks()[0], tokenCount: 1500 },
    { ...makeChunks()[1], tokenCount: 900 },
    { ...makeChunks()[2], tokenCount: 400 },
  ]);
  const batches = batchChunksByTokenBudget(chunks, 1200);
  assert.equal(batches.length, 3);
  assert.equal(batches[0][0].chunkIndex, 0);
  assert.equal(batches[1][0].chunkIndex, 1);
  assert.equal(batches[2][0].chunkIndex, 2);
});

test("parseAndVerifyBatchSections maps real PostgreSQL UUIDs & pageNumbers and ignores model pageNumbers or fake IDs", () => {
  const batch = makeChunks().slice(0, 2);
  const { chunkLabelMap, uuidMap } = buildNotesBatchPrompt({
    batch,
    chapterTitle: "Section 1",
  });

  const rawText = JSON.stringify({
    sections: [
      {
        title: "Network Topologies",
        contentMarkdown: "- **Star:** uses central hub.",
        chunkIds: ["C1", "C99"],
        pageNumbers: [999, 1000],
      },
      {
        title: "Coverage Areas",
        contentMarkdown: "- **LAN:** local area network.",
        chunkIds: [batch[1].id],
      },
    ],
  });

  const parsed = parseAndVerifyBatchSections({
    rawText,
    chunkLabelMap,
    uuidMap,
  });

  assert.equal(parsed.valid, true);
  assert.equal(parsed.sections.length, 2);
  assert.deepEqual(parsed.sections[0].chunkIds, [batch[0].id]);
  assert.deepEqual(parsed.sections[0].pageNumbers, [1, 2]);
  assert.equal(parsed.sections[0].hasVerifiedSource, true);
  assert.deepEqual(parsed.sections[1].chunkIds, [batch[1].id]);
  assert.deepEqual(parsed.sections[1].pageNumbers, [3, 4]);
});

test("notesService retries a MAX_TOKENS batch once with smaller sub-batches and marks complete when split succeeds", async () => {
  const chunks = makeChunks().slice(0, 2);
  const calls = [];
  let savedRecord = null;

  const service = createNotesService({
    config: {
      batchInputTokens: 5000,
      fallbackSectionTokens: 5000,
      staleLeaseMs: 60_000,
      temperature: 0.2,
      maxOutputTokens: 4096,
      thinkingLevel: "LOW",
      timeoutMs: 30_000,
    },
    gemini: {
      llmModel: "gemini-3-flash-preview",
      async generateGroundedAnswer(req) {
        calls.push(req);
        assert.equal(req.responseMimeType, "application/json");
        assert.equal(req.maxOutputTokens, 4096);
        assert.equal(req.thinkingLevel, "LOW");
        if (calls.length === 1) {
          return {
            text: '{"sections":[{"title":"Cut off"',
            model: "gemini-3-flash-preview",
            finishReason: "MAX_TOKENS",
            truncated: true,
          };
        }
        return {
          text: JSON.stringify({
            sections: [
              {
                title: calls.length === 2 ? "Topologies" : "Coverage",
                contentMarkdown: "- Bullet point.",
                chunkIds: ["C1"],
              },
            ],
          }),
          model: "gemini-3-flash-preview",
          finishReason: "STOP",
          truncated: false,
        };
      },
    },
    notesRepo: {
      async findOwnedDocument() {
        return {
          id: DOC_ID,
          title: "CN Notes",
          status: "ready",
          active_ingestion_id: ING_NEW,
          page_count: 6,
        };
      },
      async listActiveChunksForNotes() {
        return chunks;
      },
      async findNoteByChapter() {
        return null;
      },
      async claimChapterGeneration(args) {
        return { id: "note-1", ...args, status: "generating", isUserEdited: false };
      },
      async completeChapterGeneration(args) {
        savedRecord = {
          id: "note-1",
          documentId: args.documentId,
          chapterKey: args.chapterKey,
          chapterTitle: args.chapterTitle,
          pageStart: args.pageStart,
          pageEnd: args.pageEnd,
          sourceIngestionId: args.sourceIngestionId,
          status: "ready",
          sections: args.sections,
          markdown: args.markdown,
          editedMarkdown: null,
          isUserEdited: false,
          effectiveMarkdown: args.markdown,
          generationModel: args.generationModel,
          truncated: args.truncated,
        };
        return savedRecord;
      },
      async failChapterGeneration() {
        throw new Error("Should not fail");
      },
    },
  });

  const result = await service.generateChapterNotes({
    userId: USER_ID,
    documentId: DOC_ID,
    chapterKey: "pages-1-4",
  });

  assert.equal(result.outcome, "ok");
  assert.equal(calls.length, 3);
  assert.equal(result.note.truncated, false);
  assert.equal(result.note.sections.length, 2);
  assert.deepEqual(result.note.sections[0].pageNumbers, [1, 2]);
  assert.deepEqual(result.note.sections[1].pageNumbers, [3, 4]);
  assert.ok(stitchSectionsToMarkdown(savedRecord.sections).includes("## Topologies"));
});

test("notesService flags truncated=true when a single-chunk retry still hits MAX_TOKENS", async () => {
  const chunks = makeChunks().slice(0, 1);
  let committedTruncated = null;

  const service = createNotesService({
    config: {
      batchInputTokens: 2200,
      fallbackSectionTokens: 5000,
      staleLeaseMs: 60_000,
      temperature: 0.2,
      maxOutputTokens: 4096,
      thinkingLevel: "LOW",
      timeoutMs: 30_000,
    },
    gemini: {
      llmModel: "gemini-3-flash-preview",
      async generateGroundedAnswer() {
        return {
          text: JSON.stringify({
            sections: [
              { title: "Partial Section", contentMarkdown: "- Partial.", chunkIds: ["C1"] },
            ],
          }),
          model: "gemini-3-flash-preview",
          finishReason: "MAX_TOKENS",
          truncated: true,
        };
      },
    },
    notesRepo: {
      async findOwnedDocument() {
        return {
          id: DOC_ID,
          title: "CN Notes",
          status: "ready",
          active_ingestion_id: ING_NEW,
          page_count: 2,
        };
      },
      async listActiveChunksForNotes() {
        return chunks;
      },
      async findNoteByChapter() {
        return null;
      },
      async claimChapterGeneration(args) {
        return { id: "note-1", ...args, status: "generating", isUserEdited: false };
      },
      async completeChapterGeneration(args) {
        committedTruncated = args.truncated;
        return {
          id: "note-1",
          ...args,
          status: "ready",
          isUserEdited: false,
          editedMarkdown: null,
          effectiveMarkdown: args.markdown,
        };
      },
    },
  });

  const result = await service.generateChapterNotes({
    userId: USER_ID,
    documentId: DOC_ID,
    chapterKey: "pages-1-2",
  });

  assert.equal(result.outcome, "ok");
  assert.equal(committedTruncated, true);
  assert.equal(result.note.truncated, true);
});

test("notesService protects user-edited notes, detects staleness, and blocks concurrent generation", async () => {
  const editedExisting = {
    id: "note-1",
    documentId: DOC_ID,
    chapterKey: "pages-1-2",
    chapterTitle: "Section 1 (Pages 1-2)",
    pageStart: 1,
    pageEnd: 2,
    sourceIngestionId: ING_OLD,
    status: "ready",
    sections: [],
    markdown: "## AI",
    editedMarkdown: "## My custom notes",
    isUserEdited: true,
    effectiveMarkdown: "## My custom notes",
    truncated: false,
  };

  let failCalled = false;
  let clearFlag = null;

  const service = createNotesService({
    gemini: {
      llmModel: "gemini-3-flash-preview",
      async generateGroundedAnswer() {
        if (clearFlag === "fail") {
          throw new GeminiApiError("Temporary error", { statusCode: 502 });
        }
        return {
          text: JSON.stringify({
            sections: [{ title: "Fresh", contentMarkdown: "- Fresh note.", chunkIds: ["C1"] }],
          }),
          model: "gemini-3-flash-preview",
          finishReason: "STOP",
          truncated: false,
        };
      },
    },
    notesRepo: {
      async findOwnedDocument() {
        return {
          id: DOC_ID,
          title: "CN Notes",
          status: "ready",
          active_ingestion_id: ING_NEW,
          page_count: 2,
        };
      },
      async listActiveChunksForNotes() {
        return makeChunks().slice(0, 1);
      },
      async listNotesByDocument() {
        return [editedExisting];
      },
      async findNoteByChapter() {
        return editedExisting;
      },
      async claimChapterGeneration() {
        return clearFlag === "busy" ? null : { ...editedExisting, status: "generating" };
      },
      async completeChapterGeneration(args) {
        clearFlag = args.clearUserEdits;
        return {
          ...editedExisting,
          sourceIngestionId: args.sourceIngestionId,
          sections: args.sections,
          markdown: args.markdown,
          editedMarkdown: null,
          isUserEdited: false,
          effectiveMarkdown: args.markdown,
          truncated: false,
        };
      },
      async failChapterGeneration() {
        failCalled = true;
        return editedExisting;
      },
    },
  });

  // Stale detection
  const fetched = await service.getDocumentNotes({ userId: USER_ID, documentId: DOC_ID });
  assert.equal(fetched.hasStaleNotes, true);
  assert.equal(fetched.notes[0].isStale, true);

  // Protect user edits without confirmation
  const blocked = await service.generateChapterNotes({
    userId: USER_ID,
    documentId: DOC_ID,
    chapterKey: "pages-1-2",
    confirmOverwrite: false,
  });
  assert.equal(blocked.outcome, "edits_exist");

  // Concurrency conflict
  clearFlag = "busy";
  const busy = await service.generateChapterNotes({
    userId: USER_ID,
    documentId: DOC_ID,
    chapterKey: "pages-1-2",
    confirmOverwrite: true,
  });
  assert.equal(busy.outcome, "generation_in_progress");

  // Failure during overwrite still invokes failChapterGeneration (preserves edits in DB)
  clearFlag = "fail";
  await assert.rejects(
    () =>
      service.generateChapterNotes({
        userId: USER_ID,
        documentId: DOC_ID,
        chapterKey: "pages-1-2",
        confirmOverwrite: true,
      }),
    GeminiApiError,
  );
  assert.equal(failCalled, true);

  // Confirmed overwrite clears edits on success
  clearFlag = null;
  const overwritten = await service.generateChapterNotes({
    userId: USER_ID,
    documentId: DOC_ID,
    chapterKey: "pages-1-2",
    confirmOverwrite: true,
  });
  assert.equal(overwritten.outcome, "ok");
  assert.equal(clearFlag, true);
  assert.equal(overwritten.note.isUserEdited, false);
  assert.equal(overwritten.note.isStale, false);
});

test("notes validation schemas reject invalid chapter keys and unknown fields", () => {
  assert.equal(
    generateNotesBodySchema.safeParse({ chapterKey: "pages-1-4" }).success,
    true,
  );
  assert.equal(
    generateNotesBodySchema.safeParse({
      chapterKey: "pages-1-4",
      pageNumbers: [1],
    }).success,
    false,
  );
  assert.equal(
    updateNotesParamSchema.safeParse({ id: DOC_ID, chapterKey: "INVALID KEY!" }).success,
    false,
  );
  assert.equal(
    updateNotesBodySchema.safeParse({ editedMarkdown: "Updated text" }).success,
    true,
  );
  assert.equal(
    updateNotesBodySchema.safeParse({ editedMarkdown: null }).success,
    true,
  );
  assert.equal(
    updateNotesBodySchema.safeParse({ editedMarkdown: "   " }).success,
    false,
  );
});

test("notes controllers map 401, 404, 409 USER_EDITS_EXIST, 409 busy, and 502 safely", async () => {
  const controllers = createNotesControllers({
    service: {
      async getDocumentNotes({ documentId }) {
        if (documentId === "missing") return { outcome: "not_found" };
        return {
          outcome: "ok",
          document: { id: DOC_ID },
          chapters: [],
          notes: [],
          hasStaleNotes: false,
        };
      },
      async generateChapterNotes({ chapterKey }) {
        if (chapterKey === "edited") return { outcome: "edits_exist", note: { id: "n1" } };
        if (chapterKey === "busy") return { outcome: "generation_in_progress", note: null };
        if (chapterKey === "not-ready") return { outcome: "not_ready" };
        if (chapterKey === "boom") {
          throw new GeminiApiError("Blocked", {
            code: "GEMINI_BLOCKED_RESPONSE",
            statusCode: 502,
          });
        }
        return {
          outcome: "ok",
          chapter: { chapterKey },
          note: { id: "n1", truncated: false },
          batchCount: 1,
        };
      },
      async saveEditedChapterNotes() {
        return { outcome: "ok", note: { id: "n1", isUserEdited: true } };
      },
    },
  });

  const r401 = makeMockRes();
  await controllers.getNotes({ params: { id: DOC_ID }, user: null }, r401, () => {});
  assert.equal(r401.statusCode, 401);

  const r404 = makeMockRes();
  await controllers.getNotes({ params: { id: "missing" }, user: { id: USER_ID } }, r404, () => {});
  assert.equal(r404.statusCode, 404);

  const rEdit = makeMockRes();
  await controllers.generateNotes(
    { params: { id: DOC_ID }, body: { chapterKey: "edited" }, user: { id: USER_ID } },
    rEdit,
    () => {},
  );
  assert.equal(rEdit.statusCode, 409);
  assert.equal(rEdit.body.code, "USER_EDITS_EXIST");
  assert.equal(rEdit.body.requiresConfirmation, true);

  const rBusy = makeMockRes();
  await controllers.generateNotes(
    { params: { id: DOC_ID }, body: { chapterKey: "busy" }, user: { id: USER_ID } },
    rBusy,
    () => {},
  );
  assert.equal(rBusy.statusCode, 409);
  assert.equal(rBusy.body.code, "GENERATION_IN_PROGRESS");

  const rBlocked = makeMockRes();
  await controllers.generateNotes(
    { params: { id: DOC_ID }, body: { chapterKey: "boom" }, user: { id: USER_ID } },
    rBlocked,
    () => {},
  );
  assert.equal(rBlocked.statusCode, 502);
});
