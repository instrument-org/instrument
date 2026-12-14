import { describe, expect, it } from "vitest";

import {
  noGroupMemberAtLaunch,
  WINDOW_TABS_KEY,
  unlistedTabGroups,
} from "./kept-state";

const key = (group: string) => `${WINDOW_TABS_KEY}/${group}`;

describe("unlistedTabGroups", () => {
  it("sweeps a group no window lists or with no tabs left", () => {
    const members = {
      [key("listed")]: {
        focused: 0,
        sides: [{ tabs: [{ id: "a", kind: "chat" }] }],
      },
      [key("unlisted")]: {
        focused: 0,
        sides: [{ tabs: [{ id: "b", kind: "chat" }] }],
      },
      [key("empty")]: { focused: 0, sides: [{ tabs: [] }] },
    };
    expect(unlistedTabGroups(members, new Set(["listed", "empty"]))).toEqual([
      key("unlisted"),
      key("empty"),
    ]);
  });

  it("keeps a listed group whose tabs this build cannot read", () => {
    const members = {
      [key("newer")]: {
        sides: [{ tabs: [{ id: "a", shape: "from a newer build" }] }],
      },
    };
    expect(unlistedTabGroups(members, new Set(["newer"]))).toEqual([]);
  });
});

describe("noGroupMemberAtLaunch", () => {
  const agents = {
    id: "tab_agent",
    kind: "page",
    openedAt: 1,
    openedBy: "2026-12-01-read-the-menu",
    url: "https://example.com/menu",
  };
  const persons = {
    id: "tab_person",
    kind: "page",
    openedAt: 2,
    url: "https://example.com/",
  };

  it("takes out the pages agents opened with no tab, keeping the rest", () => {
    expect(
      noGroupMemberAtLaunch({
        focused: 0,
        sides: [{ tabs: [agents, persons] }],
      }),
    ).toEqual({ focused: 0, sides: [{ tabs: [persons] }] });
  });

  it("is nothing once no tab is left", () => {
    expect(
      noGroupMemberAtLaunch({ focused: 0, sides: [{ tabs: [agents] }] }),
    ).toBeUndefined();
  });

  it("answers the member as it was where nothing goes", () => {
    const member = { focused: 0, sides: [{ tabs: [persons] }] };
    expect(noGroupMemberAtLaunch(member)).toBe(member);
    expect(noGroupMemberAtLaunch(undefined)).toBeUndefined();
  });
});
