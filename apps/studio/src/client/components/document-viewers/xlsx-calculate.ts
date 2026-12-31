import { cellName, withBoundedReferences } from "./xlsx-formulas";
import { type SheetsEngine } from "./xlsx-save";

/**
 * Calculates every formula of a workbook, whole columns and rows included:
 * a formula that refers to one is first given an end past the rows in use
 * (`withBoundedReferences`), which rows added since may have reached.
 */
export function calculateWorkbook(
  workbook: InstanceType<SheetsEngine["Workbook"]>,
) {
  const sheets = Array.from({ length: workbook.sheetCount }, (_, index) =>
    workbook.getSheet(index),
  );
  try {
    const lastRow = Math.max(
      0,
      ...sheets.map((sheet) => {
        const used = sheet.usedRange() as null | number[] | undefined;
        return (used?.[2] ?? -1) + 1;
      }),
    );
    for (const sheet of sheets) {
      const cells = sheet.formulaCells as {
        col: number;
        formula: string;
        row: number;
      }[];
      for (const { col, formula, row } of cells) {
        const bounded = withBoundedReferences(formula, lastRow);
        if (bounded !== formula && !sheet.isSpillSource(row, col)) {
          sheet.setFormula(cellName(row, col), bounded);
        }
      }
    }
  } finally {
    for (const sheet of sheets) {
      sheet.free();
    }
  }
  workbook.calculate();
}
