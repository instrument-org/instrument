import { fileHref, folderHref } from "@/shared/computer-href";
import { ChatIdSchema, StoreId } from "@instrument-org/workspace/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createStore, Provider, useSetAtom } from "jotai";
import { type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  CHAT_TAB,
  GROUP,
  LEFT_PAGE,
  OTHER_BEHIND,
  OTHER_GROUP,
  OTHER_UP,
  RIGHT_BEHIND,
  RIGHT_UP,
  seedSplitWindow,
  type SplitWindow,
  WINDOW_TAB,
} from "@/tests/split-window";

import { appTabsAtom, seedAppTabsAtom } from "./app-tabs";
import { useAppTabs } from "./use-app-tabs";
import { type BrowserTabsHandle } from "./browser-tabs";
import { askedFromChat, type OpenAsk, pickAskOf } from "./open-ask";
import { openLinkAddress } from "./open-link-address";
import { useOpeners } from "./use-openers";
import { taskHref } from "./tab-location";
import { chatHref, groupHref, newChatHref } from "@/shared/window/window-href";
import {
  useWindowTabs,
  useWindowTabsChange,
  seedWindowTabsAtom,
  windowTabsAtom,
} from "./window-tabs";

/** What a page tells the window, sent down streams the test feeds. */
const { newTabAsks, pageEvents, showPageAsks } = vi.hoisted(() => {
  const feed = () => {
    const waiting: unknown[] = [];
    let wake = () => {};
    return {
      send: (event: unknown) => {
        waiting.push(event);
        wake();
      },
      async *stream(signal: AbortSignal) {
        while (!signal.aborted) {
          const next = waiting.shift();
          if (next) {
            yield next;
          } else {
            await new Promise<void>((resolve) => {
              wake = resolve;
              signal.addEventListener("abort", () => {
                resolve();
              });
            });
          }
        }
      },
    };
  };
  return { newTabAsks: feed(), pageEvents: feed(), showPageAsks: feed() };
});

const spies = vi.hoisted(() => ({
  newGroup: vi.fn(
    (
      _fill: (group: string) => void,
      _options?: { isShownHere?: boolean },
    ): string => "group_a",
  ),
  closedEntry: { current: undefined as string | undefined },
  reopenClosed: vi.fn((_entry: string) => {}),
  showGroup: vi.fn(
    (_group: string, _options?: { at?: readonly string[] }) => {},
  ),
  toast: vi.fn(),
}));

vi.mock("@/client/lib/toast", () => ({ toast: spies.toast }));

/** A stream that stays open and sends nothing. */
function silent(): AsyncIterable<never> {
  return {
    [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => {}) }),
  };
}

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    browser: {
      events: {
        bookmarkLink: { call: async () => silent() },
        openInNewTab: {
          call: async (_input: undefined, options: { signal: AbortSignal }) =>
            newTabAsks.stream(options.signal),
        },
        pageBecameDownload: { call: async () => silent() },
        popupClosed: {
          call: async (_input: undefined, options: { signal: AbortSignal }) =>
            pageEvents.stream(options.signal),
        },
        showPage: {
          call: async (_input: undefined, options: { signal: AbortSignal }) =>
            showPageAsks.stream(options.signal),
        },
      },
    },
    window: {
      bringForward: { call: async () => {} },
      events: { openMenuLink: { call: async () => silent() } },
    },
    workspace: {
      chats: {
        // Every path is where the agent says it is.
        files: {
          hostPaths: {
            call: async ({ filePaths }: { filePaths: string[] }) =>
              Object.fromEntries(filePaths.map((path) => [path, path])),
          },
        },
      },
    },
  }),
}));

vi.mock("@/client/bookmarks/actions", () => ({
  useAddBookmark: () => () => {},
}));

// Where Files starts is read from the computer's places, which no test here
// asks about.
vi.mock("@/client/hooks/use-files-start-href", () => ({
  useFilesStartHref: () => "/files?path=&root=~",
}));

const PAGES_CHAT = ChatIdSchema.parse("2026-11-30-sign-in");
/** A page an agent opened with no tab. */
const TABLESS_PAGE = StoreId.newTabId();

/** A window on two sides (`seedSplitWindow`), with the openers its screens ask. */
function windowOnTwoSides({
  browser = null,
  newGroup = (fill, options) => spies.newGroup(fill, options),
  ...tabs
}: Partial<Pick<Parameters<typeof useOpeners>[0], "browser" | "newGroup">> &
  SplitWindow = {}) {
  const store = createStore();
  const queryClient = new QueryClient();
  const { result } = renderHook(
    () => {
      const windowTabs = useWindowTabs();
      const appTabs = useAppTabs();
      const openers = useOpeners({
        appTabs,
        browser,
        closedEntryOf: () => spies.closedEntry.current,
        isOpen: true,
        names: { appsBySlug: new Map(), chatTitles: new Map() },
        newGroup,
        openChat: () => {},
        reopenClosed: spies.reopenClosed,
        showGroup: spies.showGroup,
        windowTabs,
      });
      return {
        change: useWindowTabsChange(),
        openers,
        seed: useSetAtom(seedWindowTabsAtom),
        windowTabs,
      };
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
          <Provider store={store}>{children}</Provider>
        </QueryClientProvider>
      ),
    },
  );
  act(() => {
    seedSplitWindow(store, tabs);
  });
  return { result, store };
}

describe("a popup an agent's page opens", () => {
  const URL = "https://accounts.example/sign-in";

  it.each([
    ["behind a chat alone, across from it", true, { side: 1 }],
    ["by the person, right after the page", false, { after: LEFT_PAGE }],
  ] as const)("%s", async (_label, byAgent, placed) => {
    const open = vi.fn<BrowserTabsHandle["open"]>(() => StoreId.newTabId());
    windowOnTwoSides({
      browser: { open } as Partial<BrowserTabsHandle> as BrowserTabsHandle,
      isSplit: false,
      up: { href: chatHref(PAGES_CHAT), id: CHAT_TAB, kind: "screen" },
    });
    newTabAsks.send({
      background: false,
      byAgent,
      targetId: LEFT_PAGE,
      url: URL,
    });
    await waitFor(() => {
      expect(open).toHaveBeenCalled();
    });
    expect(open.mock.calls[0]?.[1]).toMatchObject({ group: GROUP, ...placed });
    expect(open.mock.calls[0]?.[1]?.after === undefined).toBe(byAgent);
  });
});

describe("a page's own asks", () => {
  it("closes a popup's tab when the popup closes itself", async () => {
    const { store } = windowOnTwoSides();
    pageEvents.send({ openerId: LEFT_PAGE, targetId: RIGHT_BEHIND });
    await waitFor(() => {
      expect(store.get(windowTabsAtom).tabs.map((tab) => tab.id)).not.toContain(
        RIGHT_BEHIND,
      );
    });
  });
});

// An HTML file's tab draws its page from a group of the tab's own, which the
// window never shows as a group, so a link the page opens elsewhere opens as
// one from the file's tab.
describe("a link a file tab's page opens elsewhere", () => {
  const URL = "https://github.com/example/repo";

  function fileTabWithPage() {
    const open = vi.fn<BrowserTabsHandle["open"]>(() => StoreId.newTabId());
    const openBehind = vi.fn<BrowserTabsHandle["openBehind"]>();
    const page = StoreId.newTabId();
    const { result } = windowOnTwoSides({
      browser: {
        open,
        openBehind,
      } as Partial<BrowserTabsHandle> as BrowserTabsHandle,
    });
    act(() => {
      result.current.change("openPageTab", {
        behind: false,
        drawnIn: { tab: LEFT_PAGE },
        newTab: false,
        page: { id: page, openedAt: 6 },
        show: false,
      });
    });
    return { open, openBehind, page };
  }

  it("opens a middle-click behind the file's tab, in its group", async () => {
    const { openBehind, page } = fileTabWithPage();
    newTabAsks.send({ background: true, targetId: page, url: URL });
    await waitFor(() => {
      expect(openBehind).toHaveBeenCalledWith(
        URL,
        expect.objectContaining({ after: LEFT_PAGE, group: GROUP }),
      );
    });
  });

  it("opens Open Link in New Tab after the file's tab, in its group", async () => {
    const { open, page } = fileTabWithPage();
    newTabAsks.send({ background: false, targetId: page, url: URL });
    await waitFor(() => {
      expect(open).toHaveBeenCalledWith(
        URL,
        expect.objectContaining({ after: LEFT_PAGE, group: GROUP }),
      );
    });
  });

  it("opens Open Link in New Split across from the file's tab", async () => {
    const { open, page } = fileTabWithPage();
    newTabAsks.send({
      background: false,
      into: "split",
      targetId: page,
      url: URL,
    });
    await waitFor(() => {
      expect(open).toHaveBeenCalledWith(URL, {
        after: RIGHT_UP,
        group: GROUP,
        show: true,
        side: 1,
      });
    });
    expect(spies.showGroup).not.toHaveBeenCalled();
  });

  it("shows the file's tab when its page asks to be seen before leaving", async () => {
    const { page } = fileTabWithPage();
    act(() => {
      spies.showGroup.mockClear();
    });
    showPageAsks.send({ targetId: page });
    await waitFor(() => {
      expect(spies.showGroup).toHaveBeenCalledWith(GROUP, { at: ["tab_left"] });
    });
    expect(spies.showGroup).toHaveBeenCalledTimes(1);
  });
});

