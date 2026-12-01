import { logger } from "@/client/lib/logger";
import { cn } from "@/client/lib/utils";
import {
  useXlsxViewerController,
  type XlsxViewerController,
  XlsxViewerProvider,
  XlsxViewer as XlsxWorkbookViewer,
} from "@extend-ai/react-xlsx";
import { useQuery } from "@tanstack/react-query";
import { list } from "radashi";
import { useEffect, useEffectEvent, useState } from "react";

import { FileLoading } from "../file-loading";
import { markdownCell, useAskSelection } from "./ask-selection-context";
import { tableClipboardItem, type TableCopyFormat } from "./table-clipboard";
import { TableCopyMenu } from "./table-copy-menu";
import { useCopyShortcut } from "./use-copy-shortcut";
import {
  ViewerRowCount,
  ViewerToolbar,
  ViewerToolbarSpacer,
  ViewerZoomControl,
} from "./viewer-toolbar";
import { withRelativeTargets } from "./xlsx-package";

export function XlsxViewer({
  filename,
  url,
}: {
  filename: string;
  url: string;
}) {
  // The engine is handed bytes rather than the URL so the package can be
  // read first: its relationship targets are made relative (`xlsx-package.ts`)
  // or the engine drops the charts, images, comments and tables they name.
  const { data: file, error } = useQuery({
    queryFn: async () => {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`Failed to load file: ${response.statusText}`);
      }
      const bytes = await withRelativeTargets(
        new Uint8Array(await response.arrayBuffer()),
      );
      return bytes.slice().buffer;
    },
    queryKey: ["xlsx-file", url],
    retry: false,
  });
  // Thrown rather than rendered so it reaches the surface's `CatchBoundary`.
  if (error) {
    throw error;
  }
  if (!file) {
    return <FileLoading />;
  }
  return <XlsxWorkbook file={file} filename={filename} />;
}

/**
 * Spreadsheets get no page rail and no find control: a workbook has sheets
 * rather than pages, and the library exposes no workbook search, so finding
 * would mean walking cells over a live wasm session. Tracked in the plan.
 *
 * The toolbar follows the other tables' (`data-grid.tsx`): the row count, then
 * Copy table, with zoom last since a sheet's widths and formatting make it
 * worth having. It has no Filter rows or Columns: the library reads a sheet's
 * hidden rows and columns from the file but has no call to hide one, and a
 * row or column resized to nothing stops at its minimum size.
 *
 * `showDefaultToolbar` covers the library's whole header, sheet tabs included,
 * so turning it off means supplying the tabs here. They sit at the bottom,
 * where a spreadsheet's tabs belong, rather than above the grid.
 */
