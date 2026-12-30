import { expect, it } from "vitest";

import { rowJoins } from "./joined-rows";

const rows = [
  { name: "a", selected: true },
  { name: "b", selected: true },
  { heading: "Yesterday" },
  { name: "c", selected: true },
  { name: "d", selected: false },
  { name: "e", selected: true },
];
const joinsAt = (at: number) =>
  rowJoins(rows, at, (row) => row.selected === true);

it("joins a selected row to the selected rows directly beside it", () => {
  expect(joinsAt(0)).toEqual({ above: false, below: true });
  expect(joinsAt(1)).toEqual({ above: true, below: false });
});

it("keeps rows apart across a heading or a row that is not selected", () => {
  expect(joinsAt(3)).toEqual({ above: false, below: false });
  expect(joinsAt(5)).toEqual({ above: false, below: false });
});

it("joins nothing to a row that is not selected", () => {
  expect(joinsAt(4)).toEqual({ above: false, below: false });
});
