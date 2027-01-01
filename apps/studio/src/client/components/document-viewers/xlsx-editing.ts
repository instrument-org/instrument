import {
  type XlsxCellAddress,
  type XlsxCellRange,
  type XlsxCellStyleInput,
  type XlsxTableSortDirection,
  type XlsxViewerController,
} from "@extend-ai/react-xlsx";
import { list, max } from "radashi";

import {
  editedNumber,
  type EntryRules,
  isGeneral,
  readEntry,
} from "./xlsx-cell-entry";
import {
  type CellStyle,
  type CellUpdate,
  contentAt,
  moved,
  ordered,
  styleAt,
  valueAt,
  type Worksheet,
} from "./xlsx-cells";
import {
  areCellsOnClipboard,
  clipboardHtml,
  clipboardText,
  noteDeleted,
  pasteCopiedCells,
} from "./xlsx-clipboard";
import { type FillCell, filledCell } from "./xlsx-fill";
import { shiftFormula, shownFormula } from "./xlsx-formulas";
import { cellsForBlock, pastedCells } from "./table-clipboard";
import { type SheetsEngine } from "./xlsx-save";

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
    engine,
    file,
    locale,
    onBrokenFormula,
    typedText,
  }: {
    /** Puts the selected cells on the clipboard; false when they make no one block. */
    copy: () => Promise<boolean>;
    engine: SheetsEngine;
    file: string;
    /** The locale whose order days and months are read in. */
    locale: string;
    /** An entry meant as a formula was left as text, since it can't be read as one. */
    onBrokenFormula: () => void;
    /** What was typed in the cell being closed. */
    typedText: () => null | string | undefined;
  },
): XlsxViewerController {
  const enter = (rows: string[][], at: XlsxCellAddress, isTyped: boolean) => {
    const updates = readEntries(library, rows, at, { engine, isTyped, locale });
    const isEntered = library.setCells(
      updates.map(({ update }) => update),
      isTyped
        ? undefined
        : {
            activeCell: at,
            selection: {
              end: {
                col: at.col + (max(rows.map((row) => row.length)) ?? 1) - 1,
                row: at.row + rows.length - 1,
              },
              start: at,
            },
          },
    );
    if (isEntered && updates.some(({ isBrokenFormula }) => isBrokenFormula)) {
      onBrokenFormula();
    }
    return isEntered;
  };
  const type = (cell: XlsxCellAddress, entry: string) => {
    if (entry !== openedText(library, cell, locale)) {
      enter([[entry]], cell, true);
    }
  };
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
    getCellFormula: (cell) => shownFormula(library.getCellFormula(cell)),
    pasteFromClipboard: async (transfer) => {
      const html = transfer
        ? transfer.getData("text/html")
        : await clipboardHtml();
      if (areCellsOnClipboard(html)) {
        return pasteCopiedCells(library, file);
      }
      const text = transfer
        ? transfer.getData("text/plain")
        : await clipboardText();
      const area = library.selection
        ? withinUsed(library, ordered(library.selection))
        : library.activeCell && {
            end: library.activeCell,
            start: library.activeCell,
          };
      // A picture or a shape is the library's to paste.
      return text === "" || !area || library.selectionRanges.length > 1
        ? library.pasteFromClipboard(transfer)
        : enter(
            cellsForBlock(pastedCells(text), {
              columns: area.end.col - area.start.col + 1,
              rows: area.end.row - area.start.row + 1,
            }),
            area.start,
            false,
          );
    },
    setCellFormula: (cell, formula) => {
      // The library puts an equals sign before `-A1*2` and `+1 555 123 4567`.
      const typed = typedText();
      type(cell, typed && formula === `=${typed}` ? typed : formula);
    },
    setCellValue: type,
    sortTable: (table, column, direction) => {
      sortTable(library, table, column, direction);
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

/** A sheet's last row and column, which selecting whole columns or rows reaches. */
const LAST = { col: 16_383, row: 1_048_575 };

/** A selection of whole columns or rows cut to the cells in use, and any other as it is. */
function withinUsed(
  { activeSheet: used }: XlsxViewerController,
  { end, start }: XlsxCellRange,
): XlsxCellRange {
  return {
    end: {
      col:
        used && end.col === LAST.col
          ? Math.max(start.col, used.maxUsedCol)
          : end.col,
      row:
        used && end.row === LAST.row
          ? Math.max(start.row, used.maxUsedRow)
          : end.row,
    },
    start,
  };
}

/** What each entry puts in its cell, for a block of them from `at`. */
function readEntries(
  library: XlsxViewerController,
  rows: string[][],
  at: XlsxCellAddress,
  rules: Pick<EntryRules, "engine" | "isTyped" | "locale">,
) {
  const sheet = library.getActiveWorksheet();
  return rows.flatMap((row, r) =>
    row.flatMap((entry, c) => {
      const cell = { col: at.col + c, row: at.row + r };
      if (!sheet || sheet.isMergedSecondary(cell.row, cell.col)) {
        return [];
      }
      const format = formatAt(sheet, cell);
      const {
        format: written,
        isBrokenFormula,
        ...content
      } = readEntry(entry, { ...rules, format, is1904: sheet.date1904 });
      const update: CellUpdate = {
        ...content,
        cell,
        ...(written &&
          isGeneral(format) && {
            style: { numberFormat: { formatString: written } },
          }),
      };
      return [{ isBrokenFormula, update }];
    }),
  );
}

const formatAt = (sheet: Worksheet, cell: XlsxCellAddress) =>
  styleAt(sheet, cell)?.numberFormat?.formatString ?? "General";

/** Whether the cell keeps what is typed in it as text, a formula included. */
export function isTextCell(
  library: XlsxViewerController,
  cell: XlsxCellAddress,
) {
  const sheet = library.getActiveWorksheet();
  return sheet ? formatAt(sheet, cell) === "@" : false;
}

/** What a cell opens for typing with, where that isn't its digits, its text or its formula: a date, a time or a percentage. */
export function openedText(
  library: XlsxViewerController,
  cell: XlsxCellAddress,
  locale: string,
) {
  const sheet = library.getActiveWorksheet();
  if (!sheet || sheet.getFormulaAt(cell.row, cell.col)) {
    return undefined;
  }
  const value = valueAt(sheet, cell);
  return typeof value === "number"
    ? editedNumber(value, {
        format: formatAt(sheet, cell),
        is1904: sheet.date1904,
        isDate: styleAt(sheet, cell)?.numberFormat?.isDateFormat === true,
        locale,
      })
    : undefined;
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

/**
 * Sorts a table's rows by a column. A formula's references move with its row
 * as Excel moves them, those to another sheet staying put, except that one
 * naming the formula's own sheet moves too: Excel leaves it on the row it was
 * on, which gives each row another row's result.
 */
function sortTable(
  library: XlsxViewerController,
  name: string,
  column: number,
  direction: XlsxTableSortDirection,
) {
  const sheet = library.getActiveWorksheet();
  const table = library.tables.find(
    (each) => each.name === name || each.displayName === name,
  );
  if (!sheet || !table) {
    return;
  }
  const start = {
    col: table.start.col,
    row: table.start.row + Math.max(table.headerRowCount, 1),
  };
  const end = { col: table.end.col, row: table.end.row - table.totalsRowCount };
  if (column < 0 || start.col + column > end.col || start.row > end.row) {
    return;
  }
  const columns = list(start.col, end.col);
  const rows = list(start.row, end.row).map((row) => ({
    cells: columns.map((col) => ({
      ...contentAt(sheet, { col, row }),
      style: styleAt(sheet, { col, row }),
    })),
    key: valueAt(sheet, { col: start.col + column, row }),
    row,
  }));
  const sorted = [...rows].sort((a, b) => compareKeys(a.key, b.key, direction));
  const ownSheet = [sheet.name, `'${sheet.name.replaceAll("'", "''")}'`].map(
    (each) => `${each}!`.toLowerCase(),
  );
  const updates = sorted.flatMap((from, index): CellUpdate[] => {
    const to = rows[index];
    return !to || to.row === from.row
      ? []
      : columns.map((col, at) => {
          const { formula, style, value } = from.cells[at] ?? { value: null };
          return {
            cell: { col, row: to.row },
            style: styleInPlace(style, to.cells[at]?.style),
            ...(formula
              ? {
                  formula: shiftFormula(
                    formula,
                    { cols: 0, rows: to.row - from.row },
                    (named) =>
                      named === "" || ownSheet.includes(named.toLowerCase()),
                  ),
                }
              : { value }),
          };
        });
  });
  library.setCells(updates, {
    sortState: { columnIndex: column, direction, tableName: table.name },
  });
}

const TEXT_ORDER = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

/** Excel's order: numbers, then text, then FALSE and TRUE, the other way around when descending; blanks are always last. */
function compareKeys(
  a: FillCell["value"],
  b: FillCell["value"],
  direction: XlsxTableSortDirection,
) {
  const rank = (key: FillCell["value"]) =>
    typeof key === "number" ? 0 : typeof key === "string" ? 1 : 2;
  if (a === null || b === null || a === "" || b === "") {
    return Number(a === null || a === "") - Number(b === null || b === "");
  }
  const order =
    rank(a) - rank(b) ||
    (typeof a === "string" && typeof b === "string"
      ? TEXT_ORDER.compare(a, b)
      : Number(a) - Number(b));
  return direction === "ascending" ? order : -order;
}
