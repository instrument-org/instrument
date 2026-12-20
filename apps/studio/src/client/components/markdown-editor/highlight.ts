import { remarkHighlight } from "@/client/lib/remark-highlight";
import { $markSchema, $remark } from "@milkdown/kit/utils";

/** Reads and writes Obsidian's `==highlight==` (`remark-highlight.ts`). */
export const highlightSyntax = $remark(
  "remarkHighlight",
  () => remarkHighlight,
);

/** Highlighted words, drawn as `<mark>` and written back between `==`. */
export const highlightMark = $markSchema("highlight", () => ({
  parseDOM: [{ tag: "mark" }],
  toDOM: () => ["mark", 0],
  parseMarkdown: {
    match: (node) => node.type === "highlight",
    runner: (state, node, markType) => {
      state.openMark(markType);
      state.next(node.children);
      state.closeMark(markType);
    },
  },
  toMarkdown: {
    match: (mark) => mark.type.name === "highlight",
    runner: (state, mark) => {
      state.withMark(mark, "highlight");
    },
  },
}));
