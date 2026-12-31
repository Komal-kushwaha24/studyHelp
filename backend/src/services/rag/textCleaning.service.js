export const DEFAULT_MIN_PAGES_FOR_HEADER_FOOTER = 4;
export const DEFAULT_HEADER_FOOTER_FREQUENCY = 0.6;
const HEADER_FOOTER_ZONE_LINES = 2;
const MIN_CHROME_LINE_LENGTH = 4;
const MAX_CHROME_LINE_LENGTH = 120;

const LIGATURE_MAP = new Map([
  ["\uFB00", "ff"],
  ["\uFB01", "fi"],
  ["\uFB02", "fl"],
  ["\uFB03", "ffi"],
  ["\uFB04", "ffl"],
  ["\uFB05", "st"],
  ["\uFB06", "st"],
]);

const LIGATURE_REGEX = /[\uFB00-\uFB06]/g;
const ZERO_WIDTH_REGEX = /[\u200B-\u200D\uFEFF]/g;
const CONTROL_CHAR_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
// Only join hyphenated line breaks when a word splits before a lowercase continuation
// so subtraction (`x -\ny`), bullets (`- item`), and capitalized compounds stay intact.
const HYPHEN_LINE_WRAP_REGEX = /([A-Za-z])-\n([a-z])/g;

/**
 * Normalize a candidate header/footer line purely for cross-page frequency
 * matching so `"CS301 Notes | Page 1"` and `"CS301 Notes | Page 2"` match,
 * without collapsing real numbered headings like `"Theorem 1"` / `"Theorem 2"`.
 */
function looksLikeProseWithPageRef(normalizedLine) {
  // Do not collapse repeated academic cross-references such as
  // "See pg. 1 of 40 for the full proof of correctness." into a shared footer.
  const hasChromeSeparator = /[|–—]/.test(normalizedLine);
  if (hasChromeSeparator) return false;
  const startsAsSentence = /^(see|refer|compare|note|for|as shown|shown on|found on|cf\.)\b/i.test(
    normalizedLine,
  );
  const endsWithSentencePeriod = /\.\s*$/.test(normalizedLine);
  return startsAsSentence || (normalizedLine.length > 35 && endsWithSentencePeriod);
}

function toChromeFingerprint(line) {
  const normalized = line.trim().toLowerCase().replace(/\s+/g, " ");
  if (looksLikeProseWithPageRef(normalized)) {
    return normalized;
  }
  return normalized
    .replace(/\bpage\s+\d+(\s*(of|\/)\s*\d+)?\b/g, "page #")
    .replace(/\bpg\.?\s*\d+(\s*(of|\/)\s*\d+)?\b/g, "pg #")
    .replace(/\b\d+\s*\/\s*\d+\b/g, "#/#")
    .replace(/([|\-–—]\s*)\d+\s*$/g, "$1#");
}

function isEligibleChromeLine(fingerprint) {
  return (
    fingerprint.length >= MIN_CHROME_LINE_LENGTH &&
    fingerprint.length <= MAX_CHROME_LINE_LENGTH
  );
}

/**
 * Identify indices of non-empty lines inside the top (`header`) or bottom
 * (`footer`) zone of a page.
 */
function getZoneLineIndices(lines, zone) {
  const nonEmptyIndices = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].trim().length > 0) {
      nonEmptyIndices.push(i);
    }
  }
  if (zone === "header") {
    return nonEmptyIndices.slice(0, HEADER_FOOTER_ZONE_LINES);
  }
  // Exclude header-zone indices so very short 1-2 line pages never classify
  // their only content line as a footer as well.
  const footerCandidates = nonEmptyIndices.slice(HEADER_FOOTER_ZONE_LINES);
  return footerCandidates.slice(-HEADER_FOOTER_ZONE_LINES);
}

/**
 * Find fingerprints that repeat in the same zone (header or footer) on at
 * least `minPagesCount` distinct pages.
 */
function detectRepeatedChrome(pageLineArrays, minPagesForHeaderFooter, frequency) {
  if (pageLineArrays.length < minPagesForHeaderFooter) {
    return { header: new Set(), footer: new Set() };
  }

  const requiredPages = Math.ceil(pageLineArrays.length * frequency);
  const countForZone = (zone) => {
    const counts = new Map();
    for (const lines of pageLineArrays) {
      const seenOnPage = new Set();
      for (const idx of getZoneLineIndices(lines, zone)) {
        const fingerprint = toChromeFingerprint(lines[idx]);
        if (isEligibleChromeLine(fingerprint) && !seenOnPage.has(fingerprint)) {
          seenOnPage.add(fingerprint);
          counts.set(fingerprint, (counts.get(fingerprint) ?? 0) + 1);
        }
      }
    }

    const repeated = new Set();
    for (const [fingerprint, count] of counts.entries()) {
      if (count >= requiredPages) {
        repeated.add(fingerprint);
      }
    }
    return repeated;
  };

  return {
    header: countForZone("header"),
    footer: countForZone("footer"),
  };
}

/**
 * Normalize one page's raw extracted text while preserving headings, formulas,
 * leading code indentation, and paragraph breaks.
 */
