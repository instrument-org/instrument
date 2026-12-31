/** Reading a workbook's cells, and saying what goes in them, for the edits made here. */
import {
  type XlsxCellAddress,
  type XlsxCellRange,
  type XlsxCellStyleInput,
  type XlsxViewerController,
} from "@extend-ai/react-xlsx";

import { type FillCell } from "./xlsx-fill";
import { shiftFormula } from "./xlsx-formulas";

export type Worksheet = NonNullable<
  ReturnType<XlsxViewerController["getActiveWorksheet"]>
>;
export type CellUpdate = Parameters<
  XlsxViewerController["setCells"]
>[0][number];

/** A cell's formula, or its value where it has none, blank being null. */
export function contentAt(sheet: Worksheet, { col, row }: XlsxCellAddress) {
  const formula = sheet.getFormulaAt(row, col);
  return { ...(formula && { formula }), value: valueAt(sheet, { col, row }) };
}

export function valueAt(
  sheet: Worksheet,
  { col, row }: XlsxCellAddress,
): FillCell["value"] {
  const value = sheet.getCellAt(row, col);
  try {
    return value.is_empty
      ? null
      : value.is_number
        ? (value.asNumber() ?? null)
        : value.is_boolean
          ? (value.asBoolean() ?? null)
          : value.is_error
            ? (value.asError() ?? null)
            : (value.asText() ?? value.toString());
  } finally {
    value.free();
  }
}

export type CellStyle = XlsxCellStyleInput & {
  numberFormat?: { isDateFormat?: boolean };
};

export const styleAt = (sheet: Worksheet, { col, row }: XlsxCellAddress) =>
  // The engine hands a style over untyped, in the shape it takes one in.
  (sheet.getCellStyleAt(row, col) ?? undefined) as CellStyle | undefined;

export function ordered({ end, start }: XlsxCellRange): XlsxCellRange {
  return {
    end: {
      col: Math.max(start.col, end.col),
      row: Math.max(start.row, end.row),
    },
    start: {
      col: Math.min(start.col, end.col),
      row: Math.min(start.row, end.row),
    },
  };
}

/** What a cell says once it is written at `to`, its formula's references moved along. */
export function moved(
  { formula, value }: Pick<FillCell, "formula" | "value">,
  from: XlsxCellAddress,
  to: XlsxCellAddress,
) {
  return formula
    ? {
        formula: shiftFormula(formula, {
          cols: to.col - from.col,
          rows: to.row - from.row,
        }),
      }
    : { value };
}
