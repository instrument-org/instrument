// Adapted from
// https://github.com/sst/opencode/blob/dev/packages/opencode/src/tool/edit.ts
// Kept as a single file for now so we can easily merge changes from upstream.
import { isUtf8 } from "node:buffer";

import { createTwoFilesPatch, formatPatch } from "diff";
import ms from "ms";
import { err, ok } from "neverthrow";
import { dedent } from "radashi";
import { z } from "zod";

import { TOOL_EXPLANATION_PARAM_NAME } from "../constants";
import { LINE_NUMBER_SEPARATOR } from "../lib/add-line-numbers";
import { executeError } from "../lib/execute-error";
import { isMissing, sessionToolFs } from "../lib/tool-fs";
import {
  repoInstructionsForFile,
  RepoInstructionsSchema,
} from "../lib/repo-instructions";
import { repoInstructionsNote } from "../model-text/notes/repo-instructions-model-text";
import { defineCapability } from "../lib/capabilities/define";
import { modelTool } from "../lib/capabilities/tool";
import { TOOL_NAMES } from "./name";
import { ReadFile } from "./read-file";

/** The largest file edited: matching and the diff read the whole of it in the app's own process. */
const MAX_FILE_BYTES = 2 * 1024 * 1024;

function normalizeLineEndings(text: string): string {
  return text.replaceAll("\r\n", "\n");
}

/** The line ending most of `text` uses, or `fallback` when neither wins. */
function lineEnding(text: string, fallback: string): string {
  if (!text.includes("\r\n")) {
    return text.includes("\n") ? "\n" : fallback;
  }
  const crlf = text.split("\r\n").length - 1;
  const lf = text.split("\n").length - 1 - crlf;
  if (crlf === lf) {
    return fallback;
  }
  return crlf > lf ? "\r\n" : "\n";
}

function hasBareLf(text: string): boolean {
  for (
    let index = text.indexOf("\n");
    index !== -1;
    index = text.indexOf("\n", index + 1)
  ) {
    if (index === 0 || text.charCodeAt(index - 1) !== 13) {
      return true;
    }
  }
  return false;
}

/**
 * Most lines an edit's replacement and the region it replaces may have
 * between them for `alignLines` to pair them by content; past it they pair
 * by position, so the table stays a few megabytes.
 */
const LINE_ALIGNMENT_LIMIT = 1_000_000;

/**
 * For each line of `after`, the line of `before` it keeps (longest common
 * subsequence) or, between kept lines, the one it takes the place of;
 * undefined for lines with no counterpart.
 */
function alignLines(before: string[], after: string[]): (number | undefined)[] {
  if ((before.length + 1) * (after.length + 1) > LINE_ALIGNMENT_LIMIT) {
    return after.map((_, index) => (index < before.length ? index : undefined));
  }
  const width = after.length + 1;
  const table = new Uint32Array((before.length + 1) * width);
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      table[i * width + j] =
        before[i] === after[j]
          ? (table[(i + 1) * width + j + 1] ?? 0) + 1
          : Math.max(
              table[(i + 1) * width + j] ?? 0,
              table[i * width + j + 1] ?? 0,
            );
    }
  }
  const result: (number | undefined)[] = [];
  let gapBefore: number[] = [];
  let gapAfter: number[] = [];
  const flush = () => {
    for (const [k, j] of gapAfter.entries()) {
      result[j] = gapBefore[k];
    }
    gapBefore = [];
    gapAfter = [];
  };
  let i = 0;
  let j = 0;
  while (i < before.length && j < after.length) {
    if (before[i] === after[j]) {
      flush();
      result[j++] = i++;
      continue;
    }
    if ((table[(i + 1) * width + j] ?? 0) >= (table[i * width + j + 1] ?? 0)) {
      gapBefore.push(i++);
    } else {
      gapAfter.push(j++);
    }
  }
  while (i < before.length) {
    gapBefore.push(i++);
  }
  while (j < after.length) {
    gapAfter.push(j++);
  }
  flush();
  return result;
}

/**
 * `replacement`, written with "\n", joined with the line endings of the
 * `region` of the file it replaces. A line it keeps from the region, or
 * one changed in place, takes that line's ending; a line beyond those
 * takes `fallback`. So unchanged lines inside a match keep their bytes in
 * a file whose endings are mixed.
 */
