import { renderInBrowser } from "@/tests/render-browser";
import { expect, it, vi } from "vitest";

import { FileSystem } from "./file-system";
import type { FileSystemItem } from "./file-system-types";

const ITEMS: FileSystemItem[] = [
  { kind: "folder", path: "Plans/" },
  { kind: "file", path: "Plans/notes.md" },
  { kind: "file", path: "Start here.md" },
];

const option = (path: string) =>
  document.querySelector<HTMLElement>(
    `[role="option"][data-file-system-item="${path}"]`,
  );

it("keeps names in view when the column width set is wider than the pane", async () => {
  const onColumnWidthChange = vi.fn();
  await renderInBrowser(
    <div data-testid="pane" style={{ height: 400, width: 360 }}>
      <FileSystem
        columnWidth={500}
        defaultView="columns"
        items={ITEMS}
        onColumnWidthChange={onColumnWidthChange}
      />
    </div>,
  );
  await vi.waitFor(() => {
    expect(option("Plans/")).not.toBeNull();
  });
  const pane = document
    .querySelector('[data-testid="pane"]')!
    .getBoundingClientRect();
  const isInPane = (path: string) => {
    const row = option(path)?.getBoundingClientRect();
    return (
      row !== undefined && row.left >= pane.left && row.right <= pane.right
    );
  };
  expect(isInPane("Plans/")).toBe(true);

  const shownWidth = document.querySelector<HTMLElement>(
    '[data-file-system-folder=""]',
  )!.offsetWidth;
  // The edge follows the pointer from where it is shown.
  const handle = document.querySelector<HTMLElement>(".cursor-col-resize")!;
  vi.spyOn(handle, "setPointerCapture").mockImplementation(() => {});
  const at = { bubbles: true, button: 0, pointerId: 1 };
  handle.dispatchEvent(
    new PointerEvent("pointerdown", { ...at, clientX: 360 }),
  );
  handle.dispatchEvent(
    new PointerEvent("pointermove", { ...at, clientX: 300 }),
  );
  handle.dispatchEvent(new PointerEvent("pointerup", { ...at, clientX: 300 }));
  expect(onColumnWidthChange).toHaveBeenLastCalledWith(shownWidth - 60);

  // A folder opened beside it takes the pane, its own names in view.
  option("Plans/")!.click();
  await vi.waitFor(() => {
    expect(isInPane("Plans/notes.md")).toBe(true);
  });
});
