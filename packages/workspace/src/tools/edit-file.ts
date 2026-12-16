// Adapted from
// https://github.com/sst/opencode/blob/dev/packages/opencode/src/tool/edit.ts
// Kept as a single file for now so we can easily merge changes from upstream.
import { isUtf8 } from "node:buffer";

import { createTwoFilesPatch } from "diff";
import ms from "ms";
import { err, ok } from "neverthrow";
import { dedent } from "radashi";
import { z } from "zod";

import { TOOL_EXPLANATION_PARAM_NAME } from "../constants";
import {
  LINE_NUMBER_PAD_WIDTH,
  LINE_NUMBER_SEPARATOR,
} from "../lib/add-line-numbers";
import { executeError } from "../lib/execute-error";
import { isMissing, sessionToolFs } from "../lib/tool-fs";
import { defineCapability } from "../lib/capabilities/define";
import { modelTool } from "../lib/capabilities/tool";
import { TOOL_NAMES } from "./name";
import { ReadFile } from "./read-file";

const MAX_FILE_SIZE = 250 * 1024; // 250KB

function convertToLineEnding(text: string, ending: "\n" | "\r\n"): string {
  if (ending === "\n") {
    return text;
  }
  return text.replaceAll("\n", "\r\n");
}

function detectLineEnding(text: string): "\n" | "\r\n" {
  return text.includes("\r\n") ? "\r\n" : "\n";
}

function normalizeLineEndings(text: string): string {
  return text.replaceAll("\r\n", "\n");
}

function trimDiff(diff: string): string {
  const lines = diff.split("\n");
  const contentLines = lines.filter(
    (line) =>
      (line.startsWith("+") || line.startsWith("-") || line.startsWith(" ")) &&
      !line.startsWith("---") &&
      !line.startsWith("+++"),
  );

  if (contentLines.length === 0) {
    return diff;
  }

  // Calculate minimum leading whitespace, but only consider lines that have some whitespace
  let min = Number.POSITIVE_INFINITY;
  for (const line of contentLines) {
    const content = line.slice(1);
    if (content.trim().length > 0) {
      const match = /^(\s+)/.exec(content);
      if (match?.[1]) {
        min = Math.min(min, match[1].length);
      }
    }
  }

  // Only trim if we found a minimum > 0 and ALL non-empty lines have at least that much whitespace
  if (min === Number.POSITIVE_INFINITY || min === 0) {
    return diff;
  }

  // Verify all non-empty lines have at least 'min' leading whitespace before trimming
  let allLinesHaveMinWhitespace = true;
  for (const line of contentLines) {
    const content = line.slice(1);
    if (content.trim().length > 0) {
      const match = /^(\s*)/.exec(content);
      const leadingWhitespace = match?.[1]?.length ?? 0;
      if (leadingWhitespace < min) {
        allLinesHaveMinWhitespace = false;
        break;
      }
    }
  }

  if (!allLinesHaveMinWhitespace) {
    return diff;
  }

  const trimmedLines = lines.map((line) => {
    if (
      (line.startsWith("+") || line.startsWith("-") || line.startsWith(" ")) &&
      !line.startsWith("---") &&
      !line.startsWith("+++")
    ) {
      const prefix = line[0];
      if (!prefix) {
        return line;
      }
      const content = line.slice(1);
      return prefix + content.slice(min);
    }
    return line;
  });

  return trimmedLines.join("\n");
}

const INPUT_PARAMS = {
  filePath: "filePath",
  newString: "newString",
  oldString: "oldString",
  replaceAll: "replaceAll",
} as const;

/** Where a match sits in the text searched, `end` not included. */
type Span = { end: number; start: number };

/**
 * One way of finding `find` in `content`: every place it matches. The first
 * replacer to find any decides the edit, so a looser one never picks one of
 * several places a stricter one found.
 */
type Replacer = (
  content: string,
  find: string,
  budget: Budget,
) => Generator<Span, void, unknown>;

/**
 * How much work one loose matcher may do on one edit, counted in characters
 * compared and Levenshtein cells. Edits run on the app's main thread,
 * so a matcher that would need more gives up and finds nothing: no
 * oldString can hold the app for long, and whether an edit matches never
 * depends on how fast the computer is.
 */
const LOOSE_MATCH_BUDGET = 8_000_000;

type Budget = { left: number };

class OutOfBudget extends Error {}

