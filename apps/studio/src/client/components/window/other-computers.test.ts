import { type FileGroup } from "@/shared/tab-groups-file";
import { describe, expect, it } from "vitest";

import { rowSidesOfFileGroup, windowTabsOfFileGroup } from "./other-computers";

const TWO_SIDES: FileGroup = {
  id: "g",
  sides: [
    {
      tabs: [
        { kind: "page", title: "Zendesk", url: "https://zendesk.com" },
        { kind: "page", url: "https://intercom.com" },
      ],
      up: 1,
    },
    { tabs: [{ href: "/chats/chat_1", kind: "screen" }], up: 0 },
  ],
};

describe("another computer's tab group", () => {
  it("opens as new tabs of this window, each side's up tab named by its place", () => {
    let next = 0;
    expect(
      windowTabsOfFileGroup(TWO_SIDES, {
        group: "here",
        newId: () => `t${(next++).toString()}`,
        now: 5,
      }),
    ).toMatchInlineSnapshot(`
      {
        "tabs": [
          {
            "group": "here",
            "id": "t0",
            "kind": "page",
            "openedAt": 5,
            "title": "Zendesk",
            "url": "https://zendesk.com",
          },
          {
            "group": "here",
            "id": "t1",
            "kind": "page",
            "openedAt": 5,
            "url": "https://intercom.com",
          },
          {
            "group": "here",
            "href": "/chats/chat_1",
            "id": "t2",
            "kind": "screen",
            "side": 1,
          },
        ],
        "ups": {
          "active": 1,
          "beside": 2,
        },
      }
    `);
  });

  it("draws as a row with the same sides and up tabs", () => {
    const sides = rowSidesOfFileGroup(TWO_SIDES);
    expect(
      sides?.map((side) => ({
        tabs: side.tabs.map((tab) => tab.id),
        up: side.up.id,
      })),
    ).toMatchInlineSnapshot(`
      [
        {
          "tabs": [
            "g/0",
            "g/1",
          ],
          "up": "g/1",
        },
        {
          "tabs": [
            "g/2",
          ],
          "up": "g/2",
        },
      ]
    `);
  });
});
