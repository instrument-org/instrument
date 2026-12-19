import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import { getSheetsWasmModule } from "@extend-ai/react-xlsx/internal";
import { setWasmSource } from "@extend-ai/react-xlsx/vanilla";
import { Uint8ArrayReader, Uint8ArrayWriter, ZipReader } from "@zip.js/zip.js";
import { beforeAll, describe, expect, it } from "vitest";

import { withRelativeTargets } from "./xlsx-package";
import { readBaseline, saveWorkbook, type SheetsEngine } from "./xlsx-save";

const fixtures = path.join(import.meta.dirname, "../../../tests/fixtures/xlsx");
const fixture = (name: string) =>
  new Uint8Array(readFileSync(path.join(fixtures, name)));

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

/** The workbook as the viewer hands it over after `edit`: the engine's rebuild. */
async function edited(
  original: Uint8Array,
  edit: (workbook: InstanceType<SheetsEngine["Workbook"]>) => void,
) {
  const workbook = engine.Workbook.fromBytes(
    await withRelativeTargets(original),
  );
  try {
    edit(workbook);
    workbook.calculate();
    return workbook.saveXlsxBytes();
  } finally {
    workbook.free();
  }
}

async function parts(bytes: Uint8Array) {
  const reader = new ZipReader(new Uint8ArrayReader(bytes));
  const found = new Map<string, Uint8Array>();
  for (const entry of await reader.getEntries()) {
    if (!entry.directory) {
      found.set(entry.filename, await entry.getData(new Uint8ArrayWriter()));
    }
  }
  await reader.close();
  return found;
}

/** The parts whose bytes differ between two packages, and those one has that the other doesn't. */
async function changedParts(before: Uint8Array, after: Uint8Array) {
  const [a, b] = await Promise.all([parts(before), parts(after)]);
  const names = new Set([...a.keys(), ...b.keys()]);
  return [...names]
    .filter((name) => {
      const x = a.get(name);
      const y = b.get(name);
      return !x || !y || Buffer.compare(x, y) !== 0;
    })
    .sort();
}

function cellText(bytes: Uint8Array, sheet: number, address: string) {
  const workbook = engine.Workbook.fromBytes(bytes);
  try {
    workbook.calculate();
    const worksheet = workbook.getSheet(sheet);
    const value = worksheet.getCalculatedValue(address);
    return value.toString();
  } finally {
    workbook.free();
  }
}

async function save(original: Uint8Array, bytes: Uint8Array) {
  return saveWorkbook(engine, await readBaseline(engine, original), bytes);
}