function spend(budget: Budget, units: number): void {
  budget.left -= units;
  if (budget.left < 0) {
    throw new OutOfBudget();
  }
}

/** Each line of `content` and the offset it starts at. */
function splitLines(content: string): { lines: string[]; starts: number[] } {
  const lines = content.split("\n");
  const starts: number[] = [];
  let offset = 0;
  for (const line of lines) {
    starts.push(offset);
    offset += line.length + 1;
  }
  return { lines, starts };
}

/**
 * The span of `count` lines from line `first`, with the newline after the
 * last when `throughNewline` and there is one. A matcher that drops the
 * empty line after a search's final newline passes it, so the newline that
 * ends the search replaces the one that ends its match rather than adding
 * a second.
 */
function linesSpan(
  { lines, starts }: { lines: string[]; starts: number[] },
  first: number,
  count: number,
  throughNewline = false,
): Span {
  const last = first + count - 1;
  const end = (starts[last] ?? 0) + (lines[last]?.length ?? 0);
  return {
    end: throughNewline && last < lines.length - 1 ? end + 1 : end,
    start: starts[first] ?? 0,
  };
}

// Similarity thresholds for block anchor fallback matching. A block whose
// middle lines score below these against the search text is rejected rather
// than replaced: anchoring on the first and last line alone is not enough
// evidence that the model meant this block.
const SINGLE_CANDIDATE_SIMILARITY_THRESHOLD = 0.65;
const MULTIPLE_CANDIDATES_SIMILARITY_THRESHOLD = 0.65;

/**
 * Levenshtein distance between `a` and `b`, compared by UTF-16 code unit.
 * Only what lies between their common prefix and suffix is compared, in two
 * rows, and each cell is paid for from `budget`.
 */
function levenshtein(a: string, b: string, budget: Budget): number {
  let start = 0;
  while (
    start < a.length &&
    start < b.length &&
    a.charCodeAt(start) === b.charCodeAt(start)
  ) {
    start++;
  }
  let endA = a.length;
  let endB = b.length;
  while (
    endA > start &&
    endB > start &&
    a.charCodeAt(endA - 1) === b.charCodeAt(endB - 1)
  ) {
    endA--;
    endB--;
  }
  const rows = endA - start;
  const columns = endB - start;
  if (rows === 0 || columns === 0) {
    return Math.max(rows, columns);
  }
  spend(budget, rows * columns);
  let previous = new Uint32Array(columns + 1);
  let current = new Uint32Array(columns + 1);
  for (let j = 0; j <= columns; j++) {
    previous[j] = j;
  }
  for (let i = 1; i <= rows; i++) {
    current[0] = i;
    const code = a.charCodeAt(start + i - 1);
    for (let j = 1; j <= columns; j++) {
      const cost = code === b.charCodeAt(start + j - 1) ? 0 : 1;
      current[j] = Math.min(
        (current[j - 1] ?? 0) + 1,
        (previous[j] ?? 0) + 1,
        (previous[j - 1] ?? 0) + cost,
      );
    }
    [previous, current] = [current, previous];
  }
  return previous[columns] ?? 0;
}

const SimpleReplacer: Replacer = function* (content, find) {
  // Overlapping places each count, so "aa" is in "aaa" twice.
  for (
    let index = content.indexOf(find);
    index !== -1;
    index = content.indexOf(find, index + 1)
  ) {
    yield { end: index + find.length, start: index };
  }
};

const LineTrimmedReplacer: Replacer = function* (content, find, budget) {
  const split = splitLines(content);
  const originalLines = split.lines;
  const originalTrimmed = originalLines.map((line) => line.trim());
  const searchLines = find.split("\n");

  if (searchLines.at(-1) === "") {
    searchLines.pop();
  }
  const searchTrimmed = searchLines.map((line) => line.trim());

  for (let i = 0; i <= originalLines.length - searchLines.length; i++) {
    let matches = true;

    for (const [j, searchLine] of searchTrimmed.entries()) {
      spend(budget, 1 + searchLine.length);
      if (!originalLines[i + j]) {
        matches = false;
        break;
      }

      if (originalTrimmed[i + j] !== searchLine) {
        matches = false;
        break;
      }
    }

    if (matches) {
      yield linesSpan(split, i, searchLines.length, find.endsWith("\n"));
    }
  }
};

