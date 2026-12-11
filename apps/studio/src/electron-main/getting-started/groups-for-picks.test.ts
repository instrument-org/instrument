import { describe, expect, it } from "vitest";

import { GETTING_STARTED } from "./content";
import { groupsForPicks } from "./groups-for-picks";

const GROUPS = [
  { name: "Set up my apps", when: "toSetUp", words: "" },
  { name: "Tour", words: "" },
  { name: "Mail", services: ["gmail", "slack"], words: "" },
  { name: "Calendar", services: ["google-calendar"], words: "" },
  { name: "Tasks", services: ["linear"], words: "" },
  { name: "Notes", services: ["notion"], words: "" },
  { name: "Page", words: "" },
] as const;

const namesFor = (toSetUp: string[], connected: string[] = []) =>
  groupsForPicks({ connected, toSetUp }, GROUPS).map((group) => group.name);

describe("Getting started's groups for the picks", () => {
  it("makes only the groups that need no apps when nothing was picked", () => {
    expect(namesFor([])).toEqual(["Tour", "Page"]);
  });

  it("adds Set up my apps and the first group a pick meets, in the content's order", () => {
    expect(namesFor(["linear", "slack", "notion"])).toEqual([
      "Set up my apps",
      "Tour",
      "Mail",
      "Page",
    ]);
  });

  it("makes no app group for picks none of them uses", () => {
    expect(namesFor(["figma"])).toEqual(["Set up my apps", "Tour", "Page"]);
  });

  it("gives someone with apps connected and nothing picked the group of the first that has one", () => {
    expect(namesFor([], ["notion", "google-calendar"])).toEqual([
      "Tour",
      "Calendar",
      "Page",
    ]);
  });

  it("makes every group the content can give at once", () => {
    const most = GETTING_STARTED.groups.filter(
      (group) => !("services" in group),
    ).length;
    expect(
      groupsForPicks({ toSetUp: ["gmail"] }).map((group) => group.name),
    ).toHaveLength(most + 1);
  });
});
