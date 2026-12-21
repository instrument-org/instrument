import {
  closeMarkdownEditors,
  openMarkdownEditor,
} from "@/tests/markdown-editor";
import { afterEach, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

const writes = vi.hoisted(() => ({ count: 0 }));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    files: {
      missing: { call: () => Promise.resolve({ missing: [] }) },
      write: {
        call: () => {
          writes.count += 1;
          return Promise.resolve({ ok: true, version: "2" });
        },
      },
    },
  }),
}));

afterEach(async () => {
  await closeMarkdownEditors();
  writes.count = 0;
});

const nextFrame = () =>
  new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(resolve)),
  );

it("shows a file read-only: typing changes nothing and there is no block handle", async () => {
  const view = await openMarkdownEditor("# Notes\n\nSome text\n", {
    readOnly: true,
  });
  await nextFrame();

  await userEvent.click(view.dom.querySelector("p") ?? view.dom);
  await userEvent.keyboard("more");

  expect(view.editable).toBe(false);
  expect(view.state.doc.textContent).toBe("NotesSome text");
  await userEvent.hover(view.dom.querySelector("p") ?? view.dom);
  await nextFrame();
  expect(
    document
      .querySelector<HTMLElement>(".milkdown-block-handle")
      ?.checkVisibility({ visibilityProperty: true }),
  ).not.toBe(true);
});

it("never writes the file back, even once its text changes", async () => {
  const view = await openMarkdownEditor("Some text\n", { readOnly: true });

  view.dispatch(view.state.tr.insertText("more ", 1));
  // Closing the editor saves whatever is waiting to be saved.
  await closeMarkdownEditors();

  expect(writes.count).toBe(0);
});