function cleanSinglePageText(rawText) {
  let removedControlChars = 0;
  let normalizedLigatures = 0;
  let joinedHyphenWords = 0;

  let text = typeof rawText === "string" ? rawText : "";

  // 1. Standardize line endings and Unicode composition.
  text = text.replace(/\r\n?/g, "\n").normalize("NFC");

  // 2. Replace common PDF typographic ligatures (e.g., "ﬁ" -> "fi").
  text = text.replace(LIGATURE_REGEX, (match) => {
    normalizedLigatures += 1;
    return LIGATURE_MAP.get(match) ?? match;
  });

  // 3. Replace non-breaking spaces with regular spaces and strip invisible/control chars.
  text = text.replace(/\u00A0/g, " ");
  text = text.replace(ZERO_WIDTH_REGEX, () => {
    removedControlChars += 1;
    return "";
  });
  text = text.replace(CONTROL_CHAR_REGEX, () => {
    removedControlChars += 1;
    return "";
  });

  // 4. Trim trailing spaces and collapse extra spaces inside prose while keeping
  //    leading indentation untouched for code blocks.
  const normalizedLines = text.split("\n").map((line) => {
    const trimmedEnd = line.trimEnd();
    const match = trimmedEnd.match(/^([ \t]*)(.*)$/);
    const indent = match ? match[1] : "";
    const content = match ? match[2] : trimmedEnd;
    return `${indent}${content.replace(/ {2,}/g, " ")}`;
  });
  text = normalizedLines.join("\n");

  // 5. Rejoin simple hyphenated word wraps across lines ("algo-\nrithm").
  text = text.replace(HYPHEN_LINE_WRAP_REGEX, (_, left, right) => {
    joinedHyphenWords += 1;
    return `${left}${right}`;
  });

  return {
    text,
    stats: {
      removedControlChars,
      normalizedLigatures,
      joinedHyphenWords,
    },
  };
}

/**
 * Strip detected repeated chrome lines only from top/bottom zones of each page,
 * then collapse excessive blank lines down to a single paragraph break.
 */
function stripPageChromeAndCollapseBlankLines(lines, repeated) {
  const removeIndices = new Set();

  if (repeated.header.size > 0) {
    for (const idx of getZoneLineIndices(lines, "header")) {
      if (repeated.header.has(toChromeFingerprint(lines[idx]))) {
        removeIndices.add(idx);
      }
    }
  }

  if (repeated.footer.size > 0) {
    for (const idx of getZoneLineIndices(lines, "footer")) {
      if (repeated.footer.has(toChromeFingerprint(lines[idx]))) {
        removeIndices.add(idx);
      }
    }
  }

  const keptLines = lines.filter((_, idx) => !removeIndices.has(idx));
  const collapsed = keptLines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return {
    text: collapsed,
    removedHeaderFooterLines: removeIndices.size,
  };
}

/**
 * Create a configurable page-aware text cleaner.
 * Keeps original `pageNumber` on every page entry so citations remain accurate.
 */
export function createTextCleaner({
  minPagesForHeaderFooter = DEFAULT_MIN_PAGES_FOR_HEADER_FOOTER,
  headerFooterFrequency = DEFAULT_HEADER_FOOTER_FREQUENCY,
} = {}) {
  /**
   * Clean extracted pages from `pdfExtraction.service.js`.
   *
   * @param {Array<{ pageNumber: number, text: string }>} pages
   * @returns {{
   *   pages: Array<{ pageNumber: number, text: string, charCount: number }>,
   *   totalCharCount: number,
   *   stats: {
   *     removedControlChars: number,
   *     normalizedLigatures: number,
   *     joinedHyphenWords: number,
   *     removedHeaderFooterLines: number,
   *   },
   * }}
   */
  function cleanExtractedPages(pages) {
    if (!Array.isArray(pages)) {
      throw new TypeError("pages must be an array.");
    }

    const stats = {
      removedControlChars: 0,
      normalizedLigatures: 0,
      joinedHyphenWords: 0,
      removedHeaderFooterLines: 0,
    };

    const pageLineArrays = pages.map((page) => {
      const cleaned = cleanSinglePageText(page?.text);
      stats.removedControlChars += cleaned.stats.removedControlChars;
      stats.normalizedLigatures += cleaned.stats.normalizedLigatures;
      stats.joinedHyphenWords += cleaned.stats.joinedHyphenWords;
      return cleaned.text.split("\n");
    });

    const repeated = detectRepeatedChrome(
      pageLineArrays,
      minPagesForHeaderFooter,
      headerFooterFrequency,
    );

    let totalCharCount = 0;
    const cleanedPages = pages.map((page, index) => {
      const result = stripPageChromeAndCollapseBlankLines(
        pageLineArrays[index],
        repeated,
      );
      stats.removedHeaderFooterLines += result.removedHeaderFooterLines;

      const charCount = result.text.replace(/\s+/g, "").length;
      totalCharCount += charCount;

      return {
        pageNumber: page?.pageNumber ?? index + 1,
        text: result.text,
        charCount,
      };
    });

    return {
      pages: cleanedPages,
      totalCharCount,
      stats,
    };
  }

  return { cleanExtractedPages };
}

export const textCleaner = createTextCleaner();
export const cleanExtractedPages = (pages) => textCleaner.cleanExtractedPages(pages);
