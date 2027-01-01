import {
  closeMarkdownEditors,
  openMarkdownEditor,
} from "@/tests/markdown-editor";
import { TextSelection } from "@milkdown/kit/prose/state";
import { type EditorView } from "@milkdown/kit/prose/view";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    files: {
      write: { call: () => Promise.resolve({ ok: true, version: "2" }) },
    },
  }),
}));

afterEach(closeMarkdownEditors);

/** Types `text` at the caret, letting the editor's typing rules have each letter first. */
function type(view: EditorView, text: string) {
  for (const letter of text) {
    const { from, to } = view.state.selection;
    const insert = () => view.state.tr.insertText(letter, from, to);
    if (
      !view.someProp("handleTextInput", (handle) =>
        handle(view, from, to, letter, insert),
      )
    ) {
      view.dispatch(insert());
    }
  }
}

/** The document's blocks in order, each as its kind and its text. */
function blocks(view: EditorView) {
  const all: string[] = [];
  view.state.doc.forEach((node) => {
    all.push(`${node.type.name} ${node.textContent}`.trim());
  });
  return all;
}

it.each([
  ["at the end", "First.\n\nx\n"],
  ["above another divider", "First.\n\nx\n\n---\n\nLast.\n"],
])("keeps a divider typed %s when more is typed", async (_, markdown) => {
  const view = await openMarkdownEditor(markdown);
  const line = view.state.doc.child(0).nodeSize + 1;
  const { tr } = view.state;
  tr.delete(line, line + 1);
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc, line)));
  type(view, "---");
  type(view, "More.");
  expect(blocks(view).slice(0, 3)).toEqual([
    "paragraph First.",
    "hr",
    "paragraph More.",
  ]);
});
