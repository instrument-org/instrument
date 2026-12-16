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

type Replacer = (
  content: string,
  find: string,
) => Generator<string, void, unknown>;

// Similarity thresholds for block anchor fallback matching. A block whose
// middle lines score below these against the search text is rejected rather
// than replaced: anchoring on the first and last line alone is not enough
// evidence that the model meant this block.
const SINGLE_CANDIDATE_SIMILARITY_THRESHOLD = 0.65;
const MULTIPLE_CANDIDATES_SIMILARITY_THRESHOLD = 0.65;

/**
 * Levenshtein distance algorithm implementation
 */
function levenshtein(a: string, b: string): number {
  // Handle empty strings
  if (a === "" || b === "") {
    return Math.max(a.length, b.length);
  }
  const matrix = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_2, j) =>
      i === 0 ? j : j === 0 ? i : 0,
    ),
  );

  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const matrixRow = matrix[i];
      const prevMatrixRow = matrix[i - 1];
      if (matrixRow && prevMatrixRow) {
        matrixRow[j] = Math.min(
          (matrixRow[j - 1] ?? 0) + 1,
          (prevMatrixRow[j] ?? 0) + 1,
          (prevMatrixRow[j - 1] ?? 0) + cost,
        );
      }
    }
  }
  const lastRow = matrix[a.length];
  return lastRow?.[b.length] ?? 0;
}

const SimpleReplacer: Replacer = function* (_content, find) {
  yield find;
};

const LineTrimmedReplacer: Replacer = function* (content, find) {
  const originalLines = content.split("\n");
  const searchLines = find.split("\n");

  if (searchLines.at(-1) === "") {
    searchLines.pop();
  }

  for (let i = 0; i <= originalLines.length - searchLines.length; i++) {
    let matches = true;

    for (const [j, searchLine] of searchLines.entries()) {
      const originalLine = originalLines[i + j];
      if (!originalLine) {
        matches = false;
        break;
      }
      const originalTrimmed = originalLine.trim();
      const searchTrimmed = searchLine.trim();

      if (originalTrimmed !== searchTrimmed) {
        matches = false;
        break;
      }
    }

    if (matches) {
      let matchStartIndex = 0;
      for (let k = 0; k < i; k++) {
        const line = originalLines[k];
        if (line !== undefined) {
          matchStartIndex += line.length + 1;
        }
      }

      let matchEndIndex = matchStartIndex;
      for (let k = 0; k < searchLines.length; k++) {
        const line = originalLines[i + k];
        if (line !== undefined) {
          matchEndIndex += line.length;
          if (k < searchLines.length - 1) {
            matchEndIndex += 1; // Add newline character except for the last line
          }
        }
      }

      yield content.substring(matchStartIndex, matchEndIndex);
    }
  }
};

