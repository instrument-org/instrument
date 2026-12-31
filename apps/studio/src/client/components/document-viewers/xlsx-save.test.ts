import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import { getSheetsWasmModule } from "@extend-ai/react-xlsx/internal";
import { setWasmSource } from "@extend-ai/react-xlsx/vanilla";
import {
  TextReader,
  Uint8ArrayReader,
  Uint8ArrayWriter,
  ZipReader,
  ZipWriter,
} from "@zip.js/zip.js";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { calculateWorkbook } from "./xlsx-calculate";
import { forEngine } from "./xlsx-package";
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
  const workbook = engine.Workbook.fromBytes(await forEngine(original));
  try {
    edit(workbook);
    calculateWorkbook(workbook);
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

/** A package with one part's XML rewritten, for a case no fixture has. */
async function withPart(
  bytes: Uint8Array,
  part: string,
  rewrite: (xml: string) => string,
) {
  const reader = new ZipReader(new Uint8ArrayReader(bytes));
  const writer = new ZipWriter(new Uint8ArrayWriter());
  for (const entry of await reader.getEntries()) {
    if (entry.directory) {
      continue;
    }
    const data = await entry.getData(new Uint8ArrayWriter());
    await writer.add(
      entry.filename,
      entry.filename === part
        ? new TextReader(rewrite(new TextDecoder().decode(data)))
        : new Uint8ArrayReader(data),
    );
  }
  await reader.close();
  return writer.close();
}

/** A package with one more part, written as the rebuild would write it. */
async function withAddedPart(bytes: Uint8Array, part: string, xml: string) {
  const reader = new ZipReader(new Uint8ArrayReader(bytes));
  const writer = new ZipWriter(new Uint8ArrayWriter());
  for (const entry of await reader.getEntries()) {
    if (!entry.directory) {
      await writer.add(
        entry.filename,
        new Uint8ArrayReader(await entry.getData(new Uint8ArrayWriter())),
      );
    }
  }
  await reader.close();
  await writer.add(part, new TextReader(xml));
  return writer.close();
}

async function partText(bytes: Uint8Array, part: string) {
  return new TextDecoder().decode((await parts(bytes)).get(part));
}

async function save(original: Uint8Array, bytes: Uint8Array) {
  return saveWorkbook(engine, await readBaseline(engine, original), bytes);
}

/** A worksheet's XML with one cell's element taken out. */
function withoutCell(xml: string, address: string) {
  return xml.replace(
    new RegExp(`<c r="${address}"(?:[^>]*/>|[^>]*>.*?</c>)`, "s"),
    "",
  );
}

function styleIndex(xml: string, address: string) {
  return /\ss="(\d+)"/.exec(
    new RegExp(`<c r="${address}"[^>]*>`).exec(xml)?.[0] ?? "",
  )?.[1];
}

const sheet1 = "xl/worksheets/sheet1.xml";

describe("saveWorkbook over workbooks Excel saved", () => {
  // One existing cell holding a value on each workbook, which has what makes
  // a workbook hard to save: pivot caches, a macro project, external links
  // and customXml, threaded comments, x14 sparklines, a calculation chain.
  // `results` are the other parts with formulas that read the cell, whose
  // cached results are refreshed, with the workbook told to calculate on open.
  it.each([
    ["ExcelPivotTableSample.xlsx", "Tabelle1", "B2", sheet1, []],
    [
      "DataTableCities.xlsx",
      "Table",
      "D3",
      "xl/worksheets/sheet2.xml",
      ["xl/workbook.xml", sheet1],
    ],
    ["SimpleMacro.xlsm", "Sheet1", "A1", sheet1, []],
    ["54399.xlsx", "Sheet3", "B6", sheet1, []],
    ["57523.xlsx", "Node Master", "A2", sheet1, []],
    ["64759.xlsx", "File", "A1", sheet1, []],
    ["right-to-left.xlsx", "English", "A2", sheet1, []],
    ["SparklineThemes.xlsx", "Accent", "C1", sheet1, []],
  ])(
    "changes nothing in %s but the edited cell and the results that read it",
    async (name, sheetName, address, sheetPart, results) => {
      const original = fixture(name);
      const bytes = await edited(original, (workbook) => {
        workbook
          .getSheet(workbook.sheetNames.indexOf(sheetName))
          .setCell(address, 819_237);
      });
      const result = await save(original, bytes);
      expect(result.kind).toBe("cells");
      if (result.kind !== "cells") {
        return;
      }
      expect(await changedParts(original, result.bytes)).toEqual(
        [sheetPart, ...results].sort(),
      );
      const [before, after] = await Promise.all([
        parts(original),
        parts(result.bytes),
      ]);
      const read = (from: Map<string, Uint8Array>, part: string) =>
        new TextDecoder().decode(from.get(part));
      const was = read(before, sheetPart);
      const now = read(after, sheetPart);
      // Formulas that read the cell, on its own sheet as on others, change
      // only in their cached results.
      const cachedResults = /<v>[^<]*<\/v>/g;
      const outside = (xml: string) =>
        results.length > 0
          ? withoutCell(xml, address).replaceAll(cachedResults, "")
          : withoutCell(xml, address);
      expect(outside(now)).toBe(outside(was));
      expect(styleIndex(now, address)).toBe(styleIndex(was, address));
      expect(now).toMatch(
        new RegExp(`<c r="${address}"[^>]*><v>819237</v></c>`),
      );
      for (const part of results.filter((item) => item !== "xl/workbook.xml")) {
        expect(read(after, part)).not.toBe(read(before, part));
        expect(read(after, part).replaceAll(cachedResults, "")).toBe(
          read(before, part).replaceAll(cachedResults, ""),
        );
      }
    },
  );
});

describe("saveWorkbook cell by cell", () => {
  it("writes a second save as the first with only the newly edited cell added", async () => {
    const original = fixture("ExcelPivotTableSample.xlsx");
    const baseline = await readBaseline(engine, original);
    const first = await saveWorkbook(
      engine,
      baseline,
      await edited(original, (workbook) => {
        workbook.getSheet(0).setCell("B2", 5);
      }),
    );
    const second = await saveWorkbook(
      engine,
      baseline,
      await edited(original, (workbook) => {
        workbook.getSheet(0).setCell("B2", 5);
        workbook.getSheet(0).setCell("B3", 6);
      }),
    );
    if (first.kind !== "cells" || second.kind !== "cells") {
      throw new Error(`saved as ${first.kind}, then ${second.kind}`);
    }
    expect(await changedParts(first.bytes, second.bytes)).toEqual([sheet1]);
    const was = await partText(first.bytes, sheet1);
    const now = await partText(second.bytes, sheet1);
    expect(withoutCell(now, "B3")).toBe(withoutCell(was, "B3"));
    expect(now).toContain('<c r="B2"><v>5</v></c><c r="C2" s="1">');
    expect(now).toContain('<c r="B3"><v>6</v></c>');
  });

  it("writes cells that were blank in their place among the row's cells and the sheet's rows", async () => {
    // Row 1 has only B1, row 2 is not there, row 3 has A3 and B3; every
    // row spans columns A and B.
    const original = fixture("comments.xlsx");
    const bytes = await edited(original, (workbook) => {
      workbook.getSheet(0).setCell("A1", 5);
      workbook.getSheet(0).setCell("A2", 6);
      workbook.getSheet(0).setCell("C3", 7);
      workbook.getSheet(0).setCell("D3", 8);
    });
    const result = await save(original, bytes);
    if (result.kind !== "cells") {
      throw new Error(`saved as ${result.kind}`);
    }
    expect(await partText(result.bytes, sheet1)).toContain(
      '<sheetData><row r="1" spans="1:2"><c r="A1"><v>5</v></c><c r="B1" t="s"><v>0</v></c></row><row r="2"><c r="A2"><v>6</v></c></row><row r="3"><c r="A3" t="s"><v>1</v></c><c r="B3" t="s"><v>1</v></c><c r="C3"><v>7</v></c><c r="D3"><v>8</v></c></row>',
    );
  });

  it("compares only the cells there are when one sits far from the rest", async () => {
    // A used range of 10,000 rows by 16,384 columns, nearly all of it empty.
    const original = fixture("comments.xlsx");
    const bytes = await edited(original, (workbook) => {
      workbook.getSheet(0).setCell("XFD10000", 1);
    });
    const result = await save(original, bytes);
    if (result.kind !== "cells") {
      throw new Error(`saved as ${result.kind}`);
    }
    expect(await partText(result.bytes, sheet1)).toContain(
      '<row r="10000"><c r="XFD10000"><v>1</v></c></row>',
    );
  }, 5000);

  it("writes a new last cell of a row before the row's own extension list", async () => {
    const original = await withPart(fixture("comments.xlsx"), sheet1, (xml) =>
      xml.replace(
        '<c r="B4" t="s"><v>2</v></c></row>',
        '<c r="B4" t="s"><v>2</v></c><extLst><ext uri="{00000000-0000-0000-0000-000000000000}"/></extLst></row>',
      ),
    );
    const bytes = await edited(original, (workbook) => {
      workbook.getSheet(0).setCell("C4", 9);
    });
    const result = await save(original, bytes);
    if (result.kind !== "cells") {
      throw new Error(`saved as ${result.kind}`);
    }
    expect(await partText(result.bytes, sheet1)).toContain(
      '<c r="B4" t="s"><v>2</v></c><c r="C4"><v>9</v></c><extLst>',
    );
  });

  it("looks for a row's extension list in that row alone", async () => {
    const original = await withPart(fixture("comments.xlsx"), sheet1, (xml) =>
      xml.replace(
        "</sheetData>",
        `${Array.from({ length: 500 }, (_, i) => `<row r="${i + 10}"><c r="A${i + 10}"><v>1</v></c></row>`).join("")}</sheetData>`,
      ),
    );
    const bytes = await edited(original, (workbook) => {
      workbook.getSheet(0).setCell("A20", 7);
    });
    // Counted in characters, since the time a search takes varies.
    const { indexOf } = String.prototype;
    let searched = 0;
    const spy = vi
      .spyOn(String.prototype, "indexOf")
      .mockImplementation(function (this: string, term, from = 0) {
        if (term === "<extLst") {
          searched += this.length - from;
        }
        return indexOf.call(this, term, from);
      });
    const result = await save(original, bytes).finally(() => {
      spy.mockRestore();
    });
    if (result.kind !== "cells") {
      throw new Error(`saved as ${result.kind}`);
    }
    const xml = await partText(result.bytes, sheet1);
    expect(xml).toContain('<c r="A20"><v>7</v></c>');
    expect(searched).toBeLessThan(xml.length);
  });

  it("sets calculation on open over a setting written in single quotes", async () => {
    const original = await withPart(
      fixture("WithThreeCharts.xlsx"),
      "xl/workbook.xml",
      (xml) =>
        xml.replace(
          /<calcPr\b[^>]*\/>/,
          "<calcPr calcId='145621' fullCalcOnLoad='0'/>",
        ),
    );
    const bytes = await edited(original, (workbook) => {
      workbook.getSheet(0).setCell("D2", 21);
    });
    const result = await save(original, bytes);
    if (result.kind !== "cells") {
      throw new Error(`saved as ${result.kind}`);
    }
    expect(await partText(result.bytes, "xl/workbook.xml")).toContain(
      "<calcPr calcId='145621' fullCalcOnLoad=\"1\"/>",
    );
  });

  it("writes plain text over a cell with formatted runs of text", async () => {
    const original = await withPart(fixture("comments.xlsx"), sheet1, (xml) =>
      xml.replace(
        '<c r="B1" t="s"><v>0</v></c>',
        '<c r="B1" t="inlineStr"><is><r><rPr><b/></rPr><t>bold</t></r><r><t xml:space="preserve"> plain</t></r></is></c>',
      ),
    );
    const bytes = await edited(original, (workbook) => {
      workbook.getSheet(0).setCell("B1", "all plain");
    });
    const result = await save(original, bytes);
    if (result.kind !== "cells") {
      throw new Error(`saved as ${result.kind}`);
    }
    expect(await partText(result.bytes, sheet1)).toContain(
      '<c r="B1" t="inlineStr"><is><t xml:space="preserve">all plain</t></is></c></row>',
    );
  });

  it("gives a shared formula's other cells their own once one after its first is edited", async () => {
    const original = fixture("WithThreeCharts.xlsx");
    const bytes = await edited(original, (workbook) => {
      workbook.getSheet(0).setCell("E3", 7);
    });
    const result = await save(original, bytes);
    if (result.kind !== "cells") {
      throw new Error(`saved as ${result.kind}`);
    }
    const sheet = await partText(result.bytes, sheet1);
    expect(sheet).not.toContain('t="shared"');
    expect(sheet).toContain('<c r="E1"><f>D1*D1</f><v>25</v></c>');
    expect(sheet).toContain('<c r="E3"><v>7</v></c>');
    expect(sheet).toContain('<c r="E4"><f>D4*D4</f><v>64</v></c>');
  });

  it("writes a date's result in the workbook's own date system", async () => {
    const original = await withPart(
      fixture("openpyxl-budget.xlsx"),
      "xl/workbook.xml",
      (xml) =>
        xml.replace(/<workbookPr\b[^>]*\/>/, '<workbookPr date1904="1"/>'),
    );
    const bytes = await edited(original, (workbook) => {
      workbook.getSheet(0).setFormula("H1", "=DATE(2024,1,15)");
    });
    const result = await save(original, bytes);
    if (result.kind !== "cells") {
      throw new Error(`saved as ${result.kind}`);
    }
    // 45306 counting from 1900.
    expect(await partText(result.bytes, sheet1)).toContain(
      "<f>DATE(2024,1,15)</f><v>43844</v>",
    );
  });

  it("writes the first cell of merged cells", async () => {
    const original = await withPart(
      fixture("ExcelPivotTableSample.xlsx"),
      sheet1,
      (xml) =>
        xml.replace(
          "</sheetData>",
          '</sheetData><mergeCells count="1"><mergeCell ref="H40:I41"/></mergeCells>',
        ),
    );
    const bytes = await edited(original, (workbook) => {
      workbook.getSheet(0).setCell("H40", "merged");
    });
    const result = await save(original, bytes);
    if (result.kind !== "cells") {
      throw new Error(`saved as ${result.kind}`);
    }
    expect(await partText(result.bytes, sheet1)).toContain(
      '<row r="40"><c r="H40" t="inlineStr"><is><t xml:space="preserve">merged</t></is></c></row></sheetData><mergeCells count="1">',
    );
  });

  it("refuses an edit to a formula covering several cells, which only the rebuild writes", async () => {
    const original = await withPart(
      fixture("WithThreeCharts.xlsx"),
      sheet1,
      (xml) =>
        xml.replace(
          '<c r="B1"><v>10</v></c>',
          '<c r="B1"><f t="array" ref="B1">A1*10</f><v>10</v></c>',
        ),
    );
    const bytes = await edited(original, (workbook) => {
      workbook.getSheet(0).setCell("B1", 3);
    });
    expect((await save(original, bytes)).kind).not.toBe("cells");
  });

  describe("on a protected sheet", () => {
    // B4 gets a format with locking off; every other cell is locked.
    const protectedComments = async () =>
      withPart(
        await withPart(fixture("comments.xlsx"), sheet1, (xml) =>
          xml
            .replace('<c r="B4" t="s">', '<c r="B4" s="1" t="s">')
            .replace(
              "</sheetData>",
              '</sheetData><sheetProtection sheet="1" objects="1" scenarios="1"/>',
            ),
        ),
        "xl/styles.xml",
        (xml) =>
          xml.replace(
            /<cellXfs count="1">([\s\S]*?)<\/cellXfs>/,
            '<cellXfs count="2">$1<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyProtection="1"><protection locked="0"/></xf></cellXfs>',
          ),
      );

    it("refuses an edit to a locked cell", async () => {
      const original = await protectedComments();
      const bytes = await edited(original, (workbook) => {
        workbook.getSheet(0).setCell("B3", "changed");
      });
      expect(await save(original, bytes)).toEqual({
        kind: "protected",
        sheet: "Sheet1",
      });
    });

    it("lets a rebuild through when a protected sheet only recalculates", async () => {
      // DataTableCities' first sheet reads the Table sheet's cities.
      const original = await withPart(
        fixture("DataTableCities.xlsx"),
        sheet1,
        (xml) =>
          xml.replace(
            "</sheetData>",
            '</sheetData><sheetProtection sheet="1" objects="1" scenarios="1"/>',
          ),
      );
      const bytes = await edited(original, (workbook) => {
        const table = workbook.getSheet(workbook.sheetNames.indexOf("Table"));
        table.setCell("D3", 819_237);
        table.mergeCells("K1:L2");
      });
      expect((await save(original, bytes)).kind).not.toBe("protected");
    });

    it("writes an edit to a cell left unlocked", async () => {
      const original = await protectedComments();
      const bytes = await edited(original, (workbook) => {
        workbook.getSheet(0).setCell("B4", "changed");
      });
      const result = await save(original, bytes);
      expect(result.kind).toBe("cells");
    });
  });
});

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
      loses: expect.arrayContaining(["macros"]),
    });
  });

  it.each([
    ["comments.xlsx", ["headers and footers", "sheet views"]],
    ["WithThreeCharts.xlsx", ["page margins"]],
    ["ExcelPivotTableSample.xlsx", ["page margins"]],
  ])(
    "refuses a rebuild of %s that drops settings inside the parts it keeps",
    async (name, dropped) => {
      const original = fixture(name);
      const bytes = await edited(original, (workbook) => {
        workbook.getSheet(0).mergeCells("K1:L2");
      });
      const result = await save(original, bytes);
      expect(result.kind).toBe("refused");
      expect(result.kind === "refused" && result.loses).toEqual(
        expect.arrayContaining(dropped),
      );
    },
  );

  it("saves the rebuild for an edit only it can carry when it loses nothing", async () => {
    const original = fixture("openpyxl-budget.xlsx");
    const bytes = await edited(original, (workbook) => {
      workbook.getSheet(0).mergeCells("F20:G21");
    });
    const result = await save(original, bytes);
    if (result.kind !== "whole") {
      throw new Error(`saved as ${result.kind}`);
    }
    // The rebuild leaves the document's properties out; they are put back.
    expect(await partText(result.bytes, "docProps/core.xml")).toContain(
      "<dc:creator>openpyxl</dc:creator>",
    );
    expect(await partText(result.bytes, "_rels/.rels")).toContain(
      'Target="docProps/core.xml"',
    );
    expect(await partText(result.bytes, "[Content_Types].xml")).toContain(
      'PartName="/docProps/core.xml"',
    );
  });

  it("refuses a rebuild whose own document properties leave out the author", async () => {
    const original = fixture("openpyxl-budget.xlsx");
    const bytes = await withAddedPart(
      await edited(original, (workbook) => {
        workbook.getSheet(0).mergeCells("F20:G21");
      }),
      "docProps/core.xml",
      '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"/>',
    );
    expect(await save(original, bytes)).toEqual({
      kind: "refused",
      loses: ["title and author"],
    });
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

describe("formulas over whole columns", () => {
  /** The budget with a total of a whole column, and a formula the engine can't calculate. */
  const withWholeColumns = async () =>
    withPart(
      fixture("openpyxl-budget.xlsx"),
      "xl/worksheets/sheet1.xml",
      (xml) =>
        xml.replace(
          "</sheetData>",
          '<row r="40"><c r="H40"><v>5</v></c><c r="I40"><f>SUM(H:H)</f><v>5</v></c><c r="J40"><f>I40*2</f><v>10</v></c><c r="K40"><f>LET(x,H40,x)</f><v>5</v></c></row></sheetData>',
        ),
    );
  const sheetXml = async (bytes: Uint8Array) =>
    new TextDecoder().decode(
      (await parts(bytes)).get("xl/worksheets/sheet1.xml"),
    );

  it("saves the new total and leaves the formula as it was written", async () => {
    const original = await withWholeColumns();
    const baseline = await readBaseline(engine, original);
    const saved = await saveWorkbook(
      engine,
      baseline,
      await edited(original, (workbook) => {
        workbook.getSheet(0).setCell("H41", 7);
        workbook.getSheet(0).setFormula("L1", "=COUNT(H:H)");
      }),
    );
    if (saved.kind !== "cells") {
      throw new Error(`saved as ${saved.kind}`);
    }
    const xml = await sheetXml(saved.bytes);
    expect(xml).toContain('<c r="I40"><f>SUM(H:H)</f><v>12</v></c>');
    expect(xml).toContain('<c r="J40"><f>I40*2</f><v>24</v></c>');
    expect(xml).toContain('<c r="L1"><f>COUNT(H:H)</f><v>2</v></c>');
    // A result the engine has no function for stays Excel's.
    expect(xml).toContain('<c r="K40"><f>LET(x,H40,x)</f><v>5</v></c>');
  });

  it("has Excel calculate a file with a formula the engine can't, whatever was edited", async () => {
    const original = await withPart(
      await withPart(
        fixture("openpyxl-budget.xlsx"),
        "xl/workbook.xml",
        (xml) => xml.replace(' fullCalcOnLoad="1"', ""),
      ),
      "xl/worksheets/sheet1.xml",
      (xml) =>
        xml
          .replaceAll(/<f>[^<]*<\/f><v \/>/g, "<v>1</v>")
          .replace(
            "</sheetData>",
            '<row r="40"><c r="H40"><v>5</v></c><c r="K40"><f>LET(x,H40,x)</f><v>5</v></c></row></sheetData>',
          ),
    );
    const saved = await saveWorkbook(
      engine,
      await readBaseline(engine, original),
      await edited(original, (workbook) => {
        workbook.getSheet(0).setCell("H40", 7);
      }),
    );
    if (saved.kind !== "cells") {
      throw new Error(`saved as ${saved.kind}`);
    }
    expect(
      new TextDecoder().decode(
        (await parts(saved.bytes)).get("xl/workbook.xml"),
      ),
    ).toContain('fullCalcOnLoad="1"');
  });

  it("writes them as they were in a rebuild, a name for one included", async () => {
    const original = await withPart(
      await withWholeColumns(),
      "xl/workbook.xml",
      (xml) =>
        xml.replace(
          "</definedNames>",
          () =>
            '<definedName name="Sold">Budget!$H:$H</definedName></definedNames>',
        ),
    );
    const saved = await saveWorkbook(
      engine,
      await readBaseline(engine, original),
      await edited(original, (workbook) => {
        const sheet = workbook.getSheet(0);
        sheet.setFormula("L1", "=SUM(Sold)");
        sheet.setCellStyleAt(0, 11, { font: { bold: true } });
      }),
    );
    if (saved.kind !== "whole") {
      throw new Error(`saved as ${JSON.stringify(saved).slice(0, 200)}`);
    }
    expect(cellText(await forEngine(saved.bytes), 0, "L1")).toBe("5");
    const found = await parts(saved.bytes);
    const workbook = new TextDecoder().decode(found.get("xl/workbook.xml"));
    expect(workbook).toMatch(/!\$H:\$H<\/definedName>/);
    expect(await sheetXml(saved.bytes)).toContain("SUM(H:H)</f>");
  });

  it("reaches rows added past the end a column was given", async () => {
    const workbook = engine.Workbook.fromBytes(
      await forEngine(await withWholeColumns()),
    );
    try {
      const sheet = workbook.getSheet(0);
      sheet.setCell("H20000", 100);
      calculateWorkbook(workbook);
      expect(sheet.getCalculatedValue("I40").toString()).toBe("105");
    } finally {
      workbook.free();
    }
  });
});