describe("an app asked for in a tab of its own", () => {
  const APP = "/apps/github";
  const appTabs = (state: { tabs: readonly { href?: string; id: string }[] }) =>
    state.tabs.filter((tab) => tab.href === APP).map((tab) => tab.id);

  it.each([
    ["behind, as a Cmd- or middle-click asks", true],
    ["up, as Open in New Tab asks", false],
  ])("opens %s", (_case, behind) => {
    const { result, store } = windowOnTwoSides();
    act(() => {
      result.current.openers.openScreen(APP, {
        gesture: behind ? "background" : "newTab",
      });
    });
    const opened = appTabs(store.get(windowTabsAtom));
    expect(opened).toHaveLength(1);
    expect(result.current.windowTabs.active?.id).toBe(
      behind ? CHAT_TAB : opened[0],
    );
  });

  it("opens another tab behind when the app already has one", () => {
    const { result, store } = windowOnTwoSides();
    act(() => {
      result.current.openers.openScreen(APP);
    });
    const [first] = appTabs(store.get(windowTabsAtom));
    act(() => {
      result.current.windowTabs.select(CHAT_TAB);
    });
    act(() => {
      result.current.openers.openScreen(APP, { gesture: "background" });
    });
    const opened = appTabs(store.get(windowTabsAtom));
    expect(opened).toHaveLength(2);
    expect(opened).toContain(first);
    expect(result.current.windowTabs.active?.id).toBe(CHAT_TAB);
  });

  it("comes up where it already is when not asked for a tab", () => {
    const { result, store } = windowOnTwoSides();
    act(() => {
      result.current.openers.openScreen(APP);
    });
    const [first] = appTabs(store.get(windowTabsAtom));
    act(() => {
      result.current.windowTabs.select(CHAT_TAB);
    });
    act(() => {
      result.current.openers.openScreen(APP);
    });
    expect(appTabs(store.get(windowTabsAtom))).toEqual([first]);
    expect(result.current.windowTabs.active?.id).toBe(first);
  });
});

beforeEach(() => {
  vi.clearAllMocks();
  spies.closedEntry.current = undefined;
});

describe("an address no screen answers", () => {
  it.each([
    ["a page a later build removed", "/removed-page?from=older-build", {}],
    [
      "one asked for in a tab of its own",
      "/removed-page",
      { gesture: "newTab" as const },
    ],
    [
      "a task’s address that names no session",
      "/tasks/not-a-session?chat=2026-10-01-roofer",
      {},
    ],
  ])(
    "opens %s as a tab of the group up, the window staying on the group",
    (_case, href, options) => {
      const { result, store } = windowOnTwoSides();
      act(() => {
        result.current.openers.openScreen(href, options);
      });
      const opened = store
        .get(windowTabsAtom)
        .tabs.filter((tab) => tab.kind === "screen" && tab.href === href);
      expect(opened).toEqual([expect.objectContaining({ group: GROUP })]);
      expect(store.get(appTabsAtom).tabs.map((tab) => tab.pathname)).toEqual([
        groupHref(GROUP),
      ]);
    },
  );
});

describe("a link to a tab group or a tab", () => {
  it("brings up the group it names", () => {
    windowOnTwoSides();
    act(() => {
      openLinkAddress(`/tab-groups/${OTHER_GROUP}`);
    });
    expect(spies.showGroup).toHaveBeenCalledWith(OTHER_GROUP, {
      at: undefined,
    });
  });

  it("takes the person to the tab it names", () => {
    const { result } = windowOnTwoSides();
    act(() => {
      openLinkAddress(`/window-tabs/${OTHER_BEHIND}`);
    });
    expect(spies.showGroup).toHaveBeenCalledWith(OTHER_GROUP, {
      at: ["tab_b_behind"],
    });
    expect(result.current.windowTabs.layoutOf(OTHER_GROUP).sides[0]?.up).toBe(
      OTHER_BEHIND,
    );
  });

  it("reopens a closed group from the closed list", () => {
    windowOnTwoSides();
    spies.closedEntry.current = "entry_1";
    act(() => {
      openLinkAddress("/tab-groups/group_closed");
    });
    expect(spies.reopenClosed).toHaveBeenCalledWith("entry_1");
    expect(spies.toast).not.toHaveBeenCalled();
  });

  it("reopens a closed tab, then brings it up by the id the link has", () => {
    const { result } = windowOnTwoSides();
    spies.closedEntry.current = "entry_1";
    spies.showGroup.mockClear();
    act(() => {
      openLinkAddress("/window-tabs/tab_before");
    });
    expect(spies.reopenClosed).toHaveBeenCalledWith("entry_1");
    expect(spies.showGroup).not.toHaveBeenCalled();
    act(() => {
      result.current.seed({
        activeByGroup: { [GROUP]: CHAT_TAB, [OTHER_GROUP]: OTHER_UP },
        besideByGroup: { [GROUP]: RIGHT_UP },
        groups: {},
        tabs: result.current.windowTabs.allTabs.map((tab) =>
          tab.id === OTHER_BEHIND
            ? { ...tab, reopenedFrom: ["tab_before"] }
            : tab,
        ),
      });
    });
    expect(spies.showGroup).toHaveBeenCalledWith(OTHER_GROUP, {
      at: ["tab_b_behind"],
    });
    expect(result.current.windowTabs.layoutOf(OTHER_GROUP).sides[0]?.up).toBe(
      OTHER_BEHIND,
    );
    spies.closedEntry.current = undefined;
    act(() => {
      openLinkAddress("/window-tabs/tab_before");
    });
    expect(spies.toast).not.toHaveBeenCalled();
  });

  it("says a tab no closed list has is gone", () => {
    windowOnTwoSides();
    act(() => {
      openLinkAddress("/window-tabs/tab_gone");
    });
    expect(spies.toast).toHaveBeenCalledWith("That tab is gone", {
      description: "It was closed, and it’s no longer in History.",
    });
  });
});

describe("a bookmark opened in a new tab", () => {
  it.each([
    ["behind, linked to no tab", true, undefined],
    [
      "in front, a close going back to the tab up",
      false,
      { front: true, opener: CHAT_TAB },
    ],
  ])("is last on its side, %s", (_case, behind, link) => {
    const { result, store } = windowOnTwoSides();
    act(() => {
      result.current.openers.openScreen("/apps/github", {
        from: { kind: "bookmark" },
        gesture: behind ? "background" : "newTab",
      });
    });
    const { activeByGroup, openers, tabs } = store.get(windowTabsAtom);
    const left = tabs.filter((tab) => tab.group === GROUP && tab.side !== 1);
    const opened = left.at(-1);
    expect(left).toHaveLength(3);
    expect(opened).toMatchObject({ href: "/apps/github" });
    expect(activeByGroup[GROUP] === opened?.id).toBe(!behind);
    expect(openers?.openers[opened?.id ?? ""]).toEqual(link);
    // Back goes nowhere from it.
    expect(openers?.sources).toEqual({});
  });

  it("is last for a site too", () => {
    const open = vi.fn(() => StoreId.newTabId());
    // Only `open` is reached here; the rest of the handle is the mounted browser's.
    const browser = { open } as unknown as BrowserTabsHandle;
    const { result } = windowOnTwoSides({ browser });
    act(() => {
      result.current.openers.openPage("https://a.example/", {
        from: { kind: "bookmark" },
        gesture: "background",
      });
    });
    expect(open).toHaveBeenCalledWith("https://a.example/", {
      behind: true,
      group: GROUP,
    });
  });

  it("from the side without the keyboard is last on that side", () => {
    const { result, store } = windowOnTwoSides();
    act(() => {
      result.current.openers.openScreen("/apps/github", {
        from: { kind: "bookmark", tab: RIGHT_UP },
        gesture: "background",
      });
    });
    const sides = (side: 0 | 1) =>
      store
        .get(windowTabsAtom)
        .tabs.filter(
          (tab) => tab.group === GROUP && (tab.side === 1) === (side === 1),
        );
    expect(sides(0)).toHaveLength(2);
    expect(sides(1).at(-1)).toMatchObject({ href: "/apps/github" });
  });

  it("of the app's own a page on the side without the keyboard links to is last on that side", async () => {
    const { store } = windowOnTwoSides();
    newTabAsks.send({
      asBookmark: true,
      background: true,
      targetId: RIGHT_UP,
      url: "file:///Users/mac-user/Downloads/",
    });
    await waitFor(() => {
      const right = store
        .get(windowTabsAtom)
        .tabs.filter((tab) => tab.group === GROUP && tab.side === 1);
      expect(right.at(-1)).toMatchObject({
        href: folderHref("/Users/mac-user/Downloads"),
      });
    });
  });

  it.each([
    { from: { targetId: RIGHT_UP }, onScreen: GROUP, page: "in a tab" },
    { from: { targetId: RIGHT_UP }, onScreen: OTHER_GROUP, page: "in a tab" },
    {
      from: { after: RIGHT_UP, targetId: TABLESS_PAGE },
      onScreen: GROUP,
      page: "with no tab, after its chat's",
    },
  ])(
    "of the app's own an agent presses on a page $page waits behind in its group, with $onScreen on screen",
    async ({ from, onScreen }) => {
      const { store } = windowOnTwoSides({
        noGroup: [{ id: TABLESS_PAGE, openedBy: PAGES_CHAT }],
      });
      act(() => {
        store.set(seedAppTabsAtom, {
          recentlyClosed: [],
          selectedId: WINDOW_TAB,
          tabs: [{ id: WINDOW_TAB, pathname: groupHref(onScreen) }],
        });
      });
      const before = store.get(windowTabsAtom);
      newTabAsks.send({
        ...from,
        asBookmark: true,
        background: true,
        byAgent: true,
        url: "instrument://settings/apps",
      });
      await waitFor(() => {
        expect(store.get(windowTabsAtom).tabs).toHaveLength(
          before.tabs.length + 1,
        );
      });
      const after = store.get(windowTabsAtom);
      const ids = after.tabs.map(({ id }) => id);
      const opened = after.tabs[ids.indexOf(RIGHT_UP) + 1];
      expect(before.tabs.map(({ id }) => id)).not.toContain(opened?.id);
      expect(opened).toMatchObject({ group: GROUP, href: "/settings/apps" });
      expect(after.activeByGroup).toEqual(before.activeByGroup);
      expect(after.besideByGroup).toEqual(before.besideByGroup);
    },
  );

  it("of the app's own an agent presses again opens no second tab, but one for another part of Settings", async () => {
    const { store } = windowOnTwoSides();
    const before = store.get(windowTabsAtom).tabs.map(({ id }) => id);
    const opened = () =>
      store
        .get(windowTabsAtom)
        .tabs.flatMap((tab) =>
          tab.kind === "screen" && !before.includes(tab.id) ? [tab.href] : [],
        );
    // Each is pressed once the one before is answered, as an agent's are.
    for (const [url, shown] of [
      ["instrument://settings/apps", ["/settings/apps"]],
      ["instrument://settings/apps", ["/settings/apps"]],
      [
        "instrument://settings/general",
        ["/settings/apps", "/settings/general"],
      ],
    ] as const) {
      await act(async () => {
        newTabAsks.send({
          asBookmark: true,
          background: true,
          byAgent: true,
          targetId: RIGHT_UP,
          url,
        });
        await Promise.resolve();
      });
      await waitFor(() => {
        expect(opened()).toEqual(shown);
      });
    }
  });

  it("of a site from the side without the keyboard goes on that side", () => {
    const open = vi.fn(() => StoreId.newTabId());
    // Only `open` is reached here; the rest of the handle is the mounted browser's.
    const browser = { open } as unknown as BrowserTabsHandle;
    const { result } = windowOnTwoSides({ browser });
    act(() => {
      result.current.openers.openPage("https://a.example/", {
        from: { kind: "bookmark", tab: RIGHT_UP },
        gesture: "background",
      });
    });
    expect(open).toHaveBeenCalledWith("https://a.example/", {
      behind: true,
      group: GROUP,
      side: 1,
    });
  });
});