const BlockAnchorReplacer: Replacer = function* (content, find, budget) {
  const split = splitLines(content);
  const originalLines = split.lines;
  const trimmedLines = originalLines.map((line) => line.trim());
  const searchLines = find.split("\n");

  if (searchLines.at(-1) === "") {
    searchLines.pop();
  }

  // Counted after the trailing newline's empty line is dropped, so a search
  // of two lines that ends in one is two lines here. Taken before, it passed
  // as three, left no middle line to compare, and the pair of anchors then
  // accepted whatever sat between them: `foo();\nbar();\n` replaced
  // `foo();\n  const keep = 1;\nbar();\n` whole.
  if (searchLines.length < 3) {
    return;
  }

  const firstLineSearch = searchLines[0]?.trim();
  const lastLineSearch = searchLines.at(-1)?.trim();
  const searchBlockSize = searchLines.length;
  // Anchors alone can pair up lines that are hundreds of lines apart, so a
  // candidate has to be close to the search block's own size to be considered.
  const maxLineDelta = Math.max(1, Math.floor(searchBlockSize * 0.25));

  if (!firstLineSearch || !lastLineSearch) {
    return;
  }

  // Collect all candidate positions where both anchors match
  const candidates: { endLine: number; startLine: number }[] = [];
  for (let i = 0; i < originalLines.length; i++) {
    spend(budget, 1 + firstLineSearch.length);
    if (!originalLines[i] || trimmedLines[i] !== firstLineSearch) {
      continue;
    }

    // Look for the matching last line after this first line. Only the
    // first one counts, and one past the size limit would be rejected, so
    // the search stops there.
    const lastAllowed = Math.min(
      originalLines.length - 1,
      i + searchBlockSize - 1 + maxLineDelta,
    );
    for (let j = i + 2; j <= lastAllowed; j++) {
      spend(budget, 1 + lastLineSearch.length);
      if (trimmedLines[j] === lastLineSearch) {
        const actualBlockSize = j - i + 1;
        if (Math.abs(actualBlockSize - searchBlockSize) <= maxLineDelta) {
          candidates.push({ endLine: j, startLine: i });
        }
        break; // Only match the first occurrence of the last line
      }
    }
  }

  // Return immediately if no candidates
  if (candidates.length === 0) {
    return;
  }

  // Handle single candidate scenario (using relaxed threshold)
  if (candidates.length === 1) {
    const candidate = candidates[0];
    if (!candidate) {
      return;
    }
    const { endLine, startLine } = candidate;
    const actualBlockSize = endLine - startLine + 1;

    let similarity = 0;
    const linesToCheck = Math.min(searchBlockSize - 2, actualBlockSize - 2); // Middle lines only

    if (linesToCheck > 0) {
      for (let j = 1; j < searchBlockSize - 1 && j < actualBlockSize - 1; j++) {
        const originalLine = trimmedLines[startLine + j] ?? "";
        const searchLine = searchLines[j]?.trim() ?? "";
        const maxLen = Math.max(originalLine.length, searchLine.length);
        spend(budget, 1 + maxLen);
        if (maxLen === 0) {
          continue;
        }
        const distance = levenshtein(originalLine, searchLine, budget);
        similarity += (1 - distance / maxLen) / linesToCheck;

        // Exit early when threshold is reached
        if (similarity >= SINGLE_CANDIDATE_SIMILARITY_THRESHOLD) {
          break;
        }
      }
    } else {
      // No middle lines to compare, just accept based on anchors
      similarity = 1;
    }

    if (similarity >= SINGLE_CANDIDATE_SIMILARITY_THRESHOLD) {
      yield linesSpan(split, startLine, actualBlockSize, find.endsWith("\n"));
    }
    return;
  }

  // Calculate similarity for multiple candidates
  let bestMatch: null | { endLine: number; startLine: number } = null;
  let maxSimilarity = -1;

  for (const candidate of candidates) {
    const { endLine, startLine } = candidate;
    const actualBlockSize = endLine - startLine + 1;

    let similarity = 0;
    const linesToCheck = Math.min(searchBlockSize - 2, actualBlockSize - 2); // Middle lines only

    if (linesToCheck > 0) {
      for (let j = 1; j < searchBlockSize - 1 && j < actualBlockSize - 1; j++) {
        const originalLine = trimmedLines[startLine + j] ?? "";
        const searchLine = searchLines[j]?.trim() ?? "";
        const maxLen = Math.max(originalLine.length, searchLine.length);
        spend(budget, 1 + maxLen);
        if (maxLen === 0) {
          continue;
        }
        const distance = levenshtein(originalLine, searchLine, budget);
        similarity += 1 - distance / maxLen;
      }
      similarity /= linesToCheck; // Average similarity
    } else {
      // No middle lines to compare, just accept based on anchors
      similarity = 1;
    }

    if (similarity > maxSimilarity) {
      maxSimilarity = similarity;
      bestMatch = candidate;
    }
  }

  // Threshold judgment
  if (maxSimilarity >= MULTIPLE_CANDIDATES_SIMILARITY_THRESHOLD && bestMatch) {
    const { endLine, startLine } = bestMatch;
    yield linesSpan(
      split,
      startLine,
      endLine - startLine + 1,
      find.endsWith("\n"),
    );
  }
};

