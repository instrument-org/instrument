import { describe, expect, it } from "vitest";

import { dateSerial, serialDate } from "./xlsx-dates";
import { type FillCell, filledCell } from "./xlsx-fill";

const fill = (source: FillCell[], places: number[]) =>
  places.map((at) => filledCell(source, at, { is1904: false }).cell.value);
const values = (...source: FillCell["value"][]) =>
  source.map((value) => ({ value }));
const day = (year: number, month: number, date: number) =>
  dateSerial({ day: date, month, year }, false) ?? Number.NaN;

describe("filledCell", () => {
  it.each([
    ["two numbers go on in a line", values(1, 2), [3, 4, 5]],
    ["one number repeats", values(7), [7, 7, 7]],
    ["decimals stay clean", values(0.1, 0.2), [0.3, 0.4, 0.5]],
    [
      "uneven numbers follow their trend",
      values(1, 2, 4),
      [16 / 3, 41 / 6, 25 / 3].map((n) => Number(n.toPrecision(15))),
    ],
    ["text and numbers together repeat", values("a", 1), ["a", 1, "a"]],
    ["blanks repeat", values(null, 4), [null, 4, null]],
    [
      "text ending in a number counts",
      values("Item 09"),
      ["Item 10", "Item 11", "Item 12"],
    ],
    [
      "two of them set the step",
      values("Lot 5", "Lot 10"),
      ["Lot 15", "Lot 20", "Lot 25"],
    ],
    ["quarters start over", values("Q3"), ["Q4", "Q1", "Q2"]],
    ["weekdays go around", values("Fri"), ["Sat", "Sun", "Mon"]],
    [
      "months go by their step, in their own case",
      values("JAN", "MAR"),
      ["MAY", "JUL", "SEP"],
    ],
    ["other text repeats", values("yes", "no"), ["yes", "no", "yes"]],
  ])("%s", (_, source, filled) => {
    const { length } = source;
    expect(fill(source, [length, length + 1, length + 2])).toEqual(filled);
  });

  it("goes back above the first cell", () => {
    expect(fill(values(10, 20), [-1, -2])).toEqual([0, -10]);
    expect(filledCell(values("a", "b"), -1, { is1904: false }).cell.value).toBe(
      "b",
    );
  });

  it("goes on by the day, by the month or by the hour", () => {
    const dates = (...serials: number[]) =>
      serials.map((value) => ({ isDate: true, value }));
    expect(fill(dates(day(2026, 12, 31)), [1])).toEqual([day(2027, 1, 1)]);
    expect(fill(dates(day(2026, 1, 31), day(2026, 2, 28)), [2])).toEqual([
      day(2026, 3, 28),
    ]);
    expect(fill(dates(day(2026, 1, 15), day(2026, 2, 15)), [2, 12])).toEqual([
      day(2026, 3, 15),
      day(2027, 1, 15),
    ]);
    expect(fill(dates(0.375), [1])).toEqual([0.416666666666667]);
  });

  it("hands back a formula and the cell it came from", () => {
    const source = [{ formula: "=A1", value: 1 }, { value: 2 }];
    expect(filledCell(source, 4, { is1904: false })).toEqual({
      cell: source[0],
      from: 0,
    });
  });
});

describe("dates", () => {
  it.each([
    [{ day: 1, month: 1, year: 1900 }, 1],
    [{ day: 28, month: 2, year: 1900 }, 59],
    [{ day: 1, month: 3, year: 1900 }, 61],
    [{ day: 31, month: 12, year: 2026 }, 46_387],
  ])("numbers %o as Excel does", (date, serial) => {
    expect(dateSerial(date, false)).toBe(serial);
    expect(serialDate(serial, false)).toEqual(date);
  });

  it("has no February 30th", () => {
    expect(dateSerial({ day: 30, month: 2, year: 2026 }, false)).toBe(
      undefined,
    );
  });

  it("counts from 1904 in a workbook that does", () => {
    const date = { day: 31, month: 12, year: 2026 };
    expect(dateSerial(date, true)).toBe(46_387 - 1462);
    expect(serialDate(46_387 - 1462, true)).toEqual(date);
  });
});
