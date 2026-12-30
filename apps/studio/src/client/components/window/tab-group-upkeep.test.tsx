import { newChatBoxesAtom } from "@/client/drafts/new-chat-box";
import { type TabRouter } from "@/client/lib/tab-router";
import { setTabRouter } from "@/client/lib/tab-router-registry";
import { TabIdSchema } from "@/shared/tabs";
import { type ChatId } from "@instrument-org/workspace/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory } from "@tanstack/react-router";
import { act, renderHook } from "@testing-library/react";
import { createStore, Provider, useAtomValue, useSetAtom } from "jotai";
import { type ReactNode, useSyncExternalStore } from "react";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import { seedAppTabsAtom } from "./app-tabs";
import { groupToStepBackTo, openedGroupsAtom } from "./group-return";
import { sidebarRowOrderAtom, sidebarWellGroupsAtom } from "./held-chord-hints";
import { useAppTabs } from "./use-app-tabs";
import { useScreenWays } from "./use-screen-ways";
import { seedWindowTabGroupsAtom, windowTabGroupsAtom } from "./open-groups";
import {
  type TabGroup,
  useGroupArrivals,
  useTabGroupActions,
  useTabGroupUpkeep,
} from "./tab-groups";
import { fileHref } from "@/shared/computer-href";
import { groupHref, matchScreen } from "@/shared/window/window-href";
import {
  groupLayoutOf,
  projectPageOf,
  selectedTabIn,
  tabsIn,
  type WindowTabs,
} from "@/shared/window/tab-model";
import {
  seedWindowTabsAtom,
  useWindowTabs,
  windowTabsAtom,
} from "./window-tabs";

vi.mock("@/client/lib/kept-state", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/client/lib/kept-state")>()),
  keptInOtherWindows: () => [],
}));

// Where Files starts is read from the computer's places, which no test here
// asks about.
vi.mock("@/client/hooks/use-files-start-href", () => ({
  useFilesStartHref: () => "/files?path=&root=~",
}));

// No other window lists a group.
const openNew = vi.hoisted(() =>
  vi.fn((_input: unknown) => Promise.resolve(true)),
);

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    window: {
      openNew: { call: openNew },
      live: {
        tabGroupsElsewhere: {
          experimental_liveOptions: () => ({
            queryFn: () => [],
            queryKey: ["tabGroupsElsewhere"],
          }),
        },
      },
    },
  }),
}));

const WINDOW_TAB = TabIdSchema.parse("window");
const GROUP = "group:a";
const CHAT_TAB = "tab_chat";
/** Where the window's tab stands before a test sends it anywhere: a chat's address no chat has, which upkeep leaves alone. */
const NOWHERE_YET = "/chats/not-a-chat";

/**
 * A window with one group, its chat up, and the window's tab under upkeep,
 * walked by a history of its own as the window's router walks it.
 */
function windowWithGroup() {
  const store = createStore();
  const history = createMemoryHistory({ initialEntries: [NOWHERE_YET] });
  // Only the history a step moves: no route is mounted here.
  setTabRouter(WINDOW_TAB, { history } as unknown as TabRouter);
  const { result } = renderHook(
    () => {
      const href = useSyncExternalStore(
        (changed) => history.subscribe(changed),
        () => history.location.href,
      );
      const open = (useAtomValue(windowTabGroupsAtom) ?? []).map(
        (group) =>
          ({
            group,
            kind: "tabs",
            pinned: store.get(windowTabsAtom).groups?.[group]?.pinned === true,
            title: "",
          }) satisfies TabGroup,
      );
      useTabGroupUpkeep(href, open);
      useGroupArrivals();
      const groups = useTabGroupActions();
      const tabs = useWindowTabs();
      return {
        groups,
        tabs,
        ways: useScreenWays({
          appTabs: useAppTabs(),
          draftWith: vi.fn(),
          groups,
          openAll: vi.fn(),
          openNamedPath: vi.fn(),
          openPage: vi.fn(),
          openScreen: vi.fn(),
          openTabs: vi.fn(),
          windowTabs: tabs,
        }),
        seed: useSetAtom(seedWindowTabsAtom),
      };
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={new QueryClient()}>
          <Provider store={store}>{children}</Provider>
        </QueryClientProvider>
      ),
    },
  );
  act(() => {
    store.set(seedAppTabsAtom, {
      recentlyClosed: [],
      selectedId: WINDOW_TAB,
      tabs: [{ id: WINDOW_TAB, pathname: NOWHERE_YET }],
    });
    store.set(seedWindowTabGroupsAtom, [GROUP]);
    result.current.seed({
      activeByGroup: { [GROUP]: CHAT_TAB },
      groups: {},
      tabs: [{ group: GROUP, href: "/chats", id: CHAT_TAB, kind: "screen" }],
    });
  });
  const tabsAt = (href: string) =>
    store
      .get(windowTabsAtom)
      .tabs.filter((tab) => tab.kind === "screen" && tab.href === href);
  return {
    actions: () => result.current.groups,
    tabs: () => result.current.tabs,
    ways: () => result.current.ways,
    seed: result.current.seed,
    history,
    store,
    tabsAt,
  };
}

