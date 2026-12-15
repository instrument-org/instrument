import { ChatIdSchema } from "@instrument-org/workspace/client";
import { describe, expect, it } from "vitest";

import { type OpenAsk } from "./open-ask";
import {
  type AskedPlace,
  reuseBlankOf,
  gestureOf,
  inGroup,
  type Placement,
  type PlacementContext,
  placementOf,
} from "./placement";

const CHAT = ChatIdSchema.parse("2026-10-01-roofer");
const OTHER = ChatIdSchema.parse("2026-10-02-trip");

const OWN_PAGE = { givesPlace: false, kind: "page" } as const;
const SCREEN = { givesPlace: false, kind: "screen" } as const;
const FRESH = { givesPlace: true, kind: "screen" } as const;

const inChat = (
  up: PlacementContext["up"],
  groupOnScreen: string = CHAT,
): PlacementContext => ({ groupOnScreen, isChatOnScreen: true, up });
const NO_GROUP: PlacementContext = {
  groupOnScreen: undefined,
  isChatOnScreen: false,
  up: undefined,
};

const pagePlacementOf = (ask: OpenAsk, context: PlacementContext) =>
  placementOf({ kind: "page" }, ask, undefined, context);
const screenPlacementOf = (
  href: string,
  ask: OpenAsk,
  context: PlacementContext,
) => placementOf({ href, kind: "screen" }, ask, undefined, context);

describe("where a page opens", () => {
  it.each<[string, OpenAsk, PlacementContext, unknown]>([
    [
      "a tab beside the one up when asked, behind when asked",
      { gesture: "background" },
      inChat(OWN_PAGE),
      { behind: true, kind: "new-tab" },
    ],
    [
      "a tab in another chat when asked there, waiting",
      { from: { group: OTHER, kind: "group" }, gesture: "background" },
      inChat(OWN_PAGE),
      { group: OTHER, kind: "other-group", up: false },
    ],
    [
      "into another chat, waiting there",
      { from: { group: OTHER, kind: "group" } },
      inChat(SCREEN),
      { group: OTHER, kind: "other-group", up: false },
    ],
    [
      "as the first tab of a new group when no group is on screen",
      {},
      NO_GROUP,
      { kind: "new-group" },
    ],
    ["in the page up", {}, inChat(OWN_PAGE), { kind: "navigate-up" }],
    [
      "in place of a screen up",
      {},
      inChat(SCREEN),
      { kind: "new-page", replacesUp: true },
    ],
    // A website linked from a built-in page (Settings) asks for a new tab,
    // as a browser's `target="_blank"` does, and keeps the page beside it.
    [
      "in a new tab in front beside a built-in page, never a group",
      { gesture: "newTab" },
      inChat(SCREEN),
      { behind: false, kind: "new-tab" },
    ],
    [
      "in a tab of its own when asked",
      { from: { kind: "conversation" } },
      inChat(OWN_PAGE),
      { kind: "own-tab" },
    ],
    [
      "in the new tab up even when a tab of its own is asked for",
      { from: { kind: "conversation" } },
      inChat(FRESH),
      { kind: "new-page", replacesUp: true },
    ],
    [
      "as the first tab of a chat with nothing up",
      {},
      inChat(undefined),
      { kind: "new-page", replacesUp: false },
    ],
  ])("opens %s", (_case, options, context, expected) => {
    expect(pagePlacementOf(options, context)).toEqual(expected);
  });
});

