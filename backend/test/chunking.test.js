import test from "node:test";
import assert from "node:assert/strict";

import { resolveChunkingConfig } from "../src/config/rag.js";
import {
  chunkCleanedPages,
  createChunker,
  detectSectionHeading,
  estimateTokenCount,
} from "../src/services/rag/chunking.service.js";

test("chunkCleanedPages packs paragraphs cleanly with monotonic indices and zero empty chunks", () => {
  const chunker = createChunker({ targetTokens: 40, overlapTokens: 10 });
  const pages = [
    {
      pageNumber: 1,
      text: [
        "1. Deadlocks",
        "A deadlock happens when every process waits for a resource held by another process.",
        "Four conditions must hold together: mutual exclusion, hold and wait, no preemption, and circular wait.",
        "Removing any single condition prevents the deadlock state completely.",
      ].join("\n\n"),
    },
  ];

  const result = chunker.chunkCleanedPages(pages);

  assert.ok(result.chunks.length >= 2);
  assert.deepEqual(
    result.chunks.map((c) => c.chunkIndex),
    result.chunks.map((_, idx) => idx),
  );
  assert.ok(result.chunks.every((c) => c.content.trim().length > 0));
  assert.ok(result.chunks.every((c) => c.tokenCount <= 40));
  assert.equal(result.stats.totalChunks, result.chunks.length);
  assert.equal(result.stats.nonEmptyPages, 1);
});

test("chunkCleanedPages tracks cross-page pageStart and pageEnd accurately and skips blank pages", () => {
  const chunker = createChunker({ targetTokens: 60, overlapTokens: 10 });
  const result = chunker.chunkCleanedPages([
    { pageNumber: 1, text: "First page explains relational keys and primary key constraints." },
    { pageNumber: 2, text: "   " },
    { pageNumber: 3, text: "Third page continues with foreign key integrity and cascading deletes." },
  ]);

  assert.equal(result.chunks.length, 1);
  assert.equal(result.chunks[0].pageStart, 1);
  assert.equal(result.chunks[0].pageEnd, 3);
  assert.equal(result.stats.totalInputPages, 3);
  assert.equal(result.stats.nonEmptyPages, 2);
});

test("chunkCleanedPages carries overlap across chunks including oversized paragraphs and skips duplicate trailing overlap", () => {
  const chunker = createChunker({ targetTokens: 30, overlapTokens: 10 });
  const longPara =
    "Sentence one explains virtual memory paging in simple words. " +
    "Sentence two describes how page tables map virtual addresses. " +
    "Sentence three covers translation lookaside buffer cache hits. " +
    "Sentence four notes what happens during a costly page fault.";

  const result = chunker.chunkCleanedPages([{ pageNumber: 4, text: longPara }]);

  assert.ok(result.chunks.length >= 2);
  // Check that consecutive chunks share real overlapping text (word continuity).
  const firstTailWords = result.chunks[0].content.split(/\s+/).slice(-3).join(" ");
  assert.ok(
    result.chunks[1].content.includes(firstTailWords),
    `Expected chunk 1 to repeat tail "${firstTailWords}"`,
  );
  // Last chunk must not be identical to the tail of the previous chunk alone.
  const last = result.chunks[result.chunks.length - 1];
  const prev = result.chunks[result.chunks.length - 2];
  assert.notEqual(last.content, prev.content);
});

