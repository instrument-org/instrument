import remend, { type RemendOptions } from "remend";

// One or two backticks ending the text. Three are a fence, which draws nothing
// until its opening line is whole.
const TRAILING_BACKTICKS = /(?<!`)`{1,2}$/;

// An emphasis or strikethrough marker ending the text with nothing before it
// on its side of a space, a bracket or a parenthesis, which is what makes it an
// opener: a closer is written against the word it closes.
const TRAILING_EMPHASIS_OPENER = /(?<=^|[\s[(])(?:\*{1,3}|_{1,3}|~~)$/;

// A link's or an image's opening bracket with none of its words yet.
const TRAILING_LINK_OPENER = /!?\[$/;

// A `]` ending the text that closes a link's words, before the `(` that makes
// them a link has arrived.
const TRAILING_LINK_TEXT_CLOSER = /(?<!\\)\]$/;

// The `!` of an image and the `<` of an autolink, standing alone.
const TRAILING_LONE_OPENER = /(?<=^|\s)[!<]$/;

const backtickCount = (text: string) => text.split("`").length - 1;

/**
 * How `remend` closes text still arriving. A link still being written is
 * drawn as its words alone: the default stands a placeholder URL in for the
 * missing one and then leaves open every bold or italic the link sits in, so
 * `**[Lisbon` would draw its `**` as characters, unbolded, until the URL
 * closed.
 */
const ARRIVING_REMEND_OPTIONS = {
  linkMode: "text-only",
} satisfies RemendOptions;

/** The one marker `withoutArrivingInlineOpener` takes off the end, if any. */
function withoutLastOpener(block: string): string {
  const emphasis =
    TRAILING_EMPHASIS_OPENER.exec(block) ??
    TRAILING_LINK_OPENER.exec(block) ??
    TRAILING_LONE_OPENER.exec(block);
  if (emphasis) {
    return block.slice(0, emphasis.index);
  }
  if (TRAILING_LINK_TEXT_CLOSER.test(block)) {
    const before = block.slice(0, -1);
    const opener = before.lastIndexOf("[");
    if (opener !== -1 && !before.slice(opener).includes("]")) {
      return before;
    }
  }
  const backticks = TRAILING_BACKTICKS.exec(block);
  if (!backticks) {
    return block;
  }
  const before = block.slice(0, backticks.index);
  return backtickCount(remend(before)) === backtickCount(before)
    ? before
    : block;
}

/**
 * The block of a message still arriving, without the markers it ends on that
 * open a code span, bold, italic, strikethrough, link, image or autolink whose
 * words have not arrived yet, or close a link's words whose URL has not.
 * `**[` loses both its bracket and its stars.
 *
 * Nothing can close such a marker, so it would be drawn as literal characters,
 * which the styled words replace a token later. Backticks that close a code
 * span stay: `remend` adds a closing backtick to the text before them exactly
 * when a span is open there.
 */
export function withoutArrivingInlineOpener(block: string): string {
  let shown = block;
  for (;;) {
    const next = withoutLastOpener(shown);
    if (next === shown) {
      return shown;
    }
    shown = next;
  }
}

/**
 * Text still arriving with what it stops in the middle of closed: a fence, a
 * code span, a bold, a link.
 */
export function closeArrivingMarkdown(text: string): string {
  return remend(text, ARRIVING_REMEND_OPTIONS);
}