describe("where a screen opens", () => {
  const FOLDER = "/files?path=&root=~";
  it.each<[string, string, OpenAsk, PlacementContext, unknown]>([
    [
      "a tab beside the one up when asked",
      FOLDER,
      { gesture: "newTab" },
      inChat(SCREEN),
      { behind: false, kind: "new-tab" },
    ],
    [
      "a tab beside the one up and behind it when asked",
      FOLDER,
      { gesture: "background" },
      inChat(SCREEN),
      { behind: true, kind: "new-tab" },
    ],
    [
      "an app where it is, whatever is up",
      "/apps/linear",
      {},
      inChat(SCREEN),
      { kind: "focus" },
    ],
    [
      "an app in place of a blank New Tab",
      "/apps/linear",
      {},
      inChat(FRESH),
      { kind: "navigate-up" },
    ],
    [
      "an app in a tab beside the one up, behind it, when asked",
      "/apps/linear",
      { gesture: "background" },
      inChat(SCREEN),
      { behind: true, kind: "new-tab" },
    ],
    [
      "an app in a tab beside the one up when asked",
      "/apps/linear",
      { gesture: "newTab" },
      inChat(SCREEN),
      { behind: false, kind: "new-tab" },
    ],
    // A page that doesn't exist stands in a tab like any screen, which says
    // so there.
    [
      "an address no screen answers in a tab beside the one up, behind it, when asked",
      "/nowhere",
      { gesture: "background" },
      inChat(SCREEN),
      { behind: true, kind: "new-tab" },
    ],
    [
      "an address no screen answers into the group asked for",
      "/nowhere",
      { from: { group: OTHER, kind: "group" } },
      inChat(SCREEN),
      { group: OTHER, kind: "other-group", up: false },
    ],
    [
      "an address no screen answers in place of what is up",
      "/nowhere",
      {},
      inChat(OWN_PAGE),
      { kind: "navigate-up" },
    ],
    [
      "as the first tab of a new group outside a chat",
      FOLDER,
      {},
      NO_GROUP,
      { kind: "new-group" },
    ],
    [
      "as the first tab of a chat with nothing up",
      FOLDER,
      {},
      inChat(undefined),
      { kind: "own-tab" },
    ],
    [
      "in a tab of its own when asked",
      FOLDER,
      { from: { kind: "conversation" } },
      inChat(SCREEN),
      { kind: "own-tab" },
    ],
    [
      "in the new tab up even when a tab of its own is asked for",
      FOLDER,
      { from: { kind: "conversation" } },
      inChat(FRESH),
      { kind: "navigate-up" },
    ],
    [
      "in place of what is up",
      FOLDER,
      {},
      inChat(OWN_PAGE),
      { kind: "navigate-up" },
    ],
    // A built-in page linked from another (Settings' release notes or
    // history) walks the tab there, and back returns.
    ...(["/release-notes", "/activity"] as const).map(
      (href) =>
        [
          `${href} in place of the built-in page up`,
          href,
          {},
          inChat(SCREEN),
          { kind: "navigate-up" },
        ] satisfies [string, string, OpenAsk, PlacementContext, unknown],
    ),
    [
      "a built-in page behind, beside the one up, from a Cmd-click",
      "/release-notes",
      { gesture: "background" },
      inChat(SCREEN),
      { behind: true, kind: "new-tab" },
    ],
  ])("opens %s", (_case, href, options, context, expected) => {
    expect(screenPlacementOf(href, options, context)).toEqual(expected);
  });
});

// Only a menu's Open in New Tab Group (or New Window) makes a group from
// inside a window, whatever the gesture.
const GESTURES: [string, OpenAsk][] = [
  ["a plain click", {}],
  ["a Cmd-click or a middle click", { gesture: "background" }],
  ["Open in New Tab", { gesture: "newTab" }],
  ["a Shift-click", { gesture: "newWindow" }],
];

describe("a gesture inside the window", () => {
  it.each(GESTURES)("%s keeps to the group", (_label, gesture) => {
    expect(inGroup(gesture).gesture).not.toBe("newWindow");
    expect(
      inGroup({ ...gesture, from: { chat: CHAT, kind: "chat" } }).gesture,
    ).not.toBe("newWindow");
  });

  it("keeps Open in New Tab from a chat in front", () => {
    expect(
      inGroup({ from: { chat: CHAT, kind: "chat" }, gesture: "newTab" }),
    ).toEqual({ from: { chat: CHAT, kind: "chat" }, gesture: "newTab" });
  });

  it.each<[string, OpenAsk, ReturnType<typeof gestureOf>]>([
    ["a plain click", {}, "click"],
    ["a Cmd-click or a middle click", { gesture: "background" }, "background"],
    ["Open in New Tab", { gesture: "newTab" }, "newTab"],
    ["a Shift-click", { gesture: "newWindow" }, "newTab"],
  ])("reads %s as its gesture", (_label, options, gesture) => {
    expect(gestureOf(options)).toBe(gesture);
  });

  it("brings a Shift-click's tab up", () => {
    expect(inGroup({ gesture: "newWindow" })).toEqual({ gesture: "newTab" });
  });

  it.each(GESTURES)(
    "%s opens a page as a tab of the group up",
    (_label, gesture) => {
      expect(pagePlacementOf(inGroup(gesture), inChat(OWN_PAGE)).kind).not.toBe(
        "new-group",
      );
    },
  );

  it.each(GESTURES)(
    "%s opens a screen as a tab of the group up",
    (_label, gesture) => {
      expect(
        screenPlacementOf("/activity", inGroup(gesture), inChat(SCREEN)).kind,
      ).not.toBe("new-group");
    },
  );
});

