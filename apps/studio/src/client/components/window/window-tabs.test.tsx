import { BROWSER_HREF } from "@/shared/window/window-tab";
import {
  deleteGroupTabRouter,
  getGroupTabRouter,
  setGroupTabRouter,
} from "@/client/lib/group-tab-router-registry";
import { type TabRouter } from "@/client/lib/tab-router";
import {
  pruneTabRouters,
  setTabRouter,
} from "@/client/lib/tab-router-registry";
import { TabIdSchema } from "@/shared/tabs";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { createMemoryHistory } from "@tanstack/react-router";
import { act, renderHook } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { type ReactNode } from "react";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import { seedAppTabsAtom } from "./app-tabs";
import { seedWindowTabGroupsAtom } from "./open-groups";
import {
  glintingNewChatTabsAtom,
  groupOnScreenAtom,
  seedWindowTabsAtom,
  useAgentTabLinks,
  useWindowTabs,
  windowTabsAtom,
} from "./window-tabs";
import {
  closeTab,
  openInGroup,
  type WindowTabs,
} from "@/shared/window/tab-model";
import { newChatHref } from "@/shared/window/window-href";

const CHAT = ChatIdSchema.parse("2026-10-01-roofer");
const GROUP = "group:1";
const OTHER = "group:2";
/** The window's tab standing on a group, as `groupHref` addresses it. */
const ON_GROUP = `/chats?group=${encodeURIComponent(GROUP)}`;

const TAB = TabIdSchema.parse("tab");

/** A window whose tab up stands at an address, and its tabs as a component reads them. */
function at(pathname: string) {
  const store = createStore();
  const { result } = renderHook(() => useWindowTabs(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <Provider store={store}>{children}</Provider>
    ),
  });
  // Once mounted, since mounting reads the tabs back from storage.
  act(() => {
    store.set(seedAppTabsAtom, {
      recentlyClosed: [],
      selectedId: TAB,
      tabs: [{ id: TAB, pathname }],
    });
  });
  return { result, store };
}

describe("the group on screen", () => {
  it.each([
    ["a group", ON_GROUP, GROUP],
    ["a chat asked for by its address", `/chats/${CHAT}`, undefined],
    ["the inbox alone", "/chats", undefined],
    ["a screen that is its own route", "/files", undefined],
  ])("is the one %s stands on", (_case, pathname, expected) => {
    const { result, store } = at(pathname);
    expect(store.get(groupOnScreenAtom)).toBe(expected);
    expect(result.current.groupOnScreen).toBe(expected);
  });
});

describe("the group on screen as the tab's router moves", () => {
  it("is the group the router went to before its route resolves, for what opens there too", () => {
    const history = createMemoryHistory({ initialEntries: [ON_GROUP] });
    setTabRouter(TAB, { history } as unknown as TabRouter);
    onTestFinished(() => {
      pruneTabRouters(new Set());
    });
    const { result, store } = at(ON_GROUP);

    // The router has moved; its route has not resolved, so the tab still
    // stands where it was.
    act(() => {
      history.replace(`/chats?group=${encodeURIComponent(OTHER)}`);
    });
    let opened: string | undefined;
    act(() => {
      opened = result.current.openScreen(BROWSER_HREF);
    });

    expect(store.get(groupOnScreenAtom)).toBe(OTHER);
    expect(store.get(windowTabsAtom).activeByGroup).toEqual({
      [OTHER]: opened,
    });
  });
});

