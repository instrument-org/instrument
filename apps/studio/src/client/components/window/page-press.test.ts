import { type WindowTab } from "@/shared/window/window-tab";
import { browserTargetOf, StoreId } from "@instrument-org/workspace/client";
import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  pageCoverNow,
  pagesToSwap,
  pressedAhead,
  type PressFacts,
  selectPressedTab,
} from "./page-press";
import { visitIdOf } from "@/shared/window/tab-history";

const pool = vi.hoisted(() => ({
  canShow: true,
  hasFailedLoad: false,
  isShown: true,
  onSettled: undefined as ((isSwitched: boolean) => void) | undefined,
}));
vi.mock("@/client/lib/browser-pool", () => ({
  canShowInPlaceOf: () => pool.canShow,
  hasFailedLoad: () => pool.hasFailedLoad,
  showInPlaceOf: (
    _arriving: string,
    _leaving: string,
    { onSettled }: { onSettled: (isSwitched: boolean) => void },
  ) => {
    pool.onSettled = onSettled;
    return pool.isShown;
  },
}));

vi.mock("@/client/rpc/client", async () => {
  const live = (name: string) => ({
    experimental_liveOptions: () => ({ queryKey: [name] }),
  });
  return {
    rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
      browser: {
        live: {
          certificateRequests: live("certificateRequests"),
          pageDialogs: live("pageDialogs"),
          pageHangs: live("pageHangs"),
          screenShares: live("screenShares"),
          signIns: live("signIns"),
        },
      },
    }),
  };
});

const page = (url: string): WindowTab => ({
  group: "g1",
  id: StoreId.newTabId(),
  kind: "page",
  openedAt: 0,
  url,
});
const arriving = page("https://example.com/");
const leaving = page("https://example.org/");
const swapping: PressFacts = {
  arriving,
  cover: "none",
  isBeneath: false,
  isEmulated: false,
  isSideUp: true,
  leaving,
};

describe("pagesToSwap", () => {
  it("swaps a page tab pressed from the page up on the side the slot is in", () => {
    expect(pagesToSwap(swapping)).toEqual({ arriving, leaving });
  });

  it.each<{ case: string; facts: Partial<PressFacts> }>([
    { case: "the side has no keyboard", facts: { isSideUp: false } },
    {
      case: "the window waits beneath a carried tab",
      facts: { isBeneath: true },
    },
    {
      case: "the pressed page is viewed as a device",
      facts: { isEmulated: true },
    },
    { case: "a notice covers the pressed page", facts: { cover: "dialog" } },
    {
      case: "what covers the pressed page is not known yet",
      facts: { cover: undefined },
    },
    {
      case: "the pressed tab is no page",
      facts: {
        arriving: { group: "g1", href: "/g1/chats", id: "s1", kind: "screen" },
      },
    },
    {
      case: "the tab up is no page",
      facts: {
        leaving: { group: "g1", href: "/g1/chats", id: "s1", kind: "screen" },
      },
    },
    { case: "the pressed tab is the one up", facts: { leaving: arriving } },
    {
      case: "the pressed page is a file's",
      facts: { arriving: page("file:///tmp/a.html") },
    },
    {
      case: "the page up is a file's",
      facts: { leaving: page("file:///tmp/a.html") },
    },
  ])("leaves it to the render when $case", ({ facts }) => {
    expect(pagesToSwap({ ...swapping, ...facts })).toBeUndefined();
  });
});

