import {
  type DocumentBlock,
  type DocumentWord,
  type DocxComment,
  type DocxTrackedChange,
  flattenDocumentBlocks,
} from "@extend-ai/react-docx";

/**
 * One match in a document: a word the library can highlight and reveal, or,
 * with `comment`, a range of a comment's text, whose `sourceRefs` name the
 * paragraph the comment is on.
 */
export type DocxMatch = DocumentWord & {
  comment?: { end: number; id: string; start: number };
};

/** The changes and comments the pages show, or nothing while they are hidden. */
type DocxMarkup = {
  comments: readonly DocxComment[];
  trackedChanges: readonly DocxTrackedChange[];
};

/**
 * Every case-insensitive occurrence of `query` in a document's text.
 *
 * Searched over the library's extracted blocks rather than the rendered pages,
 * which are virtualized: only the pages near the viewport exist in the DOM.
 * The blocks that carry words are the ones holding text directly (a table or
 * a cell has none of its own), and their word offsets index the block's
 * `content`, so a match's position in that string is its source range. Each
 * match becomes one synthetic word spanning exactly the matched text, so a
 * match inside a word or across several highlights only what matched.
 *
 * With `markup`, a paragraph's text on the page has its deleted words in it,
 * which the library's offsets then count. The paragraph is searched both as it
 * shows and as it reads with the changes accepted, so a phrase is found across
 * a deletion too. A comment is searched only while it shows, right after the
 * paragraph it is on.
 */
export function findDocxMatches(
  blocks: readonly DocumentBlock[],
  query: string,
  markup?: DocxMarkup,
): DocxMatch[] {
  if (query === "") {
    return [];
  }
  const needle = query.toLowerCase();
  const matches: DocxMatch[] = [];
  for (const block of flattenDocumentBlocks(blocks)) {
    const source = block.sourceRefs[0];
    if (!source || source.story === "comment") {
      continue;
    }
    const deletions = (markup?.trackedChanges ?? []).flatMap(({ revision }) => {
      const at = revision?.sourceRefs[0];
      return (revision?.kind === "deletion" ||
        revision?.kind === "move_from") &&
        revision.scope === "text" &&
        revision.text &&
        at?.nodeId === source.nodeId &&
        at.start !== undefined
        ? [{ at: at.start, text: revision.text }]
        : [];
    });
    if (block.words?.length || deletions.length > 0) {
      const { shown, shownAt } = withDeletions(block.content, deletions);
      const ranges = new Map<number, number>();
      for (const start of occurrences(shown, needle)) {
        ranges.set(start, start + needle.length);
      }
      if (deletions.length > 0) {
        for (const start of occurrences(block.content, needle)) {
          const from = shownAt(start);
          if (!ranges.has(from)) {
            ranges.set(from, shownAt(start + needle.length - 1) + 1);
          }
        }
      }
      for (const [start, end] of [...ranges].toSorted(([a], [b]) => a - b)) {
        matches.push({
          blockId: block.id,
          content: shown.slice(start, end),
          id: `find-${matches.length}`,
          object: "word",
          sourceRefs: [{ ...source, end, start }],
        });
      }
    }
    for (const comment of markup?.comments ?? []) {
      if (comment.blockId !== source.nodeId) {
        continue;
      }
      for (const start of occurrences(comment.text, needle)) {
        const end = start + needle.length;
        matches.push({
          blockId: block.id,
          comment: { end, id: comment.id, start },
          content: comment.text.slice(start, end),
          id: `find-${matches.length}`,
          object: "word",
          sourceRefs: [source],
        });
      }
    }
  }
  return matches;
}

/** Where each occurrence of `needle` starts, none overlapping the one before. */
function occurrences(text: string, needle: string): number[] {
  const haystack = text.toLowerCase();
  const starts: number[] = [];
  for (
    let start = haystack.indexOf(needle);
    start !== -1;
    start = haystack.indexOf(needle, start + needle.length)
  ) {
    starts.push(start);
  }
  return starts;
}

/** `content` with its deleted words where they were, and where a character of it lands there. */
function withDeletions(
  content: string,
  deletions: readonly { at: number; text: string }[],
) {
  const sorted = deletions.toSorted((a, b) => a.at - b.at);
  let shown = "";
  let from = 0;
  for (const { at, text } of sorted) {
    shown += content.slice(from, at) + text;
    from = at;
  }
  return {
    shown: shown + content.slice(from),
    shownAt: (index: number) =>
      sorted.reduce(
        (sum, { at, text }) => (at <= index ? sum + text.length : sum),
        index,
      ),
  };
}
