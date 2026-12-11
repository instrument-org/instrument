import { describe, expect, it } from "vitest";

import { groupsForPicks } from "./groups-for-picks";

const namesFor = (toSetUp: string[], connected: string[] = []) =>
  groupsForPicks({ connected, toSetUp }).map((group) => group.name);

describe("Getting started's groups for the picks", () => {
  it("makes only the groups that need no apps when nothing was picked", () => {
    expect(namesFor([])).toEqual(["Make a page", "Tidy my Downloads"]);
  });

  it("adds Set up my apps and the first group a pick meets, in the content's order", () => {
    expect(namesFor(["linear", "slack", "notion"])).toEqual([
      "Set up my apps",
      "What needs a reply today",
      "Make a page",
      "Tidy my Downloads",
    ]);
  });

  it("makes no app group for picks none of them uses", () => {
    expect(namesFor(["figma"])).toEqual([
      "Set up my apps",
      "Make a page",
      "Tidy my Downloads",
    ]);
  });

  it("gives someone with apps connected and nothing picked the group of the first that has one", () => {
    expect(namesFor([], ["notion", "google-calendar"])).toEqual([
      "Plan my week",
      "Make a page",
      "Tidy my Downloads",
    ]);
  });

  it("makes at most four groups however many the content has", () => {
    const groups = ["A", "B", "C", "D", "E"].map((name) => ({
      name,
      words: name,
    }));
    expect(groupsForPicks({ toSetUp: [] }, groups)).toHaveLength(4);
  });
});
