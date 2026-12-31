import { describe, expect, it } from "vitest";

import {
  shiftFormula,
  takesReferenceAt,
  withBoundedReferences,
  withWholeReferences,
} from "./xlsx-formulas";

describe("shiftFormula", () => {
  it.each([
    ["=B2*C2", "=B3*C3"],
    ["=$B$2*C$1+$D2", "=$B$2*C$1+$D3"],
    ["=SUM(B$2:B2)", "=SUM(B$2:B3)"],
    ["=Rates!B2*'Q1 A1'!C2", "=Rates!B3*'Q1 A1'!C3"],
    ['=IF(A2="A2","B2",LOG10(A2))', '=IF(A3="A2","B2",LOG10(A3))'],
    ["=Table1[[#This Row],[A1]]*A1", "=Table1[[#This Row],[A1]]*A2"],
    ["=[1]Rates!A1+TaxRate2024+Q1_A1", "=[1]Rates!A2+TaxRate2024+Q1_A1"],
    ["=SUM(A:A)+SUM(1:1)+SUM($2:$2)", "=SUM(A:A)+SUM(2:2)+SUM($2:$2)"],
    ["=1E5+A1", "=1E5+A2"],
    ["='A1 data'!Total+#REF!", "='A1 data'!Total+#REF!"],
    ["=SUM(B$2:B1048576)", "=SUM(#REF!)"],
  ])("moves %s one row down", (formula, moved) => {
    expect(shiftFormula(formula, { cols: 0, rows: 1 })).toBe(moved);
  });

  it("moves columns, whole ones too, and keeps a range in order", () => {
    expect(shiftFormula("=Z1+SUM(A:B)+$A1", { cols: 1, rows: 0 })).toBe(
      "=AA1+SUM(B:C)+$A1",
    );
    expect(shiftFormula("=SUM(B$5:B6)", { cols: 0, rows: -3 })).toBe(
      "=SUM(B3:B$5)",
    );
    expect(shiftFormula("=A1", { cols: 0, rows: -1 })).toBe("=#REF!");
  });
});

describe("whole columns and rows", () => {
  it.each([
    ["=SUM(A:A)", "=SUM(A$1:A$10007)"],
    ["=SUM($A:$C)*2", "=SUM($A$1:$C$10007)*2"],
    ["=SUM(1:$2)", "=SUM($A1:$XFD$2)"],
    [
      "=SUMIF('My Sales'!A:A,B2,'My Sales'!C:C)",
      "=SUMIF('My Sales'!A$1:A$10007,B2,'My Sales'!C$1:C$10007)",
    ],
    // Blank rows count in these, so the column runs to the sheet's end.
    ["=ROWS(A:A)", "=ROWS(A$1:A$1048576)"],
    ['=COUNTIF(A:A,"<>x")', '=COUNTIF(A$1:A$1048576,"<>x")'],
    ["=SUM((A:A=1)*1)", "=SUM((A$1:A$1048576=1)*1)"],
  ])("%s is calculated as a range and read back", (whole, bounded) => {
    expect(withBoundedReferences(whole, 40)).toBe(bounded);
    expect(withWholeReferences(bounded)).toBe(whole);
  });

  it("ends past the rows in use, and moves an end they have grown past", () => {
    expect(withBoundedReferences("=SUM(A:A)", 10_007)).toBe(
      "=SUM(A$1:A$100003)",
    );
    expect(withBoundedReferences("=SUM(A$1:A$10007)", 10_007)).toBe(
      "=SUM(A$1:A$100003)",
    );
  });

  it("leaves other ranges alone", () => {
    const formula = "=SUM(A1:A10)+SUM($A$1:$A$500)";
    expect(withBoundedReferences(formula, 40)).toBe(formula);
    expect(withWholeReferences(formula)).toBe(formula);
  });
});

describe("takesReferenceAt", () => {
  // `|` is the caret, or two of them the text selected.
  it.each([
    ["=|", true],
    ["=B2*|", true],
    ["=SUM(B2, |)", true],
    ["=|B2|+1", true],
    ["|=B2", false],
    ["=B2|", false],
    ["=SUM(B2)|", false],
    ["=2|", false],
    ["=|B2", false],
    ['="a+|', false],
    ["='Q1+|", false],
    ["=Table1[+|", false],
    ["2+|", false],
  ])("%s is %s", (typed, takes) => {
    const [before = "", over = "", after] = typed.split("|");
    const start = before.length;
    expect(
      takesReferenceAt(typed.replaceAll("|", ""), {
        end: after === undefined ? start : start + over.length,
        start,
      }),
    ).toBe(takes);
  });
});
