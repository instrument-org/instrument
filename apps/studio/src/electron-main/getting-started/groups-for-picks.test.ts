import { describe, expect, it } from "vitest";

import { GETTING_STARTED } from "./content";
import { groupsForPicks } from "./groups-for-picks";

const GROUPS = [
  { name: "Set up my apps", when: "toSetUp", words: "" },
  { name: "Tour", words: "" },
  { name: "Page", words: "" },
  { name: "Watch", when: "scheduledChats", words: "" },
] as const;

const namesFor = (toSetUp: string[], scheduledChats = false) =>
  groupsForPicks({ scheduledChats, toSetUp }, GROUPS).map(
    (group) => group.name,
  );

describe("Getting started's groups for the picks", () => {
  it("makes only the groups that need no apps when nothing was picked", () => {
    expect(namesFor([])).toEqual(["Tour", "Page"]);
  });

  it("adds Set up my apps while the To set up list has something", () => {
    expect(namesFor(["figma"])).toEqual(["Set up my apps", "Tour", "Page"]);
  });

  it("adds the scheduled group while scheduled chats are on", () => {
    expect(namesFor([], true)).toEqual(["Tour", "Page", "Watch"]);
  });

  it("makes every group the content has at once", () => {
    expect(
      groupsForPicks({ scheduledChats: true, toSetUp: ["gmail"] }),
    ).toHaveLength(GETTING_STARTED.groups.length);
  });
});
