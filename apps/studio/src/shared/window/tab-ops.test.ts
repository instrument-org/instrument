import { ChatIdSchema } from "@instrument-org/workspace/client";
import { describe, expect, it } from "vitest";

import {
  askedFromTab,
  fromTabOf,
  gestureAsksOf,
  type OpenGesture,
  ownPlaceOf,
} from "@/client/components/window/open-ask";
import { applyTabCommand, type TabCommand } from "./tab-ops";
import { groupLayoutOf, type WindowTabs } from "./tab-model";

const GROUP = "group:a";

const tabs: WindowTabs = {
  activeByGroup: { [GROUP]: "t1" },
  groups: {},
  tabs: [
    { group: GROUP, href: "/files?path=%2Fhome", id: "t1", kind: "screen" },
    {
      group: GROUP,
      id: "t2",
      kind: "page",
      openedAt: 1,
      url: "https://example.com/",
    },
  ],
};

const here = { onScreen: GROUP };

/** A change as it arrives from another process: its name and plain data, nothing else. */
const sent = (command: TabCommand): TabCommand =>
  JSON.parse(JSON.stringify(command)) as TabCommand;

const commands: TabCommand[] = [
  { args: ["t2"], op: "pickTab" },
  { args: ["t2", {}], op: "closeTab" },
  {
    args: [{ href: "/settings", id: "t3", select: true }],
    op: "openScreen",
  },
  {
    args: [
      {
        behind: false,
        newTab: true,
        page: { id: "t4", openedAt: 2, url: "https://example.org/" },
        show: false,
      },
    ],
    op: "openPageTab",
  },
  { args: ["t2", { title: "Example" }], op: "patchPage" },
  { args: ["/files?path=%2Fhome"], op: "selectShowing" },
];

describe("a change to the tabs, by name", () => {
  it.each(commands)("$op means the same sent as plain data", (command) => {
    expect(applyTabCommand(tabs, here, sent(command))).toEqual(
      applyTabCommand(tabs, here, command),
    );
  });

  it.each(commands)(
    "$op gives the same tabs each time it is applied",
    (command) => {
      expect(applyTabCommand(tabs, here, command)).toEqual(
        applyTabCommand(tabs, here, command),
      );
    },
  );

  it("answers what the asker wants to know, beside the tabs", () => {
    const opened = applyTabCommand(tabs, here, {
      args: [{ href: "/settings", id: "t3", select: true }],
      op: "openScreen",
    });
    expect(opened.value).toBe("t3");
    expect(opened.state.tabs.map((tab) => tab.id)).toEqual(["t1", "t2", "t3"]);
    expect(opened.state.activeByGroup[GROUP]).toBe("t3");
  });

  it("reads the group on screen from the window that asks", () => {
    const nowhere = applyTabCommand(
      tabs,
      { onScreen: undefined },
      {
        args: [{ href: "/settings", id: "t3", select: true }],
        op: "openScreen",
      },
    );
    expect(nowhere.state).toBe(tabs);
    expect(nowhere.value).toBeUndefined();
  });

  it("changes nothing for a tab that has gone", () => {
    expect(
      applyTabCommand(tabs, here, { args: ["gone", {}], op: "closeTab" }).state
        .tabs,
    ).toEqual(tabs.tabs);
  });
});

describe("a page opened beside a chat", () => {
  const chat = ChatIdSchema.parse("2026-11-14-example-com");
  it.each([
    ["an agent showing it to the person", "show", chat, true],
    ["an agent working in it", "work", chat, undefined],
    ["the person's link in the chat", "show", undefined, undefined],
  ] as const)(
    "is marked shown to the person only for %s",
    (_, agent, openedBy, marked) => {
      const { state } = applyTabCommand(tabs, here, {
        args: [
          {
            ask: { agent, chatTab: "t1" },
            id: "b",
            openedAt: 1,
            ...(openedBy === undefined ? {} : { openedBy }),
            url: "https://example.org/",
          },
        ],
        op: "openPageBesideChat",
      });
      expect(state.tabs.find((tab) => tab.id === "b")?.shownToPerson).toBe(
        marked,
      );
    },
  );
});

describe("a new tab asked from a tab on the side without the keyboard", () => {
  /** A chat on the left with the keyboard, a file and a page on the right. */
  const split: WindowTabs = {
    activeByGroup: { [GROUP]: "chat" },
    besideByGroup: { [GROUP]: "file" },
    tabs: [
      {
        group: GROUP,
        href: `/chats/${ChatIdSchema.parse("2026-12-01-roofer")}`,
        id: "chat",
        kind: "screen",
      },
      {
        group: GROUP,
        href: "/files?path=%2Fhome%2Fa.md",
        id: "file",
        kind: "screen",
        side: 1,
      },
      {
        group: GROUP,
        id: "page",
        kind: "page",
        openedAt: 1,
        side: 1,
        url: "https://example.com/",
      },
    ],
  };
  /** Each side's tabs by id, in strip order. */
  const sidesOf = (state: WindowTabs) =>
    groupLayoutOf(state, GROUP).sides.map((side) =>
      side.tabs.map((tab) => tab.id),
    );
  /** A gesture on a row the file's tab draws, as a surface passes it on to the window. */
  const askOf = (gesture: OpenGesture) =>
    ownPlaceOf(askedFromTab({ gesture }, "file")) ?? {};

  it.each<OpenGesture>(["newTab", "background"])(
    "%s of a screen lands right after the asking tab, on its side",
    (gesture) => {
      const ask = askOf(gesture);
      const { state } = applyTabCommand(split, here, {
        args: [
          {
            atEnd: false,
            behind: gestureAsksOf(ask).behind === true,
            from: fromTabOf(ask),
            href: "/files?path=%2Fhome",
            id: "new",
          },
        ],
        op: "openScreenInNewTab",
      });
      expect(sidesOf(state)).toEqual([["chat"], ["file", "new", "page"]]);
    },
  );

  it.each<OpenGesture>(["newTab", "background"])(
    "%s of a page lands right after the asking tab, on its side",
    (gesture) => {
      const ask = askOf(gesture);
      const fromTab = fromTabOf(ask);
      const { state } = applyTabCommand(split, here, {
        args: [
          {
            behind: gestureAsksOf(ask).behind === true,
            ...(fromTab === undefined
              ? {}
              : { from: { reason: "link", tab: fromTab } }),
            newTab: true,
            page: { id: "new", openedAt: 2, url: "https://example.org/" },
            show: false,
          },
        ],
        op: "openPageTab",
      });
      expect(sidesOf(state)).toEqual([["chat"], ["file", "new", "page"]]);
    },
  );

  it("of a bookmark lands at the end of the asking tab's side", () => {
    const { state } = applyTabCommand(split, here, {
      args: [
        {
          atEnd: true,
          behind: true,
          from: "file",
          href: "/files?path=%2Fhome",
          id: "new",
        },
      ],
      op: "openScreenInNewTab",
    });
    expect(sidesOf(state)).toEqual([["chat"], ["file", "page", "new"]]);
  });
});
