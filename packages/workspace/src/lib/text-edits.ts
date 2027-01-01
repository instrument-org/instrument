import { diffArrays } from "diff";

import { type TextEdit } from "../schemas/text-edit";

/**
 * What changed between two texts, as the sentences and lines that differ, in
 * the order the new text has them. A sentence only moved, or spaced
 * differently, is no change.
 */
export function textEdits(before: string, after: string): TextEdit[] {
  const was = piecesOf(before);
  const now = piecesOf(after);
  const gone = new Set(was.filter((piece) => !now.includes(piece)));
  const fresh = new Set(now.filter((piece) => !was.includes(piece)));
  const edits: TextEdit[] = [];
  let removed: string[] = [];
  let added: string[] = [];
  // A run of removed pieces against the run that took its place, one by one.
  const flush = () => {
    for (let at = 0; at < Math.max(removed.length, added.length); at += 1) {
      const from = removed[at];
      const to = added[at];
      edits.push({
        ...(to !== undefined && { after: to }),
        ...(from !== undefined && { before: from }),
      });
    }
    removed = [];
    added = [];
  };
  for (const chunk of diffArrays(was, now)) {
    if (chunk.removed) {
      removed.push(...chunk.value.filter((piece) => gone.has(piece)));
    } else if (chunk.added) {
      added.push(...chunk.value.filter((piece) => fresh.has(piece)));
    } else {
      flush();
    }
  }
  flush();
  return edits;
}

/** What opens a list item, a heading or a quote in Markdown. */
const LINE_MARK = /^\s*(?:[-*+]|\d+[.)]|#{1,6}|>)\s+/;

/**
 * A text's lines without their Markdown marks, so a list renumbered is no
 * change, each split into its sentences, blank lines and rules left out.
 */
function piecesOf(text: string): string[] {
  return text
    .split("\n")
    .flatMap((line) => line.replace(LINE_MARK, "").split(/(?<=[.!?])\s+/))
    .map((piece) => piece.replaceAll(/\s+/g, " ").trim())
    .filter((piece) => /[\p{L}\p{N}]/u.test(piece));
}