const BlockAnchorReplacer: Replacer = function* (content, find) {
  const originalLines = content.split("\n");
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
    const originalLine = originalLines[i];
    if (!originalLine || originalLine.trim() !== firstLineSearch) {
      continue;
    }

    // Look for the matching last line after this first line
    for (let j = i + 2; j < originalLines.length; j++) {
      const lastLine = originalLines[j];
      if (lastLine?.trim() === lastLineSearch) {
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
        const originalLine = originalLines[startLine + j]?.trim() ?? "";
        const searchLine = searchLines[j]?.trim() ?? "";
        const maxLen = Math.max(originalLine.length, searchLine.length);
        if (maxLen === 0) {
          continue;
        }
        const distance = levenshtein(originalLine, searchLine);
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
      let matchStartIndex = 0;
      for (let k = 0; k < startLine; k++) {
        const line = originalLines[k];
        if (line !== undefined) {
          matchStartIndex += line.length + 1;
        }
      }
      let matchEndIndex = matchStartIndex;
      for (let k = startLine; k <= endLine; k++) {
        const line = originalLines[k];
        if (line !== undefined) {
          matchEndIndex += line.length;
          if (k < endLine) {
            matchEndIndex += 1; // Add newline character except for the last line
          }
        }
      }
      yield content.substring(matchStartIndex, matchEndIndex);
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
        const originalLine = originalLines[startLine + j]?.trim() ?? "";
        const searchLine = searchLines[j]?.trim() ?? "";
        const maxLen = Math.max(originalLine.length, searchLine.length);
        if (maxLen === 0) {
          continue;
        }
        const distance = levenshtein(originalLine, searchLine);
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
    let matchStartIndex = 0;
    for (let k = 0; k < startLine; k++) {
      const line = originalLines[k];
      if (line !== undefined) {
        matchStartIndex += line.length + 1;
      }
    }
    let matchEndIndex = matchStartIndex;
    for (let k = startLine; k <= endLine; k++) {
      const line = originalLines[k];
      if (line !== undefined) {
        matchEndIndex += line.length;
        if (k < endLine) {
          matchEndIndex += 1;
        }
      }
    }
    yield content.substring(matchStartIndex, matchEndIndex);
  }
};

const WhitespaceNormalizedReplacer: Replacer = function* (content, find) {
  const normalizeWhitespace = (text: string) =>
    text.replaceAll(/\s+/g, " ").trim();
  const normalizedFind = normalizeWhitespace(find);

  // Handle single line matches
  const lines = content.split("\n");
  for (const line of lines) {
    if (normalizeWhitespace(line) === normalizedFind) {
      yield line;
    } else {
      // Only check for substring matches if the full line doesn't match
      const normalizedLine = normalizeWhitespace(line);
      if (normalizedLine.includes(normalizedFind)) {
        // Find the actual substring in the original line that matches
        const words = find.trim().split(/\s+/);
        if (words.length > 0) {
          const pattern = words
            .map((word) => word.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&"))
            .join("\\s+");
          try {
            const regex = new RegExp(pattern);
            const match = line.match(regex);
            if (match) {
              yield match[0];
            }
          } catch {
            // Invalid regex pattern, skip
          }
        }
      }
    }
  }

  // Handle multi-line matches
  const findLines = find.split("\n");
  if (findLines.length > 1) {
    for (let i = 0; i <= lines.length - findLines.length; i++) {
      const block = lines.slice(i, i + findLines.length);
      if (normalizeWhitespace(block.join("\n")) === normalizedFind) {
        yield block.join("\n");
      }
    }
  }
};

const IndentationFlexibleReplacer: Replacer = function* (content, find) {
  const removeIndentation = (text: string) => {
    const lines = text.split("\n");
    const nonEmptyLines = lines.filter((line) => line.trim().length > 0);
    if (nonEmptyLines.length === 0) {
      return text;
    }

    const minIndent = Math.min(
      ...nonEmptyLines.map((line) => {
        const match = /^(\s*)/.exec(line);
        return match?.[1]?.length ?? 0;
      }),
    );

    return lines
      .map((line) => (line.trim().length === 0 ? line : line.slice(minIndent)))
      .join("\n");
  };

  const normalizedFind = removeIndentation(find);
  const contentLines = content.split("\n");
  const findLines = find.split("\n");

  for (let i = 0; i <= contentLines.length - findLines.length; i++) {
    const block = contentLines.slice(i, i + findLines.length).join("\n");
    if (removeIndentation(block) === normalizedFind) {
      yield block;
    }
  }
};

const normalizeUnicode = (text: string) =>
  text
    .normalize("NFKC")
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .replaceAll(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replaceAll(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replaceAll(/[\u2010\u2011\u2012\u2013\u2014\u2015\u2212]/g, "-")
    .replaceAll(/[\u00A0\u2002-\u200A\u202F\u205F\u3000]/g, " ");

// Inspired by https://github.com/badlogic/pi-mono/blob/main/packages/coding-agent/src/core/tools/edit-diff.ts
const UnicodeNormalizedReplacer: Replacer = function* (content, find) {
  const normalizedFind = normalizeUnicode(find);
  const normalizedContent = normalizeUnicode(content);

  const index = normalizedContent.indexOf(normalizedFind);
  if (index !== -1) {
    yield content.substring(index, index + normalizedFind.length);
  }
};

const TrimmedBoundaryReplacer: Replacer = function* (content, find) {
  const trimmedFind = find.trim();

  if (trimmedFind === find) {
    // Already trimmed, no point in trying
    return;
  }

  // Try to find the trimmed version
  if (content.includes(trimmedFind)) {
    yield trimmedFind;
  }

  // Also try finding blocks where trimmed content matches
  const lines = content.split("\n");
  const findLines = find.split("\n");

  for (let i = 0; i <= lines.length - findLines.length; i++) {
    const block = lines.slice(i, i + findLines.length).join("\n");

    if (block.trim() === trimmedFind) {
      yield block;
    }
  }
};

const ContextAwareReplacer: Replacer = function* (content, find) {
  const findLines = find.split("\n");
  if (findLines.length < 3) {
    // Need at least 3 lines to have meaningful context
    return;
  }

  // Remove trailing empty line if present
  if (findLines.at(-1) === "") {
    findLines.pop();
  }

  const contentLines = content.split("\n");

  // Extract first and last lines as context anchors
  const firstLine = findLines[0]?.trim();
  const lastLine = findLines.at(-1)?.trim();

  if (!firstLine || !lastLine) {
    return;
  }

  // Find blocks that start and end with the context anchors
  for (let i = 0; i < contentLines.length; i++) {
    const currentLine = contentLines[i];
    if (!currentLine || currentLine.trim() !== firstLine) {
      continue;
    }

    // Look for the matching last line
    for (let j = i + 2; j < contentLines.length; j++) {
      const endLine = contentLines[j];
      if (endLine?.trim() === lastLine) {
        // Found a potential context block
        const blockLines = contentLines.slice(i, j + 1);
        const block = blockLines.join("\n");

        // Check if the middle content has reasonable similarity
        // (simple heuristic: at least 50% of non-empty lines should match when trimmed)
        if (blockLines.length === findLines.length) {
          let matchingLines = 0;
          let totalNonEmptyLines = 0;

          for (let k = 1; k < blockLines.length - 1; k++) {
            const blockLine = blockLines[k]?.trim() ?? "";
            const findLine = findLines[k]?.trim() ?? "";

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
            yield block;
            break; // Only match the first occurrence
          }
        }
        break;
      }
    }
  }
};

const MultiOccurrenceReplacer: Replacer = function* (content, find) {
  // This replacer yields all exact matches, allowing the replace function
  // to handle multiple occurrences based on replaceAll parameter
  let startIndex = 0;

  while (true) {
    const index = content.indexOf(find, startIndex);
    if (index === -1) {
      break;
    }

    yield find;
    startIndex = index + find.length;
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

  let notFound = true;

  for (const replacer of [
    SimpleReplacer,
    LineTrimmedReplacer,
    BlockAnchorReplacer,
    WhitespaceNormalizedReplacer,
    IndentationFlexibleReplacer,
    UnicodeNormalizedReplacer,
    TrimmedBoundaryReplacer,
    ContextAwareReplacer,
    MultiOccurrenceReplacer,
  ]) {
    for (const search of replacer(content, oldString)) {
      const index = content.indexOf(search);
      if (index === -1) {
        continue;
      }
      notFound = false;
      if (isDisproportionateMatch(search, oldString)) {
        throw new Error(
          "Refusing replacement because the matched span is much larger than oldString. Re-read the file and provide the full exact oldString for the intended replacement.",
        );
      }
      if (replaceAll) {
        return {
          content: content.replaceAll(search, newString),
          replacements: content.split(search).length - 1,
        };
      }
      const lastIndex = content.lastIndexOf(search);
      if (index !== lastIndex) {
        continue;
      }
      return {
        content:
          content.slice(0, Math.max(0, index)) +
          newString +
          content.slice(Math.max(0, index + search.length)),
        replacements: 1,
      };
    }
  }

  if (notFound) {
    throw new Error("oldString not found in content");
  }
  throw new Error(
    "Found multiple matches for oldString. Include more surrounding code lines in oldString to uniquely identify which occurrence to replace.",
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