describe("Open in New Tab Group", () => {
  const windowMaking = () => {
    const newGroup = vi.fn<Parameters<typeof useOpeners>[0]["newGroup"]>(
      () => "group_new",
    );
    return { ...windowOnTwoSides({ newGroup }), newGroup };
  };
  it.each([
    [
      "under the group it was asked from",
      { from: { kind: "tab", tab: LEFT_PAGE } },
      false,
      true,
    ],
    [
      "at the top from a pinned group",
      { from: { kind: "tab", tab: LEFT_PAGE } },
      true,
      false,
    ],
    ["at the top from no tab", {}, false, false],
  ] satisfies [string, OpenAsk, boolean, boolean][])(
    "is %s",
    (_case, asked, pinned, isUnder) => {
      const { newGroup, result } = windowMaking();
      act(() => {
        result.current.windowTabs.setGroupOwn(GROUP, {
          pinned: pinned ? true : undefined,
        });
      });
      act(() => {
        result.current.openers.openPage("https://a.example/", {
          ...asked,
          gesture: "newGroup",
        });
      });
      expect(newGroup.mock.calls[0]?.[1]).toEqual(
        isUnder ? { place: { after: GROUP } } : {},
      );
    },
  );
});

describe("opening a bookmark folder's bookmarks together", () => {
  const NEW_GROUP = "group_new";
  /** A window whose new groups are filled at once, and whose browser says each page it opens. */
  function windowOpeningAll() {
    const opened: string[] = [];
    const made: ({ isShownHere?: boolean } | undefined)[] = [];
    // Each page's tab by its address, which the next one is said to follow.
    const pages = new Map<string, string>();
    const open: BrowserTabsHandle["open"] = (url = "", options) => {
      const id = StoreId.newTabId();
      const after =
        options?.after === undefined
          ? "nothing"
          : (pages.get(options.after) ?? options.after);
      opened.push(
        `page ${url} in ${options?.group ?? "?"} after ${after}${options?.show === true ? ", up" : ""}`,
      );
      pages.set(id, url);
      return id;
    };
    const { result, store } = windowOnTwoSides({
      // Only `open` is reached by what these open; the rest of the handle
      // is the mounted browser's, which no test here draws.
      browser: { open } as unknown as BrowserTabsHandle,
      newGroup: (fill, options) => {
        made.push(options);
        fill(NEW_GROUP);
        return NEW_GROUP;
      },
    });
    return { made, opened, result, store };
  }

  it("opens each right after the one before, in one new group, the first up", () => {
    const { made, opened, result, store } = windowOpeningAll();
    act(() => {
      result.current.openers.openAll(
        [
          { kind: "page", url: "https://a.example/" },
          { href: "/apps/github", kind: "screen" },
          // A group is no tab's, so it is left out.
          { href: groupHref(OTHER_GROUP), kind: "screen" },
          { kind: "page", url: "https://b.example/" },
        ],
        "group",
      );
    });
    const app = store
      .get(windowTabsAtom)
      .tabs.find((tab) => tab.group === NEW_GROUP);
    const { id, ...rest } = app ?? { id: "none" };
    expect({
      app: rest,
      made,
      opened: opened.map((line) => line.replace(id, "the app’s tab")),
    }).toMatchInlineSnapshot(`
      {
        "app": {
          "group": "group_new",
          "href": "/apps/github",
          "kind": "screen",
        },
        "made": [
          {},
        ],
        "opened": [
          "page https://a.example/ in group_new after nothing, up",
          "page https://b.example/ in group_new after the app’s tab",
        ],
      }
    `);
    expect(spies.showGroup).not.toHaveBeenCalledWith(NEW_GROUP, {
      newWindow: true,
    });
  });

  it("makes the group for a window of its own in New Window", () => {
    const { made, result } = windowOpeningAll();
    act(() => {
      result.current.openers.openAll(
        [{ kind: "page", url: "https://a.example/" }],
        "window",
      );
    });
    expect(made).toEqual([{ isShownHere: false }]);
    expect(spies.showGroup).toHaveBeenCalledWith(NEW_GROUP, {
      newWindow: true,
    });
  });

  it("makes no group where nothing can stand in one", () => {
    const { made, result } = windowOpeningAll();
    act(() => {
      result.current.openers.openAll(
        [{ href: groupHref(OTHER_GROUP), kind: "screen" }],
        "group",
      );
    });
    expect(made).toEqual([]);
  });
});

/**
 * Every gesture on every kind of thing, from each kind of tab a person can be
 * in, as one table: a rule that differs by kind shows as a row that reads
 * differently from its neighbors.
 */
