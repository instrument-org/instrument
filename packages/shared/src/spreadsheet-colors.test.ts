import { expect, it } from "vitest";

import { spreadsheetColor } from "./spreadsheet-colors";

const theme = ["FFFFFF", "000000", "EEECE1", "1F497D"];

it.each([
  // What the file's color element says of itself, by attribute.
  ["an ARGB color", { rgb: "FFF4B6B6" }, "#f4b6b6"],
  ["one of the old palette", { indexed: "10" }, "#ff0000"],
  ["a theme color", { theme: "3" }, "#1f497d"],
  ["one made lighter", { theme: "1", tint: "0.5" }, "#808080"],
  ["one made darker", { theme: "0", tint: "-0.25" }, "#bfbfbf"],
  ["the automatic color", { auto: "1" }, undefined],
])("reads %s", (_, color, expected) => {
  const attributes = new Map(Object.entries(color));
  expect(spreadsheetColor((name) => attributes.get(name), theme)).toBe(
    expected,
  );
});
