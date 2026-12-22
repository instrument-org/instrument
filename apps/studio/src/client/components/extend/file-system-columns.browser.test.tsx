import { renderInBrowser } from "@/tests/render-browser";
import { expect, it, vi } from "vitest";

import { FileSystem } from "./file-system";
import type { FileSystemItem } from "./file-system-types";

const LONG_NAME = "Minutes of the spring planning meeting, second draft.md";

const ITEMS: FileSystemItem[] = [
  { kind: "folder", path: "Plans/" },
  { kind: "folder", path: "Plans/Old/" },
  { kind: "file", path: "Plans/Old/a.md" },
  { kind: "file", path: `Plans/${LONG_NAME}` },
  { kind: "file", path: "Start here.md" },
];

const rowOf = (path: string) =>
  document.querySelector<HTMLElement>(
    `[role="option"][data-file-system-item="${path}"]`,
  );

const columns = () => [
  ...document.querySelectorAll<HTMLElement>("[data-file-system-folder]"),
];
const widths = () => columns().map((column) => column.offsetWidth);

async function select(path: string, columnCount: number) {
  await vi.waitFor(() => {
    expect(rowOf(path)).not.toBeNull();
  });
  rowOf(path)!.click();
  await vi.waitFor(() => {
    expect(columns()).toHaveLength(columnCount);
  });
}

function edgeOf(column: number) {
  const edge =
    columns()[column]!.querySelector<HTMLElement>(".cursor-col-resize")!;
  vi.spyOn(edge, "setPointerCapture").mockImplementation(() => {});
  return edge;
}

function dragEdge(column: number, by: number, altKey = false) {
  const edge = edgeOf(column);
  const at = { altKey, bubbles: true, button: 0, pointerId: 1 };
  edge.dispatchEvent(new PointerEvent("pointerdown", { ...at, clientX: 500 }));
  edge.dispatchEvent(
    new PointerEvent("pointermove", { ...at, clientX: 500 + by }),
  );
  edge.dispatchEvent(
    new PointerEvent("pointerup", { ...at, clientX: 500 + by }),
  );
}

async function renderColumns(paneWidth: number, columnWidth: number) {
  const onColumnWidthChange = vi.fn();
  await renderInBrowser(
    <div data-testid="pane" style={{ height: 400, width: paneWidth }}>
      <FileSystem
        columnWidth={columnWidth}
        defaultView="columns"
        items={ITEMS}
        onColumnWidthChange={onColumnWidthChange}
      />
    </div>,
  );
  await vi.waitFor(() => {
    expect(rowOf("Plans/")).not.toBeNull();
  });
  return onColumnWidthChange;
}

it("keeps names in view when the width kept is wider than the pane", async () => {
  await renderColumns(360, 500);
  const pane = document
    .querySelector('[data-testid="pane"]')!
    .getBoundingClientRect();
  const isInPane = (path: string) => {
    const row = rowOf(path)?.getBoundingClientRect();
    return (
      row !== undefined && row.left >= pane.left && row.right <= pane.right
    );
  };
  expect(isInPane("Plans/")).toBe(true);

  // The edge follows the pointer from where it is shown.
  const [shownWidth] = widths();
  dragEdge(0, -60);
  await vi.waitFor(() => {
    expect(widths()).toEqual([shownWidth! - 60]);
  });

  // A folder opened beside it has its own names in view.
  rowOf("Plans/")!.click();
  await vi.waitFor(() => {
    expect(isInPane("Plans/Old/")).toBe(true);
  });
});

// Each step is what the Finder does with the same press.
it("drags one column until it closes, and all of them, kept, with Option", async () => {
  const onColumnWidthChange = await renderColumns(1200, 240);
  await select("Plans/", 2);
  expect(widths()).toEqual([240, 240]);

  dragEdge(1, 60);
  await vi.waitFor(() => {
    expect(widths()).toEqual([240, 300]);
  });
  // A column opens at the width of the one it opened from, then goes its
  // own way.
  await select("Plans/Old/", 3);
  expect(widths()).toEqual([240, 300, 300]);
  dragEdge(1, -40);
  await vi.waitFor(() => {
    expect(widths()).toEqual([240, 260, 300]);
  });
  // Closed and opened again, the drag is forgotten.
  await select("Start here.md", 1);
  await select("Plans/", 2);
  expect(widths()).toEqual([240, 240]);
  expect(onColumnWidthChange).not.toHaveBeenCalled();

  dragEdge(0, 80, true);
  await vi.waitFor(() => {
    expect(widths()).toEqual([320, 320]);
  });
  expect(onColumnWidthChange).toHaveBeenLastCalledWith(320);
});

it("fits a column to its names on a double-click, and each one with Option", async () => {
  const onColumnWidthChange = await renderColumns(1200, 240);
  await select("Plans/", 2);
  const longName = () =>
    rowOf(`Plans/${LONG_NAME}`)!.querySelector("[data-fit-line]")?.textContent;
  expect(longName()).toBeUndefined();

  edgeOf(1).dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  await vi.waitFor(() => {
    expect(longName()).toBe(LONG_NAME);
  });
  const [first, fitted] = widths();
  expect(first).toBe(240);
  // No wider than it takes: a few pixels less cuts the name.
  dragEdge(1, -4);
  await vi.waitFor(() => {
    expect(longName()).toBeUndefined();
  });

  edgeOf(0).dispatchEvent(
    new MouseEvent("dblclick", { altKey: true, bubbles: true }),
  );
  await vi.waitFor(() => {
    expect(widths()).toEqual([160, fitted]);
  });
  expect(onColumnWidthChange).not.toHaveBeenCalled();
});

it("keeps the last column in view as the pane narrows, unless scrolled back", async () => {
  await renderColumns(1000, 240);
  await select("Plans/", 2);
  await select("Plans/Old/", 3);
  const pane = document.querySelector<HTMLElement>('[data-testid="pane"]')!;
  const scroller = pane
    .querySelector("[data-file-system-listing]")!
    .closest<HTMLElement>('[data-slot="scroll-area-viewport"]')!;
  const resizeTo = async (width: number) => {
    pane.style.width = `${width}px`;
    // The observer, then the scroll it makes, each a frame later.
    for (let frame = 0; frame < 4; frame += 1) {
      await new Promise(requestAnimationFrame);
    }
  };
  const isLastInView = () => {
    const last = columns().at(-1)!.getBoundingClientRect();
    return last.right <= scroller.getBoundingClientRect().right + 1;
  };
  for (const width of [500, 360, 420, 360]) {
    await resizeTo(width);
    expect(isLastInView()).toBe(true);
  }

  scroller.scrollLeft = 0;
  await resizeTo(360);
  await resizeTo(300);
  expect(scroller.scrollLeft).toBe(0);
});

it("fits a file's preview beside its column in a split's width", async () => {
  await renderColumns(416, 240);
  rowOf("Start here.md")!.click();
  await vi.waitFor(() => {
    expect(document.body.textContent).toContain("Markdown Document");
  });
  const scroller = document
    .querySelector("[data-file-system-listing]")!
    .closest<HTMLElement>('[data-slot="scroll-area-viewport"]')!;
  expect(scroller.scrollWidth).toBe(scroller.clientWidth);
});