describe("where each gesture opens each kind of thing", () => {
  const CHAT = ChatIdSchema.parse("2026-11-14-renewals");
  const NEW_GROUP = "group_new";
  const GESTURES: [string, OpenAsk][] = [
    ["click", {}],
    ["Cmd-click", { gesture: "background" }],
    ["Open in New Tab", { gesture: "newTab" }],
    ["built-in page", { gesture: "browserPage" }],
    ["Shift-click", { gesture: "newWindow" }],
    ["tab of its own", { from: { kind: "conversation" } }],
    ["other group", { from: { group: OTHER_GROUP, kind: "group" } }],
    [
      "other group, new tab",
      { from: { group: OTHER_GROUP, kind: "group" }, gesture: "newTab" },
    ],
    ["Open in Split", { gesture: "split" }],
    ["New Tab Group", { gesture: "newGroup" }],
    ["New Window", { gesture: "window" }],
  ];
  const STANDING: [string, Parameters<typeof windowOnTwoSides>[0]][] = [
    ["New Tab", { isSplit: false }],
    ["New Tab in a split", {}],
    ["a screen", { up: { href: "/activity", id: CHAT_TAB, kind: "screen" } }],
    ["a page", { up: { id: CHAT_TAB, kind: "page", openedAt: 1 } }],
  ];
  const SCREENS: [string, string][] = [
    ["settings", "/settings"],
    ["app", "/apps/github"],
    ["chat", chatHref(CHAT)],
  ];

  function landed(
    href: string,
    standing: (typeof STANDING)[number][1],
    asked: OpenAsk,
  ) {
    spies.newGroup.mockImplementation((fill) => {
      fill(NEW_GROUP);
      return NEW_GROUP;
    });
    const { result, store } = windowOnTwoSides(standing);
    const before = new Set(store.get(windowTabsAtom).tabs.map((tab) => tab.id));
    act(() => {
      result.current.openers.openScreen(href, asked);
    });
    const { tabs } = store.get(windowTabsAtom);
    const tab = tabs.find(
      (each) => each.kind === "screen" && each.href === href,
    );
    if (tab?.group === undefined) {
      return "nowhere";
    }
    const { group, id } = tab;
    const layout = result.current.windowTabs.layoutOf(group);
    const side = layout.sides.findIndex(({ tabs: inSide }) =>
      inSide.some((each) => each.id === id),
    );
    const isUp = layout.sides[side]?.up === id;
    const isInPlace =
      before.has(id) || !tabs.some((each) => each.id === CHAT_TAB);
    return [
      group === GROUP ? "here" : group,
      side === 0 ? "left" : "right",
      isInPlace ? "in place" : "new tab",
      isUp ? "up" : "behind",
      ...(isUp && layout.focused === side ? ["keyboard"] : []),
    ].join(", ");
  }

  it("a screen, an app and a chat", () => {
    const table = SCREENS.flatMap(([kind, href]) =>
      GESTURES.flatMap(([gesture, asked]) =>
        STANDING.map(
          ([from, standing]) =>
            `${kind} | ${gesture} | ${from} | ${landed(href, standing, asked)}`,
        ),
      ),
    );
    expect(`\n${table.join("\n")}\n`).toMatchInlineSnapshot(`
      "
      settings | click | New Tab | here, left, in place, up, keyboard
      settings | click | New Tab in a split | here, left, in place, up, keyboard
      settings | click | a screen | here, left, in place, up, keyboard
      settings | click | a page | here, left, in place, up, keyboard
      settings | Cmd-click | New Tab | here, left, new tab, behind
      settings | Cmd-click | New Tab in a split | here, left, new tab, behind
      settings | Cmd-click | a screen | here, left, new tab, behind
      settings | Cmd-click | a page | here, left, new tab, behind
      settings | Open in New Tab | New Tab | here, left, new tab, up, keyboard
      settings | Open in New Tab | New Tab in a split | here, left, new tab, up, keyboard
      settings | Open in New Tab | a screen | here, left, new tab, up, keyboard
      settings | Open in New Tab | a page | here, left, new tab, up, keyboard
      settings | built-in page | New Tab | here, left, in place, up, keyboard
      settings | built-in page | New Tab in a split | here, left, new tab, up, keyboard
      settings | built-in page | a screen | here, left, new tab, up, keyboard
      settings | built-in page | a page | here, left, new tab, up, keyboard
      settings | Shift-click | New Tab | here, left, new tab, up, keyboard
      settings | Shift-click | New Tab in a split | here, left, new tab, up, keyboard
      settings | Shift-click | a screen | here, left, new tab, up, keyboard
      settings | Shift-click | a page | here, left, new tab, up, keyboard
      settings | tab of its own | New Tab | here, left, in place, up, keyboard
      settings | tab of its own | New Tab in a split | here, left, new tab, up, keyboard
      settings | tab of its own | a screen | here, left, new tab, up, keyboard
      settings | tab of its own | a page | here, left, new tab, up, keyboard
      settings | other group | New Tab | group_b, left, new tab, behind
      settings | other group | New Tab in a split | group_b, left, new tab, behind
      settings | other group | a screen | group_b, left, new tab, behind
      settings | other group | a page | group_b, left, new tab, behind
      settings | other group, new tab | New Tab | group_b, left, new tab, up, keyboard
      settings | other group, new tab | New Tab in a split | group_b, left, new tab, up, keyboard
      settings | other group, new tab | a screen | group_b, left, new tab, up, keyboard
      settings | other group, new tab | a page | group_b, left, new tab, up, keyboard
      settings | Open in Split | New Tab | here, right, new tab, up, keyboard
      settings | Open in Split | New Tab in a split | here, right, new tab, up, keyboard
      settings | Open in Split | a screen | here, right, new tab, up, keyboard
      settings | Open in Split | a page | here, right, new tab, up, keyboard
      settings | New Tab Group | New Tab | group_new, left, new tab, up, keyboard
      settings | New Tab Group | New Tab in a split | group_new, left, new tab, up, keyboard
      settings | New Tab Group | a screen | group_new, left, new tab, up, keyboard
      settings | New Tab Group | a page | group_new, left, new tab, up, keyboard
      settings | New Window | New Tab | group_new, left, new tab, up, keyboard
      settings | New Window | New Tab in a split | group_new, left, new tab, up, keyboard
      settings | New Window | a screen | group_new, left, new tab, up, keyboard
      settings | New Window | a page | group_new, left, new tab, up, keyboard
      app | click | New Tab | here, left, in place, up, keyboard
      app | click | New Tab in a split | here, left, new tab, up, keyboard
      app | click | a screen | here, left, new tab, up, keyboard
      app | click | a page | here, left, new tab, up, keyboard
      app | Cmd-click | New Tab | here, left, new tab, behind
      app | Cmd-click | New Tab in a split | here, left, new tab, behind
      app | Cmd-click | a screen | here, left, new tab, behind
      app | Cmd-click | a page | here, left, new tab, behind
      app | Open in New Tab | New Tab | here, left, new tab, up, keyboard
      app | Open in New Tab | New Tab in a split | here, left, new tab, up, keyboard
      app | Open in New Tab | a screen | here, left, new tab, up, keyboard
      app | Open in New Tab | a page | here, left, new tab, up, keyboard
      app | built-in page | New Tab | here, left, in place, up, keyboard
      app | built-in page | New Tab in a split | here, left, new tab, up, keyboard
      app | built-in page | a screen | here, left, new tab, up, keyboard
      app | built-in page | a page | here, left, new tab, up, keyboard
      app | Shift-click | New Tab | here, left, new tab, up, keyboard
      app | Shift-click | New Tab in a split | here, left, new tab, up, keyboard
      app | Shift-click | a screen | here, left, new tab, up, keyboard
      app | Shift-click | a page | here, left, new tab, up, keyboard
      app | tab of its own | New Tab | here, left, in place, up, keyboard
      app | tab of its own | New Tab in a split | here, left, new tab, up, keyboard
      app | tab of its own | a screen | here, left, new tab, up, keyboard
      app | tab of its own | a page | here, left, new tab, up, keyboard
      app | other group | New Tab | here, left, in place, up, keyboard
      app | other group | New Tab in a split | here, left, new tab, up, keyboard
      app | other group | a screen | here, left, new tab, up, keyboard
      app | other group | a page | here, left, new tab, up, keyboard
      app | other group, new tab | New Tab | group_b, left, new tab, up, keyboard
      app | other group, new tab | New Tab in a split | group_b, left, new tab, up, keyboard
      app | other group, new tab | a screen | group_b, left, new tab, up, keyboard
      app | other group, new tab | a page | group_b, left, new tab, up, keyboard
      app | Open in Split | New Tab | here, right, new tab, up, keyboard
      app | Open in Split | New Tab in a split | here, right, new tab, up, keyboard
      app | Open in Split | a screen | here, right, new tab, up, keyboard
      app | Open in Split | a page | here, right, new tab, up, keyboard
      app | New Tab Group | New Tab | group_new, left, new tab, up, keyboard
      app | New Tab Group | New Tab in a split | group_new, left, new tab, up, keyboard
      app | New Tab Group | a screen | group_new, left, new tab, up, keyboard
      app | New Tab Group | a page | group_new, left, new tab, up, keyboard
      app | New Window | New Tab | group_new, left, new tab, up, keyboard
      app | New Window | New Tab in a split | group_new, left, new tab, up, keyboard
      app | New Window | a screen | group_new, left, new tab, up, keyboard
      app | New Window | a page | group_new, left, new tab, up, keyboard
      chat | click | New Tab | here, left, in place, up, keyboard
      chat | click | New Tab in a split | here, left, new tab, up, keyboard
      chat | click | a screen | here, left, new tab, up, keyboard
      chat | click | a page | here, left, new tab, up, keyboard
      chat | Cmd-click | New Tab | here, left, new tab, behind
      chat | Cmd-click | New Tab in a split | here, left, new tab, behind
      chat | Cmd-click | a screen | here, left, new tab, behind
      chat | Cmd-click | a page | here, left, new tab, behind
      chat | Open in New Tab | New Tab | here, left, new tab, up, keyboard
      chat | Open in New Tab | New Tab in a split | here, left, new tab, up, keyboard
      chat | Open in New Tab | a screen | here, left, new tab, up, keyboard
      chat | Open in New Tab | a page | here, left, new tab, up, keyboard
      chat | built-in page | New Tab | here, left, in place, up, keyboard
      chat | built-in page | New Tab in a split | here, left, new tab, up, keyboard
      chat | built-in page | a screen | here, left, new tab, up, keyboard
      chat | built-in page | a page | here, left, new tab, up, keyboard
      chat | Shift-click | New Tab | here, left, new tab, up, keyboard
      chat | Shift-click | New Tab in a split | here, left, new tab, up, keyboard
      chat | Shift-click | a screen | here, left, new tab, up, keyboard
      chat | Shift-click | a page | here, left, new tab, up, keyboard
      chat | tab of its own | New Tab | here, left, in place, up, keyboard
      chat | tab of its own | New Tab in a split | here, left, new tab, up, keyboard
      chat | tab of its own | a screen | here, left, new tab, up, keyboard
      chat | tab of its own | a page | here, left, new tab, up, keyboard
      chat | other group | New Tab | here, left, in place, up, keyboard
      chat | other group | New Tab in a split | here, left, new tab, up, keyboard
      chat | other group | a screen | here, left, new tab, up, keyboard
      chat | other group | a page | here, left, new tab, up, keyboard
      chat | other group, new tab | New Tab | here, left, new tab, up, keyboard
      chat | other group, new tab | New Tab in a split | here, left, new tab, up, keyboard
      chat | other group, new tab | a screen | here, left, new tab, up, keyboard
      chat | other group, new tab | a page | here, left, new tab, up, keyboard
      chat | Open in Split | New Tab | here, right, new tab, up, keyboard
      chat | Open in Split | New Tab in a split | here, right, new tab, up, keyboard
      chat | Open in Split | a screen | here, right, new tab, up, keyboard
      chat | Open in Split | a page | here, right, new tab, up, keyboard
      chat | New Tab Group | New Tab | group_new, left, new tab, up, keyboard
      chat | New Tab Group | New Tab in a split | group_new, left, new tab, up, keyboard
      chat | New Tab Group | a screen | group_new, left, new tab, up, keyboard
      chat | New Tab Group | a page | group_new, left, new tab, up, keyboard
      chat | New Window | New Tab | group_new, left, new tab, up, keyboard
      chat | New Window | New Tab in a split | group_new, left, new tab, up, keyboard
      chat | New Window | a screen | group_new, left, new tab, up, keyboard
      chat | New Window | a page | group_new, left, new tab, up, keyboard
      "
    `);
  });

  it("a page, as the browser is asked for it", () => {
    const table = GESTURES.flatMap(([gesture, asked]) =>
      STANDING.map(([from, standing]) => {
        spies.newGroup.mockImplementation((fill) => {
          fill(NEW_GROUP);
          return NEW_GROUP;
        });
        const asks: string[] = [];
        const say = (name: string) => (_url?: string, options?: object) => {
          asks.push(
            `${name} ${JSON.stringify(options ?? {}, (key, value: unknown) => (key === "replacing" ? "the tab up" : value))}`,
          );
          return StoreId.newTabId();
        };
        const { result } = windowOnTwoSides({
          ...standing,
          // Only what an open asks of the browser.
          browser: {
            navigate: say("navigate"),
            open: say("open"),
            openOrFocus: say("openOrFocus"),
          } as unknown as BrowserTabsHandle,
        });
        act(() => {
          result.current.openers.openPage("https://example.com/", asked);
        });
        return `${gesture} | ${from} | ${asks.join("; ")}`;
      }),
    );
    expect(`\n${table.join("\n")}\n`).toMatchInlineSnapshot(`
      "
      click | New Tab | open {"replacing":"the tab up"}
      click | New Tab in a split | open {"replacing":"the tab up"}
      click | a screen | open {"replacing":"the tab up"}
      click | a page | navigate {}
      Cmd-click | New Tab | open {"behind":true,"newTab":true}
      Cmd-click | New Tab in a split | open {"behind":true,"newTab":true}
      Cmd-click | a screen | open {"behind":true,"newTab":true}
      Cmd-click | a page | open {"behind":true,"newTab":true}
      Open in New Tab | New Tab | open {"behind":false,"newTab":true}
      Open in New Tab | New Tab in a split | open {"behind":false,"newTab":true}
      Open in New Tab | a screen | open {"behind":false,"newTab":true}
      Open in New Tab | a page | open {"behind":false,"newTab":true}
      built-in page | New Tab | open {"replacing":"the tab up"}
      built-in page | New Tab in a split | open {"behind":false,"newTab":true}
      built-in page | a screen | open {"behind":false,"newTab":true}
      built-in page | a page | open {"behind":false,"newTab":true}
      Shift-click | New Tab | open {"behind":false,"newTab":true}
      Shift-click | New Tab in a split | open {"behind":false,"newTab":true}
      Shift-click | a screen | open {"behind":false,"newTab":true}
      Shift-click | a page | open {"behind":false,"newTab":true}
      tab of its own | New Tab | open {"replacing":"the tab up"}
      tab of its own | New Tab in a split | openOrFocus {}
      tab of its own | a screen | openOrFocus {}
      tab of its own | a page | openOrFocus {}
      other group | New Tab | openOrFocus {"group":"group_b","show":false}
      other group | New Tab in a split | openOrFocus {"group":"group_b","show":false}
      other group | a screen | openOrFocus {"group":"group_b","show":false}
      other group | a page | openOrFocus {"group":"group_b","show":false}
      other group, new tab | New Tab | openOrFocus {"group":"group_b","show":false}
      other group, new tab | New Tab in a split | openOrFocus {"group":"group_b","show":false}
      other group, new tab | a screen | openOrFocus {"group":"group_b","show":false}
      other group, new tab | a page | openOrFocus {"group":"group_b","show":false}
      Open in Split | New Tab | open {"group":"group_a","side":1,"show":true}
      Open in Split | New Tab in a split | open {"after":"tab_right_up","group":"group_a","side":1,"show":true}
      Open in Split | a screen | open {"after":"tab_right_up","group":"group_a","side":1,"show":true}
      Open in Split | a page | open {"after":"tab_right_up","group":"group_a","side":1,"show":true}
      New Tab Group | New Tab | open {"group":"group_new","show":true}
      New Tab Group | New Tab in a split | open {"group":"group_new","show":true}
      New Tab Group | a screen | open {"group":"group_new","show":true}
      New Tab Group | a page | open {"group":"group_new","show":true}
      New Window | New Tab | open {"group":"group_new","show":true}
      New Window | New Tab in a split | open {"group":"group_new","show":true}
      New Window | a screen | open {"group":"group_new","show":true}
      New Window | a page | open {"group":"group_new","show":true}
      "
    `);
  });
});