const WhitespaceNormalizedReplacer: Replacer = function* (
  content,
  find,
  budget,
) {
  const normalizeWhitespace = (text: string) =>
    text.replaceAll(/\s+/g, " ").trim();
  const normalizedFind = normalizeWhitespace(find);
  // The find's words with any whitespace between them, to take the matching
  // text out of a line that holds it.
  const words = find.trim().split(/\s+/);
  const wordsPattern = new RegExp(
    words
      .map((word) => word.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("\\s+"),
  );

  // Handle single line matches
  const split = splitLines(content);
  const { lines, starts } = split;
  const normalizedLines = lines.map(normalizeWhitespace);
  for (const [i, line] of lines.entries()) {
    spend(budget, 1 + line.length);
    const lineStart = starts[i] ?? 0;
    const normalizedLine = normalizedLines[i] ?? "";
    if (normalizedLine === normalizedFind) {
      yield { end: lineStart + line.length, start: lineStart };
    } else if (normalizedLine.includes(normalizedFind)) {
      // Only check for substring matches if the full line doesn't match
      const match = wordsPattern.exec(line);
      if (match) {
        const start = lineStart + match.index;
        yield { end: start + match[0].length, start };
      }
    }
  }

  // Handle multi-line matches. A block's normalized text is its lines'
  // normalized text, the empty ones left out, joined by single spaces, so
  // it is compared a line at a time without building it.
  const findLines = find.split("\n");
  if (findLines.length > 1) {
    for (let i = 0; i <= lines.length - findLines.length; i++) {
      let offset = 0;
      let matches = true;
      for (let k = 0; k < findLines.length && matches; k++) {
        const piece = normalizedLines[i + k] ?? "";
        spend(budget, 1 + piece.length);
        if (piece === "") {
          continue;
        }
        if (offset > 0) {
          matches = normalizedFind[offset] === " ";
          offset++;
        }
        matches &&= normalizedFind.startsWith(piece, offset);
        offset += piece.length;
      }
      if (matches && offset === normalizedFind.length) {
        yield linesSpan(split, i, findLines.length);
      }
    }
  }
};

const IndentationFlexibleReplacer: Replacer = function* (
  content,
  find,
  budget,
) {
  const indentOf = (line: string) => /^(\s*)/.exec(line)?.[1]?.length ?? 0;
  const isBlank = (line: string) => line.trim().length === 0;
  // Blank lines are kept as they are; every other line loses the indentation
  // all of them share.
  const removeIndentation = (lines: string[]) => {
    let minIndent = Number.POSITIVE_INFINITY;
    for (const line of lines) {
      if (!isBlank(line)) {
        minIndent = Math.min(minIndent, indentOf(line));
      }
    }
    return lines.map((line) => (isBlank(line) ? line : line.slice(minIndent)));
  };

  const findLines = find.split("\n");
  const normalizedFind = removeIndentation(findLines);
  const findTrimmed = findLines.map((line) => line.trim());
  const split = splitLines(content);
  const contentLines = split.lines;
  const contentTrimmed = contentLines.map((line) => line.trim());
  const count = findLines.length;

  for (let i = 0; i <= contentLines.length - count; i++) {
    // Lines equal once their shared indentation is gone are equal trimmed,
    // which rules most blocks out a line in.
    let matches = true;
    for (let k = 0; k < count && matches; k++) {
      spend(budget, 1 + (findTrimmed[k]?.length ?? 0));
      matches = contentTrimmed[i + k] === findTrimmed[k];
    }
    if (!matches) {
      continue;
    }
    const block = contentLines.slice(i, i + count);
    spend(budget, find.length);
    if (
      removeIndentation(block).every((line, k) => line === normalizedFind[k])
    ) {
      yield linesSpan(split, i, count);
    }
  }
};

const normalizeTypography = (text: string) =>
  text
    .replaceAll(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replaceAll(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replaceAll(/[\u2010\u2011\u2012\u2013\u2014\u2015\u2212]/g, "-")
    .replaceAll(/[\u00A0\u2002-\u200A\u202F\u205F\u3000]/g, " ");

/** A character with the combining marks after it, or marks with none before. */
const UNICODE_UNIT = /\P{M}\p{M}*|\p{M}+/uy;

/**
 * `text` in NFKC with typographic quotes, dashes and spaces made plain and
 * each line's trailing whitespace dropped, and for each of its characters
 * where the character it came from starts and ends in `text`. A character
 * and its combining marks normalize together, so NFKC composing them, or
 * expanding one into several (an ellipsis into three dots), still maps back.
 */
function normalizeUnicode(text: string): {
  ends: number[];
  starts: number[];
  text: string;
} {
  const parts: string[] = [];
  const starts: number[] = [];
  const ends: number[] = [];
  let lineEnd = -1;
  let keptEnd = 0;
  let index = 0;
  while (index < text.length) {
    if (index > lineEnd) {
      const newline = text.indexOf("\n", index);
      lineEnd = newline === -1 ? text.length : newline;
      keptEnd = index + text.slice(index, lineEnd).trimEnd().length;
    }
    if (index >= keptEnd && index < lineEnd) {
      index = lineEnd;
      continue;
    }
    let unitEnd = index + 1;
    // Below U+0300 nothing is a combining mark, so ASCII before such a
    // character is its own unit and normalizes to itself.
    let normalized = text[index] ?? "";
    if (text.charCodeAt(index) >= 0x80 || text.charCodeAt(index + 1) >= 0x300) {
      if (normalized !== "\n") {
        UNICODE_UNIT.lastIndex = index;
        unitEnd = index + (UNICODE_UNIT.exec(text)?.[0].length ?? 1);
      }
      normalized = normalizeTypography(
        text.slice(index, unitEnd).normalize("NFKC"),
      );
    }
    parts.push(normalized);
    for (let k = 0; k < normalized.length; k++) {
      starts.push(index);
      ends.push(unitEnd);
    }
    index = unitEnd;
  }
  return { ends, starts, text: parts.join("") };
}

// Inspired by https://github.com/badlogic/pi-mono/blob/main/packages/coding-agent/src/core/tools/edit-diff.ts
const UnicodeNormalizedReplacer: Replacer = function* (content, find) {
  const normalizedFind = normalizeUnicode(find).text;
  if (normalizedFind === "") {
    return;
  }
  const normalized = normalizeUnicode(content);
  const { ends, starts } = normalized;
  for (
    let index = normalized.text.indexOf(normalizedFind);
    index !== -1;
    index = normalized.text.indexOf(normalizedFind, index + 1)
  ) {
    const last = index + normalizedFind.length - 1;
    const start = starts[index];
    const end = ends[last];
    // A match that begins or ends partway through what one character
    // expanded to has no span of its own in the file.
    if (
      start === undefined ||
      end === undefined ||
      starts[index - 1] === start ||
      ends[last + 1] === end
    ) {
      continue;
    }
    yield { end, start };
  }
};

const TrimmedBoundaryReplacer: Replacer = function* (content, find, budget) {
  const trimmedFind = find.trim();

  if (trimmedFind === find) {
    // Already trimmed, no point in trying
    return;
  }

  // A block whose trimmed text is the trimmed find holds it, so the places
  // the trimmed find is are every place this can match.
  yield* SimpleReplacer(content, trimmedFind, budget);
};

const ContextAwareReplacer: Replacer = function* (content, find, budget) {
  const findLines = find.split("\n");
  if (findLines.length < 3) {
    // Need at least 3 lines to have meaningful context
    return;
  }

  // Remove trailing empty line if present
  if (findLines.at(-1) === "") {
    findLines.pop();
  }

  const split = splitLines(content);
  const contentLines = split.lines;
  const trimmedLines = contentLines.map((line) => line.trim());

  // Extract first and last lines as context anchors
  const firstLine = findLines[0]?.trim();
  const lastLine = findLines.at(-1)?.trim();

  if (!firstLine || !lastLine) {
    return;
  }

  // Find blocks that start and end with the context anchors
  for (let i = 0; i < contentLines.length; i++) {
    spend(budget, 1 + firstLine.length);
    if (!contentLines[i] || trimmedLines[i] !== firstLine) {
      continue;
    }

    // Look for the matching last line. Only the first one counts, and a
    // block of any other size than the find is rejected, so the search
    // stops at that size.
    const lastAllowed = Math.min(
      contentLines.length - 1,
      i + findLines.length - 1,
    );
    for (let j = i + 2; j <= lastAllowed; j++) {
      spend(budget, 1 + lastLine.length);
      if (trimmedLines[j] === lastLine) {
        // Found a potential context block
        const blockLines = contentLines.slice(i, j + 1);

        // Check if the middle content has reasonable similarity
        // (simple heuristic: at least 50% of non-empty lines should match when trimmed)
        if (blockLines.length === findLines.length) {
          let matchingLines = 0;
          let totalNonEmptyLines = 0;

          for (let k = 1; k < blockLines.length - 1; k++) {
            const blockLine = trimmedLines[i + k] ?? "";
            const findLine = findLines[k]?.trim() ?? "";
            spend(budget, 1 + findLine.length);

            if (blockLine.length > 0 || findLine.length > 0) {
              totalNonEmptyLines++;
              if (blockLine === findLine) {
                matchingLines++;
              }
            }
          }

          if (
            totalNonEmptyLines === 0 ||
            matchingLines / totalNonEmptyLines >= 0.5
          ) {
            yield linesSpan(split, i, blockLines.length, find.endsWith("\n"));
            break; // Only match the first occurrence
          }
        }
        break;
      }
    }
  }
};

/**
 * True when a fallback replacer matched a span far larger than the text the
 * model asked to replace. The loose matchers can anchor onto a block many times
 * the size of `oldString`, and silently swallowing the difference destroys code
 * the model never saw; failing sends it back to re-read the file instead.
 */
function isDisproportionateMatch(search: string, oldString: string): boolean {
  const oldLines = oldString.split("\n").length;
  const searchLines = search.split("\n").length;
  if (searchLines >= Math.max(oldLines + 3, oldLines * 2)) {
    return true;
  }
  if (oldLines === 1) {
    return false;
  }
  return (
    search.trim().length >
    Math.max(oldString.trim().length + 500, oldString.trim().length * 4)
  );
}

/** A file's lines, without the empty one after a final newline. */
function linesOf(text: string): string[] {
  const lines = text.split("\n");
  return lines.at(-1) === "" ? lines.slice(0, -1) : lines;
}

/**
 * The span of lines an edit changed, 1-based: where it starts, where it ends
 * in the new file, and where it ended in the old one. An end before the
 * start is a span with no lines in it, as a deletion leaves.
 */
function changedLines(before: string, after: string) {
  const old = linesOf(before);
  const now = linesOf(after);
  const most = Math.min(old.length, now.length);
  let prefix = 0;
  while (prefix < most && old[prefix] === now[prefix]) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < most - prefix &&
    old[old.length - 1 - suffix] === now[now.length - 1 - suffix]
  ) {
    suffix++;
  }
  return {
    end: now.length - suffix,
    oldEnd: old.length - suffix,
    start: prefix + 1,
  };
}

function lineWords(start: number, end: number): string {
  return start === end ? `line ${start}` : `lines ${start}-${end}`;
}

/** The file after the edit, and how many places in it changed. */
function replace(
  content: string,
  oldString: string,
  newString: string,
  replaceAll = false,
): { content: string; replacements: number } {
  if (oldString === newString) {
    throw new Error("oldString and newString must be different");
  }
  if (oldString === "") {
    throw new Error(
      `oldString cannot be empty when editing an existing file. Provide the exact text to replace, or use ${TOOL_NAMES.writeFile} for an intentional full-file replacement.`,
    );
  }

  // The Unicode matcher only forgives typography, so it answers before the
  // block anchors' fuzzy comparison of whole lines gets a say.
  for (const replacer of [
    SimpleReplacer,
    LineTrimmedReplacer,
    UnicodeNormalizedReplacer,
    BlockAnchorReplacer,
    WhitespaceNormalizedReplacer,
    IndentationFlexibleReplacer,
    TrimmedBoundaryReplacer,
    ContextAwareReplacer,
  ]) {
    let spans: Span[];
    try {
      spans = distinctSpans(
        replacer(content, oldString, { left: LOOSE_MATCH_BUDGET }),
      );
    } catch (error) {
      if (error instanceof OutOfBudget) {
        continue;
      }
      throw error;
    }
    if (spans.length === 0) {
      continue;
    }
    if (
      spans.some(({ end, start }) =>
        isDisproportionateMatch(content.slice(start, end), oldString),
      )
    ) {
      throw new Error(
        "Refusing replacement because the matched span is much larger than oldString. Re-read the file and provide the full exact oldString for the intended replacement.",
      );
    }
    if (spans.length > 1 && !replaceAll) {
      throw new Error(
        "Found multiple matches for oldString. Include more surrounding code lines in oldString to uniquely identify which occurrence to replace.",
      );
    }
    // Overlapping places are replaced left to right, as String.replaceAll does.
    const parts: string[] = [];
    let replacements = 0;
    let end = 0;
    for (const span of spans) {
      if (span.start < end) {
        continue;
      }
      parts.push(content.slice(end, span.start), newString);
      end = span.end;
      replacements++;
    }
    parts.push(content.slice(end));
    return { content: parts.join(""), replacements };
  }

  throw new Error("oldString not found in content");
}

/** Spans in order, each place once. */
function distinctSpans(found: Iterable<Span>): Span[] {
  const byPlace = new Map<string, Span>();
  for (const span of found) {
    byPlace.set(`${span.start}:${span.end}`, span);
  }
  return [...byPlace.values()].toSorted(
    (a, b) => a.start - b.start || a.end - b.end,
  );
}

const editFileCapability = defineCapability({
  input: z.object({
    [INPUT_PARAMS.filePath]: z.string().meta({
      description: `Relative path to the file to modify. Generate this after ${TOOL_EXPLANATION_PARAM_NAME}.`,
    }),
    [INPUT_PARAMS.newString]: z.string().meta({
      description:
        "The text to replace it with (must be different from oldString)",
    }),
    [INPUT_PARAMS.oldString]: z
      .string()
      .meta({ description: "The text to find and replace" }),
    [INPUT_PARAMS.replaceAll]: z.boolean().optional().meta({
      description: "Replace all occurrences of oldString (default false)",
    }),
  }),
  name: "files.edit",
  summary: "Replaces text in a file.",
  surfaces: {
    tool: {
      description: dedent`
    Performs exact string replacements in files. 

    Usage:
    - The ${INPUT_PARAMS.filePath} parameter is a path relative to your work folder (e.g. ./sales/report.md), or the full path of a file in one of the user's folders you may change. The folders list in your context says which folders those are.
    - Read the file with \`${ReadFile.name}\` before editing it, so \`${INPUT_PARAMS.oldString}\` matches what is actually on disk.
    - When editing text from \`${ReadFile.name}\` tool output, ensure you preserve the exact indentation (tabs/spaces) as it appears AFTER the line number prefix. The line number prefix format is: the line number left-padded with spaces to ${LINE_NUMBER_PAD_WIDTH} characters, followed by the \`${LINE_NUMBER_SEPARATOR}\` separator character. Everything after that separator is the actual file content to match. Never include any part of the line number prefix in the \`${INPUT_PARAMS.oldString}\` or \`${INPUT_PARAMS.newString}\`.
    - The edit fails if \`${INPUT_PARAMS.oldString}\` is not unique in the file. Either provide a larger string with more surrounding context to make it unique, or use \`${INPUT_PARAMS.replaceAll}\` to change every instance. \`${INPUT_PARAMS.replaceAll}\` matches literal text, not symbols, so a rename also hits the name inside comments, strings, and longer identifiers -- check the returned diff.
    - Edits apply one at a time in the order you send them, so several edits to the same file in one response land cleanly.
  `,
      execute: async ({ input, partId, sessionId, chatId }) => {
        if (input.oldString === input.newString) {
          return executeError("oldString and newString must be different");
        }

        const files = await sessionToolFs({ chatId, partId, sessionId });
        const typed = files.resolve(input.filePath);
        if (typed.isErr()) {
          return err(typed.error);
        }
        const target =
          input.oldString === ""
            ? typed.value
            : await files.existing(typed.value);
        const fixedPath = files.shown(target);

        let contentOld = "";
        let contentNew = input.newString;
        let replacements = 1;
        // Kept out of matching and the diff, and written back as it was.
        let bom = "";

        if (input.oldString === "") {
          // An empty oldString only creates a file. Models reach for it meaning
          // "insert at the top", so treating it as a whole-file replacement
          // destroys the file on a call that reads as additive.
          if (await files.fs.exists(target)) {
            return executeError(
              `oldString cannot be empty when editing an existing file. Provide the exact text to replace, or use ${TOOL_NAMES.writeFile} for an intentional full-file replacement.`,
            );
          }
        } else {
          let bytes: Uint8Array;
          try {
            bytes = await files.fs.readFileBuffer(target);
          } catch (error) {
            return isMissing(error)
              ? executeError(`File ${fixedPath} not found`)
              : files.failure(error, target);
          }
          if (bytes.byteLength > MAX_FILE_SIZE) {
            return executeError(
              `File is too large (${bytes.byteLength} bytes). Maximum size is ${MAX_FILE_SIZE} bytes`,
            );
          }

          // Decoding replaces each byte that is not UTF-8 with U+FFFD, which
          // writing the text back would save over the file's real characters.
          if (!isUtf8(bytes)) {
            return executeError(
              `File ${fixedPath} is not UTF-8 text, so it was left unchanged: editing it as text would replace every byte that is not UTF-8 with U+FFFD. Edit it with \`python\`, reading and writing it in its own encoding (such as cp1252, latin-1 or gbk), or convert it to UTF-8 first if the user wants that.`,
            );
          }
          contentOld = Buffer.from(bytes).toString("utf8");
          if (contentOld.startsWith("\uFEFF")) {
            bom = "\uFEFF";
            contentOld = contentOld.slice(1);
          }
          const ending = detectLineEnding(contentOld);
          const oldStringConverted = convertToLineEnding(
            normalizeLineEndings(input.oldString),
            ending,
          );
          const newStringConverted = convertToLineEnding(
            normalizeLineEndings(input.newString),
            ending,
          );
          try {
            ({ content: contentNew, replacements } = replace(
              contentOld,
              oldStringConverted,
              newStringConverted,
              input.replaceAll,
            ));
          } catch (error) {
            return executeError(
              `Failed to edit file ${fixedPath}: ${error instanceof Error ? error.message : "Unknown error"}`,
            );
          }
        }

        let modifiedAt: number;
        try {
          // Makes the folders a new file needs, as `tee` does.
          await files.fs.writeFile(target, bom + contentNew);
          modifiedAt = (await files.fs.stat(target)).mtime.getTime();
        } catch (error) {
          return files.failure(error, target);
        }

        const diff = trimDiff(
          createTwoFilesPatch(
            fixedPath,
            fixedPath,
            normalizeLineEndings(contentOld),
            normalizeLineEndings(contentNew),
          ),
        );

        return ok({
          diff,
          filePath: fixedPath,
          lines: changedLines(
            normalizeLineEndings(contentOld),
            normalizeLineEndings(contentNew),
          ),
          modifiedAt,
          replacements,
        });
      },
      readOnly: false,
      timeoutMs: () => ms("30 seconds"),
      toModelOutput: ({ input, output }) => {
        const { lines, replacements } = output;
        // A result stored before the counts were kept reads as it did then.
        if (lines === undefined || replacements === undefined) {
          return {
            type: "text",
            value: `Successfully edited file ${output.filePath}`,
          };
        }
        if (input.oldString === "") {
          return {
            type: "text",
            value: `Created file ${output.filePath}, ${lines.end} ${lines.end === 1 ? "line" : "lines"}.`,
          };
        }
        const range =
          lines.end >= lines.start
            ? `${replacements === 1 ? "now" : "within"} ${lineWords(lines.start, lines.end)}`
            : lines.oldEnd >= lines.start
              ? `removing old ${lineWords(lines.start, lines.oldEnd)}`
              : "no line changed";
        return {
          type: "text",
          value: `Edited file ${output.filePath}: ${replacements} ${replacements === 1 ? "replacement" : "replacements"}, ${range}.`,
        };
      },
      name: "edit_file",
      output: z.object({
        diff: z.string().optional(),
        // Relative to the chat's folder, or the absolute path in a writable folder.
        filePath: z.string(),
        lines: z
          .object({ end: z.number(), oldEnd: z.number(), start: z.number() })
          .optional(),
        modifiedAt: z.number(),
        replacements: z.number().optional(),
      }),
    },
  },
});

export const EditFile = modelTool(editFileCapability);