describe("the window's tab at an address no screen answers", () => {
  const MISSING = "/removed-page?from=older-build";

  it("comes back from a launch as a tab of a group of its own, which the window stands on", () => {
    const { history, store, tabsAt } = windowWithGroup();
    act(() => {
      history.replace(MISSING);
    });
    const [tab] = tabsAt(MISSING);
    expect(tab).toBeDefined();
    expect(tab?.group).not.toBe(GROUP);
    expect(history.location.href).toBe(groupHref(tab?.group ?? ""));
    expect(store.get(windowTabGroupsAtom)).toEqual([tab?.group, GROUP]);
  });

  it("goes into the group the window stood on, sent there by a script", () => {
    const { history, tabsAt } = windowWithGroup();
    act(() => {
      history.replace(groupHref(GROUP));
    });
    act(() => {
      history.push(MISSING);
    });
    expect(tabsAt(MISSING)).toEqual([
      expect.objectContaining({ group: GROUP }),
    ]);
    expect(history.location.href).toBe(groupHref(GROUP));
  });
});

describe("the window's tab at a link address", () => {
  it("opens it where it lives and stands on its group again", () => {
    const { history, store } = windowWithGroup();
    act(() => {
      history.replace(groupHref(GROUP));
    });
    act(() => {
      history.push("/tab-groups/group-gone");
    });
    expect(history.location.href).toBe(groupHref(GROUP));
    expect(
      store
        .get(windowTabsAtom)
        .tabs.map((tab) =>
          tab.kind === "screen" ? matchScreen(tab.href).kind : tab.kind,
        ),
    ).toEqual(["inbox"]);
  });
});

describe("New", () => {
  it.each([
    ["from another group", "/files?path=/a"],
    ["over an empty group", undefined],
  ])("makes a group at the top of the list %s", (_case, href) => {
    const { actions, history, store } = windowWithGroup();
    act(() => {
      history.replace(groupHref(GROUP));
    });
    act(() => {
      actions().make(href === undefined ? {} : { href });
    });
    const before = store.get(windowTabGroupsAtom) ?? [];
    act(() => {
      actions().openNew();
    });
    const [made, ...rest] = store.get(windowTabGroupsAtom) ?? [];
    expect(before).not.toContain(made);
    expect(rest).toEqual(before);
    expect(history.location.href).toBe(groupHref(made ?? ""));
  });
});

describe("Back from the start of a new group's one tab", () => {
  type Actions = ReturnType<typeof useTabGroupActions>;
  it.each<[string, (actions: Actions) => void, string | undefined]>([
    [
      "goes to the group up before it, for a page asked for",
      ({ make }) => {
        make({ href: "/files?path=/a" });
      },
      GROUP,
    ],
    [
      "is none, for one New made in a project",
      ({ openNew: openNewGroup }) => {
        openNewGroup("travel");
      },
      undefined,
    ],
    [
      "is none, for a tab that was open, taken out of its group",
      ({ make, moveTab }) => {
        make({
          fill: (group) => {
            moveTab("tab_other", group);
          },
        });
      },
      undefined,
    ],
  ])("%s", (_case, makes, back) => {
    const { actions, history, seed, store } = windowWithGroup();
    act(() => {
      seed({
        activeByGroup: { [GROUP]: CHAT_TAB },
        groups: {},
        tabs: [CHAT_TAB, "tab_other"].map((id) => ({
          group: GROUP,
          href: "/apps",
          id,
          kind: "screen",
        })),
      });
      history.replace(groupHref(GROUP));
    });
    act(() => {
      makes(actions());
    });
    const state = store.get(windowTabsAtom);
    const [made = ""] = store.get(windowTabGroupsAtom) ?? [];
    expect(made).not.toBe(GROUP);
    expect(
      groupToStepBackTo(selectedTabIn(state, made), {
        listed: store.get(windowTabGroupsAtom) ?? [],
        opened: store.get(openedGroupsAtom),
        state,
      }),
    ).toBe(back);
  });
});