describe("a setting clicked in a chat", () => {
  const CHAT = ChatIdSchema.parse("2026-11-24-grok");
  const LINK = "/settings/grok-account";
  const ROW = "/settings/providers?setting=grok-account";
  const asked: OpenAsk = { from: { chat: CHAT, kind: "chat", tab: CHAT_TAB } };
  const inChat = {
    up: { href: `/chats/${CHAT}`, id: CHAT_TAB, kind: "screen" as const },
  };
  const screens = (tabs: readonly { href?: string; side?: 0 | 1 }[]) =>
    tabs
      .filter((tab) => tab.href?.startsWith("/settings"))
      .map((tab) => [tab.href, tab.side ?? 0]);

  it("opens on the right of a chat on the left, leaving Settings in another group where it is", () => {
    const { result, store } = windowOnTwoSides(inChat);
    act(() => {
      result.current.windowTabs.openIn(
        {
          group: OTHER_GROUP,
          href: "/settings/general",
          id: "tab_settings",
          kind: "screen",
        },
        { group: OTHER_GROUP },
      );
    });
    act(() => {
      result.current.openers.openScreen(LINK, asked);
    });
    const { tabs } = store.get(windowTabsAtom);
    expect(screens(tabs.filter((tab) => tab.group === GROUP))).toEqual([
      [ROW, 1],
    ]);
    expect(screens(tabs.filter((tab) => tab.group === OTHER_GROUP))).toEqual([
      ["/settings/general", 0],
    ]);
  });

  it("walks Settings already on the right to the row", () => {
    const { result, store } = windowOnTwoSides(inChat);
    act(() => {
      result.current.openers.openScreen("/settings/general", asked);
    });
    act(() => {
      result.current.openers.openScreen(LINK, asked);
    });
    expect(screens(store.get(windowTabsAtom).tabs)).toEqual([[ROW, 1]]);
  });

  it("opens across from a chat on the right, on the left", () => {
    const { result, store } = windowOnTwoSides(inChat);
    act(() => {
      result.current.windowTabs.moveTo({
        group: GROUP,
        id: CHAT_TAB,
        index: 0,
        side: 1,
      });
    });
    act(() => {
      result.current.openers.openScreen(LINK, asked);
    });
    const layout = result.current.windowTabs.layoutOf(GROUP);
    expect(layout.sides[0]?.up).toBe(
      layout.sides[0]?.tabs.find(
        (tab) => tab.kind === "screen" && tab.href === ROW,
      )?.id,
    );
    expect(screens(store.get(windowTabsAtom).tabs)).toEqual([[ROW, 0]]);
  });

  it("opens behind across from the chat on a Command-click", () => {
    const { result, store } = windowOnTwoSides(inChat);
    act(() => {
      result.current.openers.openScreen(LINK, {
        ...asked,
        gesture: "background",
      });
    });
    expect(screens(store.get(windowTabsAtom).tabs)).toEqual([[ROW, 1]]);
    expect(result.current.windowTabs.active?.id).toBe(CHAT_TAB);
  });
});

describe("something listed under a chat of another tab group", () => {
  const CHAT = ChatIdSchema.parse("2026-11-14-renewals");

  // Closing that tab goes back to the group the person was in.
  it.each([
    ["a file", fileHref("/Users/mac-user/plan.md")],
    ["a task", taskHref(StoreId.newSessionId(), CHAT)],
  ])("brings the chat's group up at the tab of %s", (_kind, href) => {
    const { result, store } = windowOnTwoSides();
    const { windowTabs } = result.current;
    act(() => {
      windowTabs.openScreen(chatHref(CHAT), { group: OTHER_GROUP });
    });
    spies.showGroup.mockClear();
    act(() => {
      result.current.openers.openScreen(
        href,
        askedFromChat(undefined, { chat: CHAT }, { newTabs: "own" }),
      );
    });
    const opened = store
      .get(windowTabsAtom)
      .tabs.find((tab) => tab.kind === "screen" && tab.href === href);
    expect(opened).toMatchObject({ group: OTHER_GROUP });
    expect(spies.showGroup.mock.calls).toEqual([
      [OTHER_GROUP, { at: [opened?.id] }],
    ]);
    expect(
      result.current.windowTabs
        .layoutOf(OTHER_GROUP)
        .sides.some((side) => side.up === opened?.id),
    ).toBe(true);
  });
});

