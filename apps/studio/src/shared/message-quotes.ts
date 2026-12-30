// What a message quotes, kept as the text it is: Markdown quotes among the
// words, each a run of `> ` lines with a blank line before and after it.

import {
  pastedTextToken,
  splitPastedText,
} from "@instrument-org/shared/pasted-text";

import { codeLinesOf } from "./code-lines";

/** A run of a message's words, or one quote in it. */
export type MessagePart = { quote: string } | { words: string };

// What a paste stands as while its message is split, so no line in it is one
// of the message's own.
const PASTE_STAND_IN = "\uFFFC";

/** A line a quote can start on. */
const QUOTE_START = /^> \S/;

/**
 * A message's quotes and the words around them, in order. A quote starts the
 * message or comes after a blank line, and ends at a blank line or the end:
 * words right under a quote read as more of it in Markdown, so it isn't one
 * set apart from them. Words before the first quote or between two are left
 * out when there are none. A `> ` in code that is closed is the code's own, and
 * one in a paste is the paste's.
 */
export function splitQuotes(text: string): MessagePart[] {
  // Everything a stand-in is for, in order: a paste, or that same character
  // where the text has one.
  const held: string[] = [];
  let at = 0;
  const standing = splitPastedText(text)
    .map((segment) => {
      if (segment.type === "pasted") {
        held.push(pastedTextToken(segment.text));
        return PASTE_STAND_IN;
      }
      return segment.text.replaceAll(PASTE_STAND_IN, (character) => {
        held.push(character);
        return character;
      });
    })
    .join("");
  const restore = (words: string) =>
    words.replaceAll(PASTE_STAND_IN, () => held[at++] ?? "");
  return splitQuoteLines(standing).map((part) =>
    "quote" in part
      ? { quote: restore(part.quote) }
      : { words: restore(part.words) },
  );
}

function splitQuoteLines(text: string): MessagePart[] {
  const parts: MessagePart[] = [];
  const lines = text.split("\n");
  const code = codeLinesOf(lines);
  let words: string[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? "";
    const startsBlock = words.length === 0 || words.at(-1) === "";
    if (
      startsBlock &&
      code[index]?.isClosed !== true &&
      QUOTE_START.test(line)
    ) {
      const length = lines
        .slice(index)
        .findIndex((each) => !/^>(?: |$)/.test(each));
      const end = length === -1 ? lines.length : index + length;
      if (end === lines.length || lines[end] === "") {
        // The blank line before a quote sets it apart and is not a word.
        const before = words.slice(0, -1).join("\n");
        if (before !== "") {
          parts.push({ words: before });
        }
        parts.push({
          quote: lines
            .slice(index, end)
            .map((each) => each.slice(2))
            .join("\n"),
        });
        words = [];
        index = end + 1;
        continue;
      }
    }
    words.push(line);
    index += 1;
  }
  const last = words.join("\n");
  if (last !== "" || parts.length === 0) {
    parts.push({ words: last });
  }
  return parts;
}

/**
 * A message's text with its quotes and words in `parts`' order. A run with no
 * words is left out, except at the end, where it is the line after the last
 * quote.
 */
export function joinQuotes(parts: readonly MessagePart[]): string {
  return parts
    .filter(
      (part, index) =>
        !("words" in part) || part.words !== "" || index === parts.length - 1,
    )
    .map((part) =>
      "quote" in part
        ? part.quote
            .split("\n")
            .map((line) => `> ${line}`.trimEnd())
            .join("\n")
        : part.words,
    )
    .join("\n\n");
}

/** The words a message quotes, in order. */
export function quotesOf(text: string): string[] {
  return splitQuotes(text).flatMap((part) =>
    "quote" in part ? [part.quote] : [],
  );
}