describe("a group's project, which lists it and files no chat", () => {
  /** The project a group is listed in, and the one its new chat's box is filed under. */
  const projectsOf = (
    store: ReturnType<typeof windowWithGroup>["store"],
    group: string,
  ) => {
    const tab = selectedTabIn(store.get(windowTabsAtom), group);
    return {
      box: store.get(newChatBoxesAtom)[tab?.id ?? ""]?.projectId,
      group: store.get(windowTabsAtom).groups?.[group]?.project,
      page: tab && projectPageOf(tab),
    };
  };

  it("is the drop's, for a group made between rows of a project, whose new chat is filed under none", () => {
    const { actions, store } = windowWithGroup();
    let made = "";
    act(() => {
      made = actions().make({
        place: { after: GROUP, pinned: false, project: "travel" },
      });
    });
    expect(projectsOf(store, made)).toEqual({
      box: undefined,
      group: "travel",
    });
  });

  it("is the one New names, and its tab is the project's page", () => {
    const { actions, store } = windowWithGroup();
    act(() => {
      actions().openNew("travel");
    });
    const [made = ""] = store.get(windowTabGroupsAtom) ?? [];
    expect(projectsOf(store, made)).toEqual({
      box: undefined,
      group: "travel",
      page: "travel",
    });
  });

  it("is the root for a group made with none named", () => {
    const { actions, store } = windowWithGroup();
    let made = "";
    act(() => {
      made = actions().make({ place: { after: GROUP } });
    });
    expect(projectsOf(store, made)).toEqual({
      box: undefined,
      group: undefined,
    });
  });

  it.each([
    ["a project's", { project: "travel" }, "travel"],
    ["the root's", { project: null }, undefined],
    ["a place naming neither", {}, "work"],
  ])("follows a whole group moved among %s rows", (_case, at, project) => {
    const { actions, seed, store } = windowWithGroup();
    act(() => {
      seed({
        activeByGroup: { [GROUP]: CHAT_TAB },
        groups: { [GROUP]: { project: "work" } },
        tabs: [{ group: GROUP, href: "/chats", id: CHAT_TAB, kind: "screen" }],
      });
    });
    act(() => {
      actions().place(GROUP, at);
    });
    expect(store.get(windowTabsAtom).groups?.[GROUP]?.project).toBe(project);
  });
});

describe("a group brought up in an empty one's place", () => {
  it("stands where the empty one stood, which leaves the list, with no step back to it", () => {
    const { actions, history, store } = windowWithGroup();
    act(() => {
      history.replace(groupHref(GROUP));
    });
    let above = "";
    act(() => {
      above = actions().make({ href: "/files?path=/a" });
    });
    act(() => {
      actions().show(GROUP);
    });
    const steps = history.length;
    let made = "";
    act(() => {
      made = actions().make({
        href: "/files?path=/b",
        place: { after: GROUP },
        replace: true,
      });
      actions().closeAll([GROUP], made);
    });
    expect(store.get(windowTabGroupsAtom)).toEqual([above, made]);
    expect(history.location.href).toBe(groupHref(made));
    expect(history.length).toBe(steps);
    expect(store.get(windowTabsAtom).tabs.map((tab) => tab.group)).toEqual([
      above,
      made,
    ]);
  });
});

describe("a group main drops, as an agent's close does", () => {
  /** The window on GROUP, listing a second group above it. */
  function windowWithTwoGroups() {
    const window = windowWithGroup();
    const { actions, history } = window;
    act(() => {
      history.replace(groupHref(GROUP));
    });
    let other = "";
    act(() => {
      other = actions().make({ href: "/files?path=/a" });
    });
    act(() => {
      actions().show(GROUP);
    });
    return { ...window, other };
  }

  /** Main's word that a group's tabs are gone, which moves no address. */
  const dropInMain = (
    { seed, store }: ReturnType<typeof windowWithGroup>,
    group: string,
  ) => {
    const state = store.get(windowTabsAtom);
    act(() => {
      seed({
        ...state,
        tabs: state.tabs.filter((tab) => tab.group !== group),
      });
    });
  };

  it("leaves the list when the window is on another", () => {
    const window = windowWithTwoGroups();
    const { history, other, store } = window;
    expect(store.get(windowTabGroupsAtom)).toEqual([other, GROUP]);
    dropInMain(window, other);
    expect(store.get(windowTabGroupsAtom)).toEqual([GROUP]);
    expect(history.location.href).toBe(groupHref(GROUP));
  });

  it("leaves the list and the window moves to the next when it was on it", () => {
    const window = windowWithTwoGroups();
    const { history, other, store } = window;
    dropInMain(window, GROUP);
    expect(store.get(windowTabGroupsAtom)).toEqual([other]);
    expect(history.location.href).toBe(groupHref(other));
  });
});

