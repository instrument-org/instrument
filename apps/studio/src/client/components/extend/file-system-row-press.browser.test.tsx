import { renderInBrowser } from "@/tests/render-browser";
import { letGo, moveBy } from "@/tests/pointer-drag";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import { FileSystem } from "./file-system";
import type { FileSystemItem, FileSystemView } from "./file-system-types";

// The Finder selects a row as the mouse goes down on it and opens it on a
// double-click; these press, hold, drag and click real rows in every view.

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    utils: { prepareDrag: { call: () => Promise.resolve() } },
  }),
}));

const FILES: FileSystemItem[] = ["a.txt", "b.txt", "c.txt", "d.txt"].map(
  (path) => ({ kind: "file", path }),
);

const VIEWS: FileSystemView[] = ["list", "icons", "columns", "table"];

const rowSelector = (path: string) =>
  `[role="option"][data-file-system-item="${CSS.escape(path)}"]`;

function rowOf(path: string) {
  const row = document.querySelector<HTMLElement>(rowSelector(path));
  if (!row) throw new Error(`No row for ${path}`);
  return row;
}

/**
 * Where a press on the row drags its file out: the row anywhere but in the
 * table, where only its name and icon do.
 */
const grabSelector = (view: FileSystemView, path: string) =>
  view === "table"
    ? `${rowSelector(path)} [data-file-system-name-text]`
    : rowSelector(path);

/**
 * The same, to click. A row's accessible name has its kind and date in it
 * too, so it is found by the file's name among them.
 */
function grabOf(view: FileSystemView, path: string) {
  if (view !== "table") {
    return page.getByRole("option", {
      name: new RegExp(`(^|\\s)${path.replace(".", "\\.")}(\\s|$)`),
    });
  }
  const grab = document.querySelector<HTMLElement>(grabSelector(view, path));
  if (!grab) throw new Error(`Nothing to grab ${path} by`);
  return page.elementLocator(grab);
}

let isHeld = false;

/**
 * Presses the mouse on the middle of what `selector` finds, and holds it
 * until `release`, or the end of the test, so a test that fails while it is
 * held leaves the next one a mouse that is up.
 */
async function pressAt(selector: string) {
  await commands.pointerPress(selector);
  if (!isHeld) onTestFinished(release);
  isHeld = true;
}

async function release() {
  if (!isHeld) return;
  isHeld = false;
  await letGo();
}

const selected = () =>
  [
    ...document.querySelectorAll<HTMLElement>(
      '[role="option"][aria-selected="true"]',
    ),
  ].map((row) => row.dataset.fileSystemItem);

async function renderFiles(view: FileSystemView) {
  const startFileDrag = vi.fn();
  const api = window.api;
  Object.defineProperty(window, "api", {
    configurable: true,
    value: { ...api, startFileDrag },
  });
  onTestFinished(() => {
    Object.defineProperty(window, "api", { configurable: true, value: api });
  });
  const onFileOpen = vi.fn();
  const onSelectionChange = vi.fn();
  await renderInBrowser(
    <div style={{ height: 500, width: 900 }}>
      <FileSystem
        defaultView={view}
        getHostPath={(item) => `/Users/sam/${item.path}`}
        items={FILES}
        onFileOpen={onFileOpen}
        onSelectionChange={onSelectionChange}
      />
    </div>,
  );
  await expect.element(page.elementLocator(rowOf("a.txt"))).toBeVisible();
  return { onFileOpen, onSelectionChange, startFileDrag };
}

describe.each(VIEWS)("the %s view", (view) => {
  it("selects a row as it is pressed, and the click that ends the press selects it no further", async () => {
    const { onSelectionChange } = await renderFiles(view);

    await pressAt(grabSelector(view, "b.txt"));
    expect(selected()).toEqual(["b.txt"]);

    await release();
    expect(selected()).toEqual(["b.txt"]);
    expect(onSelectionChange).toHaveBeenCalledTimes(1);
  });

  it("drags out the row a press selected", async () => {
    const { startFileDrag } = await renderFiles(view);
    await userEvent.click(grabOf(view, "a.txt"));

    await pressAt(grabSelector(view, "c.txt"));
    await moveBy(30, 0);
    await release();

    expect(startFileDrag).toHaveBeenCalledWith(["/Users/sam/c.txt"]);
    expect(selected()).toEqual(["c.txt"]);
  });

  it("adds and takes away a row with ⌘-click, once each", async () => {
    const { onSelectionChange } = await renderFiles(view);
    await userEvent.click(grabOf(view, "a.txt"));

    await userEvent.click(grabOf(view, "c.txt"), {
      modifiers: ["Meta"],
    });
    expect(selected()).toEqual(["a.txt", "c.txt"]);

    await userEvent.click(grabOf(view, "c.txt"), {
      modifiers: ["Meta"],
    });
    expect(selected()).toEqual(["a.txt"]);
    expect(onSelectionChange).toHaveBeenCalledTimes(3);
  });

  it("opens a file on a double-click, once", async () => {
    const { onFileOpen } = await renderFiles(view);

    await userEvent.dblClick(grabOf(view, "b.txt"));

    expect(onFileOpen).toHaveBeenCalledTimes(1);
    expect(onFileOpen.mock.calls[0]?.[0]).toMatchObject({ path: "b.txt" });
  });

  it("selects on a click no press began, as an assistive tool's, and on the arrow keys", async () => {
    const { onSelectionChange } = await renderFiles(view);

    rowOf("b.txt").click();
    await expect.poll(selected).toEqual(["b.txt"]);
    expect(onSelectionChange).toHaveBeenCalledTimes(1);

    rowOf("b.txt").focus();
    await userEvent.keyboard(view === "icons" ? "{ArrowRight}" : "{ArrowDown}");
    await expect.poll(selected).toEqual(["c.txt"]);
    expect(onSelectionChange).toHaveBeenCalledTimes(2);
  });
});

it("selects a table row pressed past its name, where a drag runs over the rows instead", async () => {
  const { startFileDrag } = await renderFiles("table");
  // The middle of a 900 px row is its other columns, not its name.
  await pressAt(rowSelector("b.txt"));
  expect(selected()).toEqual(["b.txt"]);
  await release();
  expect(selected()).toEqual(["b.txt"]);

  await pressAt(rowSelector("a.txt"));
  await moveBy(0, 60);
  await release();
  expect(startFileDrag).not.toHaveBeenCalled();
  expect(selected().slice(0, 3)).toEqual(["a.txt", "b.txt", "c.txt"]);
});
