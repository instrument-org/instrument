import { describe, expect, it } from "vitest";

import { formatNumber } from "./number-format";

describe("formatNumber", () => {
  it.each([
    [0.1 + 0.2, "General", "0.3"],
    [1_234_567.891, "#,##0.00", "1,234,567.89"],
    [3.5, "#.##", "3.5"],
    [1185.64, '"$"#,##0.00', "$1,185.64"],
    [3.5, "[$€-407]#,##0.00", "€3.50"],
    [-1234, "#,##0 ;(#,##0)", "(1,234)"],
    [-5, "0.0", "-5.0"],
    [0, '0.00;(0.00);"–"', "–"],
    [0.153, "0.0%", "15.3%"],
    [12_345, "0.00E+00", "1.23E+04"],
    [45_658, "mmm d, yyyy", "Jan 1, 2025"],
    [45_658.5, "m/d/yyyy h:mm", "1/1/2025 12:00"],
    [0.75, "h:mm AM/PM", "6:00 PM"],
    [59, "yyyy-mm-dd", "1900-02-28"],
    [61, "yyyy-mm-dd", "1900-03-01"],
    [37.5 / 24, "[h]:mm", "37:30"],
    [37.5 / 24, "[hh]:mm:ss", "37:30:00"],
    [37.5 / 24, "[Red][mm]:ss", "2250:00"],
    // Ten times 18 minutes, which adds up to a hair under three hours.
    [
      Array.from({ length: 10 }, () => 0.3 / 24).reduce((a, b) => a + b),
      "[h]:mm",
      "3:00",
    ],
    [1_234_567, '$#,##0.0,,"M"', "1234567"],
    [12, 'General" units"', "12"],
  ])("shows %s under %s as %s", (value, code, shown) => {
    expect(formatNumber(value, code)).toBe(shown);
  });

  it("counts a 1904 workbook's dates from 1904", () => {
    expect(formatNumber(0, "yyyy-mm-dd", true)).toBe("1904-01-01");
  });
});
