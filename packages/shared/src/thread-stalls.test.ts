import { expect, it } from "vitest";

import { collectedBetween, describeStall } from "./thread-stalls";

it.each([
  [[], [], "outside RPC"],
  [["utils.prepareDrag"], [], "during utils.prepareDrag"],
  [
    ["utils.prepareDrag"],
    ["billing.status", "utils.prepareDrag"],
    "during utils.prepareDrag (in flight: billing.status)",
  ],
  [
    [],
    ["billing.status", "billing.status"],
    "outside RPC (in flight: billing.status)",
  ],
])("describes ran %j with %j in flight", (ran, inFlight, expected) => {
  expect(describeStall(new Set(ran), inFlight)).toBe(expected);
});

it("adds up the garbage collection inside a stall, major collections apart", () => {
  expect(
    collectedBetween(
      [
        // Before the stall, and one that began before it.
        { end: 90, major: true, start: 50 },
        { end: 130, major: false, start: 95 },
        { end: 400, major: true, start: 200 },
        // One still running when the stall ended, and one after it.
        { end: 1_050, major: false, start: 980 },
        { end: 1_200, major: true, start: 1_100 },
      ],
      100,
      1_000,
    ),
  ).toEqual({ majorMs: 200, ms: 250 });
});
