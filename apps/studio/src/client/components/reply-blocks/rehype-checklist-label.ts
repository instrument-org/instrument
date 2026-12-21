// `@types/hast` is not a dependency here; this reads a handful of fields.
interface HastNode {
  children?: HastNode[];
  properties?: Record<string, unknown>;
  tagName?: string;
  type: string;
}

// What ends an item's own line: a block under it, or a picture, whose press
// opens it.
const ENDS_LABEL = new Set([
  "blockquote",
  "div",
  "img",
  "ol",
  "p",
  "pre",
  "table",
  "ul",
]);

/**
 * Puts a task list item's words, those on the line after its box, in a
 * `label`, which `ChecklistLabel` ties to the box.
 */
export function rehypeChecklistLabel() {
  return (tree: HastNode) => {
    visit(tree);
  };
}

function visit(node: HastNode) {
  for (const child of node.children ?? []) {
    visit(child);
  }
  const className = node.properties?.className;
  if (!Array.isArray(className) || !className.includes("task-list-item")) {
    return;
  }
  // A loose list's item has its box in a paragraph.
  const line = [
    node,
    ...(node.children ?? []).filter((child) => child.tagName === "p"),
  ].find((parent) =>
    parent.children?.some((child) => child.tagName === "input"),
  );
  if (!line?.children) {
    return;
  }
  const start =
    line.children.findIndex((child) => child.tagName === "input") + 1;
  const length = line.children
    .slice(start)
    .findIndex((child) => ENDS_LABEL.has(child.tagName ?? ""));
  const end = length === -1 ? line.children.length : start + length;
  const words = line.children.slice(start, end);
  if (words.length > 0) {
    line.children.splice(start, words.length, {
      children: words,
      properties: {},
      tagName: "label",
      type: "element",
    });
  }
}