describe("the group that comes up as one closes", () => {
  // The window's own list, where a pinned group keeps the place it had.
  const LISTED = ["group:a", "group:pin1", "group:b", "group:pin2", "group:c"];
  const PINNED = ["group:pin1", "group:pin2"];
  const entries = (listed: readonly string[]) =>
    listed.map(
      (group) =>
        ({
          group,
          kind: "tabs",
          pinned: PINNED.includes(group),
          title: "",
        }) satisfies TabGroup,
    );
  const windowOnGroups = (up: string, groups: WindowTabs["groups"] = {}) => {
    const window = windowWithGroup();
    act(() => {
      window.seed({
        activeByGroup: {},
        groups: {
          ...Object.fromEntries(
            PINNED.map((group) => [group, { pinned: true }]),
          ),
          ...groups,
        },
        tabs: LISTED.map((group) => ({
          group,
          href: "/apps",
          id: `tab:${group}`,
          kind: "screen",
        })),
      });
      window.store.set(seedWindowTabGroupsAtom, LISTED);
    });
    act(() => {
      window.history.replace(groupHref(up));
      // What the router's own tab writes once a step resolves, which a close
      // reads before the next one has.
      window.store.set(seedAppTabsAtom, {
        recentlyClosed: [],
        selectedId: WINDOW_TAB,
        tabs: [{ id: WINDOW_TAB, pathname: groupHref(up) }],
      });
    });
    return window;
  };

  it.each([
    ["the row under it, past a pinned group listed between", "a", "b"],
    ["the row under it", "b", "c"],
    ["the row above, for the last row", "c", "b"],
    ["the next pinned row", "pin1", "pin2"],
    ["the first row under the line, for the last pinned row", "pin2", "a"],
  ])("is %s", (_case, closing, next) => {
    const { actions, history } = windowOnGroups(`group:${closing}`);
    act(() => {
      actions().close(`group:${closing}`, entries(LISTED));
    });
    expect(history.location.href).toBe(groupHref(`group:${next}`));
  });

  it("is the row under it as the sidebar shows them", () => {
    const { actions, history, store } = windowOnGroups("group:a");
    act(() => {
      store.set(sidebarRowOrderAtom, ["group:pin1", "group:a", "group:c"]);
      actions().close("group:a", entries(LISTED));
    });
    expect(history.location.href).toBe(groupHref("group:c"));
  });

  it("stays in its well over the next well's row, a folded well's hidden group included", () => {
    const { actions, history, store } = windowOnGroups("group:b");
    act(() => {
      // a and b in one well, folded with only b up, and c in the next.
      store.set(sidebarRowOrderAtom, ["group:b", "group:c"]);
      store.set(sidebarWellGroupsAtom, [["group:a", "group:b"], ["group:c"]]);
      actions().close("group:b", entries(LISTED));
    });
    expect(history.location.href).toBe(groupHref("group:a"));
  });

  it("goes on down the rows over two closes before a render, the model still on the first", () => {
    const { actions, history, store } = windowOnGroups("group:a");
    act(() => {
      const { close, groupUp } = actions();
      close(groupUp() ?? "", entries(LISTED));
      close(groupUp() ?? "", entries(LISTED));
    });
    expect(history.location.href).toBe(groupHref("group:c"));
    expect(store.get(windowTabGroupsAtom)).toEqual([
      "group:pin1",
      "group:pin2",
      "group:c",
    ]);
  });

  const closed = (window: ReturnType<typeof windowOnGroups>) => {
    const { groupUp } = window.actions();
    act(() => {
      window.actions().close(groupUp() ?? "", entries(LISTED));
    });
    return window.history.location.href;
  };
  const arriveAt = (
    { history, store }: ReturnType<typeof windowOnGroups>,
    group: string,
  ) => {
    act(() => {
      history.push(groupHref(group));
      store.set(seedAppTabsAtom, (model) => ({
        ...model,
        tabs: [{ id: WINDOW_TAB, pathname: groupHref(group) }],
      }));
    });
  };

  it("is the one up before it, in another project or not, each close a step further back", () => {
    // Every group comes up in one millisecond, and they still have an order.
    vi.useFakeTimers({ now: 1000 });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const window = windowOnGroups("group:c");
    act(() => {
      window.store.set(sidebarWellGroupsAtom, [
        ["group:a", "group:b"],
        ["group:pin2", "group:c"],
      ]);
    });
    arriveAt(window, "group:pin1");
    arriveAt(window, "group:a");
    arriveAt(window, "group:c");
    arriveAt(window, "group:b");
    expect([closed(window), closed(window), closed(window)]).toEqual([
      groupHref("group:c"),
      groupHref("group:a"),
      groupHref("group:pin1"),
    ]);
  });

  it("is the one up before it for two groups made before a render", () => {
    const window = windowOnGroups("group:b");
    act(() => {
      const { make } = window.actions();
      make({ href: "/files?path=/a" });
      make({ href: "/files?path=/b" });
    });
    const [, first = ""] = window.store.get(windowTabGroupsAtom) ?? [];
    expect([closed(window), closed(window)]).toEqual([
      groupHref(first),
      groupHref("group:b"),
    ]);
  });

  it("is the one up last before a relaunch", () => {
    const window = windowOnGroups("group:b", {
      "group:a": { shownAt: 20 },
      "group:c": { shownAt: 10 },
    });
    expect([closed(window), closed(window)]).toEqual([
      groupHref("group:a"),
      groupHref("group:c"),
    ]);
  });
});

