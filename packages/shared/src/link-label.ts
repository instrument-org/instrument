/**
 * The words of a Markdown link, as a pattern: on one line, with any brackets
 * in them closed, one deep, so a name such as `Taxes [2026]` reads whole.
 */
export const LINK_LABEL = String.raw`(?:\[[^[\]\n]*\]|[^[\]\n])+`;

const WHOLE_LABEL = new RegExp(`^${LINK_LABEL}$`, "u");

/** A name as a link's words: its brackets as parentheses where they would end the link early. */
export function linkLabelOf(name: string) {
  return WHOLE_LABEL.test(name)
    ? name
    : name.replaceAll("[", "(").replaceAll("]", ")").replaceAll("\n", " ");
}
