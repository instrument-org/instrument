import { describe, expect, it } from "vitest";

import { pastedCells, toCsv, toMarkdownTable } from "./table-clipboard";

const ROWS = [
  ["Product", "Per can", "Note"],
  ["Sparkling Ice", "$1.26", "Best value"],
];

describe("toMarkdownTable", () => {
  it("writes the first row as the header", () => {
    expect(toMarkdownTable(ROWS)).toMatchInlineSnapshot(`
      "| Product | Per can | Note |
      | --- | --- | --- |
      | Sparkling Ice | $1.26 | Best value |"
    `);
  });

  it("escapes what would forge a cell boundary", () => {
    expect(toMarkdownTable([["a"], ["x | y"], ["back\\slash"], ["two\nlines"]]))
      .toMatchInlineSnapshot(`
        "| a |
        | --- |
        | x \\| y |
        | back\\\\slash |
        | two lines |"
      `);
  });

  it("pads a short row and drops a long one's extra cells", () => {
    expect(toMarkdownTable([["a", "b"], ["only"], ["x", "y", "z"]]))
      .toMatchInlineSnapshot(`
        "| a | b |
        | --- | --- |
        | only |  |
        | x | y |"
      `);
  });

  it("has nothing to write without a header", () => {
    expect(toMarkdownTable([])).toBe("");
  });
});

describe("toCsv", () => {
  it("leaves a plain cell alone", () => {
    expect(toCsv(ROWS)).toMatchInlineSnapshot(`
      "Product,Per can,Note
      Sparkling Ice,$1.26,Best value"
    `);
  });

  it("quotes a cell holding a delimiter, a newline, or a quote", () => {
    expect(toCsv([["a,b", 'say "hi"', "two\nlines", "plain"]]))
      .toMatchInlineSnapshot(`
        ""a,b","say ""hi""","two
        lines",plain"
      `);
  });
});

describe("pastedCells", () => {
  it.each([
    [
      "a\tb\r\nc\t\r\n",
      [
        ["a", "b"],
        ["c", ""],
      ],
    ],
    ['"two\nlines"\t"a ""b"""\n', [["two\nlines", 'a "b"']]],
    ['"so" they said\t5"\n', [['"so" they said', '5"']]],
    ["a\n\nb", [["a"], [""], ["b"]]],
  ])("reads %j", (text, cells) => {
    expect(pastedCells(text)).toEqual(cells);
  });

  it("reads one cell of twenty million characters", () => {
    const long = "x".repeat(20_000_000);
    expect(pastedCells(`"${long}"`)[0]?.[0]?.length).toBe(long.length);
  });
});