describe("closing what brought up a group that has other tabs", () => {
  const file = (name: string) => fileHref(`/work/${name}`);
  const HOME = "group:home";
  const REPORTS = "group:reports";
  const NOTES = "group:notes";
  /** On HOME, with two more groups listed, each on its first of three tabs. */
  function windowOnHome() {
    const window = windowWithGroup();
    const listed = [HOME, REPORTS, NOTES];
    act(() => {
      window.seed({
        activeByGroup: Object.fromEntries(
          listed.map((group) => [group, `${group}:0`]),
        ),
        groups: { [NOTES]: { shownAt: 2 }, [REPORTS]: { shownAt: 1 } },
        tabs: listed.flatMap((group) =>
          [0, 1, 2].map((at) => ({
            group,
            href: file(`${group.slice(6)}${at}.md`),
            id: `${group}:${at}`,
            kind: "screen" as const,
          })),
        ),
      });
      window.store.set(seedWindowTabGroupsAtom, listed);
      window.history.replace(groupHref(HOME));
    });
    const run = (change: () => void) => {
      act(change);
    };
    return {
      ...window,
      arrive: (group: string, at: number) => {
        run(() => {
          window.actions().showOrMake(file(`${group.slice(6)}${at}.md`));
        });
      },
      close: (id: string) => {
        run(() => {
          window.tabs().close(id);
        });
      },
      pick: (id: string) => {
        run(() => {
          window.tabs().select(id);
        });
      },
      show: (group: string) => {
        run(() => {
          window.actions().show(group);
        });
      },
      up: () =>
        selectedTabIn(
          window.store.get(windowTabsAtom),
          window.actions().groupUp(),
        )?.id,
    };
  }

  it("goes back through the groups one at a time, each left as it was", () => {
    const { arrive, close, store, up } = windowOnHome();
    arrive(REPORTS, 2);
    arrive(NOTES, 1);
    expect(up()).toBe(`${NOTES}:1`);
    close(`${NOTES}:1`);
    expect(up()).toBe(`${REPORTS}:2`);
    close(`${REPORTS}:2`);
    expect(up()).toBe(`${HOME}:0`);
    const state = store.get(windowTabsAtom);
    expect(store.get(windowTabGroupsAtom)).toEqual([HOME, REPORTS, NOTES]);
    expect(selectedTabIn(state, REPORTS)?.id).toBe(`${REPORTS}:0`);
    expect(state.groups?.[NOTES]?.shownAt).toBe(2);
  });

  it("closes the tabs of several arrivals first", () => {
    const { arrive, close, up } = windowOnHome();
    arrive(REPORTS, 0);
    arrive(REPORTS, 2);
    close(`${REPORTS}:2`);
    expect(up()).toBe(`${REPORTS}:0`);
    close(`${REPORTS}:0`);
    expect(up()).toBe(`${HOME}:0`);
  });

  it("closes one on the other side of a split first", () => {
    const { arrive, close, tabs, up } = windowOnHome();
    act(() => {
      tabs().moveTo({ group: REPORTS, id: `${REPORTS}:2`, side: 1 });
    });
    arrive(REPORTS, 2);
    arrive(REPORTS, 1);
    close(`${REPORTS}:1`);
    expect(up()).toBe(`${REPORTS}:2`);
    close(`${REPORTS}:2`);
    expect(up()).toBe(`${HOME}:0`);
  });

  it("closes what was opened from it first", () => {
    const { arrive, close, tabs, up } = windowOnHome();
    arrive(REPORTS, 0);
    act(() => {
      tabs().openIn(
        { group: REPORTS, href: file("next.md"), id: "next", kind: "screen" },
        {
          from: { reason: "link", tab: `${REPORTS}:0` },
          group: REPORTS,
        },
      );
    });
    close(`${REPORTS}:0`);
    expect(up()).toBe("next");
    close("next");
    expect(up()).toBe(`${HOME}:0`);
  });

  it("stays in the group once the person goes to another of its tabs", () => {
    const { arrive, close, pick, up } = windowOnHome();
    arrive(REPORTS, 2);
    pick(`${REPORTS}:0`);
    pick(`${REPORTS}:2`);
    close(`${REPORTS}:2`);
    expect(up()).toBe(`${REPORTS}:0`);
  });

  it("stays in the group the person went to themselves", () => {
    const { arrive, close, show, up } = windowOnHome();
    arrive(REPORTS, 2);
    show(NOTES);
    show(REPORTS);
    close(`${REPORTS}:2`);
    expect(up()).toBe(`${REPORTS}:0`);
  });

  it("stays in the group of a tab the person switched to in All Tabs", () => {
    const { close, up, ways } = windowOnHome();
    act(() => {
      ways().showTab?.(`${REPORTS}:2`, { isOwnSwitch: true });
    });
    expect(up()).toBe(`${REPORTS}:2`);
    close(`${REPORTS}:2`);
    expect(up()).toBe(`${REPORTS}:0`);
  });

  it("stays in the group as the tab moves to another", () => {
    const { actions, arrive, up } = windowOnHome();
    arrive(REPORTS, 2);
    act(() => {
      actions().moveTab(`${REPORTS}:2`, NOTES);
    });
    expect(up()).toBe(`${REPORTS}:0`);
  });
});