describe("an open asked beside a group's tab", () => {
  const APPS_TAB = "tab_apps";
  const up = { href: "/apps", id: APPS_TAB, kind: "screen" as const };

  it("hands a page to the browser beside the tab, as a click in a chat does", () => {
    const openBeside = vi.fn(() => ({
      front: true,
      id: StoreId.newTabId(),
    }));
    const { result } = windowOnTwoSides({
      browser: {
        openBeside,
      } as Partial<BrowserTabsHandle> as BrowserTabsHandle,
      isSplit: false,
      up,
    });
    act(() => {
      result.current.openers.openPage("https://keys.example/", {
        from: { kind: "besideTab", tab: APPS_TAB },
      });
    });
    expect(openBeside).toHaveBeenCalledWith("https://keys.example/", {
      chatTab: APPS_TAB,
      gesture: "click",
    });
  });

  it("makes the right side for a screen when the group has one", () => {
    const { result } = windowOnTwoSides({ isSplit: false, up });
    act(() => {
      result.current.openers.openScreen("/settings/general", {
        from: { kind: "besideTab", tab: APPS_TAB },
      });
    });
    expect(
      result.current.windowTabs
        .layoutOf(GROUP)
        .sides.map((side) =>
          side.tabs.map((tab) => (tab.kind === "screen" ? tab.href : tab.id)),
        ),
    ).toEqual([["/apps", LEFT_PAGE], ["/settings/general"]]);
  });
});

// The one rule for plain clicks (`clickPlaceOf`), read through the window's
// openers the way each surface asks them: a chat names itself, every other
// screen names the tab it was clicked in (`tab`). The surface is up on the
// left of a split, a page up on the right with another behind it. An app
// with a website opens it as a web page, so the app's row is one with none
// (`websiteOfApp`); the Apps page opens that one's page in its own tab.
describe("where a plain click on each surface opens", () => {
  const CHAT = ChatIdSchema.parse("2026-11-14-renewals");
  const OTHER_CHAT = ChatIdSchema.parse("2026-11-20-budget");
  const SURFACES: [string, string, OpenAsk][] = [
    [
      "chat",
      chatHref(CHAT),
      { from: { chat: CHAT, kind: "chat", tab: CHAT_TAB } },
    ],
    [
      "task",
      taskHref(StoreId.newSessionId(), CHAT),
      { from: { kind: "tab", tab: CHAT_TAB } },
    ],
    [
      "file",
      fileHref("/Users/mac-user/notes.md"),
      { from: { kind: "tab", tab: CHAT_TAB } },
    ],
    ["New Tab", newChatHref(), { from: { kind: "tab", tab: CHAT_TAB } }],
    ["Apps", "/apps", { from: { kind: "tab", tab: CHAT_TAB } }],
    ["Help", "/help", { from: { kind: "tab", tab: CHAT_TAB } }],
    ["History", "/activity", { from: { kind: "tab", tab: CHAT_TAB } }],
    ["Bookmarks", "/bookmarks", { from: { kind: "tab", tab: CHAT_TAB } }],
    [
      "Settings › Memory",
      "/settings/memory",
      { from: { kind: "tab", tab: CHAT_TAB } },
    ],
    [
      "Settings › Skills",
      "/settings/skills",
      { from: { kind: "tab", tab: CHAT_TAB } },
    ],
    [
      "Settings › Apps",
      "/settings/apps",
      { from: { kind: "tab", tab: CHAT_TAB } },
    ],
    [
      "Settings › Storage",
      "/settings/storage",
      { from: { kind: "tab", tab: CHAT_TAB } },
    ],
    [
      "Settings › Computers",
      "/settings/computers",
      { from: { kind: "tab", tab: CHAT_TAB } },
    ],
  ];
  const SCREEN_TARGETS: [string, string][] = [
    ["chat", chatHref(OTHER_CHAT)],
    ["app", "/apps/github"],
    ["file", fileHref("/Users/mac-user/plan.md")],
  ];

  function screenLanded(surface: string, href: string, asked: OpenAsk) {
    const { result, store } = windowOnTwoSides({
      up: { href: surface, id: CHAT_TAB, kind: "screen" },
    });
    const before = new Set(store.get(windowTabsAtom).tabs.map((tab) => tab.id));
    act(() => {
      result.current.openers.openScreen(href, asked);
    });
    const tab = store
      .get(windowTabsAtom)
      .tabs.find((each) => each.kind === "screen" && each.href === href);
    if (tab?.group === undefined) {
      return "nowhere";
    }
    const layout = result.current.windowTabs.layoutOf(tab.group);
    const side = layout.sides.findIndex(({ tabs }) =>
      tabs.some((each) => each.id === tab.id),
    );
    return [
      side === 0 ? "left" : "right",
      before.has(tab.id) || tab.id === CHAT_TAB ? "in place" : "new tab",
      layout.sides[side]?.up === tab.id ? "up" : "behind",
    ].join(", ");
  }

  function pageAsked(surface: string, asked: OpenAsk) {
    const asks: string[] = [];
    const say = (name: string) => (_url?: string, options?: object) => {
      asks.push(
        `${name} ${JSON.stringify(options ?? {}, (key, value: unknown) => (key === "replacing" ? "the tab up" : value))}`,
      );
      return name === "openBeside"
        ? { front: true, id: StoreId.newTabId() }
        : StoreId.newTabId();
    };
    const { result } = windowOnTwoSides({
      browser: {
        navigate: say("navigate"),
        open: say("open"),
        openBeside: say("openBeside"),
        openOrFocus: say("openOrFocus"),
      } as unknown as BrowserTabsHandle,
      up: { href: surface, id: CHAT_TAB, kind: "screen" },
    });
    act(() => {
      result.current.openers.openPage("https://example.com/", asked);
    });
    return asks.join("; ");
  }

  it("places each kind of thing as the surface's row of the table says", () => {
    const table = SURFACES.flatMap(([name, surface, asked]) => [
      ...SCREEN_TARGETS.map(
        ([kind, href]) =>
          `${name} | ${kind} | ${screenLanded(surface, href, asked)}`,
      ),
      `${name} | web page | ${pageAsked(surface, asked)}`,
    ]);
    expect(`\n${table.join("\n")}\n`).toMatchInlineSnapshot(`
      "
      chat | chat | right, new tab, up
      chat | app | right, new tab, up
      chat | file | right, new tab, up
      chat | web page | openBeside {"chatTab":"tab_chat","gesture":"click"}
      task | chat | right, new tab, up
      task | app | right, new tab, up
      task | file | right, new tab, up
      task | web page | openBeside {"chatTab":"tab_chat","gesture":"click"}
      file | chat | left, new tab, up
      file | app | left, new tab, up
      file | file | left, in place, up
      file | web page | open {"replacing":"the tab up"}
      New Tab | chat | left, new tab, up
      New Tab | app | left, new tab, up
      New Tab | file | left, in place, up
      New Tab | web page | open {"replacing":"the tab up"}
      Apps | chat | left, new tab, up
      Apps | app | left, new tab, up
      Apps | file | left, in place, up
      Apps | web page | openOrFocus {"after":"tab_chat","behind":false,"from":{"reason":"link","tab":"tab_chat"},"group":"group_a","show":true}
      Help | chat | left, new tab, up
      Help | app | left, new tab, up
      Help | file | left, in place, up
      Help | web page | openOrFocus {"after":"tab_chat","behind":false,"from":{"reason":"link","tab":"tab_chat"},"group":"group_a","show":true}
      History | chat | right, new tab, up
      History | app | right, new tab, up
      History | file | right, new tab, up
      History | web page | openBeside {"chatTab":"tab_chat","gesture":"click"}
      Bookmarks | chat | right, new tab, up
      Bookmarks | app | right, new tab, up
      Bookmarks | file | right, new tab, up
      Bookmarks | web page | openBeside {"chatTab":"tab_chat","gesture":"click"}
      Settings › Memory | chat | right, new tab, up
      Settings › Memory | app | right, new tab, up
      Settings › Memory | file | right, new tab, up
      Settings › Memory | web page | openBeside {"chatTab":"tab_chat","gesture":"click"}
      Settings › Skills | chat | right, new tab, up
      Settings › Skills | app | right, new tab, up
      Settings › Skills | file | right, new tab, up
      Settings › Skills | web page | openBeside {"chatTab":"tab_chat","gesture":"click"}
      Settings › Apps | chat | right, new tab, up
      Settings › Apps | app | right, new tab, up
      Settings › Apps | file | right, new tab, up
      Settings › Apps | web page | openBeside {"chatTab":"tab_chat","gesture":"click"}
      Settings › Storage | chat | right, new tab, up
      Settings › Storage | app | right, new tab, up
      Settings › Storage | file | right, new tab, up
      Settings › Storage | web page | openBeside {"chatTab":"tab_chat","gesture":"click"}
      Settings › Computers | chat | right, new tab, up
      Settings › Computers | app | right, new tab, up
      Settings › Computers | file | right, new tab, up
      Settings › Computers | web page | openBeside {"chatTab":"tab_chat","gesture":"click"}
      "
    `);
  });
});

