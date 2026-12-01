import {
  type DocumentBlock,
  type DocumentWord,
  flattenDocumentBlocks,
} from "@extend-ai/react-docx";

/**
 * Every case-insensitive occurrence of `query` in a document's text, as words
 * the library can highlight and reveal.
 *
 * Searched over the library's extracted blocks rather than the rendered pages,
 * which are virtualized: only the pages near the viewport exist in the DOM.
 * The blocks that carry words are the ones holding text directly (a table or
 * a cell has none of its own), and their word offsets index the block's
 * `content`, so a match's position in that string is its source range. Each
 * match becomes one synthetic word spanning exactly the matched text, so a
 * match inside a word or across several highlights only what matched.
 */
export function findDocxMatches(
  blocks: readonly DocumentBlock[],
  query: string,
): DocumentWord[] {
  if (query === "") {
    return [];
  }
  const needle = query.toLowerCase();
  const matches: DocumentWord[] = [];
  for (const block of flattenDocumentBlocks(blocks)) {
    const source = block.sourceRefs[0];
    if (!block.words?.length || !source) {
      continue;
    }
    const haystack = block.content.toLowerCase();
    for (
      let start = haystack.indexOf(needle);
      start !== -1;
      start = haystack.indexOf(needle, start + needle.length)
    ) {
      const end = start + needle.length;
      matches.push({
        blockId: block.id,
        content: block.content.slice(start, end),
        id: `find-${matches.length}`,
        object: "word",
        sourceRefs: [{ ...source, end, start }],
      });
    }
  }
  return matches;
}