describe("opening into a group", () => {
  it("brings a screen up in the group on screen, and leaves one opened into another group waiting there", () => {
    const { result, store } = at(ON_GROUP);
    let here: string | undefined;
    act(() => {
      here = result.current.openScreen(BROWSER_HREF);
      result.current.openScreen(BROWSER_HREF, { group: OTHER });
    });
    expect(result.current.active?.id).toBe(here);
    expect(store.get(windowTabsAtom).activeByGroup).toEqual({ [GROUP]: here });
    expect(store.get(windowTabsAtom).activeByGroup).not.toHaveProperty(OTHER);
  });

  it("sees, within one tick, what the change before it did", () => {
    const { result } = at(ON_GROUP);
    let first: string | undefined;
    let second: string | undefined;
    act(() => {
      first = result.current.openOrFocusScreen("/apps");
      second = result.current.openOrFocusScreen("/apps");
    });
    expect(second).toBe(first);
    expect(result.current.tabs).toHaveLength(1);
  });

  it.each([
    ["a part of Settings", "/settings/general", "/settings/providers", true],
    ["another debug page", "/debug/billing", "/debug/app-states", true],
    ["Apps from a category", "/apps?show=mail", "/apps", true],
    [
      "Files, left in its own layout",
      "/files?path=&root=~&view=columns",
      "/files?path=&root=~&view=list",
      false,
    ],
  ])("takes the tab found to %s", (_case, stood, asked, walks) => {
    const { result } = at(ON_GROUP);
    let first: string | undefined;
    let second: string | undefined;
    act(() => {
      first = result.current.openOrFocusScreen(stood);
    });
    act(() => {
      second = result.current.openOrFocusScreen(asked);
    });
    expect(second).toBe(first);
    expect(
      result.current.tabs.map((tab) => tab.kind === "screen" && tab.href),
    ).toEqual([walks ? asked : stood]);
  });

  it("walks a screen tab up to another screen by its own router, keeping it", () => {
    const { result } = at(ON_GROUP);
    let id: string | undefined;
    act(() => {
      id = result.current.openScreen(BROWSER_HREF);
    });
    if (id === undefined) {
      throw new Error("no screen tab opened");
    }
    // The tabs walk a screen tab by its router's history alone, so a router
    // with just that stands in for one over the app's whole route tree, which
    // would cost this file most of its import time.
    const load = vi.fn(() => Promise.resolve());
    const router = {
      history: createMemoryHistory({ initialEntries: [BROWSER_HREF] }),
      latestLocation: { href: BROWSER_HREF },
      load,
    } as unknown as TabRouter;
    setGroupTabRouter(id, router);
    act(() => {
      result.current.navigateScreen("/apps");
    });
    // Its screen is not drawn, so nothing else loads the address.
    expect(load).toHaveBeenCalledOnce();
    expect(getGroupTabRouter(id)).toBe(router);
    expect(router.history.location.pathname).toBe("/apps");
    expect(router.history.length).toBe(2);
    deleteGroupTabRouter(id);
  });
});

describe("a new chat tab opened", () => {
  it("marks nothing for its composer's glint, which only a new tab or New asks for", () => {
    const { result, store } = at(ON_GROUP);
    act(() => {
      result.current.openScreen(newChatHref(), { select: true });
      result.current.openScreen(newChatHref(), { select: true });
    });
    expect(store.get(glintingNewChatTabsAtom).size).toBe(0);
  });
});

describe("what an agent has main change, which knows none of the window's links", () => {
  const page = (id: string) => ({
    group: GROUP,
    id,
    kind: "page" as const,
    openedAt: 1,
  });
  /** A window on a group of three pages, the second up, and main's word of a change to them. */
  function windowOnPages() {
    const { result, store } = at(ON_GROUP);
    renderHook(
      () => {
        useAgentTabLinks();
      },
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <Provider store={store}>{children}</Provider>
        ),
      },
    );
    act(() => {
      store.set(seedWindowTabGroupsAtom, [GROUP]);
      store.set(seedWindowTabsAtom, {
        activeByGroup: { [GROUP]: "b" },
        tabs: [page("a"), page("b"), page("c")],
      });
    });
    const inMain = (change: (state: WindowTabs) => WindowTabs) => {
      const { openers, ...tabs } = store.get(windowTabsAtom);
      act(() => {
        store.set(seedWindowTabsAtom, { ...change(tabs), openers });
      });
    };
    return {
      inMain,
      result,
      up: () => store.get(windowTabsAtom).activeByGroup[GROUP],
    };
  }

  it("goes back to the tab the person was on as a page opened over it closes", () => {
    const { inMain, result, up } = windowOnPages();
    inMain((state) =>
      openInGroup(state, page("agents"), { group: GROUP, select: true }),
    );
    expect(up()).toBe("agents");
    act(() => {
      result.current.close("agents");
    });
    expect(up()).toBe("b");
  });

  it("brings back the tab the person was on as a tab opened over it is closed for an agent", () => {
    const { inMain, result, up } = windowOnPages();
    act(() => {
      result.current.openIn(page("last"), { group: GROUP, select: true });
    });
    inMain((state) => closeTab(state, "last"));
    expect(up()).toBe("b");
  });

  it.each<[string, readonly string[], readonly string[]]>([
    ["behind the one up", ["first"], ["second"]],
    ["with the one up", ["second", "first"], []],
  ])("goes back past a tab closed for an agent %s", (_, forAgent, own) => {
    const { inMain, result, up } = windowOnPages();
    for (const id of ["first", "second"]) {
      act(() => {
        result.current.openIn(page(id), { group: GROUP, select: true });
      });
    }
    inMain((state) => forAgent.reduce((next, id) => closeTab(next, id), state));
    for (const id of own) {
      act(() => {
        result.current.close(id);
      });
    }
    expect(up()).toBe("b");
  });

  it.each<
    [string, ((tabs: ReturnType<typeof useWindowTabs>) => void)[], string]
  >([
    [
      "a tab the person picked closes onto its neighbor",
      [
        ({ select }) => {
          select("a");
        },
        ({ select }) => {
          select("c");
        },
        ({ close }) => {
          close("c");
        },
      ],
      "b",
    ],
    [
      "a new tab the person left closes onto its neighbor",
      [
        ({ openIn }) => {
          openIn(page("new"), {
            from: { reason: "newTab" },
            group: GROUP,
            select: true,
          });
        },
        ({ select }) => {
          select("b");
        },
        ({ select }) => {
          select("new");
        },
        ({ close }) => {
          close("new");
        },
      ],
      "c",
    ],
    [
      "a close onto a tab named goes to that one",
      [
        ({ openIn }) => {
          openIn(page("up"), { group: GROUP, select: true });
        },
        ({ openIn }) => {
          openIn(page("behind"), {
            from: { reason: "link", tab: "up" },
            group: GROUP,
          });
        },
        ({ close }) => {
          close("up", { up: "a" });
        },
      ],
      "a",
    ],
  ])("leaves the window's own changes as they are: %s", (_, steps, next) => {
    const { result, up } = windowOnPages();
    for (const step of steps) {
      act(() => {
        step(result.current);
      });
    }
    expect(up()).toBe(next);
  });
});

