import { describe, expect, it } from "vitest";

import { movedTabKeys, newTabIdsIn, visitOwnersIn } from "./tab-ids-migration";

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
      "tab-groups.v4/page:tab_page": {
        focused: 0,
        sides: [{ tabs: [{ id: "tab_g", kind: "page", openedAt: 2 }] }],
      },
    });
  });

  // The page a file tab draws went on under the id agents held for the tab,
  // which the tab takes; it is kept in the window's own file, apart from
  // the tab's group.
  it("gives a file tab's page the id the tab had, the tab taking the page's", () => {
    const window = {
      "tab-groups.v3/page:tab_file": {
        focused: 0,
        sides: [
          {
            tabs: [{ id: "tab_page", kind: "page", openedAt: 2 }],
            up: "tab_page",
          },
        ],
      },
    };
    const groups = { "tab-groups.v3/group_a": earlierGroup };
    const newIds = new Map([...newTabIdsIn(groups), ...newTabIdsIn(window)]);
    expect(movedTabKeys(window, newIds)).toEqual({
      "tab-groups.v4/page:tab_page": {
        focused: 0,
        sides: [
          {
            tabs: [
              {
                id: "tab_file",
                kind: "page",
                openedAt: 2,
                visitId: "tab_page",
              },
            ],
            up: "tab_file",
          },
        ],
      },
    });
  });

  // A file tab stepped back to the page it was: the file is a visit ahead,
  // its page still kept in the group named for the file screen.
  it("gives the page of a file a step ahead to the tab", () => {
    const groups = {
      "tab-groups.v3/group_a": {
        focused: 0,
        sides: [
          {
            tabs: [
              {
                future: [
                  {
                    href: "/files?file=%2Freport.html",
                    id: "tab_file",
                    kind: "screen",
                  },
                ],
                id: "tab_page",
                kind: "page",
                openedAt: 1,
                url: "https://a.example",
              },
            ],
            up: "tab_page",
          },
        ],
      },
    };
    const window = {
      "tab-groups.v3/page:tab_file": {
        focused: 0,
        sides: [
          {
            tabs: [{ id: "tab_page", kind: "page", openedAt: 2 }],
            up: "tab_page",
          },
        ],
      },
    };
    const visitOwners = new Map([
      ...visitOwnersIn(groups),
      ...visitOwnersIn(window),
    ]);
    expect(movedTabKeys(window, new Map(), visitOwners)).toEqual({
      "tab-groups.v4/page:tab_page": {
        focused: 0,
        sides: [
          {
            tabs: [
              {
                id: "tab_file",
                kind: "page",
                openedAt: 2,
                visitId: "tab_page",
              },
            ],
            up: "tab_file",
          },
        ],
      },
    });
  });

  // An earlier build could keep a page for the file a tab shows and one for
  // a file a step back; the tab has one now, the one it shows.
  it("keeps the page of the file a tab shows over one a step back", () => {
    const groups = {
      "tab-groups.v3/group_a": {
        focused: 0,
        sides: [
          {
            tabs: [
              {
                href: "/files?file=%2Fb.html",
                id: "tab_b",
                kind: "screen",
                past: [
                  {
                    href: "/files?file=%2Fa.html",
                    id: "tab_a",
                    kind: "screen",
                  },
                ],
              },
            ],
          },
        ],
      },
    };
    const pageOf = (id: string) => ({
      focused: 0,
      sides: [{ tabs: [{ id, kind: "page", openedAt: 2 }] }],
    });
    const window = {
      "tab-groups.v3/page:tab_a": pageOf("page_a"),
      "tab-groups.v3/page:tab_b": pageOf("page_b"),
    };
    const visitOwners = visitOwnersIn(groups);
    expect(movedTabKeys(window, new Map(), visitOwners)).toEqual({
      "tab-groups.v4/page:tab_b": pageOf("page_b"),
    });
    expect(
      movedTabKeys(
        {
          "tab-groups.v3/page:tab_b": pageOf("page_b"),
          "tab-groups.v3/page:tab_a": pageOf("page_a"),
        },
        new Map(),
        visitOwners,
      ),
    ).toEqual({ "tab-groups.v4/page:tab_b": pageOf("page_b") });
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
