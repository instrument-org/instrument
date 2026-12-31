import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

import { getSheetsWasmModule } from "@extend-ai/react-xlsx/internal";
import { setWasmSource } from "@extend-ai/react-xlsx/vanilla";
import { beforeAll, describe, expect, it } from "vitest";

import { editedNumber, type EntryRules, readEntry } from "./xlsx-cell-entry";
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

const read = (entry: string, rules: Partial<EntryRules> = {}) =>
  readEntry(entry, {
    engine,
    format: "General",
    is1904: false,
    isTyped: true,
    locale: "en-US",
    now: new Date(2026, 11, 31),
    ...rules,
  });

describe("numbers", () => {
  it.each([
    ["1,250", 1250, "#,##0"],
    ["-1,250.5", -1250.5, "#,##0.00"],
    ["5%", 0.05, "0%"],
    ["7.25%", 0.0725, "0.00%"],
    ["$40", 40, "$#,##0_);[Red]($#,##0)"],
    ["-$1,040.50", -1040.5, "$#,##0.00_);[Red]($#,##0.00)"],
    ["€40", 40, String.raw`[$€-2]\ #,##0`],
    ["40 €", 40, String.raw`#,##0\ [$€-1]`],
    ["(40)", -40, undefined],
    ["1 1/2", 1.5, "# ?/?"],
    ["1.5e3", 1500, "0.00E+00"],
    ["007", 7, undefined],
  ])("reads %s", (entry, value, format) => {
    expect(read(entry)).toEqual({ value, ...(format && { format }) });
  });

  it.each([
    "1,25",
    "1,2,3",
    "12 High St",
    "$",
    "5%%",
    "4111 1111 1111 1111",
    "41111111111111111",
    "1.2.3",
  ])("leaves %s as text", (entry) => {
    expect(read(entry)).toEqual({ value: entry });
  });

  it("takes a number typed in a percentage's cell as one", () => {
    expect(read("5", { format: "0%" })).toEqual({ value: 0.05 });
    expect(read("0.05", { format: "0%" })).toEqual({ value: 0.05 });
    expect(read("5", { format: "0%", isTyped: false })).toEqual({ value: 5 });
  });

  it("leaves what is typed in a text cell, or after an apostrophe, as it is", () => {
    expect(read("007", { format: "@" })).toEqual({ value: "007" });
    expect(read("=A1", { format: "@" })).toEqual({ value: "=A1" });
    expect(read("'5%")).toEqual({ value: "5%" });
  });
});

describe("dates and times", () => {
  it.each([
    ["12/31/2026", 46_387, "m/d/yyyy"],
    ["12/31/26", 46_387, "m/d/yyyy"],
    ["2026-12-31", 46_387, "m/d/yyyy"],
    ["12/31", 46_387, "d-mmm"],
    ["31-Dec", 46_387, "d-mmm"],
    ["December 31, 2026", 46_387, "d-mmm-yy"],
    ["Dec 2026", 46_357, "mmm-yy"],
    ["1/1/30", 10_959, "m/d/yyyy"],
    ["6:30 PM", 18.5 / 24, "h:mm AM/PM"],
    ["18:30", 18.5 / 24, "h:mm"],
    ["12/31/2026 12:00", 46_387.5, "m/d/yyyy h:mm"],
  ])("reads %s", (entry, value, format) => {
    expect(read(entry)).toEqual({ format, value });
  });

  it("reads the day first where the region writes it first", () => {
    expect(read("3/12/2026", { locale: "en-GB" })).toEqual({
      format: "dd/mm/yyyy",
      value: 46_359,
    });
  });

  it.each(["2/30/2026", "31/12/2026", "25:00", "May be", "3.4.2026"])(
    "leaves %s as text",
    (entry) => {
      expect(read(entry)).toEqual({ value: entry });
    },
  );
});

describe("formulas", () => {
  it.each([
    ["=sum(b2:b5)*2", "=SUM(B2:B5)*2"],
    ["=SUM(B2:B5", "=SUM(B2:B5)"],
    ["-a1*2", "=-A1*2"],
    ["=+A1", "=+A1"],
    ["=xlookup(A1,B:B,C:C)", "=_xlfn.XLOOKUP(A1,B:B,C:C)"],
    ["=Données!A1", "=Données!A1"],
    ["=Total*2", "=Total*2"],
    ["=Table1[@Price]*2", "=Table1[@Price]*2"],
    ["=LET(x,1,x)", "=_xlfn.LET(x,1,x)"],
  ])("reads %s", (entry, formula) => {
    expect(read(entry)).toEqual({ formula });
  });

  it.each(["=B2+", '="abc', "=1,250", "=SUM(B2;B3)", "=5 apples", "=A1)"])(
    "leaves %s as text, and says so",
    (entry) => {
      expect(read(entry)).toEqual({ isBrokenFormula: true, value: entry });
    },
  );

  it.each([
    "+1 555 123 4567",
    "+1 (555) 123-4567",
    "+1-555-123-4567",
    "- call Bob",
    "-foo",
    "--",
  ])("leaves %s as text", (entry) => {
    expect(read(entry)).toEqual({ value: entry });
  });
});

describe("editedNumber", () => {
  const edited = (
    value: number,
    format: string,
    isDate = true,
    locale = "en-US",
  ) => editedNumber(value, { format, is1904: false, isDate, locale });

  it.each([
    [edited(46_387, "d-mmm"), "12/31/2026"],
    [edited(46_387, "d-mmm", true, "en-GB"), "31/12/2026"],
    [edited(46_387.75, "m/d/yyyy h:mm"), "12/31/2026 6:00:00 PM"],
    [edited(0.5, "h:mm"), "12:00:00 PM"],
    [edited(0.0725, "0%", false), "7.25%"],
    [edited(12, "#,##0", false), undefined],
  ])("opens a cell as %s", (text, expected) => {
    expect(text).toBe(expected);
  });

  it("is read back as the same number", () => {
    for (const value of [46_387, 46_387.75, 0.5]) {
      const text = edited(value, "m/d/yyyy h:mm") ?? "";
      expect(read(text).value).toBe(value);
    }
  });
});
