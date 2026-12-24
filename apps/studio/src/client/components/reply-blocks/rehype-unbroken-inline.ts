import { shortcutAccelerator } from "./parse-shortcut";

/**
 * The longest label, in characters, that a chip or a code span keeps to one
 * line. Most files' names and documents' titles fit under it, and fit a
 * narrow reply's line whole.
 */
export const UNBROKEN_LABEL_MAX = 36;

// `@types/hast` is not a dependency here; this reads a handful of fields.
interface HastNode {
  children?: HastNode[];
  properties?: Record<string, unknown>;
  tagName?: string;
  type: string;
  value?: string;
}

const textOf = (node: HastNode): string =>
  node.type === "text"
    ? (node.value ?? "")
    : (node.children ?? []).map(textOf).join("");

// The brackets and quotes that open what follows them, and the punctuation
// that closes what comes before it.
const OPENING_MARKS = /[([{"'“‘«]+$/u;
const CLOSING_MARKS = /^[)\]}"'”’».,;:!?…]+/u;

// What can start with a picture: a link's icon, a color's swatch, a
// shortcut's keys, and the same inside bold or struck words.
const MAY_START_WITH_PICTURE = new Set([
  "a",
  "code",
  "del",
  "em",
  "mark",
  "s",
  "strong",
  "u",
]);

/**
 * Keeps short inline runs whole across line ends:
 *
 * - a code span up to `UNBROKEN_LABEL_MAX` characters stays on one line, so
 *   a name like `fern-street-bakery.csv` never breaks at a hyphen; a longer
 *   one wraps, each piece in its own frame;
 * - opening brackets and quotes written against a link, a code span or
 *   styled words stay on their line. A link starts with an icon, a color with
 *   its swatch, and a line may end before a picture wherever it sits, which
 *   left `(` alone at the end of the line above the chip it opened. The marks
 *   and what they open share a span that does not wrap, and what is inside it
 *   wraps as it would anywhere;
 * - punctuation right after a shortcut stays with its keys, one box a line
 *   may end after.
 */
export function rehypeUnbrokenInline() {
  return (tree: HastNode) => {
    visit(tree);
  };
}

function visit(node: HastNode) {
  const children = node.children;
  if (!children || (node.type === "element" && node.tagName === "pre")) {
    return;
  }
  for (const child of children) {
    if (
      child.type === "element" &&
      child.tagName === "code" &&
      textOf(child).length <= UNBROKEN_LABEL_MAX
    ) {
      child.properties = { ...child.properties, dataUnbroken: "" };
    }
    visit(child);
  }
  for (const [index, child] of children.entries()) {
    if (
      child.type !== "element" ||
      !MAY_START_WITH_PICTURE.has(child.tagName ?? "")
    ) {
      continue;
    }
    const opening = cutFrom(children[index - 1], OPENING_MARKS);
    const closing =
      child.tagName === "code" && shortcutAccelerator(textOf(child).trim())
        ? cutFrom(children[index + 1], CLOSING_MARKS)
        : undefined;
    if (opening === undefined && closing === undefined) {
      continue;
    }
    children[index] = {
      children: [
        ...(opening === undefined ? [] : [opening]),
        child,
        ...(closing === undefined ? [] : [closing]),
      ],
      properties: { dataUnbroken: "" },
      tagName: "span",
      type: "element",
    };
  }
}

/** Takes the marks matching `marks` out of a text node, as a text node of their own. */
function cutFrom(node: HastNode | undefined, marks: RegExp) {
  const text = node?.type === "text" ? (node.value ?? "") : "";
  const found = marks.exec(text);
  if (!node || !found) {
    return undefined;
  }
  node.value =
    text.slice(0, found.index) + text.slice(found.index + found[0].length);
  return { type: "text", value: found[0] };
}
