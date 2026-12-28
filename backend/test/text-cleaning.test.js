import test from "node:test";
import assert from "node:assert/strict";

import {
  cleanExtractedPages,
  createTextCleaner,
} from "../src/services/rag/textCleaning.service.js";

test("cleanExtractedPages fixes line endings, ligatures, control chars, and extra spaces while preserving math and code indentation", () => {
  const input = [
    {
      pageNumber: 1,
      text: "1.   De\uFB01nition\u00A0of  Flow\r\n\u0000\u200BAlgorithm   uses algo-\nrithms.\r\n\r\n\r\n\r\nT(n) <= O(n log n) -> ∑ x_i\n    if (x > 0) {\n        return x - \ny;\n    }\n- bullet item",
    },
  ];

  const result = cleanExtractedPages(input);

  assert.equal(result.pages.length, 1);
  assert.equal(result.pages[0].pageNumber, 1);
  assert.equal(
    result.pages[0].text,
    [
      "1. Definition of Flow",
      "Algorithm uses algorithms.",
      "",
      "T(n) <= O(n log n) -> ∑ x_i",
      "    if (x > 0) {",
      "        return x -",
      "y;",
      "    }",
      "- bullet item",
    ].join("\n"),
  );
  assert.equal(result.stats.normalizedLigatures, 1);
  assert.equal(result.stats.removedControlChars, 2);
  assert.equal(result.stats.joinedHyphenWords, 1);
  assert.equal(result.totalCharCount, result.pages[0].charCount);
});

test("cleanExtractedPages removes repeated headers and footers on 4+ page PDFs without deleting body lines", () => {
  const input = [
    {
      pageNumber: 1,
      text: "CS301 Operating Systems\nDeadlocks occur when processes wait.\nNotes - Page 1 of 4",
    },
    {
      pageNumber: 2,
      text: "CS301 Operating Systems\nMutual exclusion is condition one.\nNotes - Page 2 of 4",
    },
    {
      pageNumber: 3,
      text: "CS301 Operating Systems\nBody mentions CS301 Operating Systems explicitly.\nNotes - Page 3 of 4",
    },
    {
      pageNumber: 4,
      text: "CS301 Operating Systems\nHold and wait is condition two.\nNotes - Page 4 of 4",
    },
  ];

  const result = cleanExtractedPages(input);

  assert.equal(result.stats.removedHeaderFooterLines, 8);
  assert.equal(result.pages[0].text, "Deadlocks occur when processes wait.");
  assert.equal(result.pages[1].text, "Mutual exclusion is condition one.");
  assert.equal(
    result.pages[2].text,
    "Body mentions CS301 Operating Systems explicitly.",
  );
  assert.equal(result.pages[3].text, "Hold and wait is condition two.");
  assert.deepEqual(
    result.pages.map((p) => p.pageNumber),
    [1, 2, 3, 4],
  );
});

test("cleanExtractedPages skips header/footer removal on short 1-3 page PDFs", () => {
  const input = [
    { pageNumber: 1, text: "Lecture Notes\nTopic A explained." },
    { pageNumber: 2, text: "Lecture Notes\nTopic B explained." },
    { pageNumber: 3, text: "Lecture Notes\nTopic C explained." },
  ];

  const result = cleanExtractedPages(input);

  assert.equal(result.stats.removedHeaderFooterLines, 0);
  assert.match(result.pages[0].text, /^Lecture Notes\n/);
  assert.match(result.pages[2].text, /^Lecture Notes\n/);
});

test("cleanExtractedPages preserves page entries when a page becomes empty after chrome removal and keeps unique lines", () => {
  const input = [
    { pageNumber: 1, text: "Repeated Header\nUnique Content A" },
    { pageNumber: 2, text: "Repeated Header\nUnique Content B" },
    { pageNumber: 3, text: "Repeated Header\nUnique Content C" },
    { pageNumber: 4, text: "Repeated Header" },
  ];

  const result = cleanExtractedPages(input);

  assert.equal(result.pages.length, 4);
  assert.equal(result.pages[3].pageNumber, 4);
  assert.equal(result.pages[3].text, "");
  assert.equal(result.pages[3].charCount, 0);
});

test("cleanExtractedPages supports custom frequency threshold and rejects non-array input", () => {
  assert.throws(() => cleanExtractedPages("bad-input"), TypeError);

  const strictCleaner = createTextCleaner({
    minPagesForHeaderFooter: 4,
    headerFooterFrequency: 0.75,
  });

  const input = [
    { pageNumber: 1, text: "Header X\nBody 1" },
    { pageNumber: 2, text: "Header X\nBody 2" },
    { pageNumber: 3, text: "Body 3" },
    { pageNumber: 4, text: "Body 4" },
  ];

  const result = strictCleaner.cleanExtractedPages(input);
  assert.equal(result.stats.removedHeaderFooterLines, 0);
});

test("cleanExtractedPages preserves numbered headings like Theorem 1..4 instead of treating them as repeated headers", () => {
  const result = cleanExtractedPages([
    { pageNumber: 1, text: "Theorem 1\nStatement A\nDetails A\nFooter - 1" },
    { pageNumber: 2, text: "Theorem 2\nStatement B\nDetails B\nFooter - 2" },
    { pageNumber: 3, text: "Theorem 3\nStatement C\nDetails C\nFooter - 3" },
    { pageNumber: 4, text: "Theorem 4\nStatement D\nDetails D\nFooter - 4" },
  ]);

  assert.equal(result.stats.removedHeaderFooterLines, 4);
  assert.match(result.pages[0].text, /^Theorem 1\n/);
  assert.match(result.pages[3].text, /^Theorem 4\n/);
  assert.doesNotMatch(result.pages[0].text, /Footer - 1/);
});

test("cleanExtractedPages preserves hyphenated compounds with uppercase continuation", () => {
  const result = cleanExtractedPages([
    {
      pageNumber: 1,
      text: "Self-\nAttention helps transformers learn context.",
    },
  ]);

  assert.equal(
    result.pages[0].text,
    "Self-\nAttention helps transformers learn context.",
  );
  assert.equal(result.stats.joinedHyphenWords, 0);
});
