import {
  type XlsxCellAddress,
  type XlsxCellRange,
  type XlsxCellStyleInput,
  type XlsxViewerController,
} from "@extend-ai/react-xlsx";
import { list } from "radashi";

import {
  type CellStyle,
  type CellUpdate,
  contentAt,
  moved,
  ordered,
  styleAt,
  type Worksheet,
} from "./xlsx-cells";
import {
  areCellsOnClipboard,
  clipboardHtml,
  noteDeleted,
  pasteCopiedCells,
} from "./xlsx-clipboard";
import { filledCell } from "./xlsx-fill";
import { withWholeReferences } from "./xlsx-formulas";

/** The format of a cell that has none, for one that takes the place of a cell that does. */
const NO_FORMAT = {
  fill: { fillType: "none" },
  numberFormat: { formatString: "General" },
} satisfies XlsxCellStyleInput;

/** The library's controller for a workbook open to edit, with the edits it doesn't make as Excel does made here. */
export function editingController(
  library: XlsxViewerController,
  {
    copy,
    file,
  }: {
    /** Puts the selected cells on the clipboard; false when they make no one block. */
    copy: () => Promise<boolean>;
    file: string;
  },
): XlsxViewerController {
  return {
    ...library,
    clearSelectedCells: () => {
      noteDeleted(library);
      clearSelectedCells(library);
    },
    copySelectionToClipboard: copy,
    fillSelection: (range) => {
      fillSelection(library, range);
    },
    getCellFormula: (cell) => withWholeReferences(library.getCellFormula(cell)),
    pasteFromClipboard: async (transfer) => {
      const html = transfer
        ? transfer.getData("text/html")
        : await clipboardHtml();
      return areCellsOnClipboard(html)
        ? pasteCopiedCells(library, file)
        : library.pasteFromClipboard(transfer);
    },
  };
}

/** The style to give a cell so it looks like one with `from`, over the one it has. */
const styleInPlace = (from: CellStyle | undefined, to: CellStyle | undefined) =>
  from ?? (to && NO_FORMAT);

/** The cells of a range in reading order, but those a merged cell covers. */
function cellsOf(sheet: Worksheet, { end, start }: XlsxCellRange) {
  return list(start.row, end.row)
    .flatMap((row) => list(start.col, end.col).map((col) => ({ col, row })))
    .filter(({ col, row }) => !sheet.isMergedSecondary(row, col));
}

/**
 * Leaves the selected cells blank. The library writes empty text in them,
 * which a formula that adds one up takes for an error.
 */
function clearSelectedCells(library: XlsxViewerController) {
  const sheet = library.getActiveWorksheet();
  const used = library.activeSheet;
  if (!sheet || !used) {
    return;
  }
  const updates = library.selectionRanges.flatMap((area) => {
    const { end, start } = ordered(area);
    // Whole columns are selected to the sheet's end, and are blank past here.
    const last = {
      col: Math.min(end.col, used.maxUsedCol),
      row: Math.min(end.row, used.maxUsedRow),
    };
    return last.row < start.row || last.col < start.col
      ? []
      : cellsOf(sheet, { end: last, start }).map((cell) => ({
          cell,
          value: null,
        }));
  });
  if (updates.length > 0) {
    library.setCells(updates);
  }
}

/** Fills `range` from the selected cells in it, down, up or across. */
function fillSelection(library: XlsxViewerController, range: XlsxCellRange) {
  const sheet = library.getActiveWorksheet();
  if (!sheet || !library.selection || library.selectionRanges.length > 1) {
    return;
  }
  const { end, start } = ordered(library.selection);
  const target = ordered(range);
  const is1904 = sheet.date1904;
  const isDown = target.start.row < start.row || target.end.row > end.row;
  const read = (cell: XlsxCellAddress) => ({
    ...contentAt(sheet, cell),
    isDate: styleAt(sheet, cell)?.numberFormat?.isDateFormat,
  });
  const lines = new Map(
    (isDown ? list(start.col, end.col) : list(start.row, end.row)).map(
      (line) => [
        line,
        isDown
          ? list(start.row, end.row).map((row) => read({ col: line, row }))
          : list(start.col, end.col).map((col) => read({ col, row: line })),
      ],
    ),
  );
  const updates = cellsOf(sheet, target).flatMap((cell): CellUpdate[] => {
    const at = isDown ? cell.row - start.row : cell.col - start.col;
    const source = lines.get(isDown ? cell.col : cell.row);
    if (!source || (at >= 0 && at < source.length)) {
      return [];
    }
    const filled = filledCell(source, at, { is1904 });
    const from = isDown
      ? { col: cell.col, row: start.row + filled.from }
      : { col: start.col + filled.from, row: cell.row };
    return [
      {
        ...moved(filled.cell, from, cell),
        cell,
        style: styleInPlace(styleAt(sheet, from), styleAt(sheet, cell)),
      },
    ];
  });
  if (updates.length > 0) {
    library.setCells(updates, { activeCell: start, selection: target });
  }
}