test("chunkCleanedPages propagates section headings across paragraphs and pages", () => {
  const chunker = createChunker({ targetTokens: 30, overlapTokens: 5 });
  const result = chunker.chunkCleanedPages([
    {
      pageNumber: 1,
      text: "## Indexing Basics\n\nB-trees keep sorted keys for fast lookup queries across disk pages.",
    },
    {
      pageNumber: 2,
      text: "Balanced tree height stays logarithmic even as table rows grow very large.\n\nDEADLOCK PREVENTION\n\nBreak circular wait using strict lock ordering.",
    },
  ]);

  assert.equal(result.chunks[0].sectionHeading, "Indexing Basics");
  const deadlockChunk = result.chunks.find((c) => c.content.includes("Break circular wait"));
  assert.ok(deadlockChunk);
  assert.equal(deadlockChunk.sectionHeading, "DEADLOCK PREVENTION");

  assert.equal(detectSectionHeading("This is a regular prose sentence ending in a period."), null);
  assert.equal(detectSectionHeading("2.3 Banker's Algorithm"), "2.3 Banker's Algorithm");
});

test("chunkCleanedPages splits unbroken oversized strings safely via hard fallback without looping", () => {
  const chunker = createChunker({ targetTokens: 10, overlapTokens: 2, charsPerToken: 4 });
  const giant = "A".repeat(120);

  const result = chunker.chunkCleanedPages([{ pageNumber: 1, text: giant }]);

  assert.equal(result.chunks.length, 3);
  assert.ok(result.chunks.every((c) => c.content.length <= 40));
  assert.equal(result.chunks.map((c) => c.content).join(""), giant);
});

test("chunkCleanedPages handles tiny single-sentence PDFs and empty input cleanly", () => {
  const tiny = chunkCleanedPages([{ pageNumber: 1, text: "Short handout note." }]);
  assert.equal(tiny.chunks.length, 1);
  assert.equal(tiny.chunks[0].pageStart, 1);
  assert.equal(tiny.chunks[0].pageEnd, 1);
  assert.equal(tiny.chunks[0].sectionHeading, null);

  const empty = chunkCleanedPages([{ pageNumber: 1, text: "" }]);
  assert.deepEqual(empty.chunks, []);
  assert.equal(empty.stats.totalChunks, 0);
  assert.equal(empty.stats.avgTokenCount, 0);
});

test("createChunker and resolveChunkingConfig reject invalid bounds and handle env overrides safely", () => {
  assert.throws(() => chunkCleanedPages("bad"), TypeError);
  assert.throws(() => createChunker({ targetTokens: 0 }), RangeError);
  assert.throws(() => createChunker({ targetTokens: 10, overlapTokens: -1 }), RangeError);
  assert.throws(() => createChunker({ targetTokens: 10, overlapTokens: 10 }), RangeError);

  assert.equal(estimateTokenCount("abcd"), 1);
  assert.equal(estimateTokenCount("abcdefgh"), 2);

  assert.deepEqual(
    resolveChunkingConfig({ RAG_CHUNK_TARGET_TOKENS: "500", RAG_CHUNK_OVERLAP_TOKENS: "80" }),
    { targetTokens: 500, overlapTokens: 80, charsPerToken: 4 },
  );
  assert.deepEqual(
    resolveChunkingConfig({ RAG_CHUNK_TARGET_TOKENS: "200", RAG_CHUNK_OVERLAP_TOKENS: "250" }),
    { targetTokens: 200, overlapTokens: 0, charsPerToken: 4 },
  );
});

test("chunkCleanedPages flushes substantial pages at page boundaries so View -> lands on the exact page", () => {
  const chunker = createChunker({ targetTokens: 60, overlapTokens: 10 });
  const result = chunker.chunkCleanedPages([
    {
      pageNumber: 7,
      text: "Transport layer ensures reliable end-to-end message delivery across the network with error checking and flow control mechanisms.",
    },
    {
      pageNumber: 8,
      text: "Application layer enables end users to access network services such as HTTP web browsing and DNS name resolution.",
    },
  ]);

  assert.equal(result.chunks.length, 2);
  assert.equal(result.chunks[0].pageStart, 7);
  assert.equal(result.chunks[0].pageEnd, 7);
  // Overlap may still sit inside chunk 1 content, while primary pageStart stays strictly 8!
  assert.equal(result.chunks[1].pageStart, 8);
  assert.equal(result.chunks[1].pageEnd, 8);
});
