import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

import {
  type XlsxCellRange,
  type XlsxViewerController,
} from "@extend-ai/react-xlsx";
import { getSheetsWasmModule } from "@extend-ai/react-xlsx/internal";
import { setWasmSource } from "@extend-ai/react-xlsx/vanilla";
import { beforeAll, describe, expect, it } from "vitest";

import { cellName } from "./xlsx-formulas";
import { editingController } from "./xlsx-editing";
import { type SheetsEngine } from "./xlsx-save";

let engine: SheetsEngine;
beforeAll(async () => {
  const require = createRequire(import.meta.url);
  setWasmSource(
    new Uint8Array(
      readFileSync(
        require.resolve("@extend-ai/react-xlsx/duke_sheets_wasm_bg.wasm"),
      ),
    ),
  );
  engine = await getSheetsWasmModule();
});

type Content = boolean | null | number | string;

/** A sheet named Sales with these rows, and the controller for editing it with `selection` selected. */
function open(rows: Content[][], selection?: XlsxCellRange) {
  const workbook = new engine.Workbook();
  workbook.addSheet("Rates");
  const sheet = workbook.getSheetByName("Rates");
  const write = (row: number, col: number, content: Content) => {
    if (typeof content === "string" && content.startsWith("=")) {
      sheet.setFormula(cellName(row, col), content);
    } else {
      sheet.setCell(cellName(row, col), content);
    }
  };
  rows.forEach((row, r) => {
    row.forEach((content, c) => {
      write(r, c, content);
    });
  });
  workbook.calculate();
  const width = Math.max(...rows.map((row) => row.length));
  const library: Partial<XlsxViewerController> = {
    activeSheet: {
      maxUsedCol: width - 1,
      maxUsedRow: rows.length - 1,
    } as XlsxViewerController["activeSheet"],
    getActiveWorksheet: () => sheet,
    selection: selection ?? null,
    selectionRanges: selection ? [selection] : [],
    setCells: (updates) => {
      for (const { cell, formula, value } of updates) {
        write(cell.row, cell.col, formula ?? value ?? null);
      }
      workbook.calculate();
      return true;
    },
    tables: [
      {
        columns: [],
        displayName: "Sales",
        end: { col: width - 1, row: rows.length - 1 },
        headerRowCount: 1,
        name: "Sales",
        reference: "",
        start: { col: 0, row: 0 },
        totalsRowCount: 0,
        totalsRowShown: false,
      },
    ],
  };
  const read = () =>
    Array.from({ length: 12 }, (_, r) =>
      Array.from(
        { length: width },
        (__, c) => sheet.getFormulaAt(r, c) ?? sheet.getCellAt(r, c).toString(),
      ),
    ).filter((row) => row.some((each) => each !== ""));
  return {
    // Only what a fill, a sort and a paste use of the library's controller.
    controller: editingController(library as XlsxViewerController, {
      copy: () => Promise.resolve(false),
      engine,
      file: "/shop/sales.xlsx",
      locale: "en-US",
      onBrokenFormula: () => undefined,
      typedText: () => undefined,
    }),
    read,
    valueAt: (row: number, col: number) => sheet.getCellAt(row, col).toString(),
  };
}

describe("sorting a table", () => {
  it("keeps each row's formulas reading their own row", () => {
    const { controller, read, valueAt } = open([
      ["Item", "Price", "Count", "Total"],
      ["Pears", 3, 10, "=B2*C2*$F$1"],
      ["Apples", 5, 1, "=Rates!B3*C3+'Other'!A1"],
      ["Figs", 4, 2, "=SUM(B4:C4)"],
      [null, null, null, null],
    ]);
    controller.sortTable("Sales", 0, "ascending");
    expect(read().slice(1)).toEqual([
      ["Apples", "5", "1", "=Rates!B2*C2+'Other'!A1"],
      ["Figs", "4", "2", "=SUM(B3:C3)"],
      ["Pears", "3", "10", "=B4*C4*$F$1"],
    ]);
    expect(valueAt(2, 3)).toBe("6");
  });

  it("puts numbers before text, or after it when descending, and blanks last", () => {
    const rows = [["Name"], ["b"], [null], [10], ["a"], [9]];
    const sorted = (direction: "ascending" | "descending") => {
      const { controller, read } = open(rows);
      controller.sortTable("Sales", 0, direction);
      return read().slice(1).flat();
    };
    expect(sorted("ascending")).toEqual(["9", "10", "a", "b"]);
    expect(sorted("descending")).toEqual(["b", "a", "10", "9"]);
  });
});

describe("filling", () => {
  const block = (r0: number, c0: number, r1: number, c1: number) => ({
    end: { col: c1, row: r1 },
    start: { col: c0, row: r0 },
  });

  it("moves formulas down and goes on with numbers beside them", () => {
    const { controller, read } = open(
      [
        [1, "=A1*2"],
        [2, "=A2*2"],
      ],
      block(0, 0, 1, 1),
    );
    controller.fillSelection(block(0, 0, 3, 1));
    expect(read()).toEqual([
      ["1", "=A1*2"],
      ["2", "=A2*2"],
      ["3", "=A3*2"],
      ["4", "=A4*2"],
    ]);
  });

  it("moves formulas across and up", () => {
    const across = open([[5, 6, 7], ["=A1+1"]], block(1, 0, 1, 0));
    across.controller.fillSelection(block(1, 0, 1, 2));
    expect(across.read()[1]).toEqual(["=A1+1", "=B1+1", "=C1+1"]);

    const up = open([[1], [2], [3], ["=$A$1+B4"]], block(3, 0, 3, 0));
    up.controller.fillSelection(block(1, 0, 3, 0));
    expect(up.read()).toEqual([
      ["1"],
      ["=$A$1+B2"],
      ["=$A$1+B3"],
      ["=$A$1+B4"],
    ]);
  });
});

describe("pasting text from another app", () => {
  const paste = (text: string) =>
    ({
      getData: (type: string) => (type === "text/plain" ? text : ""),
    }) as DataTransfer;

  it("fills the selected block with a single value", async () => {
    const { controller, read } = open(
      [
        ["a", "b"],
        [1, 2],
        [3, 4],
        [5, 6],
      ],
      { end: { col: 1, row: 2 }, start: { col: 0, row: 1 } },
    );
    await controller.pasteFromClipboard(paste("7\n"));
    expect(read()).toEqual([
      ["a", "b"],
      ["7", "7"],
      ["7", "7"],
      ["5", "6"],
    ]);
  });

  it("stops at the last row in use when a whole column is selected", async () => {
    const { controller, read } = open([["a"], [1], [3]], {
      end: { col: 0, row: 1_048_575 },
      start: { col: 0, row: 0 },
    });
    await controller.pasteFromClipboard(paste("7"));
    expect(read()).toEqual([["7"], ["7"], ["7"]]);
  });
});
