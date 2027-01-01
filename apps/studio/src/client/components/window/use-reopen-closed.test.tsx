import { type WindowTab } from "@/shared/window/window-tab";
import { type TabRouter } from "@/client/lib/tab-router";
import { setTabRouter } from "@/client/lib/tab-router-registry";
import { TabIdSchema } from "@/shared/tabs";
import { StoreId } from "@instrument-org/workspace/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory } from "@tanstack/react-router";
import { act, renderHook } from "@testing-library/react";
import { createStore, Provider, useAtomValue, useSetAtom } from "jotai";
import { type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { appTabsAtom, seedAppTabsAtom } from "./app-tabs";
import { seedWindowTabGroupsAtom, windowTabGroupsAtom } from "./open-groups";
import { type TabGroup, useTabGroupActions } from "./tab-groups";
import { groupLayoutOf } from "@/shared/window/tab-model";
import { useReopenClosed } from "./use-reopen-closed";
import { groupHref } from "@/shared/window/window-href";
import {
  seedWindowTabsAtom,
  useWindowTabs,
  windowTabsAtom,
} from "./window-tabs";

/** The tab groups each other window lists. */
const groupsElsewhere = vi.hoisted(() => ({ lists: [] as string[][] }));
vi.mock("@/client/lib/kept-state", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/client/lib/kept-state")>()),
  keptInOtherWindows: () => groupsElsewhere.lists,
}));

// Where Files starts is read from the computer's places, which no test here
// asks about.
vi.mock("@/client/hooks/use-files-start-href", () => ({
  useFilesStartHref: () => "/files?path=&root=~",
}));

const reopenWhereItsGroupMoved = vi.hoisted(() =>
  vi.fn((_asked: { entry: string }) => Promise.resolve(true)),
);
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    window: {
      reopenWhereItsGroupMoved: { call: reopenWhereItsGroupMoved },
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

const reopenPages = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock("@/client/rpc/main-client", async () => ({
  mainClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    browser: { reopenPages: { call: reopenPages } },
  }),
}));

const WINDOW_TAB = TabIdSchema.parse("window");
const GROUP = "group:a";
const CLOSED_GROUP = "group:closed";
const CHAT_TAB = "tab_chat";
const NOTES = "tab_notes";
const PRICING = "https://example.com/pricing";
const PRICING_TAB = StoreId.newTabId();
const CLOSED_TAB = TabIdSchema.parse("closed_tab");
const CLOSED_WHOLE = TabIdSchema.parse("closed_group");

/**
 * A window showing a group of two sides, the person's keyboard in the notes
 * page on the right and the chat on the left, with two closes on its list: a
 * page of the right side, and a whole group.
 */