describe("saveWorkbook", () => {
  it.each([
    ["ExcelPivotTableSample.xlsx", "xl/worksheets/sheet1.xml"],
    ["SimpleMacro.xlsm", "xl/worksheets/sheet1.xml"],
    ["comments.xlsx", "xl/worksheets/sheet1.xml"],
    ["openpyxl-budget.xlsx", "xl/worksheets/sheet1.xml"],
  ])(
    "rewrites only the edited sheet of %s, keeping every other part",
    async (name, sheetPart) => {
      const original = fixture(name);
      const bytes = await edited(original, (workbook) => {
        workbook.getSheet(0).setCell("H40", "edited");
      });
      const result = await save(original, bytes);
      expect(result.kind).toBe("cells");
      if (result.kind !== "cells") {
        return;
      }
      expect(await changedParts(original, result.bytes)).toEqual([sheetPart]);
      expect(cellText(result.bytes, 0, "H40")).toBe("edited");
    },
  );

  // WithThreeCharts' first sheet: D1:D6 are values, E1:E6 are =D1*D1 written
  // as one shared formula, and the workbook has a calculation chain.
  it("refreshes a formula that reads the edited cell, and has Excel calculate on open", async () => {
    const original = fixture("WithThreeCharts.xlsx");
    const bytes = await edited(original, (workbook) => {
      workbook.getSheet(0).setCell("D2", 21);
    });
    const result = await save(original, bytes);
    expect(result.kind).toBe("cells");
    if (result.kind !== "cells") {
      return;
    }
    const after = await parts(result.bytes);
    expect(await changedParts(original, result.bytes)).toEqual([
      "xl/workbook.xml",
      "xl/worksheets/sheet1.xml",
    ]);
    expect(new TextDecoder().decode(after.get("xl/workbook.xml"))).toContain(
      'fullCalcOnLoad="1"',
    );
    // The cached result, as a program that doesn't calculate reads it.
    expect(
      new TextDecoder().decode(after.get("xl/worksheets/sheet1.xml")),
    ).toMatch(/<c r="E2"><f t="shared" si="0"\/><v>441<\/v><\/c>/);
  });

  it("gives a shared formula's other cells their own once its first cell is edited", async () => {
    const original = fixture("WithThreeCharts.xlsx");
    const bytes = await edited(original, (workbook) => {
      workbook.getSheet(0).setCell("E1", 7);
    });
    const result = await save(original, bytes);
    expect(result.kind).toBe("cells");
    if (result.kind !== "cells") {
      return;
    }
    const sheet = new TextDecoder().decode(
      (await parts(result.bytes)).get("xl/worksheets/sheet1.xml"),
    );
    // The chain named E1 as a formula; it is dropped for Excel to rebuild.
    expect(await changedParts(original, result.bytes)).toEqual([
      "[Content_Types].xml",
      "xl/_rels/workbook.xml.rels",
      "xl/calcChain.xml",
      "xl/workbook.xml",
      "xl/worksheets/sheet1.xml",
    ]);
    expect(sheet).not.toContain('t="shared"');
    expect(sheet).toContain('<c r="E1"><v>7</v></c>');
    expect(sheet).toContain('<c r="E3"><f>D3*D3</f><v>49</v></c>');
  });

  it("writes a fill and a number format as new cell formats", async () => {
    const original = fixture("ExcelPivotTableSample.xlsx");
    const bytes = await edited(original, (workbook) => {
      const sheet = workbook.getSheet(0);
      sheet.setCell("H41", 0.25);
      sheet.setCellStyle("H41", {
        fill: { color: { hex: "FFCC00" }, fillType: "solid" },
        numberFormat: { formatString: "0.0%" },
      });
    });
    const result = await save(original, bytes);
    expect(result.kind).toBe("cells");
    if (result.kind !== "cells") {
      return;
    }
    expect(await changedParts(original, result.bytes)).toEqual([
      "xl/styles.xml",
      "xl/worksheets/sheet1.xml",
    ]);
    const workbook = engine.Workbook.fromBytes(result.bytes);
    try {
      const sheet = workbook.getSheet(0);
      expect(sheet.getFormattedValue("H41")).toBe("25.0%");
      const style = sheet.getCellStyle("H41") as {
        fill: { color: { hex: string } };
      };
      expect(style.fill.color.hex.slice(-6)).toBe("FFCC00");
    } finally {
      workbook.free();
    }
  });

  it("saves the original as it was once every edit is undone", async () => {
    const original = fixture("ExcelPivotTableSample.xlsx");
    const bytes = await edited(original, (workbook) => {
      const sheet = workbook.getSheet(0);
      const was = sheet.getCell("A1").toString();
      sheet.setCell("A1", "changed");
      sheet.setCell("A1", was);
    });
    const result = await save(original, bytes);
    expect(result).toEqual({ bytes: original, kind: "original" });
  });

  it("refuses an edit only the rebuild can save when the rebuild drops the macros", async () => {
    const original = fixture("SimpleMacro.xlsm");
    const bytes = await edited(original, (workbook) => {
      workbook.getSheet(0).mergeCells("H40:I41");
    });
    expect(await save(original, bytes)).toEqual({
      kind: "refused",
      loses: ["macros"],
    });
  });

  it("saves the rebuild for an edit only it can carry when it loses nothing", async () => {
    const original = fixture("openpyxl-budget.xlsx");
    const bytes = await edited(original, (workbook) => {
      workbook.getSheet(0).mergeCells("F20:G21");
    });
    const result = await save(original, bytes);
    expect(result).toEqual({ bytes, kind: "whole" });
  });

  it("sends an edit to a table's header row through the rebuild", async () => {
    // The table's column names live in its own part too, which the cell
    // rewrite would leave naming the old header.
    const original = fixture("openpyxl-budget.xlsx");
    const bytes = await edited(original, (workbook) => {
      workbook.getSheet(0).setCell("B1", "First quarter");
    });
    const result = await save(original, bytes);
    expect(result.kind).toBe("whole");
  });
});