describe("a chat a phone started on this computer", () => {
  const CHAT = "2026-10-26-weather-in-nashville" as ChatId;

  it("is listed once as a group at the top, with the group up left up", () => {
    const { actions, history, store, tabsAt } = windowWithGroup();
    act(() => {
      history.replace(groupHref(GROUP));
    });
    act(() => {
      actions().listChat(CHAT);
    });
    act(() => {
      actions().listChat(CHAT);
    });
    const tabs = tabsAt(`/chats/${CHAT}`);
    expect(tabs).toHaveLength(1);
    expect(store.get(windowTabGroupsAtom)).toEqual([tabs[0]?.group, GROUP]);
    expect(history.location.href).toBe(groupHref(GROUP));
    expect(store.get(windowTabsAtom).activeByGroup[GROUP]).toBe(CHAT_TAB);
  });

  it("stays where it is when a group has a tab on it", () => {
    const { actions, seed, store } = windowWithGroup();
    act(() => {
      seed({
        activeByGroup: { [GROUP]: CHAT_TAB },
        groups: {},
        tabs: [
          { group: GROUP, href: "/chats", id: CHAT_TAB, kind: "screen" },
          {
            group: "group:elsewhere",
            href: `/chats/${CHAT}`,
            id: "tab_elsewhere",
            kind: "screen",
          },
        ],
      });
    });
    act(() => {
      actions().listChat(CHAT);
    });
    expect(store.get(windowTabGroupsAtom)).toEqual([GROUP]);
  });

  it("lists the group the chat was given with no window open as it is", () => {
    const { actions, seed, store, tabsAt } = windowWithGroup();
    act(() => {
      seed({
        activeByGroup: { [GROUP]: CHAT_TAB },
        groups: {},
        tabs: [
          { group: GROUP, href: "/chats", id: CHAT_TAB, kind: "screen" },
          {
            group: "group:given",
            href: `/chats/${CHAT}`,
            id: "tab_given",
            kind: "screen",
          },
        ],
      });
    });
    act(() => {
      actions().listChat(CHAT, "group:given");
    });
    expect(store.get(windowTabGroupsAtom)).toEqual(["group:given", GROUP]);
    expect(tabsAt(`/chats/${CHAT}`)).toHaveLength(1);
  });
});

describe("a group the window comes to stand on", () => {
  it("keeps when it came up, once per arrival", () => {
    vi.useFakeTimers({ now: 1000 });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const { actions, history, store } = windowWithGroup();
    const shownAt = (group: string) =>
      store.get(windowTabsAtom).groups?.[group]?.shownAt;
    act(() => {
      history.replace(groupHref(GROUP));
    });
    expect(shownAt(GROUP)).toBe(1000);
    vi.setSystemTime(2000);
    let made = "";
    act(() => {
      made = actions().make({ href: "/files?path=/a" });
    });
    expect(shownAt(made)).toBe(2000);
    expect(shownAt(GROUP)).toBe(1000);
    vi.setSystemTime(3000);
    act(() => {
      actions().show(GROUP);
    });
    expect(shownAt(GROUP)).toBe(3000);
  });
});

describe("an agent taking a group's last tab", () => {
  it.each([
    ["leaves a pinned group a new tab", true, true],
    ["closes a group that is not pinned", false, false],
  ])("%s", (_case, pinned, isListed) => {
    const { actions, history, store } = windowWithGroup();
    act(() => {
      history.replace(groupHref(GROUP));
    });
    let other = "";
    act(() => {
      other = actions().make({ href: "/files?path=/a" });
    });
    act(() => {
      actions().pin(GROUP, pinned);
    });
    act(() => {
      actions().moveTab(CHAT_TAB, other, undefined, { keepsPinned: true });
    });
    const state = store.get(windowTabsAtom);
    expect(state.tabs.find((tab) => tab.id === CHAT_TAB)?.group).toBe(other);
    expect(store.get(windowTabGroupsAtom)?.includes(GROUP)).toBe(isListed);
    expect(state.groups?.[GROUP]?.pinned === true).toBe(pinned);
    expect(state.tabs.filter((tab) => tab.group === GROUP)).toHaveLength(
      isListed ? 1 : 0,
    );
  });

  it("lists an unpinned group first of the groups below the line", () => {
    const { actions, store } = windowWithGroup();
    act(() => {
      actions().make({ href: "/files?path=/a" });
      actions().make({ href: "/files?path=/b" });
    });
    const last = store.get(windowTabGroupsAtom)?.at(-1) ?? "";
    act(() => {
      actions().pin(last, true);
    });
    act(() => {
      actions().pin(last, false);
    });
    expect(store.get(windowTabGroupsAtom)?.[0]).toBe(last);
  });

  it("makes a group pinned when it comes back so", () => {
    const { actions, store } = windowWithGroup();
    let made = "";
    act(() => {
      made = actions().make({ href: "/files?path=/a", pinned: true });
    });
    expect(store.get(windowTabsAtom).groups?.[made]?.pinned).toBe(true);
  });
});

