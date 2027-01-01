import {
  type XlsxCellAddress,
  type XlsxViewerController,
} from "@extend-ai/react-xlsx";
import { list, max } from "radashi";

import {
  type CellUpdate,
  contentAt,
  moved,
  ordered,
  styleAt,
} from "./xlsx-cells";

/** The cells last copied out of a workbook, for a paste to write their formulas, which the clipboard's own table has only the results of. */
type CopiedCells = {
  /** Null where a merged cell covers the cell. */
  cells: (CopiedCell | null)[][];
  /** The file they came from; elsewhere their formulas would read other cells. */
  file: string;
  /** Written in the clipboard's table, so a paste knows the clipboard is still this. */
  id: string;
  /** Whether they were then deleted, so a paste moves them: their formulas go on reading the cells they did. */
  isCut: boolean;
  /** The library's own payload, where the block has merged cells, which it pastes merged. */
  merged?: string;
  /** Where in the workbook's edits they were copied. */
  revision: number;
};

type CopiedCell = {
  content: ReturnType<typeof contentAt>;
  from: XlsxCellAddress;
  numberFormat: string;
};

let copied: CopiedCells | null = null;

/** The rows and columns a selection takes in, within the sheet's used cells; null for areas that make no one block. */
export function selectedBlock(controller: XlsxViewerController) {
  const { activeCell, activeSheet: sheet } = controller;
  const areas = (
    controller.selectionRanges.length > 0
      ? controller.selectionRanges
      : activeCell
        ? [{ end: activeCell, start: activeCell }]
        : []
  ).map(ordered);
  if (!sheet || areas.length === 0) {
    return null;
  }
  const along = (axis: "col" | "row", last: number) =>
    [
      ...new Set(
        areas.flatMap(({ end, start }) =>
          start[axis] > last
            ? []
            : list(start[axis], Math.min(end[axis], last)),
        ),
      ),
    ].sort((a, b) => a - b);
  const cols = along("col", sheet.maxUsedCol);
  const rows = along("row", sheet.maxUsedRow);
  const isSelected = (row: number, col: number) =>
    areas.some(
      ({ end, start }) =>
        row >= start.row &&
        row <= end.row &&
        col >= start.col &&
        col <= end.col,
    );
  return cols.length > 0 &&
    rows.length > 0 &&
    (areas.length === 1 ||
      rows.every((row) => cols.every((col) => isSelected(row, col))))
    ? { cols, rows }
    : null;
}

/** Keeps the block's formulas and values for a paste, and answers with the id to write in the clipboard's table. */
export function keepCopiedCells(
  controller: XlsxViewerController,
  { cols, rows }: NonNullable<ReturnType<typeof selectedBlock>>,
  file: string,
) {
  const sheet = controller.getActiveWorksheet();
  if (!sheet) {
    copied = null;
    return undefined;
  }
  const id = crypto.randomUUID();
  const cells = rows.map((row) =>
    cols.map((col) => {
      const from = { col, row };
      return sheet.isMergedSecondary(row, col)
        ? null
        : {
            content: contentAt(sheet, from),
            from,
            numberFormat:
              styleAt(sheet, from)?.numberFormat?.formatString ?? "General",
          };
    }),
  );
  copied = {
    cells,
    file,
    id,
    isCut: false,
    merged: cells.flat().includes(null)
      ? controller.getClipboardData()?.structured
      : undefined,
    revision: controller.revision,
  };
  return id;
}

/** Whether the cells being deleted are the ones just copied, which makes it a cut. */
export function noteDeleted(controller: XlsxViewerController) {
  const block = selectedBlock(controller);
  const first = copied?.cells[0]?.[0]?.from;
  if (
    copied &&
    block &&
    copied.revision === controller.revision &&
    first?.row === block.rows[0] &&
    first?.col === block.cols[0] &&
    copied.cells.length === block.rows.length &&
    copied.cells[0]?.length === block.cols.length
  ) {
    copied.isCut = true;
  }
}

/** Whether the clipboard still has the cells kept here, by the table in its HTML. */
export function areCellsOnClipboard(html: string) {
  return copied !== null && html.includes(`data-copied-cells="${copied.id}"`);
}

/** The clipboard's HTML, for a paste asked for from a menu, which is handed none. */
export const clipboardHtml = () => readClipboard("text/html");

export const clipboardText = () => readClipboard("text/plain");

async function readClipboard(type: string) {
  try {
    for (const item of await navigator.clipboard.read()) {
      if (item.types.includes(type)) {
        return await (await item.getType(type)).text();
      }
    }
  } catch {
    // Not allowed to read it, or it is empty: the library's own paste answers.
  }
  return "";
}

/**
 * Pastes the kept cells with their formulas' references moved along, and
 * again over a selection their block goes into a whole number of times, as
 * Excel does. In another file the formulas' results are pasted.
 */
export function pasteCopiedCells(
  controller: XlsxViewerController,
  file: string,
) {
  const area = controller.selection
    ? ordered(controller.selection)
    : controller.activeCell && {
        end: controller.activeCell,
        start: controller.activeCell,
      };
  const block = copied;
  if (!block || !area || controller.selectionRanges.length > 1) {
    return false;
  }
  if (block.merged !== undefined) {
    return pasteMerged(controller, block, area.start, file);
  }
  const height = block.cells.length;
  const width = max(block.cells.map((row) => row.length)) ?? 0;
  const across = area.end.col - area.start.col + 1;
  const down = area.end.row - area.start.row + 1;
  const fits = down % height === 0 && across % width === 0;
  const isHere = block.file === file;
  const updates = list(0, (fits ? down : height) - 1).flatMap((row) =>
    list(0, (fits ? across : width) - 1).flatMap((col): CellUpdate[] => {
      const from = block.cells[row % height]?.[col % width];
      const cell = { col: area.start.col + col, row: area.start.row + row };
      return from
        ? [
            {
              cell,
              style: { numberFormat: { formatString: from.numberFormat } },
              ...(!isHere
                ? { value: from.content.value }
                : block.isCut
                  ? from.content
                  : moved(from.content, from.from, cell)),
            },
          ]
        : [];
    }),
  );
  const isPasted = controller.setCells(updates, {
    activeCell: area.start,
    selection: {
      end: {
        col: area.start.col + (fits ? across : width) - 1,
        row: area.start.row + (fits ? down : height) - 1,
      },
      start: area.start,
    },
  });
  if (isPasted) {
    block.isCut = false;
  }
  return isPasted;
}

/** Pastes a block with merged cells once, through the library, its formulas moved along. */
function pasteMerged(
  controller: XlsxViewerController,
  { cells, file: from, isCut, merged = "" }: CopiedCells,
  start: XlsxCellAddress,
  file: string,
) {
  // The library's own payload, which it documents no type for.
  const payload = JSON.parse(merged) as {
    cells: { colOffset: number; formula?: null | string; rowOffset: number }[];
  };
  return controller.pasteStructuredClipboardData(
    JSON.stringify({
      ...payload,
      cells: payload.cells.map((cell) => {
        const source = cells[cell.rowOffset]?.[cell.colOffset];
        const to = {
          col: start.col + cell.colOffset,
          row: start.row + cell.rowOffset,
        };
        return from !== file
          ? { ...cell, formula: null }
          : source?.content.formula && !isCut
            ? { ...cell, ...moved(source.content, source.from, to) }
            : cell;
      }),
    }),
  );
}