describe("a task opened from a task's tab", () => {
  const CHAT = ChatIdSchema.parse("2026-11-14-renewals");

  it("opens across from it, the task's tab keeping its task", () => {
    const [shown, opened] = [StoreId.newSessionId(), StoreId.newSessionId()];
    const { result, store } = windowOnTwoSides({
      up: { href: taskHref(shown, CHAT), id: CHAT_TAB, kind: "screen" },
    });
    act(() => {
      result.current.openers.openScreen(taskHref(opened, CHAT), {
        from: { kind: "tab", tab: CHAT_TAB },
      });
    });
    const { tabs } = store.get(windowTabsAtom);
    expect(tabs.find((tab) => tab.id === CHAT_TAB)).toMatchObject({
      href: taskHref(shown, CHAT),
    });
    const tab = tabs.find(
      (each) => each.kind === "screen" && each.href === taskHref(opened, CHAT),
    );
    expect(result.current.windowTabs.layoutOf(GROUP).sides[1]?.up).toBe(
      tab?.id,
    );
  });
});

describe("a list's plain clicks", () => {
  const HISTORY = { href: "/activity", id: CHAT_TAB, kind: "screen" as const };
  const FIRST = fileHref("/Users/mac-user/first.md");
  const SECOND = fileHref("/Users/mac-user/second.md");
  const sideTabs = (
    result: ReturnType<typeof windowOnTwoSides>["result"],
    side: 0 | 1,
  ) =>
    result.current.windowTabs
      .layoutOf(GROUP)
      .sides[side]?.tabs.map((tab) =>
        tab.kind === "screen" ? tab.href : tab.id,
      );

  it("opens the first across, and the next in its place, the list staying put", () => {
    const { result } = windowOnTwoSides({ up: HISTORY });
    act(() => {
      result.current.openers.openScreen(FIRST, {
        from: { kind: "tab", tab: CHAT_TAB },
      });
    });
    expect(sideTabs(result, 1)).toEqual([RIGHT_UP, FIRST, RIGHT_BEHIND]);
    act(() => {
      result.current.openers.openScreen(SECOND, {
        from: { kind: "tab", tab: CHAT_TAB },
      });
    });
    expect(sideTabs(result, 1)).toEqual([RIGHT_UP, SECOND, RIGHT_BEHIND]);
    expect(sideTabs(result, 0)).toEqual(["/activity", LEFT_PAGE]);
  });

  it("keeps what it opened once another tab is up across, and opens beside that", () => {
    const { result } = windowOnTwoSides({ up: HISTORY });
    act(() => {
      result.current.openers.openScreen(FIRST, {
        from: { kind: "tab", tab: CHAT_TAB },
      });
    });
    act(() => {
      result.current.windowTabs.select(RIGHT_UP);
    });
    act(() => {
      result.current.windowTabs.select(CHAT_TAB);
    });
    act(() => {
      result.current.openers.openScreen(SECOND, {
        from: { kind: "tab", tab: CHAT_TAB },
      });
    });
    expect(sideTabs(result, 1)).toEqual([
      RIGHT_UP,
      SECOND,
      FIRST,
      RIGHT_BEHIND,
    ]);
  });

  it("opens a Cmd-click as a tab of its own behind, as anywhere", () => {
    const { result } = windowOnTwoSides({ up: HISTORY });
    act(() => {
      result.current.openers.openScreen(FIRST, {
        from: { kind: "tab", tab: CHAT_TAB },
        gesture: "background",
      });
    });
    expect(sideTabs(result, 0)).toEqual(["/activity", FIRST, LEFT_PAGE]);
  });
});

// A pick in ⌘K, the address field or a new tab's box goes where the person
// is, as a bookmark's click does in a browser: in place of the tab up, a
// copy open elsewhere or not. Over a chat, anything but a chat opens beside
// it, or in a split as a new tab on its side; a chat takes the chat's place.
// A held key asks for a new tab or a new window.
describe("a pick", () => {
  const PICKED_CHAT = ChatIdSchema.parse("2026-12-04-pick");
  const OTHER_CHAT = ChatIdSchema.parse("2026-12-04-other");
  const FILE = fileHref("/Users/mac-user/notes.md");
  const FOLDER = "/files?path=&root=~";
  const NEW_GROUP = "group_new";

  /** Each side's tabs, its up tab starred and the one with the keyboard marked. */
  function sidesOf(result: ReturnType<typeof windowOnTwoSides>["result"]) {
    const layout = result.current.windowTabs.layoutOf(GROUP);
    return layout.sides.map((side, index) =>
      [
        ...side.tabs.map(
          (tab) =>
            `${tab.kind === "screen" ? tab.href : tab.id}${tab.id === side.up ? "*" : ""}`,
        ),
        ...(layout.focused === index ? ["(keyboard)"] : []),
      ].join(" "),
    );
  }

  function pickFrom(
    standing: Parameters<typeof windowOnTwoSides>[0],
    href: string,
    ask: OpenAsk = pickAskOf("here"),
  ) {
    spies.newGroup.mockImplementation((fill) => {
      fill(NEW_GROUP);
      return NEW_GROUP;
    });
    const { result } = windowOnTwoSides(standing);
    act(() => {
      result.current.openers.openScreen(href, ask);
    });
    return sidesOf(result);
  }

  const chatUp = {
    href: chatHref(PICKED_CHAT),
    id: CHAT_TAB,
    kind: "screen" as const,
  };

  it("goes in place of the tab up, a file however many tabs show it", () => {
    const { result } = windowOnTwoSides({
      isSplit: false,
      up: { href: "/activity", id: CHAT_TAB, kind: "screen" },
    });
    act(() => {
      result.current.windowTabs.openIn(
        { group: GROUP, href: FILE, id: "tab_file", kind: "screen" },
        { group: GROUP },
      );
    });
    act(() => {
      result.current.openers.openScreen(FILE, pickAskOf("here"));
    });
    expect(sidesOf(result)).toMatchInlineSnapshot(`
      [
        "/files?file=%2FUsers%2Fmac-user%2Fnotes.md&path=&root=~* tab_left /files?file=%2FUsers%2Fmac-user%2Fnotes.md&path=&root=~ (keyboard)",
      ]
    `);
  });

  it("opens beside a chat alone, and in a split as a new tab on the chat's side, on ⌘Return too", () => {
    expect({
      alone: pickFrom({ isSplit: false, up: chatUp }, FOLDER),
      aloneNewTab: pickFrom(
        { isSplit: false, up: chatUp },
        FOLDER,
        pickAskOf("newTab"),
      ),
      split: pickFrom({ up: chatUp }, FOLDER),
    }).toMatchInlineSnapshot(`
      {
        "alone": [
          "/chats/2026-12-04-pick* tab_left",
          "/files?path=&root=~* (keyboard)",
        ],
        "aloneNewTab": [
          "/chats/2026-12-04-pick* tab_left",
          "/files?path=&root=~* (keyboard)",
        ],
        "split": [
          "/chats/2026-12-04-pick /files?path=&root=~* tab_left (keyboard)",
          "tab_right_up* tab_right_behind",
        ],
      }
    `);
  });

  it("takes a chat's place with a chat, flipping between chats", () => {
    expect(pickFrom({ isSplit: false, up: chatUp }, chatHref(OTHER_CHAT)))
      .toMatchInlineSnapshot(`
      [
        "/chats/2026-12-04-other* tab_left (keyboard)",
      ]
    `);
  });

  it("leaves both chats of a split open, on the side with the keyboard", () => {
    const { result } = windowOnTwoSides({ up: chatUp });
    act(() => {
      result.current.windowTabs.openIn(
        {
          group: GROUP,
          href: chatHref(OTHER_CHAT),
          id: "tab_other_chat",
          kind: "screen",
        },
        { after: RIGHT_UP, group: GROUP, select: true, side: 1 },
      );
    });
    act(() => {
      result.current.windowTabs.select(CHAT_TAB);
    });
    act(() => {
      result.current.openers.openScreen(FOLDER, pickAskOf("here"));
    });
    expect(sidesOf(result)).toMatchInlineSnapshot(`
      [
        "/chats/2026-12-04-pick /files?path=&root=~* tab_left (keyboard)",
        "tab_right_up /chats/2026-12-04-other* tab_right_behind",
      ]
    `);
  });

  it("opens a new tab on the chat's side of a split though the other side shows the same thing", () => {
    const { result } = windowOnTwoSides({ up: chatUp });
    act(() => {
      result.current.windowTabs.openIn(
        { group: GROUP, href: FOLDER, id: "tab_folder", kind: "screen" },
        { after: RIGHT_UP, group: GROUP, side: 1 },
      );
    });
    act(() => {
      result.current.openers.openScreen(FOLDER, pickAskOf("here"));
    });
    expect(sidesOf(result)).toMatchInlineSnapshot(`
      [
        "/chats/2026-12-04-pick /files?path=&root=~* tab_left (keyboard)",
        "tab_right_up* /files?path=&root=~ tab_right_behind",
      ]
    `);
  });

  it("opens a new tab after the tab up on ⌘Return and a new window on Shift-Return, from a chat too", () => {
    expect({
      newTab: pickFrom({ up: chatUp }, FOLDER, pickAskOf("newTab")),
      newWindow: pickFrom({ up: chatUp }, FOLDER, pickAskOf("newWindow")),
    }).toMatchInlineSnapshot(`
      {
        "newTab": [
          "/chats/2026-12-04-pick /files?path=&root=~* tab_left (keyboard)",
          "tab_right_up* tab_right_behind",
        ],
        "newWindow": [
          "/chats/2026-12-04-pick* tab_left (keyboard)",
          "tab_right_up* tab_right_behind",
        ],
      }
    `);
    expect(spies.showGroup).toHaveBeenLastCalledWith(NEW_GROUP, {
      newWindow: true,
    });
  });
});

