import { describe, expect, it } from "vitest";

import { fastestOrder } from "./fastest-order";

/** Places on a line, a minute for each unit between them. */
const AT: Record<string, number> = { a: 1, b: 2, c: 6, far: 9, start: 5 };
const minutes = (from: string, to: string) =>
  Math.abs((AT[from] ?? Infinity) - (AT[to] ?? Infinity));

describe("fastestOrder", () => {
  // c is nearest the start, but on the way to `far`.
  it.each([
    ["wherever is quickest", undefined, ["start", "c", "a"]],
    ["where the person ends", "far", ["start", "a", "c", "far"]],
  ])("takes the fewest minutes in all, ending %s", (_, end, order) => {
    expect(
      fastestOrder({ end, minutes, start: "start", stops: ["a", "c"] }),
    ).toEqual(order);
  });

  it("weighs each direction by its own minutes", () => {
    const oneWay = (from: string, to: string) =>
      from === "start" && to === "a" ? 100 : 1;
    expect(
      fastestOrder({
        end: "start",
        minutes: oneWay,
        start: "start",
        stops: ["a", "b"],
      }),
    ).toEqual(["start", "b", "a", "start"]);
  });

  it.each([
    ["a stop", { stops: ["a", "b"] }],
    ["the end", { end: "a", stops: ["b", "c"] }],
  ])("answers nothing when %s can't be reached", (_, trip) => {
    expect(
      fastestOrder({
        minutes: (from, to) => (to === "a" ? Infinity : minutes(from, to)),
        start: "start",
        ...trip,
      }),
    ).toBeUndefined();
  });
});
