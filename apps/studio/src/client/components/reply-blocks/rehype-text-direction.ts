// `@types/hast` is not a dependency here; this reads a handful of fields.
interface HastNode {
  children?: HastNode[];
  properties?: Record<string, unknown>;
  tagName?: string;
  type: string;
  value?: string;
}

// The blocks that take the direction of their own first letter. A list's items
// follow their list, so its markers stay in one column.
const TURNS = new Set([
  "blockquote",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ol",
  "p",
  "td",
  "th",
  "ul",
]);

/** The scripts written from the right: Hebrew, Arabic and their neighbors. */
const RIGHT_TO_LEFT =
  /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/u;

/**
 * Sets `dir` on a block whose first letter, code aside, is of a script that
 * runs the other way from what is around it. Text that runs from the left all
 * the way through is given nothing, and a table's columns always run from it
 * (`globals.css`).
 */
export function rehypeTextDirection() {
  return (tree: HastNode) => {
    turn(tree, "ltr", false);
  };
}

function turn(node: HastNode, around: "ltr" | "rtl", isInItem: boolean) {
  let direction = around;
  const { tagName = "" } = node;
  if (tagName === "code" || tagName === "pre") {
    return;
  }
  if (tagName === "table") {
    direction = "ltr";
  } else if (TURNS.has(tagName) && !(isInItem && tagName === "p")) {
    direction = directionOf(node) ?? around;
    if (direction !== around) {
      node.properties = { ...node.properties, dir: direction };
    }
  }
  for (const child of node.children ?? []) {
    turn(child, direction, tagName === "li");
  }
}

function directionOf(node: HastNode): "ltr" | "rtl" | undefined {
  if (node.type === "text") {
    const letter = /\p{L}/u.exec(node.value ?? "")?.[0];
    if (letter === undefined) {
      return undefined;
    }
    return RIGHT_TO_LEFT.test(letter) ? "rtl" : "ltr";
  }
  if (node.tagName === "code" || node.tagName === "pre") {
    return undefined;
  }
  for (const child of node.children ?? []) {
    const direction = directionOf(child);
    if (direction) {
      return direction;
    }
  }
  return undefined;
}