/**
 * Where every open asked of a tab lands today, through the window's own
 * openers: each surface up on the left, in a group of one side and of two,
 * asked from that tab as the surface asks, as a ⌘K pick over it, and with
 * nothing named, by each gesture, for each kind of thing. One line per
 * case, kept in a file so a change to placement shows as the lines it
 * moves; a refactor of placement keeps every line, and a change meant to
 * move one says which.
 *
 * A screen's line draws the group after it, its sides in brackets, `*` on
 * the tab up on its side, `+` on the tab the open made, `⌨` on the side
 * with the keyboard; the tabs there before are `up` (the surface), `left`
 * behind it, and `right` and `right2` across. A web page's line is what the
 * window asks its pages of, which `placement-record/beside-chat.txt`
 * follows on from for a page beside a chat.
 */
describe("where every open asked of a tab lands", () => {
  const CHAT = ChatIdSchema.parse("2026-11-14-renewals");
  const OTHER_CHAT = ChatIdSchema.parse("2026-11-20-budget");
  type Up = NonNullable<Parameters<typeof windowOnTwoSides>[0]>["up"];
  const SURFACES: [string, Up, OpenAsk][] = [
    [
      "chat",
      { href: chatHref(CHAT), id: CHAT_TAB, kind: "screen" },
      { from: { chat: CHAT, kind: "chat", tab: CHAT_TAB } },
    ],
    [
      "file",
      {
        href: fileHref("/Users/mac-user/notes.md"),
        id: CHAT_TAB,
        kind: "screen",
      },
      { from: { kind: "tab", tab: CHAT_TAB } },
    ],
    [
      "New Tab",
      { href: newChatHref(), id: CHAT_TAB, kind: "screen" },
      { from: { kind: "tab", tab: CHAT_TAB } },
    ],
    [
      "Help",
      { href: "/help", id: CHAT_TAB, kind: "screen" },
      { from: { kind: "tab", tab: CHAT_TAB } },
    ],
    [
      "History",
      { href: "/activity", id: CHAT_TAB, kind: "screen" },
      { from: { kind: "tab", tab: CHAT_TAB } },
    ],
    [
      "web page",
      { id: CHAT_TAB, kind: "page", openedAt: 0 },
      { from: { kind: "tab", tab: CHAT_TAB } },
    ],
  ];
  const ASKED: [string, (own: OpenAsk) => OpenAsk][] = [
    ["from it", (own) => own],
    ["⌘K pick over it", () => ({ from: { kind: "pick", tab: CHAT_TAB } })],
    ["from nowhere", () => ({})],
  ];
  const GESTURES = ["click", "background", "newTab", "split"] as const;
  const SCREENS: [string, string][] = [
    ["chat", chatHref(OTHER_CHAT)],
    ["app", "/apps/github"],
    ["file", fileHref("/Users/mac-user/plan.md")],
  ];
  const NAMES: Record<string, string> = {
    [CHAT_TAB]: "up",
    [LEFT_PAGE]: "left",
    [RIGHT_BEHIND]: "right2",
    [RIGHT_UP]: "right",
  };

  function screenLine(up: Up, isSplit: boolean, href: string, asked: OpenAsk) {
    const { result, store } = windowOnTwoSides({ isSplit, up });
    const groupsBefore = spies.newGroup.mock.calls.length;
    const before = new Set(store.get(windowTabsAtom).tabs.map((tab) => tab.id));
    act(() => {
      result.current.openers.openScreen(href, asked);
    });
    const { tabs } = store.get(windowTabsAtom);
    const made = tabs.find((tab) => !before.has(tab.id));
    if (spies.newGroup.mock.calls.length > groupsBefore) {
      return "a new tab group";
    }
    if (made !== undefined && made.group !== GROUP) {
      return `a tab in ${made.group ?? "no group"}`;
    }
    const layout = result.current.windowTabs.layoutOf(GROUP);
    const walked =
      made === undefined &&
      tabs.some(
        (tab) =>
          tab.id === CHAT_TAB && tab.kind === "screen" && tab.href === href,
      );
    return (
      layout.sides
        .map(
          (side, index) =>
            `[${index === layout.focused ? "⌨ " : ""}${side.tabs
              .map(
                (tab) =>
                  `${NAMES[tab.id] ?? "new"}${tab.id === side.up ? "*" : ""}${tab.id === made?.id ? "+" : ""}`,
              )
              .join(" ")}]`,
        )
        .join(" ") + (walked ? " (up walked there)" : "")
    );
  }

  function pageLine(up: Up, isSplit: boolean, asked: OpenAsk) {
    const asks: string[] = [];
    const say = (name: string) => (_url?: string, options?: object) => {
      asks.push(
        `${name} ${JSON.stringify(options ?? {}, (key, value: unknown) => (key === "replacing" ? "the tab up" : value))}`,
      );
      return name === "openBeside"
        ? { front: true, id: StoreId.newTabId() }
        : StoreId.newTabId();
    };
    const groupsBefore = spies.newGroup.mock.calls.length;
    const { result } = windowOnTwoSides({
      browser: {
        navigate: say("navigate"),
        open: say("open"),
        openBeside: say("openBeside"),
        openOrFocus: say("openOrFocus"),
      } as unknown as BrowserTabsHandle,
      isSplit,
      up,
    });
    act(() => {
      result.current.openers.openPage("https://example.com/", asked);
    });
    if (spies.newGroup.mock.calls.length > groupsBefore) {
      asks.push("a new tab group");
    }
    return asks
      .join("; ")
      .replaceAll(CHAT_TAB, "up")
      .replaceAll(GROUP, "group");
  }

  it("keeps every case where it lands today", async () => {
    const lines = SURFACES.flatMap(([surface, up, own]) =>
      [false, true].flatMap((isSplit) =>
        ASKED.flatMap(([asking, askOf]) =>
          GESTURES.flatMap((gesture) => {
            const asked = { ...askOf(own), gesture };
            const head = `${surface}${isSplit ? " | 2 pages" : " alone"} · ${asking} · ${gesture}`;
            return [
              ...SCREENS.map(
                ([kind, href]) =>
                  `${head} · ${kind} → ${screenLine(up, isSplit, href, asked)}`,
              ),
              `${head} · web page → ${pageLine(up, isSplit, asked)}`,
            ];
          }),
        ),
      ),
    );
    await expect(`${lines.join("\n")}\n`).toMatchFileSnapshot(
      "./placement-record/openers.txt",
    );
  });
});

describe("tabs opened beside a chat together", () => {
  const CHAT = ChatIdSchema.parse("2026-11-14-renewals");

  it("opens across from a chat alone in the order asked, the first up, a page after a file included", async () => {
    let change: ReturnType<typeof useWindowTabsChange> | undefined;
    const { result, store } = windowOnTwoSides({
      browser: {
        openBeside: (
          url: string,
          {
            id: _id,
            isLoaded: _isLoaded,
            openedBy: _by,
            ...ask
          }: Record<string, unknown>,
        ) =>
          change?.("openPageBesideChat", {
            ask: ask as never,
            id: StoreId.newTabId(),
            openedAt: 1,
            url,
          }),
      } as unknown as BrowserTabsHandle,
      isSplit: false,
      up: { href: chatHref(CHAT), id: CHAT_TAB, kind: "screen" },
    });
    change = result.current.change;
    act(() => {
      result.current.openers.openTabs(
        [
          { kind: "path", path: "/Users/mac-user/plan.pdf" },
          { kind: "page", url: "https://oscar.example/" },
          { kind: "path", path: "/Users/mac-user/scan.png" },
          { kind: "page", url: "https://mail.example/" },
        ],
        { from: { chat: CHAT, kind: "chat", tab: CHAT_TAB } },
      );
    });
    const named = () =>
      result.current.windowTabs.layoutOf(GROUP).sides.map((side) =>
        side.tabs.map((tab) => {
          const name =
            tab.kind === "page"
              ? (tab.url ?? tab.id)
              : tab.href.includes("plan.pdf")
                ? "plan.pdf"
                : tab.href.includes("scan.png")
                  ? "scan.png"
                  : tab.id;
          return tab.id === side.up ? `${name}*` : name;
        }),
      );
    await waitFor(() => {
      expect(store.get(windowTabsAtom).tabs).toHaveLength(8);
    });
    expect(named()).toEqual([
      [`${CHAT_TAB}*`, LEFT_PAGE],
      [
        "plan.pdf*",
        "https://oscar.example/",
        "scan.png",
        "https://mail.example/",
      ],
    ]);
  });
});