describe("an agent placing tabs", () => {
  const OTHER = "group:b";

  /** The group on screen, the person in its chat with two pages after it, and a group behind it of one tab. */
  function placed(move: {
    group?: string;
    ids: string[];
    pinned?: boolean;
    placing: Parameters<ReturnType<typeof useTabGroupActions>["moveTabs"]>[2];
    split?: boolean;
  }) {
    const { actions, history, seed, store } = windowWithGroup();
    act(() => {
      store.set(seedWindowTabGroupsAtom, [GROUP, OTHER]);
      seed({
        activeByGroup: { [GROUP]: "chat", [OTHER]: "far" },
        ...(move.split ? { besideByGroup: { [GROUP]: "two" } } : {}),
        groups: move.pinned ? { [OTHER]: { pinned: true } } : {},
        tabs: [
          { group: GROUP, href: "/chats", id: "chat", kind: "screen" },
          { group: GROUP, id: "one", kind: "page", openedAt: 1 },
          {
            group: GROUP,
            id: "two",
            kind: "page",
            openedAt: 2,
            ...(move.split ? { side: 1 as const } : {}),
          },
          { group: OTHER, id: "far", kind: "page", openedAt: 3 },
        ],
      });
      history.replace(groupHref(GROUP));
    });
    act(() => {
      actions().moveTabs(move.ids, move.group ?? GROUP, move.placing);
    });
    const state = store.get(windowTabsAtom);
    const layout = groupLayoutOf(state, GROUP);
    return {
      keyboard: layout.focused,
      listed: store.get(windowTabGroupsAtom),
      other: tabsIn(state, OTHER).length,
      otherUp: groupLayoutOf(state, OTHER).sides[0]?.up,
      sides: layout.sides.map(({ tabs, up }) =>
        tabs.map(({ id }) => (id === up ? `*${id}` : id)).join(" "),
      ),
    };
  }

  it.each([
    [
      "onto the right of one side",
      ["one"],
      { side: 1 },
      false,
      0,
      ["*chat two", "*one"],
    ],
    [
      "onto the left of one side",
      ["two"],
      { side: 0 },
      false,
      1,
      ["*two", "*chat one"],
    ],
    [
      "several onto the left",
      ["one", "two"],
      { side: 0 },
      false,
      1,
      ["one *two", "*chat"],
    ],
    [
      "the person's own tab across, its keyboard with it",
      ["chat"],
      { side: 1 },
      false,
      1,
      ["*one two", "*chat"],
    ],
    [
      "a side's last tab onto the keyboard's side",
      ["two"],
      { side: 0 },
      true,
      0,
      ["*chat one two"],
    ],
    [
      "a tab already there",
      ["two"],
      { side: 1 },
      true,
      0,
      ["*chat one", "*two"],
    ],
    [
      "a tab from another group onto the far side",
      ["far"],
      { side: 1 },
      true,
      0,
      ["*chat one", "two *far"],
    ],
    [
      "a tab from another group onto the keyboard's side",
      ["far"],
      { side: 0 },
      true,
      0,
      ["*chat one far", "*two"],
    ],
    [
      "before another",
      ["two"],
      { place: { anchor: "one", where: "before" } },
      false,
      0,
      ["*chat two one"],
    ],
    [
      "two after another, in order",
      ["two", "far"],
      { place: { anchor: "chat", where: "after" } },
      false,
      0,
      ["*chat two far one"],
    ],
    [
      "after a tab on the other side",
      ["one"],
      { place: { anchor: "two", where: "after" } },
      true,
      0,
      ["*chat", "two *one"],
    ],
  ] as const)("%s", (_case, ids, placing, split, keyboard, sides) => {
    expect(placed({ ids: [...ids], placing, split })).toMatchObject({
      keyboard,
      sides,
    });
  });

  it.each([
    ["up there, in a group no window shows", {}, "one"],
    [
      "behind the tab up there, in a group another window shows",
      { isOnScreen: true },
      "far",
    ],
  ])("into the group behind comes %s", (_case, placing, otherUp) => {
    expect(placed({ group: OTHER, ids: ["one"], placing })).toMatchObject({
      other: 2,
      otherUp,
    });
  });

  it("leaves a pinned group it empties a new tab", () => {
    const { listed, other } = placed({
      ids: ["far"],
      pinned: true,
      placing: { side: 1 },
    });
    expect(listed).toEqual([GROUP, OTHER]);
    expect(other).toBe(1);
  });

  it("takes the window to the group its tabs went to when none stayed", () => {
    const { listed, sides } = placed({
      group: OTHER,
      ids: ["chat", "one", "two"],
      placing: { side: 1 },
    });
    expect(listed).toEqual([OTHER]);
    expect(sides).toEqual([""]);
  });
});