function windowWithCloses() {
  const store = createStore();
  const history = createMemoryHistory({
    initialEntries: [groupHref(GROUP)],
  });
  // Only the history a step moves: no route is mounted here.
  setTabRouter(WINDOW_TAB, { history } as unknown as TabRouter);
  const { result } = renderHook(
    () => {
      const windowTabs = useWindowTabs();
      const groups = useTabGroupActions();
      const open = (useAtomValue(windowTabGroupsAtom) ?? []).map(
        (group) =>
          ({
            group,
            kind: "tabs",
            pinned: false,
            title: "",
          }) satisfies TabGroup,
      );
      return {
        reopens: useReopenClosed({
          closingAsWritten: (tab) => tab,
          groupList: { elsewhere: [], open },
          groups,
          windowTabs,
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
  const closedPage: WindowTab = {
    group: GROUP,
    id: PRICING_TAB,
    kind: "page",
    openedAt: 2,
    side: 1,
    url: PRICING,
  };
  act(() => {
    store.set(seedAppTabsAtom, {
      recentlyClosed: [
        {
          closedAt: 2,
          groupTab: closedPage,
          id: CLOSED_TAB,
          index: 1,
          pathname: groupHref(GROUP),
        },
        {
          closedAt: 1,
          groupTabs: [
            {
              group: CLOSED_GROUP,
              href: "/settings/",
              id: "tab_settings",
              kind: "screen",
            },
          ],
          id: CLOSED_WHOLE,
          // Named for the draft in it, as Getting started names its group.
          name: "Plan a trip",
          namedForDraft: "draft_trip",
          pathname: groupHref(CLOSED_GROUP),
          share: 0.3,
          sidePanel: true,
          sideWidth: { at: 0, width: 400 },
        },
      ],
      selectedId: WINDOW_TAB,
      tabs: [{ id: WINDOW_TAB, pathname: groupHref(GROUP) }],
    });
    store.set(seedWindowTabGroupsAtom, [GROUP]);
    result.current.seed({
      activeByGroup: { [GROUP]: NOTES },
      besideByGroup: { [GROUP]: CHAT_TAB },
      groups: {},
      tabs: [
        { group: GROUP, href: "/chats", id: CHAT_TAB, kind: "screen" },
        { group: GROUP, id: NOTES, kind: "page", openedAt: 1, side: 1 },
      ],
    });
  });
  const layout = () => groupLayoutOf(store.get(windowTabsAtom), GROUP);
  const pricing = () =>
    store
      .get(windowTabsAtom)
      .tabs.find((tab) => tab.kind === "page" && tab.url === PRICING)?.id;
  return {
    history,
    layout,
    pricing,
    reopens: () => result.current.reopens,
    store,
  };
}

describe("a closed tab reopened into a group on screen", () => {
  it("takes over what main kept of the page it had", () => {
    const { reopens, store } = windowWithCloses();
    act(() => {
      reopens().reopenClosed(CLOSED_TAB);
    });
    const reopened = store
      .get(windowTabsAtom)
      .tabs.find((tab) => tab.kind === "page" && tab.url === PRICING);
    expect(reopenPages.mock.calls).toEqual([
      [[{ from: PRICING_TAB, to: reopened?.visitId }]],
    ]);
  });

  it("comes up with the keyboard for the person", () => {
    const { layout, pricing, reopens } = windowWithCloses();
    act(() => {
      reopens().reopenClosed(CLOSED_TAB);
    });
    expect(pricing()).toBeDefined();
    expect(layout().sides[1]?.up).toBe(pricing());
  });

  it("waits behind the tab the person is working in for an agent", () => {
    const { layout, pricing, reopens } = windowWithCloses();
    act(() => {
      reopens().reopenClosed(CLOSED_TAB, { byAgent: true });
    });
    expect(layout().sides[1]?.tabs.map((tab) => tab.id)).toEqual([
      NOTES,
      pricing(),
    ]);
    expect(layout().sides.map((side) => side.up)).toEqual([CHAT_TAB, NOTES]);
    expect(layout().focused).toBe(1);
  });

  it("comes up for an agent over that tab while no window has the group on screen, the keyboard staying", () => {
    const { layout, pricing, reopens } = windowWithCloses();
    act(() => {
      reopens().reopenClosed(CLOSED_TAB, { byAgent: true, isOnScreen: false });
    });
    expect(layout().sides.map((side) => side.up)).toEqual([
      CHAT_TAB,
      pricing(),
    ]);
    expect(layout().focused).toBe(1);
  });

  it("comes up for an agent on the side the person is not working on", () => {
    const { layout, pricing, reopens, store } = windowWithCloses();
    act(() => {
      store.set(seedWindowTabsAtom, {
        ...store.get(windowTabsAtom),
        activeByGroup: { [GROUP]: CHAT_TAB },
        besideByGroup: { [GROUP]: NOTES },
      });
    });
    act(() => {
      reopens().reopenClosed(CLOSED_TAB, { byAgent: true });
    });
    expect(layout().sides.map((side) => side.up)).toEqual([
      CHAT_TAB,
      pricing(),
    ]);
    expect(layout().focused).toBe(0);
  });
});

describe("a closed tab whose group moved to another window", () => {
  /** This window with another group up, its closed tab's listed by another window. */
  const windowLeftBehind = () => {
    const left = windowWithCloses();
    act(() => {
      left.store.set(seedWindowTabGroupsAtom, ["group:b"]);
    });
    groupsElsewhere.lists = [[GROUP]];
    return left;
  };
  afterEach(() => {
    groupsElsewhere.lists = [];
    reopenWhereItsGroupMoved.mockReset();
  });

  it.each([true, false])(
    "is left to that window, and comes back here only when none has the group: taken %s",
    async (isTaken) => {
      reopenWhereItsGroupMoved.mockResolvedValue(isTaken);
      const { pricing, reopens, store } = windowLeftBehind();
      await act(async () => {
        reopens().reopenClosed(CLOSED_TAB);
        await Promise.resolve();
      });
      expect(reopenWhereItsGroupMoved.mock.calls).toEqual([
        [{ entry: CLOSED_TAB }],
      ]);
      expect(pricing() === undefined).toBe(isTaken);
      // Main takes the entry off the list as the other window gets it.
      expect(
        store
          .get(appTabsAtom)
          .recentlyClosed.some((entry) => entry.id === CLOSED_TAB),
      ).toBe(isTaken);
    },
  );

  it("comes back into its group in the window handed it, with what main kept of its page", () => {
    const { layout, pricing, reopens, store } = windowWithCloses();
    const closed = store
      .get(appTabsAtom)
      .recentlyClosed.find((entry) => entry.id === CLOSED_TAB);
    act(() => {
      store.set(seedAppTabsAtom, {
        ...store.get(appTabsAtom),
        recentlyClosed: [],
      });
    });
    reopenPages.mockClear();
    act(() => {
      reopens().reopenClosed(CLOSED_TAB, closed && { closed });
    });
    expect(layout().sides[1]?.up).toBe(pricing());
    const visit = store
      .get(windowTabsAtom)
      .tabs.find((tab) => tab.id === pricing())?.visitId;
    expect(reopenPages).toHaveBeenCalledExactlyOnceWith([
      { from: PRICING_TAB, to: visit },
    ]);
    expect(reopenWhereItsGroupMoved).not.toHaveBeenCalled();
  });
});

describe("a closed tab group reopened", () => {
  const settingsGroup = (store: ReturnType<typeof createStore>) =>
    store
      .get(windowTabsAtom)
      .tabs.find((tab) => tab.kind === "screen" && tab.href === "/settings/")
      ?.group;

  it("comes up in the window for the person", () => {
    const { history, reopens, store } = windowWithCloses();
    act(() => {
      reopens().reopenClosed(CLOSED_WHOLE);
    });
    const group = settingsGroup(store);
    expect(group).toBeDefined();
    expect(history.location.href).toBe(groupHref(group ?? ""));
  });

  it("takes back a tab that closed in it before it did", () => {
    const { reopens, store } = windowWithCloses();
    act(() => {
      const model = store.get(appTabsAtom);
      store.set(seedAppTabsAtom, {
        ...model,
        recentlyClosed: [
          ...model.recentlyClosed.slice(1),
          {
            closedAt: 0,
            groupTab: {
              group: CLOSED_GROUP,
              id: PRICING_TAB,
              kind: "page",
              openedAt: 2,
              url: PRICING,
            },
            id: CLOSED_TAB,
            index: 1,
            pathname: groupHref(CLOSED_GROUP),
          },
        ],
      });
    });
    act(() => {
      reopens().reopenClosed(CLOSED_WHOLE);
    });
    act(() => {
      reopens().reopenClosed(CLOSED_TAB);
    });
    const group = settingsGroup(store) ?? "";
    expect(
      groupLayoutOf(store.get(windowTabsAtom), group).sides.map((side) =>
        side.tabs.map((tab) => (tab.kind === "page" ? tab.url : tab.href)),
      ),
    ).toEqual([["/settings/", PRICING]]);
  });

  it("keeps its name standing for its draft, for the chat's name to take over", () => {
    const { reopens, store } = windowWithCloses();
    act(() => {
      reopens().reopenClosed(CLOSED_WHOLE);
    });
    const group = settingsGroup(store) ?? "";
    expect(store.get(windowTabsAtom).groups?.[group]).toMatchObject({
      name: "Plan a trip",
      namedForDraft: "draft_trip",
    });
  });

  it("has its split as wide as the person dragged it", () => {
    const { reopens, store } = windowWithCloses();
    act(() => {
      reopens().reopenClosed(CLOSED_WHOLE);
    });
    const group = settingsGroup(store) ?? "";
    expect(store.get(windowTabsAtom).groups?.[group]).toMatchObject({
      share: 0.3,
      sideWidth: { at: 0, width: 400 },
    });
  });

  it("has its side panel open as it closed", () => {
    const { reopens, store } = windowWithCloses();
    act(() => {
      reopens().reopenClosed(CLOSED_WHOLE);
    });
    const group = settingsGroup(store) ?? "";
    expect(store.get(windowTabsAtom).groups?.[group]?.sidePanel).toBe(true);
  });

  it("is listed for an agent with the window left on the group it shows", () => {
    const { history, reopens, store } = windowWithCloses();
    act(() => {
      reopens().reopenClosed(CLOSED_WHOLE, { byAgent: true });
    });
    const group = settingsGroup(store);
    expect(group).toBeDefined();
    expect(store.get(windowTabGroupsAtom)).toContain(group);
    expect(history.location.href).toBe(groupHref(GROUP));
  });
});
