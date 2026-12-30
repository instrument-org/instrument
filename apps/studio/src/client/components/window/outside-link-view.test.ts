import { expect, it } from "vitest";

import { groupOutsideLinks } from "./outside-link-view";

const NOW = new Date(2026, 9, 21, 12);
const DAY = 24 * 60 * 60 * 1000;
const link = (name: string, daysAgo: number, topic?: string) => ({
  at: NOW.getTime() - daysAgo * DAY,
  name,
  ...(topic === undefined ? {} : { topic }),
});
const LINKS = [
  link("a", 0),
  link("b", 0, "Bread"),
  link("c", 1, "Ovens"),
  link("d", 2, "bread"),
];
const shown = (by: "date" | "topic") =>
  groupOutsideLinks(LINKS, by, NOW).map(
    ({ heading, links }) =>
      `${heading}: ${links.map((each) => each.name).join(" ")}`,
  );

it("groups by day", () => {
  expect(shown("date")).toEqual(["Today: a b", "Yesterday: c", "Monday: d"]);
});

it("groups by topic whatever its case, the links with none last", () => {
  expect(shown("topic")).toEqual(["Bread: b d", "Ovens: c", "No topic: a"]);
});