describe("an agent putting tabs in a new window", () => {
  const OTHER = "group:b";

  async function opened(
    moving: Parameters<
      ReturnType<typeof useTabGroupActions>["openWindowFor"]
    >[0],
    { opens = true, pinned = false } = {},
  ) {
    openNew.mockReset().mockResolvedValue(opens);
    const { actions, history, seed, store } = windowWithGroup();
    act(() => {
      store.set(seedWindowTabGroupsAtom, [GROUP, OTHER]);
      seed({
        activeByGroup: { [GROUP]: "chat", [OTHER]: "far" },
        groups: pinned ? { [OTHER]: { pinned: true } } : {},
        tabs: [
          { group: GROUP, href: "/chats", id: "chat", kind: "screen" },
          { group: GROUP, id: "one", kind: "page", openedAt: 1 },
          { group: OTHER, id: "far", kind: "page", openedAt: 2 },
          { group: "group:gone", id: "gone", kind: "page", openedAt: 3 },
        ],
      });
      history.replace(groupHref(GROUP));
    });
    const list = [GROUP, OTHER].map(
      (group): TabGroup => ({ group, kind: "tabs", pinned: false, title: "" }),
    );
    const answer = await act(() => actions().openWindowFor(moving, list));
    const state = store.get(windowTabsAtom);
    const name = (group: string | undefined) =>
      group === undefined || [GROUP, OTHER, "group:gone"].includes(group)
        ? group
        : "new";
    return {
      answer: "group" in answer ? name(answer.group) : answer.refused,
      asked: openNew.mock.calls.length,
      listed: store.get(windowTabGroupsAtom)?.map(name),
      on: [GROUP, OTHER].find(
        (group) => history.location.href === groupHref(group),
      ),
      tabs: state.tabs.map(
        ({ group, id }) =>
          `${id.startsWith("tab_0") ? "a new tab" : id} ${name(group)}`,
      ),
    };
  }

  it("takes a whole group, which leaves this window's list", async () => {
    expect(await opened({ group: OTHER })).toMatchInlineSnapshot(`
      {
        "answer": "group:b",
        "asked": 1,
        "listed": [
          "group:a",
        ],
        "on": "group:a",
        "tabs": [
          "chat group:a",
          "one group:a",
          "far group:b",
          "gone group:gone",
        ],
      }
    `);
  });

  it("takes the group on screen, the window going to the next", async () => {
    expect(await opened({ group: GROUP })).toMatchInlineSnapshot(`
      {
        "answer": "group:a",
        "asked": 1,
        "listed": [
          "group:b",
        ],
        "on": "group:b",
        "tabs": [
          "chat group:a",
          "one group:a",
          "far group:b",
          "gone group:gone",
        ],
      }
    `);
  });

  it("takes a tab into a group of its own, the rest staying", async () => {
    expect(await opened({ tabs: ["one"] })).toMatchInlineSnapshot(`
      {
        "answer": "new",
        "asked": 1,
        "listed": [
          "group:a",
          "group:b",
        ],
        "on": "group:a",
        "tabs": [
          "chat group:a",
          "far group:b",
          "gone group:gone",
          "one new",
        ],
      }
    `);
  });

  it("takes tabs of two groups, a pinned one it empties keeping a new tab", async () => {
    expect(await opened({ tabs: ["one", "far"] }, { pinned: true }))
      .toMatchInlineSnapshot(`
      {
        "answer": "new",
        "asked": 1,
        "listed": [
          "group:a",
          "group:b",
        ],
        "on": "group:a",
        "tabs": [
          "chat group:a",
          "a new tab group:b",
          "gone group:gone",
          "one new",
          "far new",
        ],
      }
    `);
  });

  it("opens none for everything the window has, or another's", async () => {
    expect([
      await opened({ tabs: ["chat", "one", "far"] }),
      await opened({ tabs: ["gone"] }),
    ]).toMatchInlineSnapshot(`
      [
        {
          "answer": "that is everything the window has, so it is in a window of its own already.",
          "asked": 0,
          "listed": [
            "group:a",
            "group:b",
          ],
          "on": "group:a",
          "tabs": [
            "chat group:a",
            "one group:a",
            "far group:b",
            "gone group:gone",
          ],
        },
        {
          "answer": "that is not in the window you work in, so no window opened; it goes to a new one from its own.",
          "asked": 0,
          "listed": [
            "group:a",
            "group:b",
          ],
          "on": "group:a",
          "tabs": [
            "chat group:a",
            "one group:a",
            "far group:b",
            "gone group:gone",
          ],
        },
      ]
    `);
  });

  it("keeps the tabs in this window when none could open", async () => {
    expect(await opened({ tabs: ["one"] }, { opens: false }))
      .toMatchInlineSnapshot(`
      {
        "answer": "no window could be opened.",
        "asked": 1,
        "listed": [
          "new",
          "group:a",
          "group:b",
        ],
        "on": "group:a",
        "tabs": [
          "chat group:a",
          "far group:b",
          "gone group:gone",
          "one new",
        ],
      }
    `);
  });
});