function XlsxWorkbook({
  file,
  filename,
}: {
  file: ArrayBuffer;
  filename: string;
}) {
  // Both of these belong on the controller, not the viewer component: the
  // component reads its editing state from whichever controller it is handed,
  // and only builds one from its own props when no controller is supplied.
  // `readOnly` on the component alone leaves cell editing, paste and undo live;
  // `allowResizeInReadOnly` on the component alone leaves columns stuck at
  // their stored widths, because the controller is what resolves the two into
  // its own `canResizeReadOnly`.
  const controller = useXlsxViewerController({
    allowResizeInReadOnly: true,
    fileName: filename,
    file,
    readOnly: true,
  });

  const [grid, setGrid] = useState<HTMLDivElement | null>(null);

  // The grid is a canvas and the selected range lives in the controller, so the
  // browser has nothing to copy and Chromium's menu offers nothing. The library
  // ships a `copy` handler on the grid, but the browser only raises that event
  // for a DOM selection, which a canvas can never carry, so the shortcut is
  // what makes a selection reachable at all.
  //
  // Everything below it is ours because the library's own clipboard path
  // cannot run here, for two independent reasons. `copySelectionToClipboard`
  // puts an `application/x-react-xlsx-range+json` blob alongside the text, and
  // Chromium's async clipboard rejects the whole write for any type outside
  // its small permitted set. And the payload it would write comes back null in
  // the first place: the cells live in the parse worker, so the main thread has
  // no worksheet to read, which is also why the library's `copy` handler bails.
  // Cell values come from the worker instead, through `getCellSnapshotAsync`.
  // The rows are read asynchronously and the clipboard entry is handed the
  // promise rather than awaited, which is what keeps the write attached to the
  // gesture that asked for it.
  const copyRange = (
    range: null | ReturnType<typeof selectedRange>,
    format?: TableCopyFormat,
  ) => {
    if (!range) {
      return false;
    }
    navigator.clipboard
      .write([tableClipboardItem(readRange({ controller, range }), format)])
      .catch((error: unknown) => {
        logger.error("Copying the spreadsheet failed", error);
      });
    return true;
  };

  useCopyShortcut({
    container: grid,
    onCopy: () => copyRange(selectedRange(controller)),
  });

  // A block of cells dragged out on the canvas offers itself to Instrument,
  // quoted with its sheet and range. The button stands where the drag ended,
  // since the grid's cells are not elements to stand it over. The controller
  // records the selection a render after the pointer lets go, so the release
  // is kept and the button is placed once the selection it made is current.
  const askSelection = useAskSelection();
  const [release, setRelease] = useState<null | { x: number; y: number }>(null);
  useEffect(() => {
    if (!grid || !askSelection) {
      return;
    }
    const onDown = () => {
      setRelease(null);
      askSelection.present(null);
    };
    const onUp = (event: PointerEvent) => {
      const box = grid.getBoundingClientRect();
      setRelease({ x: event.clientX - box.left, y: event.clientY - box.top });
    };
    grid.addEventListener("pointerdown", onDown, true);
    grid.addEventListener("pointerup", onUp, true);
    return () => {
      grid.removeEventListener("pointerdown", onDown, true);
      grid.removeEventListener("pointerup", onUp, true);
      askSelection.present(null);
    };
  }, [askSelection, grid]);

  const range = selectedRange(controller);
  const sheetName = controller.activeSheet?.name;
  const rangeKey = range
    ? `${range.firstRow}:${range.firstCol}:${range.lastRow}:${range.lastCol}`
    : "";
  const place = useEffectEvent(() => {
    if (!askSelection || !grid || !release) {
      return;
    }
    const block = range;
    if (
      !block ||
      sheetName === undefined ||
      (block.firstRow === block.lastRow && block.firstCol === block.lastCol)
    ) {
      askSelection.present(null);
      return;
    }
    const { x, y } = release;
    askSelection.present({
      location: `${sheetName}!${cellName(block.firstRow, block.firstCol)}:${cellName(block.lastRow, block.lastCol)}`,
      quote: readRange({ controller, range: block }).then((values) =>
        quoteRange(block, values),
      ),
      reference: {
        contextElement: grid,
        getBoundingClientRect: () => {
          const now = grid.getBoundingClientRect();
          return new DOMRect(now.left + x, now.top + y - 4, 0, 0);
        },
      },
    });
  });
  // Placed again only when the release or the range itself changes, not on
  // every render of the controller.
  useEffect(() => {
    place();
  }, [askSelection, grid, release, rangeKey, sheetName]);

  // Thrown rather than rendered so it reaches the surface's `CatchBoundary`.
  if (controller.error) {
    throw controller.error;
  }

  // Sheets render in their own colors at every app theme, matching the PDF and
  // DOCX viewers: a workbook's cell fills and conditional formatting are
  // content, not chrome, and inverting them changes what the data looks like.
  return (
    <XlsxViewerProvider controller={controller} isDark={false}>
      <ViewerToolbar>
        {/* The sheet's used rows as the sheet numbers them: a workbook names
            no header row, so the first row counts. */}
        <ViewerRowCount
          total={(controller.activeSheet?.maxUsedRow ?? -1) + 1}
        />
        <ViewerToolbarSpacer />
        <TableCopyMenu
          onCopy={(format) => {
            copyRange(usedRange(controller), format);
          }}
        />
        {/* The library counts zoom in Excel's units, where 100 is 100%, and
            clamps to its own range; handing it a 1 lands at the 10% floor. The
            readout comes back off the controller so a trackpad pinch on the
            grid moves the toolbar with it. */}
        <ViewerZoomControl
          max={controller.maxZoomScale / 100}
          min={controller.minZoomScale / 100}
          onZoomChange={(level) => {
            controller.setZoomScale(level * 100);
          }}
          zoom={controller.zoomScale / 100}
        />
      </ViewerToolbar>

      <div className="relative min-h-0 flex-1" ref={setGrid}>
        {controller.isLoading && <FileLoading />}
        {!controller.isLoading && (
          <XlsxWorkbookViewer
            // Row and column resizing stays available even though editing is
            // off, since a truncated column is unreadable otherwise.
            allowResizeInReadOnly
            className="absolute inset-0"
            controller={controller}
            rounded={false}
            showDefaultToolbar={false}
          />
        )}
      </div>

      {controller.sheets.length > 1 && (
        <div className="shrink-0 border-t border-border/60">
          <div className="flex h-9 items-center gap-1 overflow-x-auto scroll-fade-x px-2 select-none">
            {controller.sheets.map((sheet, index) => (
              <button
                aria-current={
                  controller.activeSheetIndex === index ? "true" : undefined
                }
                className={cn(
                  "shrink-0 rounded-md px-2 py-1 text-xs whitespace-nowrap",
                  controller.activeSheetIndex === index
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground hover:bg-muted",
                )}
                key={sheet.name}
                onClick={() => {
                  controller.setActiveSheetIndex(index);
                }}
                type="button"
              >
                {sheet.name}
              </button>
            ))}
          </div>
        </div>
      )}
    </XlsxViewerProvider>
  );
}