describe("pageCoverNow", () => {
  const target = browserTargetOf(visitIdOf(arriving));
  const other = browserTargetOf(visitIdOf(leaving));
  const none = {
    certificateRequests: [],
    pageDialogs: [],
    pageHangs: [],
    screenShares: [],
    signIns: [],
  };
  const cached = (lists: Readonly<Record<string, readonly unknown[]>>) => {
    const queries = new QueryClient();
    for (const [name, list] of Object.entries(lists)) {
      queries.setQueryData([name], list);
    }
    return queries;
  };

  beforeEach(() => {
    pool.hasFailedLoad = false;
  });

  it.each<{
    case: string;
    expected: ReturnType<typeof pageCoverNow>;
    hasFailedLoad?: boolean;
    lists: Record<string, unknown[]>;
  }>([
    {
      case: "a sign-in waits on it",
      expected: "asking",
      lists: { ...none, signIns: [{ targetId: target }] },
    },
    {
      case: "its own alert waits on it",
      expected: "dialog",
      lists: { ...none, pageDialogs: [{ targetId: target }] },
    },
    {
      case: "it stopped answering",
      expected: "hang",
      lists: { ...none, pageHangs: [target] },
    },
    {
      case: "its load failed",
      expected: "loadError",
      hasFailedLoad: true,
      lists: none,
    },
    {
      case: "only another page asks",
      expected: "none",
      lists: {
        ...none,
        certificateRequests: [{ targetId: other }],
        pageHangs: [other],
      },
    },
    {
      case: "a list was never read",
      expected: undefined,
      lists: { certificateRequests: [], signIns: [] },
    },
  ])("says $expected when $case", ({ expected, hasFailedLoad, lists }) => {
    pool.hasFailedLoad = hasFailedLoad ?? false;
    expect(pageCoverNow(cached(lists), target)).toBe(expected);
  });
});

describe("selectPressedTab", () => {
  let selected = false;
  const marks: boolean[] = [];
  const press = (facts: { isUp?: boolean } = {}) => {
    const leavingScreen = { inert: false };
    selectPressedTab({
      isUp: () => selected && facts.isUp !== false,
      layoutWidth: undefined,
      leavingScreen,
      markChosen: (isChosen) => {
        marks.push(isChosen);
      },
      select: () => {
        selected = true;
      },
      swap: pagesToSwap(swapping),
    });
    return leavingScreen;
  };

  beforeEach(() => {
    selected = false;
    marks.length = 0;
    Object.assign(pool, {
      canShow: true,
      hasFailedLoad: false,
      isShown: true,
      onSettled: undefined,
    });
  });

  it("draws the pressed tab chosen with its page up, and leaves a switch that held to the strip", () => {
    const leavingScreen = press();
    expect(selected).toBe(true);
    expect(leavingScreen.inert).toBe(true);
    expect(marks).toEqual([true]);

    // The window's page can settle a commit before the strip draws the
    // arriving tab up, so the strip keeps it chosen until it does.
    pool.onSettled?.(true);
    expect(leavingScreen.inert).toBe(false);
    expect(marks).toEqual([true]);
  });

  it("draws the tab up again when a render undoes the press", () => {
    const leavingScreen = press();
    pool.onSettled?.(false);
    expect(leavingScreen.inert).toBe(false);
    expect(marks).toEqual([true, false]);
  });

  it.each([
    {
      case: "the pool cannot put the page up",
      facts: {},
      pooled: { canShow: false },
    },
    {
      case: "the pool refuses the swap",
      facts: {},
      pooled: { isShown: false },
    },
    {
      case: "the tabs refuse the selection",
      facts: { isUp: false },
      pooled: {},
    },
  ])("leaves the strip to the render when $case", ({ facts, pooled }) => {
    Object.assign(pool, pooled);
    const leavingScreen = press(facts);
    expect(selected).toBe(true);
    expect(leavingScreen.inert).toBe(false);
    expect(marks).toEqual([]);
  });
});

describe("pressedAhead", () => {
  const pressed = { from: "a", id: "b" };

  it.each([
    { case: "a press is ahead of the render", expected: "b", up: "a" },
    {
      case: "the render drew the pressed tab up",
      expected: undefined,
      up: "b",
    },
    { case: "the render drew another tab up", expected: undefined, up: "c" },
  ])("says $expected when $case", ({ expected, up }) => {
    expect(pressedAhead(pressed, up)).toBe(expected);
  });

  it("says none with no press waiting", () => {
    expect(pressedAhead(undefined, "a")).toBeUndefined();
  });
});
