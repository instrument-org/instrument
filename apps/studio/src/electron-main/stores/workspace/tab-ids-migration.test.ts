import { describe, expect, it } from "vitest";

import { movedTabKeys } from "./tab-ids-migration";

/**
 * A group as an earlier build kept it: a page an agent opened that became
 * its file's tab (agents name it `tab_page`, its id is the file screen's),
 * up on its side, with the page a step back, and a tab reopened before
 * reopens kept a tab's id.
 */
const earlierGroup = {
  focused: 0,
  lead: "tab_file",
  sides: [
    {
      tabs: [
        {
          agentId: "tab_page",
          href: "/files?file=%2Freport.html",
          id: "tab_file",
          kind: "screen",
          openedBy: "2026-12-01-report",
          past: [
            {
              id: "tab_page",
              kind: "page",
              openedAt: 1,
              url: "https://a.example",
            },
          ],
          stripKey: "tab_page",
        },
        {
          href: "/chats/2026-12-01-report",
          id: "tab_chat",
          kind: "screen",
          reopenedFrom: ["tab_before"],
        },
      ],
      up: "tab_file",
    },
  ],
};

describe("moving the kept tabs to their own ids", () => {
  it("names each tab by the id agents held, keeping its visit's id and the ids a link can name", () => {
    const moved = movedTabKeys({ "tab-groups.v3/group_a": earlierGroup });
    expect(moved).toEqual({
      "tab-groups.v4/group_a": {
        focused: 0,
        lead: "tab_page",
        sides: [
          {
            tabs: [
              {
                href: "/files?file=%2Freport.html",
                id: "tab_page",
                kind: "screen",
                openedBy: "2026-12-01-report",
                past: [
                  {
                    kind: "page",
                    openedAt: 1,
                    url: "https://a.example",
                    visitId: "tab_page",
                  },
                ],
                visitId: "tab_file",
              },
              {
                href: "/chats/2026-12-01-report",
                id: "tab_chat",
                kind: "screen",
                reopenedFrom: ["tab_before"],
              },
            ],
            up: "tab_page",
          },
        ],
      },
    });
  });

  it("moves the closed lists, the list of groups and a window's hosted pages", () => {
    const closed = {
      groupTab: earlierGroup.sides[0]?.tabs[0],
      id: "c1",
      pathname: "/",
    };
    const moved = movedTabKeys({
      "app-tabs.v2": { recentlyClosed: [closed], selectedId: null, tabs: [] },
      "closes-waiting.v1": [closed],
      "tab-group-list.v2": ["group_a"],
      "tab-groups.v3/page:tab_file": {
        focused: 0,
        sides: [{ tabs: [{ id: "tab_g", kind: "page", openedAt: 2 }] }],
      },
      "zoom.v1": 1,
    });
    const movedClosed = expect.objectContaining({
      groupTab: expect.objectContaining({
        id: "tab_page",
        visitId: "tab_file",
      }),
    });
    expect(moved).toEqual({
      "app-tabs.v3": {
        recentlyClosed: [movedClosed],
        selectedId: null,
        tabs: [],
      },
      "closes-waiting.v2": [movedClosed],
      "tab-group-list.v3": ["group_a"],
      "tab-groups.v4/page:tab_file": {
        focused: 0,
        sides: [{ tabs: [{ id: "tab_g", kind: "page", openedAt: 2 }] }],
      },
    });
  });

  it("moves a file once: one with any of the new keys has moved", () => {
    expect(
      movedTabKeys({
        "tab-group-list.v3": [],
        "tab-groups.v3/group_a": earlierGroup,
      }),
    ).toEqual({});
  });
});