/** A cell's name as a spreadsheet writes it: column letters, then the 1-based row. */
function cellName(row: number, col: number) {
  let letters = "";
  for (let n = col + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    letters = String.fromCodePoint(65 + ((n - 1) % 26)) + letters;
  }
  return `${letters}${row + 1}`;
}

/** A block of cells as a small Markdown table, headed by the sheet's own row numbers and column letters. */
function quoteRange(
  range: NonNullable<ReturnType<typeof selectedRange>>,
  values: string[][],
) {
  const letters = list(range.firstCol, range.lastCol).map((col) =>
    cellName(0, col).replace(/\d+$/, ""),
  );
  return [
    `|   | ${letters.join(" | ")} |`,
    `| --- | ${letters.map(() => "---").join(" | ")} |`,
    ...values.map(
      (row, index) =>
        `| ${range.firstRow + index + 1} | ${row.map(markdownCell).join(" | ")} |`,
    ),
  ].join("\n");
}

async function readRange({
  controller,
  range,
}: {
  controller: XlsxViewerController;
  range: NonNullable<ReturnType<typeof selectedRange>>;
}) {
  const sheetIndex = controller.activeSheet?.workbookSheetIndex ?? 0;
  const readCell = controller.getCellSnapshotAsync;
  return Promise.all(
    list(range.firstRow, range.lastRow).map((row) =>
      Promise.all(
        list(range.firstCol, range.lastCol).map(async (col) => {
          if (!readCell) {
            return controller.getCellDisplayValue({ col, row });
          }
          const snapshot = await readCell(sheetIndex, row, col);
          return snapshot.displayValue;
        }),
      ),
    ),
  );
}

/**
 * The block a copy should take: the dragged selection, or the single clicked
 * cell, which is the far more common case and the one the controller records
 * as `activeCell` alone.
 *
 * Corners are ordered, since dragging up or left leaves the range inverted, and
 * clamped to the sheet's used extent so selecting whole columns copies the data
 * rather than a million blank rows.
 */
function selectedRange(controller: XlsxViewerController) {
  const range = controller.selection ?? {
    end: controller.activeCell,
    start: controller.activeCell,
  };
  const sheet = controller.activeSheet;
  if (!range.start || !range.end || !sheet) {
    return null;
  }
  const lastRow = Math.min(
    Math.max(range.start.row, range.end.row),
    sheet.maxUsedRow,
  );
  const lastCol = Math.min(
    Math.max(range.start.col, range.end.col),
    sheet.maxUsedCol,
  );
  const firstRow = Math.min(range.start.row, range.end.row);
  const firstCol = Math.min(range.start.col, range.end.col);
  if (lastRow < firstRow || lastCol < firstCol) {
    return null;
  }
  return { firstCol, firstRow, lastCol, lastRow };
}

/**
 * Everything the active sheet actually holds, for a copy that was not asked to
 * respect a selection. The same clamp as `selectedRange`: a sheet's grid is a
 * million rows and its data is not.
 */
function usedRange(controller: XlsxViewerController) {
  const sheet = controller.activeSheet;
  if (!sheet || sheet.maxUsedRow < 0 || sheet.maxUsedCol < 0) {
    return null;
  }
  return {
    firstCol: 0,
    firstRow: 0,
    lastCol: sheet.maxUsedCol,
    lastRow: sheet.maxUsedRow,
  };
}
