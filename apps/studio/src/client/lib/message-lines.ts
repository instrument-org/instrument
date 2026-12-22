import { type CodeLine, codeLinesOf } from "@/shared/code-lines";
import { stripDictatedMarks } from "@instrument-org/shared/dictated-text";
import {
  type PastedTextSegment,
  splitPastedText,
} from "@instrument-org/shared/pasted-text";

/** One line of a message as written: its words and its pastes, in order. */
export interface MessageLine {
  /** Its place in a block of code, when it is in one. */
  code: CodeLine | undefined;
  segments: PastedTextSegment[];
  /** Its words as read, a paste standing in it as one character. */
  words: string;
}

// What a paste reads as in its line, so its own backticks open no code.
const PASTE_STAND_IN = "\uFFFC";

/** A message's lines, each paste whole in the line it stands in. */
export function messageLines(text: string): MessageLine[] {
  const lines: PastedTextSegment[][] = [[]];
  for (const segment of splitPastedText(text)) {
    if (segment.type === "pasted") {
      lines.at(-1)?.push(segment);
      continue;
    }
    segment.text.split("\n").forEach((line, index) => {
      if (index > 0) {
        lines.push([]);
      }
      lines.at(-1)?.push({ text: line, type: "text" });
    });
  }
  const words = lines.map((segments) =>
    segments
      .map((segment) =>
        segment.type === "pasted"
          ? PASTE_STAND_IN
          : stripDictatedMarks(segment.text),
      )
      .join(""),
  );
  const code = codeLinesOf(words);
  return lines.map((segments, index) => ({
    code: code[index],
    segments,
    words: words[index] ?? "",
  }));
}
