import { type TabVisit, type WindowTab } from "@/shared/window/window-tab";
import { describe, expect, it } from "vitest";

import { type StepDirection, stepOf, stepStackOf } from "./tab-steps";

const SCREEN: WindowTab = {
  history: { entries: ["/files", "/apps", "/browser"], index: 1 },
  href: "/apps",
  id: "s",
  kind: "screen",
};
const PAGE: WindowTab = {
  id: "p",
  kind: "page",
  openedAt: 0,
  url: "https://example.com",
};
const HOME: TabVisit = { href: "/browser", kind: "screen", visitId: "home" };
const PAGE_VISIT: TabVisit = {
  kind: "page",
  openedAt: 0,
  url: "https://example.com",
  visitId: "p",
};

const NO_HISTORY = { canGoBack: false, canGoForward: false };
const FULL_HISTORY = { canGoBack: true, canGoForward: true };

describe("which history a step walks", () => {
  it.each<
    [
      string,
      WindowTab | undefined,
      Parameters<typeof stepStackOf>[1],
      StepDirection,
      ReturnType<typeof stepOf>,
    ]
  >([
    [
      "a page's own history first",
      PAGE,
      { guest: FULL_HISTORY },
      "back",
      "guest",
    ],
    [
      "the tab's visits from a page's first entry",
      { ...PAGE, past: [HOME] },
      { guest: NO_HISTORY },
      "back",
      "visits",
    ],
    [
      "the tab a link was in, past the tab's start",
      PAGE,
      { guest: NO_HISTORY, hasOpener: true },
      "back",
      "opener",
    ],
    [
      "the tab's visits ahead of the tab a link was in",
      { ...PAGE, past: [HOME] },
      { guest: NO_HISTORY, hasOpener: true },
      "back",
      "visits",
    ],
    [
      "nothing past a page whose guest is not here to say its history",
      PAGE,
      { guest: undefined, hasOpener: true },
      "back",
      undefined,
    ],
    [
      "the group it was opened from, past the start of a group's one tab",
      { ...SCREEN, history: { entries: ["/settings/general"], index: 0 } },
      { guest: undefined, returnsToGroup: true },
      "back",
      "group",
    ],
    [
      "the screen's own history ahead of the group it was opened from",
      SCREEN,
      { guest: undefined, returnsToGroup: true },
      "back",
      "screen",
    ],
    [
      "nothing forward to the group it was opened from",
      { ...SCREEN, history: { entries: ["/settings/general"], index: 0 } },
      { guest: undefined, returnsToGroup: true },
      "forward",
      undefined,
    ],
    [
      "nothing forward to the tab a link was in",
      PAGE,
      { guest: NO_HISTORY, hasOpener: true },
      "forward",
      undefined,
    ],
    [
      "nothing from a file opened from outside, at its start with no opener",
      {
        history: { entries: ["/files?file=/a.html"], index: 0 },
        href: "/files?file=/a.html",
        id: "f",
        kind: "screen",
      },
      { guest: NO_HISTORY },
      "back",
      undefined,
    ],
    [
      "nothing from a page with no history and nothing behind it",
      PAGE,
      { guest: NO_HISTORY },
      "back",
      undefined,
    ],
    [
      "nothing of a page's own before its guest has attached",
      { ...PAGE, future: [HOME] },
      { guest: undefined },
      "forward",
      "visits",
    ],
    [
      "a screen's own history back",
      SCREEN,
      { guest: undefined },
      "back",
      "screen",
    ],
    [
      "a screen's own history forward",
      SCREEN,
      { guest: undefined },
      "forward",
      "screen",
    ],
    [
      "the page a screen draws in a file's viewer before the screen's own history",
      SCREEN,
      { guest: FULL_HISTORY },
      "back",
      "guest",
    ],
    [
      "the screen's own history from the first entry of the page it draws",
      SCREEN,
      { guest: NO_HISTORY },
      "back",
      "screen",
    ],
    [
      "the tab's visits at the end of a screen's own history",
      {
        ...SCREEN,
        history: { entries: ["/files", "/apps", "/browser"], index: 2 },
        future: [PAGE_VISIT],
      },
      { guest: undefined },
      "forward",
      "visits",
    ],
  ])("steps %s", (_case, tab, context, direction, expected) => {
    expect(stepOf(stepStackOf(tab, context), direction)).toBe(expected);
  });
});
