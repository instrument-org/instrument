/**
 * Links to a passage of a page (URL Fragment Text Directives,
 * `https://site/page#:~:text=start,end`), which a Chromium page opened at one
 * scrolls to and highlights.
 */

/** A selection of at most this many words is linked by its whole text. */
const EXACT_WORDS = 10;

/** How many words at each end name a longer selection (`textStart,textEnd`). */
const EDGE_WORDS = 5;

/** Whether an address names a passage of its page. */
export function hasTextDirective(url: string): boolean {
  const hash = url.indexOf("#");
  return hash !== -1 && url.slice(hash).includes(":~:");
}

/**
 * The address of a page with a passage named, as Chrome's Copy Link to
 * Highlight writes it: the selection's own words when short and in one
 * block, otherwise the first words of its first block and the last of its
 * last, since one passage never matches across a block. A passage the page
 * already named is replaced; any other fragment stays. Undefined for a
 * selection with no words.
 */
export function linkToHighlight(
  pageUrl: string,
  selection: string,
): string | undefined {
  const directive = textDirectiveOf(selection);
  if (directive === undefined) {
    return undefined;
  }
  const hash = pageUrl.indexOf("#");
  const base = hash === -1 ? pageUrl : pageUrl.slice(0, hash);
  const fragment =
    hash === -1 ? "" : (pageUrl.slice(hash + 1).split(":~:")[0] ?? "");
  return `${base}#${fragment}:~:${directive}`;
}

function textDirectiveOf(selection: string): string | undefined {
  const blocks = selection
    .split(/\n+/)
    .map((block) => block.split(/\s+/).filter(Boolean))
    .filter((words) => words.length > 0);
  const first = blocks[0];
  const last = blocks.at(-1);
  if (!first || !last) {
    return undefined;
  }
  if (blocks.length === 1 && first.length <= EXACT_WORDS) {
    return `text=${encodeTerm(first.join(" "))}`;
  }
  const start = first.slice(0, EDGE_WORDS).join(" ");
  const end = last.slice(-EDGE_WORDS).join(" ");
  return `text=${encodeTerm(start)},${encodeTerm(end)}`;
}

// `-`, `,` and `&` separate a directive's parts, so a term spells them escaped.
function encodeTerm(term: string): string {
  return encodeURIComponent(term).replaceAll("-", "%2D");
}
