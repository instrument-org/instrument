import {
  closeMarkdownEditors,
  openMarkdownEditor,
} from "@/tests/markdown-editor";
import { TextSelection } from "@milkdown/kit/prose/state";
import { afterEach, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

// History's title for each address, as the main process would answer it.
const history = vi.hoisted(() => ({ titles: new Map<string, string>() }));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    files: {
      missing: { call: () => Promise.resolve({ missing: [] }) },
      write: {
        call: () => Promise.resolve({ ok: true, version: "2" }),
      },
    },
    history: {
      live: {
        title: {
          call: ({ url }: { url: string }) =>
            Promise.resolve(
              (async function* () {
                yield history.titles.get(url) ?? null;
              })(),
            ),
        },
      },
    },
  }),
}));

afterEach(() => {
  history.titles.clear();
});

afterEach(closeMarkdownEditors);

const ADDRESS =
  "https://github.com/electron/electron/issues/41234#issuecomment-1987654321";

const labels = (root: HTMLElement) =>
  [...root.querySelectorAll(".md-link-fold")].map((el) => el.textContent);

it("draws a bare address short and keeps every character in the text", async () => {
  const view = await openMarkdownEditor(`Bug: ${ADDRESS} today.\n`);

  await vi.waitFor(() => {
    expect(labels(view.dom)).toEqual(["github.com/electron/…/41234…"]);
  });
  expect(view.state.doc.textContent).toBe(`Bug: ${ADDRESS} today.`);
});

it("draws a page's title from history in place of its address", async () => {
  history.titles.set(
    ADDRESS,
    "Focus lost after resize · Issue #41234 · GitHub",
  );
  const view = await openMarkdownEditor(`Bug: ${ADDRESS}\n`);

  await vi.waitFor(() => {
    expect(labels(view.dom)).toEqual([
      "Focus lost after resize · Issue #41234",
    ]);
  });
});

it("leaves linked words and an address with a login in it as written", async () => {
  const view = await openMarkdownEditor(
    `See [the bug](${ADDRESS}) and https://github.com@evil.test/login\n`,
  );

  await expect.poll(() => view.dom.querySelector("a")).toBeTruthy();
  expect(labels(view.dom)).toEqual([]);
});

it("steps the caret over a folded link and deletes it whole", async () => {
  const view = await openMarkdownEditor(`Bug: ${ADDRESS} today.\n`);
  await vi.waitFor(() => {
    expect(labels(view.dom)).toHaveLength(1);
  });
  const from = view.state.doc.textContent.indexOf("https") + 1;
  const to = from + ADDRESS.length;
  view.focus();
  view.dispatch(
    view.state.tr.setSelection(TextSelection.create(view.state.doc, from)),
  );

  await userEvent.keyboard("{ArrowRight}");
  expect(view.state.selection.head).toBe(to);

  await userEvent.keyboard("{Backspace}");
  expect(view.state.doc.textContent).toBe("Bug:  today.");
});

it("shows the whole address in the link tooltip over the label", async () => {
  const view = await openMarkdownEditor(`Bug: ${ADDRESS}\n`);
  const label = await vi.waitUntil(() =>
    view.dom.querySelector<HTMLElement>(".md-link-fold"),
  );
  view.focus();
  await userEvent.hover(label);

  await vi.waitFor(() => {
    expect(
      document.querySelector(
        ".milkdown-link-preview[data-show='true'] a.link-display",
      )?.textContent,
    ).toBe(ADDRESS);
  });
});
