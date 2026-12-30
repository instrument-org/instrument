import { describe, expect, it } from "vitest";

import { groupToStepBackTo } from "./group-return";

const PAGE = { group: "link", id: "p" };
const LISTED = ["files", "chat", "link"];
const OPENED = new Set(["link"]);
const GROUPS = {
  chat: { shownAt: 20 },
  files: { shownAt: 10 },
  link: { shownAt: 30 },
};

// A group made to show the person something (a link's page, a chat from a
// notification, Settings from Cmd+,) closes on Back from its start.
describe("the group Back from a group's one tab goes to", () => {
  it("is the one up before it", () => {
    expect(
      groupToStepBackTo(PAGE, {
        listed: LISTED,
        opened: OPENED,
        state: { groups: GROUPS, tabs: [PAGE] },
      }),
    ).toBe("chat");
  });

  it.each([
    ["a group made empty", LISTED, new Set<string>(), 1],
    ["no other group ever up", ["link", "never-up"], OPENED, 1],
    ["a second tab in the group", LISTED, OPENED, 2],
  ])("is none with %s", (_, listed, opened, count) => {
    const tabs = [PAGE, { group: "link", id: "t" }].slice(0, count);
    expect(
      groupToStepBackTo(PAGE, {
        listed,
        opened,
        state: { groups: GROUPS, tabs },
      }),
    ).toBeUndefined();
  });
});
