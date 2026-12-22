import { type TabsModel, TabIdSchema } from "@/shared/tabs";
import { tabHostReads } from "@instrument-org/workspace/electron";
import { type TabHostState } from "@instrument-org/workspace/workspace-host-protocol";
import { describe, expect, it } from "vitest";

import {
  type WindowForChats,
  windowForChatAmong,
  windowsOfChats,
} from "./chat-windows";

const HOME = "/Users/mac-user";

function strip(pathnames: string[], up = 0): TabsModel {
  const tabs = pathnames.map((pathname, at) => ({
    id: TabIdSchema.parse(`t${at.toString()}`),
    pathname,
  }));
  return { recentlyClosed: [], selectedId: tabs[up]?.id ?? null, tabs };
}

/** A window, by its web contents, as the test changes it. */
interface FakeWindow {
  hears: boolean;
  id: number;
  listed: string[];
  strip: TabsModel;
}

const GROUPED = [
  { group: "g2", href: "/chats/c2", id: "a" },
  { group: "g4", href: "/chats/c4", id: "b" },
  { group: "g5", href: "/chats/c5", id: "c" },
];

/** The windows as `appWindowForChat` reads them, the one in front first. */
function asRead(windows: readonly FakeWindow[]): WindowForChats<number>[] {
  return windows.map((window) => ({
    hears: window.hears,
    listed: () => window.listed,
    strip: () => window.strip,
    window: window.id,
  }));
}

/** The host's read of `windowForChat`, from the state main would send for `windows`. */
function mirrored(windows: readonly FakeWindow[]) {
  const { frontWindow, windowOfChat } = windowsOfChats(
    asRead(windows),
    () => GROUPED,
    HOME,
  );
  const state: TabHostState = {
    tabs: {
      tabOfChat: {},
      tabless: [],
      windowOfChat: Object.fromEntries(windowOfChat),
      ...(frontWindow === undefined ? {} : { frontWindow }),
    },
  };
  return tabHostReads({ current: () => state }).windowForChat;
}

describe("the window each chat's asks go to, as the host reads it", () => {
  it("answers as main does across a window opening, coming to the front, changing route and closing", () => {
    const chats = ["c1", "c2", "c3", "c4", "c5", "c6", undefined];
    const steps: [string, FakeWindow[]][] = [];
    const first: FakeWindow = {
      hears: true,
      id: 1,
      listed: ["g2"],
      strip: strip(["/chats/c1", "/chats/c6"]),
    };
    steps.push(["none open", []]);
    steps.push(["one open", [first]]);
    // Its page has yet to hear the command stream.
    const second: FakeWindow = {
      hears: false,
      id: 2,
      listed: ["g4", "g5"],
      strip: strip(["/apps", "/chats?group=g5"], 1),
    };
    steps.push(["a second opening", [second, first]]);
    const hearing = { ...second, hears: true };
    steps.push(["the second hearing", [hearing, first]]);
    steps.push(["the first in front", [first, hearing]]);
    steps.push([
      "the first listing the group the second has up",
      [{ ...first, listed: ["g2", "g5"] }, hearing],
    ]);
    const behind = { ...first, strip: strip(["/chats/c1", "/chats/c6"], 1) };
    steps.push(["a route change in the first", [behind, hearing]]);
    const routed = { ...hearing, strip: strip(["/chats/c1", "/apps"]) };
    steps.push(["a route change in the second", [behind, routed]]);
    steps.push(["the first closed", [routed]]);

    for (const [, windows] of steps) {
      const read = mirrored(windows);
      for (const chat of chats) {
        expect({ chat, window: read(chat) }).toEqual({
          chat,
          window: windowForChatAmong(
            chat,
            asRead(windows),
            () => GROUPED,
            HOME,
          ),
        });
      }
    }
    // The steps reach every way a chat's window is found.
    expect(
      steps.map(([step, windows]) => [
        step,
        chats.map((chat) => mirrored(windows)(chat)),
      ]),
    ).toEqual([
      [
        "none open",
        [
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
        ],
      ],
      ["one open", [1, 1, 1, 1, 1, 1, 1]],
      ["a second opening", [1, 1, 1, 1, 1, 1, 1]],
      ["the second hearing", [1, 1, 2, 2, 2, 1, 2]],
      ["the first in front", [1, 1, 1, 2, 2, 1, 1]],
      ["the first listing the group the second has up", [1, 1, 1, 2, 2, 1, 1]],
      ["a route change in the first", [1, 1, 1, 2, 2, 1, 1]],
      ["a route change in the second", [2, 1, 1, 2, 2, 1, 1]],
      ["the first closed", [2, 2, 2, 2, 2, 2, 2]],
    ]);
  });
});
