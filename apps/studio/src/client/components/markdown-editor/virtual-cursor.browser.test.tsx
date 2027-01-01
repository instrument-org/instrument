import {
  closeMarkdownEditors,
  openMarkdownEditor,
} from "@/tests/markdown-editor";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));

afterEach(closeMarkdownEditors);

it("keeps the editor's height when the virtual cursor is given its class", async () => {
  const { dom: editor } = await openMarkdownEditor("Hello there");
  const cursor = await vi.waitUntil(() =>
    editor.querySelector<HTMLElement>(
      ":scope > .ProseMirror-widget, :scope > .prosemirror-virtual-cursor",
    ),
  );
  // As ProseMirror mounts it, then as the cursor's first update leaves it.
  cursor.className = "ProseMirror-widget";
  const mounted = editor.offsetHeight;
  cursor.className = "prosemirror-virtual-cursor";
  expect(editor.offsetHeight).toBe(mounted);
});