describe("the tab groups kept on this computer", () => {
  /** A group of two sides as `tab-groups.v4` keeps it, the keyboard on the right. */
  const MEMBER = {
    focused: 1,
    pinned: true,
    project: "travel",
    share: 0.4,
    sides: [
      {
        tabs: [
          { id: "tab_1", kind: "page", openedAt: 1 },
          { id: "tab_2", kind: "page", openedAt: 2 },
        ],
        up: "tab_2",
      },
      { tabs: [{ href: "/chats", id: "tab_3", kind: "screen" }], up: "tab_3" },
    ],
  };

  it("are read in the v3 shape, nothing an earlier key kept is read, and a change is asked of the main process", async () => {
    vi.resetModules();
    const set = vi.fn();
    const askTabs = vi.fn();
    Object.defineProperty(window, "api", {
      configurable: true,
      value: {
        keptState: {
          initial: {
            groups: {
              "tab-groups.v2/group_b": {
                active: "tab_9",
                tabs: [{ group: "group_b", id: "tab_9", kind: "page" }],
              },
              "tab-groups.v4/group_a": MEMBER,
            },
          },
          askTabs,
          onChange: () => () => {},
          onTabsChanged: () => () => {},
          set,
        },
      },
    });
    const { useWindowTabs: use, windowTabsAtom: read } =
      await import("./window-tabs");
    const store = createStore();

    expect(store.get(read)).toEqual({
      activeByGroup: { group_a: "tab_3" },
      besideByGroup: { group_a: "tab_2" },
      groups: { group_a: { pinned: true, project: "travel", share: 0.4 } },
      openers: { openers: {}, sources: {} },
      tabs: [
        { group: "group_a", id: "tab_1", kind: "page", openedAt: 1 },
        { group: "group_a", id: "tab_2", kind: "page", openedAt: 2 },
        {
          group: "group_a",
          href: "/chats",
          id: "tab_3",
          kind: "screen",
          side: 1,
        },
      ],
    });

    const { result } = renderHook(() => use(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <Provider store={store}>{children}</Provider>
      ),
    });
    act(() => {
      result.current.setGroupOwn("group_a", { share: 0.5 });
    });

    // The main process keeps the tabs, and writes what the change makes of
    // them (`tab-service.test.ts`).
    expect(set).not.toHaveBeenCalled();
    expect(askTabs.mock.calls).toEqual([
      [
        expect.objectContaining({
          command: { args: ["group_a", { share: 0.5 }], op: "withGroupOwn" },
        }),
      ],
    ]);
    Reflect.deleteProperty(window, "api");
    vi.resetModules();
  });

  it("keeps every tab of a group a later layout kept with three sides, past the second on the right", async () => {
    vi.resetModules();
    Object.defineProperty(window, "api", {
      configurable: true,
      value: {
        keptState: {
          initial: {
            groups: {
              "tab-groups.v4/group_a": {
                focused: 2,
                sides: [
                  { tabs: [{ id: "tab_1", kind: "page" }], up: "tab_1" },
                  { tabs: [{ id: "tab_2", kind: "page" }], up: "tab_2" },
                  { tabs: [{ id: "tab_3", kind: "page" }], up: "tab_3" },
                ],
              },
            },
          },
          askTabs: vi.fn(),
          onChange: () => () => {},
          onTabsChanged: () => () => {},
          set: vi.fn(),
        },
      },
    });
    const { windowTabsAtom: read } = await import("./window-tabs");

    expect(createStore().get(read).tabs).toEqual([
      { group: "group_a", id: "tab_1", kind: "page" },
      { group: "group_a", id: "tab_2", kind: "page", side: 1 },
      { group: "group_a", id: "tab_3", kind: "page", side: 1 },
    ]);
    Reflect.deleteProperty(window, "api");
    vi.resetModules();
  });
});
