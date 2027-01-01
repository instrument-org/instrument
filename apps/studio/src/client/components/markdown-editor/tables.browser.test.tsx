import {
  closeMarkdownEditors,
  openMarkdownEditor,
} from "@/tests/markdown-editor";
import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

// See openMarkdownEditor; the links plugin asks which linked files are missing.
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    files: {
      missing: { call: () => Promise.resolve({ missing: [] }) },
      write: { call: () => Promise.resolve({ ok: true, version: "2" }) },
    },
  }),
}));

afterEach(closeMarkdownEditors);

const sentence =
  "Subscription quota counts toward the plan's usage and the five-hour window, and the person can cap it in settings.";

/** Five columns of sentences, the shape that used to wrap a word a line. */
const proseTable = [
  "| Kind | Fast model | Cost | Terms risk | Default |",
  "| --- | --- | --- | --- | --- |",
  `| Claude account | ${sentence} | ${sentence} | ${sentence} | On |`,
  `| ChatGPT account | ${sentence} | ${sentence} | ${sentence} | Off |`,
].join("\n");

/** Long code paths in a cell, the shape that used to scroll sideways. */
const pathTable = [
  "| Path | What it gives | Fit |",
  "|---|---|---|",
  "| `instrument window read` (`apps/studio/src/client/components/window/browser-tabs.tsx:670` via `apps/studio/src/client/lib/browser-pool.ts:1101`) | Body text plus a line per visible form field. | **The base to build on.** It is cheap and sees what the person sees. |",
  "| `history.db` (`apps/studio/src/electron-main/browser-view/history-store.ts:95`) | Titles and visits; the follow-up is `packages/workspace/src/lib/shell-commands/agent-browser-follow-up.ts`. | **Use for ranking.** |",
].join("\n");

const shortTable = ["| A | B |", "| - | - |", "| 1 | 2 |"].join("\n");

/** The editor on a document, whose text column the harness makes 640px. */
async function openTable(markdown: string) {
  const view = await openMarkdownEditor(`Intro paragraph.\n\n${markdown}\n`);
  const block = view.dom.querySelector<HTMLElement>(".milkdown-table-block")!;
  await vi.waitFor(() => {
    expect(block.querySelector("table.children td")).not.toBeNull();
  });
  const table = block.querySelector<HTMLTableElement>("table.children")!;
  const wrapper = block.querySelector<HTMLElement>(".table-wrapper")!;
  const text = view.dom.querySelector("p")!.getBoundingClientRect();
  const columns = [...table.rows[0]!.cells].map(
    (cell) => cell.getBoundingClientRect().width,
  );
  return {
    block,
    columns,
    table: table.getBoundingClientRect(),
    text,
    wrapper,
  };
}

it("keeps a table of sentences to the text column", async () => {
  const { block, table, text } = await openTable(pathTable);
  // Paint containment would clip the handles on the table's edges.
  expect(getComputedStyle(block).contentVisibility).not.toBe("auto");
  expect(table.left).toBe(text.left);
  expect(table.width).toBe(text.width);
});

it("never wraps a column of sentences narrower than its floor", async () => {
  const { columns } = await openTable(proseTable);
  // 12em at the table's 14px, plus the cell's 24px of padding.
  for (const width of columns.slice(1, 4)) {
    expect(width).toBeGreaterThanOrEqual(12 * 14 + 24);
  }
});

it("scrolls inside the text column when the floors do not fit", async () => {
  const { text, wrapper } = await openTable(proseTable);
  expect(wrapper.scrollWidth).toBeGreaterThan(wrapper.clientWidth);
  expect(wrapper.getBoundingClientRect().width).toBe(text.width);
});

it("breaks a long path instead of scrolling the table", async () => {
  const { wrapper } = await openTable(pathTable);
  expect(wrapper.scrollWidth).toBe(wrapper.clientWidth);
});

it("keeps a table of two short columns as narrow as its text", async () => {
  const { table, text } = await openTable(shortTable);
  expect(table.left).toBe(text.left);
  expect(table.width).toBeLessThan(text.width / 2);
});

it("types where a cell was clicked, keeping what the cell says", async () => {
  const { block } = await openTable("| Crop | Bed |\n| - | - |\n| Kale | 2 |");
  const cell = [...block.querySelectorAll<HTMLElement>("td")].find(
    (each) => each.textContent === "Kale",
  )!;
  await userEvent.click(page.elementLocator(cell));
  // Milkdown selects a cell whole in the frame after the click.
  await new Promise((resolve) => requestAnimationFrame(resolve));
  await new Promise((resolve) => requestAnimationFrame(resolve));
  await userEvent.keyboard(" and more");
  expect(cell.textContent).toContain(" and more");
  expect(cell.textContent.replace(" and more", "")).toBe("Kale");
});
