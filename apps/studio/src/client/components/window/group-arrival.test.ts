import { describe, expect, it } from "vitest";

import {
  type GroupArrival,
  groupLeftAfter,
  IN_A_ROW_MS,
  isArrivalOf,
  outsideArrival,
} from "./group-arrival";

describe("outsideArrival", () => {
  it.each([
    {
      case: "a group it brought up settles in",
      want: "settles",
      was: { after: "b", before: "a", lastAt: undefined },
    },
    {
      case: "a group still to be placed settles in",
      want: "settles",
      was: { after: undefined, before: "a", lastAt: undefined },
    },
    {
      case: "links in a row only wash",
      want: "inARow",
      was: { after: "b", before: "a", lastAt: 1000 - IN_A_ROW_MS + 1 },
    },
    {
      case: "one into the group on screen washes its tab",
      want: "intoGroupOnScreen",
      was: { after: "a", before: "a", lastAt: 1000 - IN_A_ROW_MS + 1 },
    },
  ])("$case", ({ want, was }) => {
    expect(outsideArrival({ ...was, now: 1000 })).toBe(want);
  });
});

describe("isArrivalOf", () => {
  const asked: GroupArrival = {
    at: 1000,
    before: "a",
    group: undefined,
    kind: "outside",
    settles: true,
  };
  it.each([
    { case: "the next group up", group: "b", now: 1100, want: true },
    { case: "the group it was asked from", group: "a", now: 1100, want: false },
    {
      case: "a switch made after it lapsed",
      group: "b",
      now: 5000,
      want: false,
    },
    {
      case: "a group other than the one it named",
      group: "c",
      now: 1100,
      want: false,
      named: "b",
    },
  ])("$case", ({ group, named, now, want }) => {
    expect(isArrivalOf({ ...asked, group: named }, group, now)).toBe(want);
  });
});

describe("groupLeftAfter", () => {
  it.each([
    {
      case: "rings the group the person was on",
      want: "a",
      was: { arrival: "settles", isSidebarOpen: true, ringed: null },
    },
    {
      case: "keeps the group from before the first of links in a row",
      want: "first",
      was: { arrival: "inARow", isSidebarOpen: true, ringed: "first" },
    },
    {
      case: "leaves the ring as it is for one into the group on screen",
      want: "first",
      was: {
        arrival: "intoGroupOnScreen",
        isSidebarOpen: true,
        ringed: "first",
      },
    },
    {
      case: "rings nothing while the sidebar is away",
      want: null,
      was: { arrival: "settles", isSidebarOpen: false, ringed: null },
    },
  ] as const)("$case", ({ want, was }) => {
    expect(groupLeftAfter({ ...was, before: "a" })).toBe(want);
  });
});