function withRegionEndings(
  region: string,
  replacement: string,
  fallback: string,
): string {
  if (!replacement.includes("\n")) {
    return replacement;
  }
  if (!region.includes("\n")) {
    return fallback === "\n"
      ? replacement
      : replacement.replaceAll("\n", fallback);
  }
  if (fallback === "\n" && !region.includes("\r\n")) {
    return replacement;
  }
  if (fallback === "\r\n" && !hasBareLf(region)) {
    return replacement.replaceAll("\n", "\r\n");
  }
  const before = region.split(/\r?\n/);
  const endings = [...region.matchAll(/\r?\n/g)].map((match) => match[0]);
  const after = replacement.split("\n");
  const key = (line: string) => normalizeTypography(line.trimEnd());
  const source = alignLines(before.map(key), after.map(key));
  return after
    .map((line, index) => {
      if (index === after.length - 1) {
        return line;
      }
      const kept = source[index];
      return (
        line + ((kept === undefined ? undefined : endings[kept]) ?? fallback)
      );
    })
    .join("");
}

/** How many of the sorted `positions` are before `offset`. */
function countBefore(positions: number[], offset: number): number {
  let low = 0;
  let high = positions.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((positions[middle] ?? 0) < offset) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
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
 * compared. Edits run on the thread every chat runs
 * on, so a matcher that would need more gives up and finds nothing: no
 * oldString can hold every chat for long, and whether an edit matches never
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

/** The lines of `text`, without the empty one after a final newline. */
function linesOf(text: string): string[] {
  const lines = text.split("\n");
  return lines.at(-1) === "" ? lines.slice(0, -1) : lines;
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
    "g",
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
      for (const match of line.matchAll(wordsPattern)) {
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
        yield linesSpan(
          split,
          i,
          findLines.length,
          find.endsWith("\n") &&
            normalizedLines[i + findLines.length - 1] !== "",
        );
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
      const unit = text.slice(index, unitEnd);
      // NFKC would read 10² as 102, a different number.
      normalized = normalizeTypography(
        unit.normalize(/\p{No}/u.test(unit) ? "NFC" : "NFKC"),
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

/** A line as `findPassages` compares it: its words, whatever their spacing and typography. */
function lineWordsOnly(line: string): string {
  // Printable ASCII and tabs normalize to themselves.
  const plain = /^[\t -~]*$/.test(line) ? line : normalizeUnicode(line).text;
  return plain.replaceAll(/\s+/g, " ").trim();
}

/** Lines of a file, from index `first` to `last`, both included. */
type Passage = { first: number; last: number };

/**
 * The passages of `content` that begin and end with the first and last lines
 * of `find`, spacing, typography and blank lines aside: every one with the
 * same lines between, or where none has, the one that shares the most lines
 * with `find`, undefined when several share as many.
 */
function findPassages(
  content: string,
  find: string,
  budget: Budget,
): { different: Passage | undefined; same: Passage[] } {
  const wanted = linesOf(find).map(lineWordsOnly);
  const firstWanted = wanted[0];
  const lastWanted = wanted.at(-1);
  if (!firstWanted || !lastWanted) {
    return { different: undefined, same: [] };
  }
  const wantedLines = wanted.filter((line) => line !== "");
  const wantedSet = new Set(wantedLines);
  // Room for what the person may have added; past it, a last line such as
  // "}" belongs to some other block.
  const most = wantedLines.length * 2 + 10;

  spend(budget, content.length);
  const lines = content.split("\n").map(lineWordsOnly);
  const same: Passage[] = [];
  let different: Passage | undefined;
  let mostShared = 0;
  for (const [first, line] of lines.entries()) {
    if (line !== firstWanted) {
      continue;
    }
    let count = 0;
    let isSame = true;
    let shared = 0;
    let closest: { count: number; last: number; shared: number } | undefined;
    for (let last = first; last < lines.length && count < most; last++) {
      const words = lines[last] ?? "";
      spend(budget, 1 + words.length);
      if (words === "") {
        continue;
      }
      isSame &&= words === wantedLines[count];
      count++;
      if (wantedSet.has(words)) {
        shared++;
      }
      if (isSame && count === wantedLines.length) {
        same.push({ first, last });
        closest = undefined;
        break;
      }
      if (
        words === lastWanted &&
        last > first &&
        (!closest ||
          Math.abs(count - wantedLines.length) <
            Math.abs(closest.count - wantedLines.length))
      ) {
        closest = { count, last, shared };
      }
    }
    if (closest && closest.shared >= mostShared) {
      different =
        closest.shared > mostShared ? { first, last: closest.last } : undefined;
      mostShared = closest.shared;
    }
  }
  return { different: same.length > 0 ? undefined : different, same };
}

/** The most of a file's text an edit's result or error quotes. */
const MAX_QUOTED_CHARS = 8000;

/**
 * Says how the file's passage differs from `find`, and gives it as it is, so
 * the edit can be redone in one step. The file's own text comes only after
 * the first blank line: a problem report keeps what is before it as written
 * and the rest as its length (`report-outline.ts`).
 */
function differentPassageMessage(
  content: string,
  find: string,
  { first, last }: Passage,
): string {
  const passage = content.split("\n").slice(first, last + 1);
  const wanted = linesOf(find);
  const where = lineWords(first + 1, last + 1);
  const intro = `nothing was changed, because ${where} of the file differ from oldString. The user may have edited them since you read the file.`;
  if (passage.join("\n").length > MAX_QUOTED_CHARS) {
    return `${intro} Read them again (offset ${first + 1}, limit ${passage.length}) and redo the edit from what they say, keeping in newString what differs unless the user asked you to change it.`;
  }
  const notIn = (lines: string[], others: string[]) => {
    const known = new Set(others.map(lineWordsOnly));
    return lines.filter((line) => {
      const words = lineWordsOnly(line);
      return words !== "" && !known.has(words);
    });
  };
  const added = notIn(passage, wanted);
  const missing = notIn(wanted, passage);
  return [
    `${intro} Redo the edit from the text below, keeping in newString what differs unless the user asked you to change it.`,
    ...(added.length > 0
      ? [`In the file but not in oldString:\n${added.join("\n")}`]
      : []),
    ...(missing.length > 0
      ? [`In oldString but not in the file:\n${missing.join("\n")}`]
      : []),
    `The file's ${where}:\n${passage.join("\n")}`,
  ].join("\n\n");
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

/**
 * Most lines a diff of an edit may add and remove before it is drawn as
 * one block. The diff's cost grows with the square of this, and it runs on
 * the thread every chat runs on: a 5,000-line rewrite took two seconds.
 */
const DIFF_MAX_EDIT_LENGTH = 1000;

/**
 * A patch showing the lines an edit changed as removed and then added in
 * one hunk, for an edit too large to diff line by line.
 */
function changedSpanPatch(
  fileName: string,
  before: string,
  after: string,
  { end, oldEnd, start }: ReturnType<typeof changedLines>,
): string {
  const old = linesOf(before);
  const now = linesOf(after);
  const contextStart = Math.max(1, start - 4);
  const leading = old.slice(contextStart - 1, start - 1);
  const removed = old.slice(start - 1, oldEnd);
  const added = now.slice(start - 1, end);
  const trailing = old.slice(oldEnd, oldEnd + 4);
  const oldLines = leading.length + removed.length + trailing.length;
  const newLines = leading.length + added.length + trailing.length;
  return formatPatch({
    hunks: [
      {
        lines: [
          ...leading.map((line) => ` ${line}`),
          ...removed.map((line) => `-${line}`),
          ...added.map((line) => `+${line}`),
          ...trailing.map((line) => ` ${line}`),
        ],
        newLines,
        newStart: newLines === 0 ? contextStart - 1 : contextStart,
        oldLines,
        oldStart: oldLines === 0 ? contextStart - 1 : contextStart,
      },
    ],
    newFileName: fileName,
    newHeader: undefined,
    oldFileName: fileName,
    oldHeader: undefined,
  });
}

function lineWords(start: number, end: number): string {
  return start === end ? `line ${start}` : `lines ${start}-${end}`;
}

/** Text an edit replaced that oldString differs from in spacing or typography, and its lines in the old file. */
type LooseMatch = { end: number; start: number; text: string };

/**
 * The file after the edit, and how many places in it changed. Matching runs
 * on the file as read_file shows it, with each CRLF as "\n", so `oldString`
 * matches whatever endings the file has; each place found is then replaced
 * in the file itself, `newString` taking the endings of the lines it
 * replaces, so lines outside a match, and a mixed file's other endings,
 * keep their bytes.
 */
function replace(
  source: string,
  oldString: string,
  newString: string,
  replaceAll = false,
): { content: string; loosely: LooseMatch[]; replacements: number } {
  const view = source.includes("\r") ? normalizeLineEndings(source) : source;
  const find = normalizeLineEndings(oldString);
  const replacement = normalizeLineEndings(newString);
  if (find === replacement) {
    throw new Error("oldString and newString must be different");
  }
  if (find === "") {
    throw new Error(
      `oldString cannot be empty when editing an existing file. Provide the exact text to replace, or use ${TOOL_NAMES.writeFile} for an intentional full-file replacement.`,
    );
  }
  const { exact, places } = findPlaces(view, find, replaceAll);

  // The "\n" of each CRLF, as an offset in `view`, to map offsets back.
  const crlfs: number[] = [];
  if (view !== source) {
    for (const [index, match] of [...source.matchAll(/\r\n/g)].entries()) {
      crlfs.push(match.index - index);
    }
  }
  const fileEnding = lineEnding(source, "\n");
  const parts: string[] = [];
  let end = 0;
  for (const place of places) {
    const start = place.start + countBefore(crlfs, place.start);
    const region = source.slice(
      start,
      place.end + countBefore(crlfs, place.end),
    );
    parts.push(
      source.slice(end, start),
      withRegionEndings(region, replacement, lineEnding(region, fileEnding)),
    );
    end = start + region.length;
  }
  parts.push(source.slice(end));
  return {
    content: parts.join(""),
    loosely: exact
      ? []
      : places.map((place) => {
          const start = view.slice(0, place.start).split("\n").length;
          const text = view.slice(place.start, place.end).replace(/\n$/, "");
          return { end: start + text.split("\n").length - 1, start, text };
        }),
    replacements: places.length,
  };
}

/**
 * Where `find` is in `content`: the one place, or with `replaceAll` every
 * place that does not overlap an earlier one. What is not there exactly may
 * differ in spacing and typography alone: a passage with other words, a line
 * more or a line less is refused, since the person may have just changed it.
 */
function findPlaces(
  content: string,
  find: string,
  replaceAll: boolean,
): { exact: boolean; places: Span[] } {
  let different: Passage | undefined;
  const passages: Replacer = function* (_content, _find, budget) {
    const found = findPassages(content, find, budget);
    different = found.different;
    const split = splitLines(content);
    for (const { first, last } of found.same) {
      yield linesSpan(split, first, last - first + 1, find.endsWith("\n"));
    }
  };
  // Whitespace alone trims to nothing, which the loose matchers find as an
  // empty place on every line, so it is matched only as written.
  const replacers =
    find.trim() === ""
      ? [SimpleReplacer]
      : [
          SimpleReplacer,
          LineTrimmedReplacer,
          UnicodeNormalizedReplacer,
          WhitespaceNormalizedReplacer,
          IndentationFlexibleReplacer,
          TrimmedBoundaryReplacer,
          passages,
        ];
  for (const replacer of replacers) {
    let spans: Span[];
    try {
      spans = distinctSpans(
        replacer(content, find, { left: LOOSE_MATCH_BUDGET }),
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
    if (spans.length > 1 && !replaceAll) {
      throw new Error(
        "Found multiple matches for oldString. Include more surrounding code lines in oldString to uniquely identify which occurrence to replace.",
      );
    }
    // Overlapping places are replaced left to right, as String.replaceAll does.
    const places: Span[] = [];
    for (const span of spans) {
      if (span.start >= (places.at(-1)?.end ?? 0)) {
        places.push(span);
      }
    }
    return { exact: replacer === SimpleReplacer, places };
  }

  if (different) {
    throw new Error(differentPassageMessage(content, find, different));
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

/** Tells the model the text a loose match replaced, or nothing after an exact one. */
function looselyNote(loosely: LooseMatch[] | undefined): string {
  if (!loosely) {
    return "";
  }
  const replaced = loosely
    .map(({ end, start, text }) => `Old ${lineWords(start, end)}:\n${text}`)
    .join("\n\n");
  const quoted =
    replaced.length > MAX_QUOTED_CHARS
      ? `${replaced.slice(0, MAX_QUOTED_CHARS)}\n[${replaced.length - MAX_QUOTED_CHARS} more characters]`
      : replaced;
  return ` The file differed from oldString in spacing or typography. This is what was replaced:\n\n${quoted}\n`;
}

const editFileCapability = defineCapability({
  input: z.object({
    [INPUT_PARAMS.filePath]: z.string().meta({
      description: `Path to the file to modify, relative to your work folder or the full path of a file in one of the user's folders. Generate this after ${TOOL_EXPLANATION_PARAM_NAME}.`,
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
    - Read the file with \`${ReadFile.name}\` before editing it, so \`${INPUT_PARAMS.oldString}\` matches what is actually on disk.
    - \`${ReadFile.name}\` puts a line number and \`${LINE_NUMBER_SEPARATOR}\` before each line. Match what comes after the \`${LINE_NUMBER_SEPARATOR}\`, with its exact indentation, and never include the number or the arrow in \`${INPUT_PARAMS.oldString}\` or \`${INPUT_PARAMS.newString}\`.
    - The edit fails if \`${INPUT_PARAMS.oldString}\` is not unique in the file: include more surrounding text, or use \`${INPUT_PARAMS.replaceAll}\` to change every instance. \`${INPUT_PARAMS.replaceAll}\` matches literal text, not symbols, so a rename also hits the name inside comments, strings and longer identifiers: check the returned diff.
    - Several edits to one file in one response apply in the order you send them.
  `,
      execute: async ({
        input,
        messageId,
        model,
        partId,
        sessionId,
        signal,
        chatId,
      }) => {
        if (input.oldString === input.newString) {
          return executeError("oldString and newString must be different");
        }

        const files = await sessionToolFs({
          chatId,
          partId,
          sessionId,
          signal,
        });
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
        let loosely: LooseMatch[] = [];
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
          if (bytes.byteLength > MAX_FILE_BYTES) {
            return executeError(
              `File ${fixedPath} is ${bytes.byteLength.toLocaleString("en-US")} bytes, and ${TOOL_NAMES.editFile} takes one up to ${MAX_FILE_BYTES.toLocaleString("en-US")}. Change it in ${TOOL_NAMES.bash} with \`python\` or \`sed -i\`, checking first that what you replace is there exactly as often as you expect.`,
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
          try {
            ({
              content: contentNew,
              loosely,
              replacements,
            } = replace(
              contentOld,
              input.oldString,
              input.newString,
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

        const before = normalizeLineEndings(contentOld);
        const after = normalizeLineEndings(contentNew);
        const lines = changedLines(before, after);
        const diff = trimDiff(
          createTwoFilesPatch(
            fixedPath,
            fixedPath,
            before,
            after,
            undefined,
            undefined,
            { maxEditLength: DIFF_MAX_EDIT_LENGTH },
          ) ?? changedSpanPatch(fixedPath, before, after, lines),
        );

        return ok({
          diff,
          filePath: fixedPath,
          lines,
          ...(loosely.length > 0 && { loosely }),
          modifiedAt,
          replacements,
          ...(await repoInstructionsForFile(
            { chatId, messageId, model, partId, sessionId },
            await files.hostPath(target),
          )),
        });
      },
      readOnly: false,
      timeoutMs: () => ms("30 seconds"),
      toModelOutput: ({ input, output }) => {
        const { lines, replacements } = output;
        const note = output.repoInstructions
          ? `\n${repoInstructionsNote(output.repoInstructions)}`
          : "";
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
            value: `Created file ${output.filePath}, ${lines.end} ${lines.end === 1 ? "line" : "lines"}.${note}`,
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
          value: `Edited file ${output.filePath}: ${replacements} ${replacements === 1 ? "replacement" : "replacements"}, ${range}.${looselyNote(output.loosely)}${note}`,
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
        /** What was replaced, where oldString differed from it in spacing or typography. */
        loosely: z
          .array(
            z.object({ end: z.number(), start: z.number(), text: z.string() }),
          )
          .optional(),
        modifiedAt: z.number(),
        replacements: z.number().optional(),
        /** The instructions of the repository the file is in, where this call is the first there. */
        repoInstructions: RepoInstructionsSchema.optional(),
      }),
    },
  },
});

export const EditFile = modelTool(editFileCapability);
