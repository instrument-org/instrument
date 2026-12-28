import { stripMarkdown } from "@instrument-org/shared/strip-markdown";
import { displayLocale } from "@/client/lib/display-locale";
import { ELLIPSIS, graphemes } from "@/client/lib/middle-truncate";
import { lineCount } from "@instrument-org/shared/pasted-text";

/** How many characters a paste's words and its count run to together. */
const LABEL_CHARS = 44;

/** How much of a paste its words are read from, well past what the label has room for. */
const OPENING_CHARS = 2000;

/** What sets a paste's words off from its count. */
export const COUNT_SEPARATOR = " · ";

// Dashes, bullets, a quote's mark, a table's rules and a divider's boxes. No
// other symbols: an emoji or a price opens a paste as well as a word does.
const MARK = "[\\p{P}\\p{Sm}`\\u2500-\\u259F]";

// Marks standing apart from the words, or several in a row. One mark against
// the first word is part of it: "¿Qué", "(draft)", "<html>", "/usr/bin".
const LEADING_MARKS = new RegExp(
  String.raw`^\s*(?:${MARK}+\s+|${MARK}{2,})*`,
  "u",
);
const TRAILING_MARKS = new RegExp(String.raw`(?:\s|${MARK})+$`, "u");

/**
 * What a paste's token says: its opening words, and its lines, or its
 * characters when it is one line. No words for a paste without a letter or a
 * number in it.
 */
export function pastedTextLabel(text: string): {
  count: string;
  words: string | undefined;
} {
  const lines = lineCount(text);
  const count =
    lines > 1
      ? `${lines.toLocaleString(displayLocale)} lines`
      : `${text.length.toLocaleString(displayLocale)} characters`;
  return {
    count,
    words: openingWords(
      plainOpening(text),
      LABEL_CHARS - COUNT_SEPARATOR.length - count.length,
    ),
  };
}

/**
 * The start of a paste, from its first line with a letter or a number, without
 * its Markdown marks.
 */
function plainOpening(text: string): string {
  const at = text.search(/[\p{L}\p{N}]/u);
  const lineStart = text.lastIndexOf("\n", Math.max(at, 0)) + 1;
  return stripMarkdown(text.slice(lineStart, lineStart + OPENING_CHARS));
}

/**
 * How a text opens, on one line, from its first line with a letter or a
 * number. Past `room` characters it is cut after a whole word, or inside a
 * word that would leave less than half the room filled.
 */
function openingWords(text: string, room: number): string | undefined {
  const at = text.search(/[\p{L}\p{N}]/u);
  if (at === -1) {
    return undefined;
  }
  const lineStart = text.lastIndexOf("\n", at) + 1;
  let words = text.slice(lineStart, at).replace(LEADING_MARKS, "");
  // A piece at a time, so a long paste is read only as far as the label goes.
  for (const [piece] of text.slice(at).matchAll(/\s+|\S{1,64}/gu)) {
    words += piece.trim() ? piece : " ";
    if (graphemes(words.trimEnd()).length > room) {
      break;
    }
  }
  const characters = graphemes(words.trimEnd());
  if (characters.length <= room) {
    return characters.join("");
  }
  const lastSpace = characters.slice(0, room + 1).lastIndexOf(" ");
  const cut = characters
    .slice(0, lastSpace > room / 2 ? lastSpace : room)
    .join("")
    .replace(TRAILING_MARKS, "");
  return `${cut}${ELLIPSIS}`;
}