describe("where a chat opened inside the window goes", () => {
  const beside: AskedPlace = { after: "chat-tab", group: CHAT, isBeside: true };
  const after: AskedPlace = { after: "page-tab", group: CHAT, isBeside: false };
  it.each<
    [string, OpenAsk, AskedPlace | undefined, PlacementContext, Placement]
  >([
    [
      "clicked in a chat: from it, leaving the group where it is",
      { from: { chat: OTHER, kind: "chat" } },
      beside,
      inChat(SCREEN),
      { bringUp: false, kind: "beside", place: beside },
    ],
    [
      "from a tab that opens nothing beside it: right after it",
      { from: { chat: OTHER, kind: "chat" } },
      after,
      inChat(SCREEN),
      { bringUp: false, kind: "after", place: after, up: true },
    ],
    [
      "from a chip, ⌘K or the omnibar: after the tab up",
      {},
      undefined,
      inChat(SCREEN),
      { behind: false, kind: "new-tab" },
    ],
    [
      "from a blank New Tab: in its place",
      {},
      undefined,
      inChat(FRESH),
      { kind: "navigate-up" },
    ],
    [
      "from a blank New Tab, in a new tab when asked",
      { gesture: "newTab" },
      undefined,
      inChat(FRESH),
      { behind: false, kind: "new-tab" },
    ],
    [
      "the Chats list's Cmd-click: after the tab up, behind",
      { gesture: "background" },
      undefined,
      inChat(SCREEN),
      { behind: true, kind: "new-tab" },
    ],
    [
      "Open in New Tab Group: a group, as the menu says",
      { gesture: "newGroup" },
      beside,
      inChat(SCREEN),
      { into: "group", kind: "menu" },
    ],
    [
      "with no group up: a group of its own, having nowhere else",
      {},
      undefined,
      NO_GROUP,
      { kind: "new-group" },
    ],
  ])("%s", (_label, asked, place, context, expected) => {
    expect(placementOf({ kind: "chat" }, asked, place, context)).toEqual(
      expected,
    );
  });
});

describe("what a chat asks for beside it", () => {
  const beside: AskedPlace = {
    after: "chat-tab",
    group: OTHER,
    isBeside: true,
  };
  const after: AskedPlace = {
    after: "page-tab",
    group: OTHER,
    isBeside: false,
  };
  const fromChat = { chat: OTHER, kind: "chat" } as const;
  it.each<[string, OpenAsk, AskedPlace, Placement]>([
    [
      "a click: beside it, its group brought up",
      { from: fromChat },
      beside,
      { bringUp: true, kind: "beside", place: beside },
    ],
    [
      "a Cmd-click: beside it, its group left where it is",
      { from: fromChat, gesture: "background" },
      beside,
      { bringUp: false, kind: "beside", place: beside },
    ],
    [
      "a click from a tab that opens nothing beside it: up right after it",
      { from: fromChat },
      after,
      { bringUp: true, kind: "after", place: after, up: true },
    ],
    [
      "a Cmd-click from a tab that opens nothing beside it: behind, right after it",
      { from: fromChat, gesture: "background" },
      after,
      { bringUp: false, kind: "after", place: after, up: false },
    ],
  ])("%s", (_label, asked, place, expected) => {
    expect(
      placementOf({ kind: "page" }, asked, place, inChat(OWN_PAGE)),
    ).toEqual(expected);
  });

  it("a plain click in a tab of a group not on screen: right after it, behind", () => {
    expect(
      placementOf(
        { href: "/activity", kind: "screen" },
        { from: { kind: "tab", tab: "page-tab" } },
        after,
        inChat(SCREEN),
      ),
    ).toEqual({ bringUp: false, kind: "after", place: after, up: false });
  });

  it("leaves a screen no group stands at to the window", () => {
    expect(
      placementOf(
        { href: "/chats/", kind: "screen" },
        { from: fromChat },
        beside,
        inChat(SCREEN),
      ).kind,
    ).not.toBe("beside");
  });
});

describe("what the app opens beside the tab up", () => {
  it.each<[string, OpenAsk, PlacementContext, unknown]>([
    [
      "from a blank New Tab: takes the tab over",
      { gesture: "browserPage" },
      inChat(FRESH),
      { kind: "navigate-up" },
    ],
    [
      "from a tab with something in it: a new tab after it",
      { gesture: "browserPage" },
      inChat(SCREEN),
      { behind: false, kind: "new-tab" },
    ],
    [
      "from a page: a new tab after it",
      { gesture: "browserPage" },
      inChat(OWN_PAGE),
      { behind: false, kind: "new-tab" },
    ],
    [
      "with no group up: a window tab",
      { gesture: "browserPage" },
      NO_GROUP,
      { kind: "new-group" },
    ],
    [
      "Open in New Tab from a blank New Tab: still a new tab",
      { gesture: "newTab" },
      inChat(FRESH),
      { behind: false, kind: "new-tab" },
    ],
    [
      "a Cmd-click from a blank New Tab: still a tab behind",
      { gesture: "background" },
      inChat(FRESH),
      { behind: true, kind: "new-tab" },
    ],
  ])("%s", (_label, asked, context, expected) => {
    expect(
      screenPlacementOf(
        "/settings/general",
        reuseBlankOf(asked, context),
        context,
      ),
    ).toEqual(expected);
  });

  it("leaves a menu's place as picked", () => {
    expect(reuseBlankOf({ gesture: "split" }, inChat(FRESH))).toEqual({
      gesture: "split",
    });
  });
});
