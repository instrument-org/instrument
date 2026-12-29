import { type DrawnIn } from "@/shared/kept-state";
import { fileHref, folderHref } from "@/shared/computer-href";
import { TabIdSchema } from "@/shared/tabs";
import {
  type ChatId,
  ChatIdSchema,
  browserTargetOf,
  StoreId,
  type WindowTabRequest,
} from "@instrument-org/workspace/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createStore, Provider, useSetAtom } from "jotai";
import { type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { closeTabGroup } from "@/shared/tabs-model";

import { appTabsAtom, seedAppTabsAtom, useAppTabs } from "./app-tabs";
import { type BrowserTabsHandle } from "./browser-tabs";
import { seedWindowTabGroupsAtom, windowTabGroupsAtom } from "./open-groups";
import { type OpenAsk, pickAskOf } from "./open-ask";
import { openLinkAddress } from "./open-link-address";
import { useOpeners } from "./use-openers";
import { taskHref } from "./tab-location";
import { groupLayoutOf } from "@/shared/window/tab-model";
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

const { agent, tabDone } = vi.hoisted(() => {
  const waiting: WindowTabRequest[] = [];
  let wake = () => {};
  return {
    agent: {
      /** Sends an agent's ask down the window's tab stream. */
      ask: (request: WindowTabRequest) => {
        waiting.push(request);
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
    },
    tabDone: vi.fn(async () => {}),
  };
});

const spies = vi.hoisted(() => ({
  groupTabs: vi.fn((_ids: readonly string[]) => "group_made"),
  newGroup: vi.fn(
    (
      _fill: (group: string) => void,
      _options?: { isShownHere?: boolean },
    ): string => "group_a",
  ),
  newWindow: vi.fn((_moving: { group: string } | { tabs: readonly string[] }) =>
    Promise.resolve({ group: "group_made" }),
  ),
  moveTabs: vi.fn(
    (_ids: readonly string[], _group: string, _placing?: unknown) => {},
  ),
  pageMarks: {
    unreached: [] as string[],
    using: [] as {
      camera: boolean;
      microphone: boolean;
      paused: boolean;
      targetId: string;
    }[],
  },
  closedEntry: { current: undefined as string | undefined },
  /** The tab group another open window shows, where one does. */
  shownElsewhere: { current: undefined as string | undefined },
  /** Why this window is out of sight, where main says it is. */
  outOfSightHere: { current: undefined as "hidden" | "minimized" | undefined },
  /** The tab group main says this window shows. */
  shownHere: { current: "group_a" as string },
  reopenClosed: vi.fn((_entry: string) => {}),
  /** The tasks a chat's list has, as the workspace reads them. */
  tasks: [] as unknown[],
  showGroup: vi.fn((_group: string) => {}),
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
    actions: {
      list: {
        call: async () => ({
          actions: [
            {
              at: "2026-11-15T09:00:00.000Z",
              kind: "page",
              title: "Example Domain",
              url: "https://example.com/",
            },
          ],
          next: null,
        }),
      },
    },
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
      pageMarks: { call: async () => spies.pageMarks },
    },
    window: {
      bringForward: { call: async () => {} },
      closedElsewhere: { call: async () => CLOSED_ELSEWHERE },
      events: { openMenuLink: { call: async () => silent() } },
      tabGroupsByWindow: {
        call: async () => [
          {
            groups: [GROUP, OTHER_GROUP],
            isThisWindow: true,
            ...(spies.outOfSightHere.current === undefined
              ? {}
              : { outOfSight: spies.outOfSightHere.current }),
            shown: spies.shownHere.current,
          },
          ...(spies.shownElsewhere.current === undefined
            ? []
            : [
                {
                  groups: [spies.shownElsewhere.current],
                  isThisWindow: false,
                  shown: spies.shownElsewhere.current,
                },
              ]),
        ],
      },
    },
    workspace: {
      // A page's file gives no title of its own here.
      computer: {
        titles: {
          queryOptions: ({ input }: { input: unknown }) => ({
            queryFn: async () => ({}),
            queryKey: ["titles", input],
          }),
        },
      },
      chats: {
        live: {
          tasks: {
            experimental_liveOptions: ({ input }: { input: unknown }) => ({
              queryKey: ["tasks", input],
            }),
          },
        },
        tasks: { call: async () => spies.tasks },
        // Every path is where the agent says it is.
        files: {
          hostPaths: {
            call: async ({ filePaths }: { filePaths: string[] }) =>
              Object.fromEntries(filePaths.map((path) => [path, path])),
          },
        },
      },
      window: {
        events: {
          tab: {
            call: async (_input: undefined, options: { signal: AbortSignal }) =>
              agent.stream(options.signal),
          },
        },
        tabDone: { call: tabDone },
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

const GROUP = "group_a";
const CHAT_TAB = "tab_chat";
/** A chat whose agent's page another window's closed list has, beside a close of no chat's. */
const ELSEWHERE_CHAT = ChatIdSchema.parse("2026-11-30-elsewhere");
const CLOSED_ELSEWHERE = [
  {
    closedAt: 5,
    groupTab: {
      group: "group_far",
      id: "tab_far",
      kind: "page",
      openedAt: 0,
      openedBy: ELSEWHERE_CHAT,
      url: "https://example.com/far",
    },
    id: "closed_far",
    pathname: groupHref("group_far"),
  },
  {
    closedAt: 6,
    groupTab: {
      group: "group_other",
      href: "/settings/",
      id: "tab_other",
      kind: "screen",
    },
    id: "closed_other",
    pathname: groupHref("group_other"),
  },
];
const LEFT_PAGE = "tab_left";
const RIGHT_UP = "tab_right_up";
const RIGHT_BEHIND = "tab_right_behind";
const WINDOW_TAB = TabIdSchema.parse("window");
const OTHER_GROUP = "group_b";
const OTHER_UP = "tab_b_up";
const OTHER_BEHIND = "tab_b_behind";

/**
 * A window on a group of two sides: the person in the chat on the left, a
 * page up on the right with another waiting behind it.
 */
function windowOnTwoSides({
  browser = null,
  isSplit = true,
  newGroup = (fill, options) => spies.newGroup(fill, options),
  noGroup = [],
  up = { href: "/chats", id: CHAT_TAB, kind: "screen" },
}: Partial<Pick<Parameters<typeof useOpeners>[0], "browser" | "newGroup">> & {
  /** Whether the right side is there at all. */
  isSplit?: boolean;
  /** Page tabs in no group: the pages agents opened with no tab. */
  noGroup?: { id: string; openedBy: ChatId }[];
  /** The tab the person is in, on the left. */
  up?:
    | { href: string; id: string; kind: "screen" }
    | {
        id: string;
        kind: "page";
        openedAt: number;
        openedBy?: ChatId;
        shownToPerson?: true;
      };
} = {}) {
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
        groupTabs: spies.groupTabs,
        isOpen: true,
        moveTabs: spies.moveTabs,
        names: { appsBySlug: new Map(), chatTitles: new Map() },
        newGroup,
        newWindow: spies.newWindow,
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
    store.set(seedWindowTabGroupsAtom, [GROUP, OTHER_GROUP]);
    store.set(seedAppTabsAtom, {
      recentlyClosed: [],
      selectedId: WINDOW_TAB,
      tabs: [{ id: WINDOW_TAB, pathname: groupHref(GROUP) }],
    });
  });
  act(() => {
    result.current.seed({
      activeByGroup: { [GROUP]: up.id, [OTHER_GROUP]: OTHER_UP },
      ...(isSplit ? { besideByGroup: { [GROUP]: RIGHT_UP } } : {}),
      groups: {},
      tabs: [
        { group: GROUP, ...up },
        { group: GROUP, id: LEFT_PAGE, kind: "page", openedAt: 1 },
        ...(isSplit
          ? [RIGHT_UP, RIGHT_BEHIND].map((id, index) => ({
              group: GROUP,
              id,
              kind: "page" as const,
              openedAt: index + 2,
              side: 1 as const,
            }))
          : []),
        { group: OTHER_GROUP, id: OTHER_UP, kind: "page", openedAt: 4 },
        {
          group: OTHER_GROUP,
          id: OTHER_BEHIND,
          kind: "page",
          openedAt: 5,
          url: "https://example.com/behind",
        },
        ...noGroup.map((page) => ({
          ...page,
          kind: "page" as const,
          openedAt: 6,
        })),
      ],
    });
  });
  return { result, store };
}

describe("an agent showing a tab already open", () => {
  it("brings it up on the other side, the keyboard staying with the person", async () => {
    const { result, store } = windowOnTwoSides();
    agent.ask({
      action: { kind: "show", tabId: RIGHT_BEHIND },
      requestId: "r1",
    });
    await waitFor(() => {
      expect(tabDone).toHaveBeenCalledWith({
        requestId: "r1",
        tabId: RIGHT_BEHIND,
      });
    });
    const layout = result.current.windowTabs.layoutOf(GROUP);
    expect(layout.focused).toBe(0);
    expect(layout.sides.map((side) => side.up)).toEqual([
      CHAT_TAB,
      RIGHT_BEHIND,
    ]);
    expect(store.get(windowTabsAtom).activeByGroup[GROUP]).toBe(CHAT_TAB);
  });

  it("leaves one on the keyboard's own side behind the tab the person is in", async () => {
    const { result } = windowOnTwoSides();
    agent.ask({ action: { kind: "show", tabId: LEFT_PAGE }, requestId: "r2" });
    await waitFor(() => {
      expect(tabDone).toHaveBeenCalledWith({
        requestId: "r2",
        tabId: LEFT_PAGE,
        unshown: true,
      });
    });
    const layout = result.current.windowTabs.layoutOf(GROUP);
    expect(layout.sides.map((side) => side.up)).toEqual([CHAT_TAB, RIGHT_UP]);
  });

  it("brings one on the keyboard's own side up over their tab when asked to", async () => {
    const { result } = windowOnTwoSides();
    agent.ask({
      action: { front: true, kind: "show", tabId: LEFT_PAGE },
      requestId: "r2f",
    });
    await waitFor(() => {
      expect(tabDone).toHaveBeenCalledWith({
        requestId: "r2f",
        tabId: LEFT_PAGE,
      });
    });
    const layout = result.current.windowTabs.layoutOf(GROUP);
    expect(layout.focused).toBe(0);
    expect(layout.sides.map((side) => side.up)).toEqual([LEFT_PAGE, RIGHT_UP]);
  });
});

// `window show` and `window wait` ask `show`; an agent's first click or
// typing in a page asks `bringAcross`. The chat's tab is the one up on the
// left, with LEFT_PAGE behind it there.
describe("a tab behind the chat on its own side", () => {
  it.each<[string, "bringAcross" | "show", boolean, unknown[] | undefined]>([
    [
      "shown, chat alone: across",
      "show",
      false,
      [[LEFT_PAGE], GROUP, { side: 1 }],
    ],
    ["shown, split: across", "show", true, [[LEFT_PAGE], GROUP, { side: 1 }]],
    [
      "acted in, chat alone: across",
      "bringAcross",
      false,
      [[LEFT_PAGE], GROUP, { side: 1 }],
    ],
    ["acted in, split: where it is", "bringAcross", true, undefined],
  ])("%s", async (_label, kind, isSplit, moved) => {
    spies.moveTabs.mockClear();
    windowOnTwoSides({ isSplit });
    agent.ask({
      action: { kind, tabId: LEFT_PAGE },
      chatTab: CHAT_TAB,
      requestId: `across-${kind}-${String(isSplit)}`,
    });
    await waitFor(() => {
      expect(tabDone).toHaveBeenCalledWith({
        requestId: `across-${kind}-${String(isSplit)}`,
        tabId: LEFT_PAGE,
      });
    });
    expect(spies.moveTabs.mock.calls[0]).toEqual(moved);
  });
});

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
      up: { href: chatHref(ELSEWHERE_CHAT), id: CHAT_TAB, kind: "screen" },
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

  it("opens one from a page of the chat's with no tab behind the chat, in its group", async () => {
    const openBehind = vi.fn<BrowserTabsHandle["openBehind"]>(() =>
      StoreId.newTabId(),
    );
    windowOnTwoSides({
      browser: {
        openBehind,
      } as Partial<BrowserTabsHandle> as BrowserTabsHandle,
      isSplit: false,
      noGroup: [{ id: "tab_no_tab", openedBy: ELSEWHERE_CHAT }],
      up: { href: chatHref(ELSEWHERE_CHAT), id: CHAT_TAB, kind: "screen" },
    });
    newTabAsks.send({
      background: true,
      byAgent: true,
      targetId: "tab_no_tab",
      url: URL,
    });
    await waitFor(() => {
      expect(openBehind).toHaveBeenCalled();
    });
    expect(openBehind.mock.calls[0]?.[1]).toMatchObject({
      after: CHAT_TAB,
      group: GROUP,
    });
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
      expect(spies.showGroup).toHaveBeenCalledWith(GROUP);
    });
    expect(spies.showGroup).toHaveBeenCalledTimes(1);
  });
});

describe("an agent's asks after one that goes wrong", () => {
  it("are answered though a page never answers the read before them", async () => {
    vi.useFakeTimers();
    try {
      const browser = {
        readPageText: () => new Promise<never>(() => {}),
      } as Partial<BrowserTabsHandle> as BrowserTabsHandle;
      windowOnTwoSides({ browser });
      agent.ask({
        action: { kind: "read", tabId: RIGHT_UP },
        requestId: "unanswered",
      });
      agent.ask({
        action: { kind: "show", tabId: RIGHT_BEHIND },
        requestId: "r3",
      });
      await act(() => vi.advanceTimersByTimeAsync(1000));
      expect(tabDone).toHaveBeenCalledWith({
        requestId: "r3",
        tabId: RIGHT_BEHIND,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("are answered though the one before them threw, which says so", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const browser = {
      readPageText: () => Promise.reject(new Error("no page")),
    } as Partial<BrowserTabsHandle> as BrowserTabsHandle;
    windowOnTwoSides({ browser });
    agent.ask({ action: { kind: "read", tabId: RIGHT_UP }, requestId: "r4" });
    agent.ask({
      action: { kind: "show", tabId: RIGHT_BEHIND },
      requestId: "r5",
    });
    await waitFor(() => {
      expect(tabDone).toHaveBeenCalledWith({
        requestId: "r5",
        tabId: RIGHT_BEHIND,
      });
    });
    expect(tabDone).toHaveBeenCalledWith({
      error: "the window could not do that.",
      requestId: "r4",
    });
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
  spies.shownElsewhere.current = undefined;
  spies.outOfSightHere.current = undefined;
  spies.shownHere.current = GROUP;
});

/** Sends an ask down the tab stream and waits for the window's answer to it. */
async function answerTo(
  action: WindowTabRequest["action"],
  requestId: string,
  chatId?: ChatId,
) {
  agent.ask({ action, ...(chatId === undefined ? {} : { chatId }), requestId });
  await waitFor(() => {
    expect(tabDone).toHaveBeenCalledWith(
      expect.objectContaining({ requestId }),
    );
  });
  return tabDone.mock.calls
    .map(([answer]: unknown[]) => answer)
    .find(
      (answer): answer is { requestId: string } =>
        typeof answer === "object" &&
        answer !== null &&
        "requestId" in answer &&
        answer.requestId === requestId,
    );
}

describe("an agent's list while the window is out of sight", () => {
  it("says so for the group it shows, and not for the others", async () => {
    windowOnTwoSides();
    spies.outOfSightHere.current = "minimized";
    const answer = await answerTo({ group: GROUP, kind: "list" }, "l1");
    expect(answer).toMatchObject({
      read: { layout: { outOfSight: "minimized" } },
      windows: [
        {
          groups: [
            { group: { id: GROUP }, outOfSight: "minimized" },
            expect.not.objectContaining({ outOfSight: expect.anything() }),
          ],
        },
      ],
    });
  });
});

describe("an agent and the window's other tab groups", () => {
  it("lists every group of the window, the one not on screen marked so", async () => {
    windowOnTwoSides();
    const answer = await answerTo({ kind: "list" }, "l1");
    const windows = (answer as { windows?: unknown }).windows as {
      groups: { group: { id: string }; isShown?: boolean }[];
      isThisWindow?: boolean;
    }[];
    expect(
      windows.map((window) => ({
        groups: window.groups.map((group) => [group.group.id, group.isShown]),
        isThisWindow: window.isThisWindow,
      })),
    ).toEqual([
      {
        groups: [
          [GROUP, undefined],
          [OTHER_GROUP, false],
        ],
        isThisWindow: true,
      },
    ]);
  });

  it("lists pinned groups first, with each group's pin, project and last showing", async () => {
    const { result } = windowOnTwoSides();
    act(() => {
      result.current.windowTabs.setGroupOwn(OTHER_GROUP, {
        pinned: true,
        project: "project_launch",
        shownAt: 5000,
      });
    });
    const answer = await answerTo({ kind: "list" }, "l2");
    const windows = (answer as { windows?: unknown }).windows as {
      groups: Record<string, unknown>[];
    }[];
    expect(
      windows[0]?.groups.map(({ group, pinned, project, shownAt }) => ({
        group,
        pinned,
        project,
        shownAt,
      })),
    ).toEqual([
      {
        group: { id: OTHER_GROUP },
        pinned: true,
        project: "project_launch",
        shownAt: 5000,
      },
      { group: { id: GROUP } },
    ]);
  });

  it("answers a chat in no group with the page tabs its agents opened, and no pages of a group", async () => {
    windowOnTwoSides({
      noGroup: [{ id: "tab_no_tab", openedBy: ELSEWHERE_CHAT }],
      up: {
        id: CHAT_TAB,
        kind: "page",
        openedAt: 0,
        openedBy: ELSEWHERE_CHAT,
      },
    });
    const answer = (await answerTo({ kind: "list" }, "l5", ELSEWHERE_CHAT)) as {
      opened?: { id: string }[];
      pages?: unknown;
    };
    expect(answer.opened?.map(({ id }) => id)).toEqual([CHAT_TAB]);
    expect(answer.pages).toBeUndefined();
  });

  it("titles each group as its sidebar row does, by the tab held for it", async () => {
    const { result } = windowOnTwoSides();
    act(() => {
      result.current.windowTabs.setGroupOwn(OTHER_GROUP, {
        lead: OTHER_BEHIND,
      });
    });
    const answer = await answerTo({ kind: "list" }, "l3");
    const windows = (answer as { windows?: unknown }).windows as {
      groups: { title: string }[];
    }[];
    expect(windows[0]?.groups.map(({ title }) => title)).toEqual([
      "New Tab",
      "example.com/behind",
    ]);
  });

  it("marks the pages using the microphone or camera, and those not reached", async () => {
    const [first, second] = [StoreId.newTabId(), StoreId.newTabId()];
    const { result } = windowOnTwoSides();
    act(() => {
      for (const id of [first, second]) {
        result.current.change("openPageTab", {
          behind: false,
          into: OTHER_GROUP,
          newTab: false,
          page: { id, openedAt: 6 },
          show: false,
        });
      }
    });
    spies.pageMarks = {
      unreached: [browserTargetOf(first)],
      using: [
        {
          camera: false,
          microphone: true,
          paused: true,
          targetId: browserTargetOf(second),
        },
      ],
    };
    const answer = await answerTo({ kind: "list" }, "l3");
    const windows = (answer as { windows?: unknown }).windows as {
      groups: { marks?: unknown }[];
    }[];
    expect(windows[0]?.groups.map(({ marks }) => marks)).toEqual([
      undefined,
      {
        [first]: { failed: true },
        [second]: {
          using: { camera: false, microphone: true, paused: true },
        },
      },
    ]);
    spies.pageMarks = { unreached: [], using: [] };
  });

  it("marks a task's tab whose task stopped, as its row says Stopped", async () => {
    const chat = ChatIdSchema.parse("2026-11-26-plans");
    const [stopped, done] = [StoreId.newSessionId(), StoreId.newSessionId()];
    const { result } = windowOnTwoSides();
    act(() => {
      for (const [id, task] of [
        [OTHER_UP, stopped],
        [OTHER_BEHIND, done],
      ] as const) {
        result.current.windowTabs.replace(id, {
          group: OTHER_GROUP,
          href: taskHref(task, chat),
          id,
          kind: "screen",
        });
      }
    });
    spies.tasks = [
      { id: stopped, status: { kind: "failed", line: "" }, working: false },
      { id: done, status: { kind: "done", line: "" }, working: false },
    ];
    const answer = await answerTo({ kind: "list" }, "l4");
    const windows = (answer as { windows?: unknown }).windows as {
      groups: { marks?: unknown }[];
    }[];
    expect(windows[0]?.groups.map(({ marks }) => marks)).toEqual([
      undefined,
      { [OTHER_UP]: { stopped: true } },
    ]);
    spies.tasks = [];
  });

  it("brings up a tab in a group not on screen without switching the window to it", async () => {
    const { result } = windowOnTwoSides();
    await answerTo({ kind: "show", tabId: OTHER_BEHIND }, "t1");
    expect(spies.showGroup).not.toHaveBeenCalled();
    expect(result.current.windowTabs.layoutOf(OTHER_GROUP).sides[0]?.up).toBe(
      OTHER_BEHIND,
    );
  });

  it("leaves a tab behind the tab the person is working in, in a group another window shows", async () => {
    const { result } = windowOnTwoSides();
    spies.shownElsewhere.current = OTHER_GROUP;
    expect(await answerTo({ kind: "show", tabId: OTHER_BEHIND }, "t3")).toEqual(
      { requestId: "t3", tabId: OTHER_BEHIND, unshown: true },
    );
    expect(result.current.windowTabs.layoutOf(OTHER_GROUP).sides[0]?.up).toBe(
      OTHER_UP,
    );
  });

  it("leaves the group on screen for a tab in it", async () => {
    windowOnTwoSides();
    await answerTo({ kind: "show", tabId: RIGHT_BEHIND }, "t2");
    expect(spies.showGroup).not.toHaveBeenCalled();
  });

  it("opens into another group without switching the window to it", async () => {
    const { result, store } = windowOnTwoSides();
    const answer = await answerTo(
      {
        group: OTHER_GROUP,
        kind: "open",
        show: true,
        target: { address: "instrument://app/github", kind: "app" },
      },
      "o1",
    );
    const opened = store
      .get(windowTabsAtom)
      .tabs.find((tab) => tab.id === (answer as { tabId?: string }).tabId);
    expect(opened?.group).toBe(OTHER_GROUP);
    expect(result.current.windowTabs.groupOnScreen).toBe(GROUP);
    expect(result.current.windowTabs.layoutOf(OTHER_GROUP).sides[0]?.up).toBe(
      opened?.id,
    );
    expect(spies.showGroup).not.toHaveBeenCalled();
  });

  it("opens into a named group another window shows behind what is up there", async () => {
    const { result } = windowOnTwoSides();
    spies.shownElsewhere.current = OTHER_GROUP;
    const answer = await answerTo(
      {
        group: OTHER_GROUP,
        kind: "open",
        show: true,
        target: { address: "instrument://app/github", kind: "app" },
      },
      "o4",
    );
    expect(answer).toMatchObject({ behind: true });
    expect(result.current.windowTabs.layoutOf(OTHER_GROUP).sides[0]?.up).toBe(
      OTHER_UP,
    );
  });

  it("opens into a named group on screen behind what is up there, or up when asked to", async () => {
    const { result } = windowOnTwoSides();
    const open = {
      group: GROUP,
      kind: "open",
      show: true,
      target: { address: "instrument://app/github", kind: "app" },
    } as const;
    const behind = await answerTo(open, "o2");
    expect(behind).toMatchObject({ behind: true });
    expect(result.current.windowTabs.layoutOf(GROUP).sides[0]?.up).toBe(
      CHAT_TAB,
    );
    const front = await answerTo({ ...open, front: true }, "o3");
    expect(front).toMatchObject({ behind: false });
    expect(result.current.windowTabs.layoutOf(GROUP).sides[0]?.up).toBe(
      (front as { tabId?: string }).tabId,
    );
  });

  it.each([false, true])(
    "leaves the tabs of a group another window shows, pinned %s",
    async (pinned) => {
      const { result, store } = windowOnTwoSides();
      act(() => {
        store.set(seedWindowTabGroupsAtom, [GROUP]);
        result.current.windowTabs.setGroupOwn(OTHER_GROUP, {
          pinned: pinned ? true : undefined,
        });
      });
      const elsewhere = `tab ${OTHER_BEHIND} is in the tab group ${OTHER_GROUP}, which is open in another window;`;
      for (const action of [
        { group: GROUP, kind: "moveTabs", tabIds: [OTHER_BEHIND] },
        { kind: "groupTabs", tabIds: [LEFT_PAGE, OTHER_BEHIND] },
      ] as const) {
        expect(
          await answerTo({ ...action, tabIds: [...action.tabIds] }, "e2"),
        ).toEqual({
          error: `${elsewhere} it moves only from its own window.`,
          requestId: "e2",
        });
      }
      expect(spies.moveTabs).not.toHaveBeenCalled();
      expect(spies.groupTabs).not.toHaveBeenCalled();
    },
  );

  it("steps a tab back and forward between what it showed, as its arrows do", async () => {
    const { result } = windowOnTwoSides();
    // A page's id is one its guest can be found by.
    const page = StoreId.newTabId();
    act(() => {
      result.current.windowTabs.replace(RIGHT_BEHIND, {
        group: GROUP,
        id: page,
        kind: "page",
        openedAt: 3,
        past: [{ href: "/apps", kind: "screen", visitId: "tab_apps" }],
        side: 1,
      });
    });
    const tabs = () =>
      result.current.windowTabs.allTabs
        .filter((tab) => tab.side === 1)
        .map((tab) => `${tab.id} ${tab.kind}`);

    // The tab goes by the one id it had throughout.
    expect(
      await answerTo({ direction: "back", kind: "step", tabId: page }, "s1"),
    ).toEqual({ requestId: "s1", stepped: "tab", tabId: page });
    expect(tabs()).toEqual([`${RIGHT_UP} page`, `${page} screen`]);
    expect(
      await answerTo({ direction: "forward", kind: "step", tabId: page }, "s2"),
    ).toEqual({ requestId: "s2", stepped: "tab", tabId: page });
    expect(tabs()).toEqual([`${RIGHT_UP} page`, `${page} page`]);
    expect(
      await answerTo({ direction: "forward", kind: "step", tabId: page }, "s3"),
    ).toEqual({
      error: `tab ${page} has nothing to go forward to.`,
      requestId: "s3",
    });
  });
});

describe("an agent's change to the tab the person is working in", () => {
  const CHAT = ChatIdSchema.parse("2026-12-09-pricing");
  const PERSONS = StoreId.newTabId();
  const theirs = { id: PERSONS, kind: "page" as const, openedAt: 0 };
  const moveOut = (anyway?: true): WindowTabRequest["action"] => ({
    ...(anyway ? { anyway } : {}),
    group: OTHER_GROUP,
    kind: "moveTabs",
    tabIds: [PERSONS],
  });
  const changes: [string, (anyway?: true) => WindowTabRequest["action"]][] = [
    [
      "a step back",
      (anyway) => ({
        ...(anyway ? { anyway } : {}),
        direction: "back",
        kind: "step",
        tabId: PERSONS,
      }),
    ],
    [
      "a page shown in its place",
      (anyway) => ({
        ...(anyway ? { anyway } : {}),
        kind: "replace",
        tabId: PERSONS,
        target: { kind: "page", url: "https://example.com/plans" },
      }),
    ],
    ["a move out of its group", moveOut],
    [
      "a new group of it",
      (anyway) => ({
        ...(anyway ? { anyway } : {}),
        kind: "groupTabs",
        tabIds: [PERSONS],
      }),
    ],
  ];
  const ask = (action: WindowTabRequest["action"], requestId: string) =>
    answerTo(action, requestId, CHAT);

  it.each(changes)("leaves it as it is for %s", async (_label, action) => {
    const { result } = windowOnTwoSides({ up: theirs });
    const before = result.current.windowTabs.allTabs;
    expect(await ask(action(), "w1")).toEqual({
      requestId: "w1",
      workedIn: PERSONS,
    });
    expect(result.current.windowTabs.allTabs).toEqual(before);
    expect(spies.moveTabs).not.toHaveBeenCalled();
    expect(spies.groupTabs).not.toHaveBeenCalled();
  });

  it.each(changes)(
    "acts on it for %s when asked to anyway",
    async (_label, action) => {
      windowOnTwoSides({ up: theirs });
      expect(await ask(action(true), "w2")).not.toHaveProperty("workedIn");
    },
  );

  it("acts on the chat's own page the person never used", async () => {
    windowOnTwoSides({ up: { ...theirs, openedBy: CHAT } });
    expect(await ask(moveOut(), "w3")).not.toHaveProperty("workedIn");
    expect(spies.moveTabs).toHaveBeenCalled();
  });

  it("acts on a tab the keyboard is on only in a group a window shows", async () => {
    windowOnTwoSides();
    const move: WindowTabRequest["action"] = {
      group: GROUP,
      kind: "moveTabs",
      tabIds: [OTHER_UP],
    };
    expect(await ask(move, "w4")).toEqual({ requestId: "w4" });
    spies.shownElsewhere.current = OTHER_GROUP;
    expect(await ask(move, "w5")).toEqual({
      requestId: "w5",
      workedIn: OTHER_UP,
    });
  });

  it.each(["minimized", "hidden"] as const)(
    "acts on it while the only window showing its group is %s",
    async (outOfSight) => {
      windowOnTwoSides({ up: theirs });
      spies.outOfSightHere.current = outOfSight;
      expect(await ask(moveOut(), "w7")).not.toHaveProperty("workedIn");
      expect(spies.moveTabs).toHaveBeenCalled();
    },
  );

  it("acts on a tab behind the one the person is working in", async () => {
    windowOnTwoSides({ up: theirs });
    expect(
      await ask(
        { group: OTHER_GROUP, kind: "moveTabs", tabIds: [LEFT_PAGE] },
        "w6",
      ),
    ).toEqual({ requestId: "w6" });
  });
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
    expect(spies.showGroup).toHaveBeenCalledWith(OTHER_GROUP);
  });

  it("takes the person to the tab it names", () => {
    const { result } = windowOnTwoSides();
    act(() => {
      openLinkAddress(`/window-tabs/${OTHER_BEHIND}`);
    });
    expect(spies.showGroup).toHaveBeenCalledWith(OTHER_GROUP);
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
    expect(spies.showGroup).toHaveBeenCalledWith(OTHER_GROUP);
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

describe("an agent tidying tabs and reading History", () => {
  it("makes a group of tabs it names, and refuses a tab that is not open", async () => {
    windowOnTwoSides();
    expect(
      await answerTo(
        { kind: "groupTabs", tabIds: [OTHER_UP, LEFT_PAGE] },
        "m1",
      ),
    ).toEqual({ group: "group_made", requestId: "m1" });
    expect(spies.groupTabs).toHaveBeenCalledWith([OTHER_UP, LEFT_PAGE]);
    expect(
      await answerTo({ kind: "groupTabs", tabIds: ["tab_gone"] }, "m2"),
    ).toEqual({ error: "no tab tab_gone is open.", requestId: "m2" });
  });

  it.each([
    ["no window shows", OTHER_GROUP, undefined, false],
    ["this window shows", GROUP, undefined, true],
    ["another window shows", OTHER_GROUP, OTHER_GROUP, true],
  ])(
    "moves tabs into a group %s, saying whether it is on screen",
    async (_label, group, shownElsewhere, isOnScreen) => {
      windowOnTwoSides();
      spies.shownElsewhere.current = shownElsewhere;
      const moving = group === GROUP ? OTHER_BEHIND : LEFT_PAGE;
      await answerTo({ group, kind: "moveTabs", tabIds: [moving] }, "v1");
      expect(spies.moveTabs).toHaveBeenCalledWith([moving], group, {
        isOnScreen,
      });
    },
  );

  it("puts a group, or tabs, in a window of their own", async () => {
    windowOnTwoSides();
    await answerTo({ group: OTHER_GROUP, kind: "newWindow", tabIds: [] }, "w1");
    expect(
      await answerTo(
        { kind: "newWindow", tabIds: [LEFT_PAGE, LEFT_PAGE] },
        "w2",
      ),
    ).toEqual({ group: "group_made", requestId: "w2" });
    expect(
      await answerTo({ kind: "newWindow", tabIds: ["tab_gone"] }, "w3"),
    ).toEqual({ error: "no tab tab_gone is open.", requestId: "w3" });
    expect(spies.newWindow.mock.calls).toEqual([
      [{ group: OTHER_GROUP }],
      [{ tabs: [LEFT_PAGE] }],
    ]);
  });

  it("moves a file's tab by the page it draws", async () => {
    const page = StoreId.newTabId();
    const { result } = windowOnTwoSides();
    act(() => {
      result.current.change("openPageTab", {
        behind: false,
        drawnIn: { tab: LEFT_PAGE },
        newTab: false,
        page: { id: page, openedAt: 6 },
        show: false,
      });
    });
    await answerTo(
      { group: OTHER_GROUP, kind: "moveTabs", tabIds: [page] },
      "h1",
    );
    expect(spies.moveTabs).toHaveBeenCalledWith([LEFT_PAGE], OTHER_GROUP, {
      isOnScreen: false,
    });
  });

  it("moves tabs onto a side and beside a tab", async () => {
    windowOnTwoSides();
    const asks = [
      { kind: "moveTabs", side: "right", tabIds: [LEFT_PAGE] },
      { kind: "moveTabs", side: "left", tabIds: [OTHER_BEHIND] },
      {
        group: GROUP,
        kind: "moveTabs",
        side: "left",
        tabIds: [OTHER_UP, OTHER_UP],
      },
      {
        kind: "moveTabs",
        place: { anchor: RIGHT_UP, where: "before" },
        tabIds: [OTHER_UP],
      },
    ] as const;
    for (const [at, ask] of asks.entries()) {
      expect(
        await answerTo({ ...ask, tabIds: [...ask.tabIds] }, `s${at}`),
      ).toEqual({ requestId: `s${at}` });
    }
    expect(spies.moveTabs.mock.calls).toEqual([
      [[LEFT_PAGE], GROUP, { side: 1 }],
      [[OTHER_BEHIND], OTHER_GROUP, { side: 0 }],
      [[OTHER_UP], GROUP, { side: 0 }],
      [[OTHER_UP], GROUP, { place: { anchor: RIGHT_UP, where: "before" } }],
    ]);
  });

  it.each([
    [
      "a side that leaves the other with no tab",
      {
        side: "right",
        tabIds: [CHAT_TAB, LEFT_PAGE],
      },
      "that leaves no tab on the other side, so there is nothing to put them beside.",
    ],
    [
      "a side of a group that is all of them",
      { side: "right", tabIds: [OTHER_UP, OTHER_BEHIND] },
      "that leaves no tab on the other side, so there is nothing to put them beside.",
    ],
    [
      "a side of no one group",
      { side: "right", tabIds: [OTHER_UP, LEFT_PAGE] },
      "those tabs are in different tab groups; name the group to put them in.",
    ],
    [
      "a place beside one of them",
      {
        place: { anchor: LEFT_PAGE, where: "after" },
        tabIds: [LEFT_PAGE],
      },
      "tab_left is one of the tabs to move; name another to put them beside.",
    ],
    [
      "a place beside a tab that is gone",
      { place: { anchor: "tab_gone", where: "after" }, tabIds: [LEFT_PAGE] },
      "no tab tab_gone is open.",
    ],
    [
      "a place beside a tab of another group",
      {
        group: GROUP,
        place: { anchor: OTHER_UP, where: "after" },
        tabIds: [LEFT_PAGE],
      },
      "tab tab_b_up is not in the tab group group_a.",
    ],
    [
      "a group that is gone",
      { group: "group_z", tabIds: [LEFT_PAGE] },
      "no tab group group_z is open.",
    ],
  ] as const)("refuses to move tabs to %s", async (_case, ask, error) => {
    windowOnTwoSides();
    const answer = await answerTo(
      { kind: "moveTabs", ...ask, tabIds: [...ask.tabIds] },
      "no",
    );
    expect(answer).toEqual({ error, requestId: "no" });
    expect(spies.moveTabs).not.toHaveBeenCalled();
  });

  it("places a group beside another in the sidebar, and refuses one listed apart", async () => {
    const { result, store } = windowOnTwoSides();
    const place = (requestId: string) =>
      answerTo(
        {
          anchor: GROUP,
          group: OTHER_GROUP,
          kind: "placeGroup",
          where: "before",
        },
        requestId,
      );
    await place("place-1");
    expect(store.get(windowTabGroupsAtom)).toEqual([OTHER_GROUP, GROUP]);
    act(() => {
      result.current.windowTabs.setGroupOwn(GROUP, { pinned: true });
    });
    expect(await place("place-2")).toMatchObject({
      error: expect.stringContaining("pin or unpin one first"),
    });
  });

  it("lists a closed group by the id its reopen takes, and reopens it", async () => {
    const { store } = windowOnTwoSides();
    act(() => {
      store.set(seedAppTabsAtom, (current) =>
        closeTabGroup(current, {
          id: TabIdSchema.parse("closed_1"),
          pathname: groupHref("group_old"),
          tabs: [
            {
              group: "group_old",
              href: "/settings/",
              id: "tab_old",
              kind: "screen",
            },
          ],
        }),
      );
    });
    const answer = await answerTo(
      { closedOnly: false, kind: "history", limit: 10 },
      "h1",
    );
    expect(
      (answer as { history?: { id: string; kind: string }[] }).history?.map(
        (row) => [row.kind, row.kind === "visit" ? "" : row.id],
      ),
    ).toEqual([
      ["closedGroup", "closed_1"],
      ["visit", ""],
    ]);
    await answerTo({ entry: "closed_1", kind: "reopenClosed" }, "h2");
    expect(spies.reopenClosed).toHaveBeenCalledWith("closed_1", {
      byAgent: true,
    });
    // In a turn the person started, as their own reopen.
    act(() => {
      store.set(seedAppTabsAtom, (current) =>
        closeTabGroup(current, {
          id: TabIdSchema.parse("closed_2"),
          pathname: groupHref("group_old"),
          tabs: [
            {
              group: "group_old",
              href: "/settings/",
              id: "tab_old",
              kind: "screen",
            },
          ],
        }),
      );
    });
    await answerTo(
      { entry: "closed_2", isPersonsTurn: true, kind: "reopenClosed" },
      "h4",
    );
    expect(spies.reopenClosed).toHaveBeenLastCalledWith("closed_2", {});
    const refused = await answerTo(
      { entry: "closed_nope", kind: "reopenClosed" },
      "h3",
    );
    expect((refused as { error?: string }).error).toContain(
      "nothing in History is closed_nope",
    );
  });

  it("lists the chat's closes another window's list has, and no one else's", async () => {
    windowOnTwoSides();
    agent.ask({
      action: { closedOnly: true, kind: "history", limit: 10 },
      chatId: ELSEWHERE_CHAT,
      requestId: "elsewhere",
    });
    await waitFor(() => {
      expect(tabDone).toHaveBeenCalledWith(
        expect.objectContaining({ requestId: "elsewhere" }),
      );
    });
    const answer = tabDone.mock.calls
      .map(([each]: unknown[]) => each)
      .find(
        (each): each is { history?: { id: string }[] } =>
          typeof each === "object" &&
          each !== null &&
          "requestId" in each &&
          each.requestId === "elsewhere",
      );
    expect(answer?.history?.map((row) => row.id)).toEqual(["closed_far"]);
  });
});

describe("a bookmark opened in a new tab", () => {
  it.each([
    ["behind", true],
    ["in front", false],
  ])("is last on its side, %s", (_case, behind) => {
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
    expect(openers).toEqual({ openers: {}, sources: {} });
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
      expect(newGroup.mock.calls[0]?.[1]).toEqual({
        returns: "untilUnrelated",
        ...(isUnder ? { place: { after: GROUP } } : {}),
      });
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
          {
            "returns": "untilUnrelated",
          },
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

// A tab on an HTML file is named by one id for its whole life, whether its
// page is drawn yet or not, and as it turns from a page into a file's tab;
// the page's own id, which an earlier build handed out, still names it.
describe("an agent naming a tab on an HTML file", () => {
  const REPORT = "/Users/mac-user/site/report.html";

  /** A window whose browser opens a file tab's page as the window does, and reads each page's text by its id. */
  function windowWithPages({
    up,
  }: Pick<NonNullable<Parameters<typeof windowOnTwoSides>[0]>, "up"> = {}) {
    const opened: string[] = [];
    const window: { current?: ReturnType<typeof windowOnTwoSides> } = {};
    const readPageText = vi.fn(async (id: string) => `text of ${id}`);
    const browser = {
      openOrFocus: (url: string, options?: { drawnIn?: DrawnIn }) => {
        const id = StoreId.newTabId();
        opened.push(id);
        window.current?.result.current.change("openPageTab", {
          behind: false,
          ...(options?.drawnIn === undefined
            ? {}
            : { drawnIn: options.drawnIn }),
          newTab: false,
          page: { id, openedAt: 7, url },
          show: false,
        });
        return id;
      },
      readPageText,
      restore: () => true,
    } as Partial<BrowserTabsHandle> as BrowserTabsHandle;
    window.current = windowOnTwoSides({
      browser,
      ...(up === undefined ? {} : { up }),
    });
    return { opened, readPageText, ...window.current };
  }

  const fileTabOf = (store: ReturnType<typeof windowOnTwoSides>["store"]) =>
    store
      .get(windowTabsAtom)
      .tabs.find(
        (tab) => tab.kind === "screen" && tab.href === fileHref(REPORT),
      )?.id;

  const read = async (requestId: string) =>
    (await answerTo({ group: OTHER_GROUP, kind: "list" }, requestId)) as {
      pages?: { id: string; targetId?: string }[];
      read?: { layout: { sides: { tabs: { id: string }[] }[] } };
    };

  it("answers an open, a list and a read with the file tab's id, and drives its page", async () => {
    const { opened, readPageText, store } = windowWithPages();
    const open = await answerTo(
      {
        group: OTHER_GROUP,
        kind: "open",
        show: false,
        target: { kind: "path", path: REPORT },
      },
      "o1",
    );
    const file = fileTabOf(store);
    const [page] = opened;
    expect(file).toBeDefined();
    expect(page).toBeDefined();
    expect(open).toMatchObject({ tabId: file });
    const listed = await read("o2");
    expect(listed.pages?.find((each) => each.id === file)).toMatchObject({
      id: file,
      targetId: page,
    });
    expect(
      listed.read?.layout.sides.flatMap((side) =>
        side.tabs.map((tab) => tab.id),
      ),
    ).toContain(file);
    expect(
      await answerTo({ kind: "read", tabId: file ?? "" }, "o3"),
    ).toMatchObject({ tabId: file, text: `text of ${page}` });
    expect(readPageText).toHaveBeenLastCalledWith(page);
  });

  it("takes the page's id an earlier build handed out for the file tab, and answers with the file tab's", async () => {
    const { opened, store } = windowWithPages();
    await answerTo(
      {
        group: OTHER_GROUP,
        kind: "open",
        show: false,
        target: { kind: "path", path: REPORT },
      },
      "e1",
    );
    const file = fileTabOf(store);
    const [page = ""] = opened;
    for (const kind of ["show", "read", "restore"] as const) {
      expect(await answerTo({ kind, tabId: page }, `e-${kind}`)).toMatchObject({
        tabId: file,
      });
    }
  });

  it("keeps a page tab's id as an agent shows an HTML file in its place", async () => {
    const { store } = windowWithPages();
    const answer = await answerTo(
      {
        kind: "replace",
        tabId: OTHER_BEHIND,
        target: { kind: "path", path: REPORT },
      },
      "p1",
    );
    expect(answer).toMatchObject({ tabId: OTHER_BEHIND });
    expect(fileTabOf(store)).toBe(OTHER_BEHIND);
    const listed = await read("p2");
    expect(
      listed.read?.layout.sides.flatMap((side) =>
        side.tabs.map((tab) => tab.id),
      ),
    ).toContain(OTHER_BEHIND);
  });

  it("keeps what the chat's own page was as its agent shows a file's screen in its place", async () => {
    const CHAT = ChatIdSchema.parse("2026-12-14-report");
    const NOTES = "/Users/mac-user/site/notes.md";
    const own = "tab_own_page";
    const { result } = windowWithPages({
      up: {
        id: own,
        kind: "page",
        openedAt: 1,
        openedBy: CHAT,
        shownToPerson: true,
      },
    });
    const answer = await answerTo(
      { kind: "replace", tabId: own, target: { kind: "path", path: NOTES } },
      "r1",
      CHAT,
    );
    expect(answer).toMatchObject({ tabId: own });
    const shown = result.current.windowTabs.allTabs.find(
      (tab) => tab.kind === "screen" && tab.href === fileHref(NOTES),
    );
    expect(shown).toMatchObject({
      group: GROUP,
      openedBy: CHAT,
      shownToPerson: true,
    });
  });

  // `agent-browser open ./report.html` in a page tab turns it into the
  // file's tab, the guest going on as the page it draws.
  it("keeps a page tab's id as its page lands on an HTML file", async () => {
    const { result } = windowWithPages();
    const before = await read("b1");
    act(() => {
      result.current.change("pageBecomesFile", {
        file: { href: fileHref(REPORT), id: StoreId.newTabId() },
        hosted: StoreId.newTabId(),
        page: OTHER_BEHIND,
      });
    });
    const after = await read("b2");
    const ids = (listed: typeof before) =>
      listed.read?.layout.sides.map((side) => side.tabs.map((tab) => tab.id));
    expect(ids(after)).toEqual(ids(before));
    const pages = (listed: typeof before) =>
      listed.pages?.map(({ id, targetId }) => ({ id, targetId }));
    expect(pages(after)).toEqual(pages(before));
  });
});

describe("what a chat shows on the side the person is working on", () => {
  const CHAT = ChatIdSchema.parse("2026-12-08-trip");
  const ITINERARY = "/Users/mac-user/trip/itinerary.pdf";
  const open = {
    kind: "open",
    show: true,
    target: { kind: "path", path: ITINERARY },
  } as const;

  /** The person's keyboard on the right side, across from the chat's tab. */
  function windowWorkedInOnTheRight() {
    const window = windowOnTwoSides();
    act(() => {
      window.result.current.change("selectTab", RIGHT_UP);
    });
    const tabs = () =>
      window.store
        .get(windowTabsAtom)
        .tabs.filter((tab) => tab.group === GROUP)
        .map((tab) => tab.id);
    return { before: tabs(), store: window.store, tabs };
  }

  const answerFrom = async (
    action: WindowTabRequest["action"],
    requestId: string,
  ) => {
    agent.ask({ action, chatId: CHAT, chatTab: CHAT_TAB, requestId });
    await waitFor(() => {
      expect(tabDone).toHaveBeenCalledWith(
        expect.objectContaining({ requestId }),
      );
    });
    return tabDone.mock.calls
      .map(([answer]: unknown[]) => answer)
      .find(
        (answer) =>
          typeof answer === "object" &&
          answer !== null &&
          "requestId" in answer &&
          answer.requestId === requestId,
      );
  };

  it.each<[string, WindowTabRequest["action"]]>([
    ["a file it shows", open],
    ["a file its reply hands over", { kind: "handOver", path: ITINERARY }],
  ])("opens no tab for %s", async (_label, action) => {
    const { before, tabs } = windowWorkedInOnTheRight();
    expect(await answerFrom(action, "w1")).toEqual({
      requestId: "w1",
      unopened: true,
    });
    expect(tabs()).toEqual(before);
  });

  it("opens the file behind their tab when asked to", async () => {
    const { before, tabs } = windowWorkedInOnTheRight();
    const answer = await answerFrom({ ...open, behind: true }, "w2");
    expect(answer).toMatchObject({ behind: true });
    expect(tabs()).toHaveLength(before.length + 1);
  });

  it("opens the file over their tab when asked to", async () => {
    const { before, tabs } = windowWorkedInOnTheRight();
    const answer = await answerFrom({ ...open, front: true }, "w3");
    expect(answer).toMatchObject({ behind: false });
    expect(tabs()).toHaveLength(before.length + 1);
  });

  /** The window switched to another group, the chat's group left as it was. */
  function windowOnAnotherGroup(store: ReturnType<typeof createStore>) {
    spies.shownHere.current = OTHER_GROUP;
    act(() => {
      store.set(seedAppTabsAtom, {
        recentlyClosed: [],
        selectedId: WINDOW_TAB,
        tabs: [{ id: WINDOW_TAB, pathname: groupHref(OTHER_GROUP) }],
      });
    });
  }

  it.each<[string, WindowTabRequest["action"]]>([
    ["a file it shows", open],
    ["a file its reply hands over", { kind: "handOver", path: ITINERARY }],
  ])(
    "opens no tab for %s in the group another window shows",
    async (_label, action) => {
      const { before, store, tabs } = windowWorkedInOnTheRight();
      windowOnAnotherGroup(store);
      spies.shownElsewhere.current = GROUP;
      expect(await answerFrom(action, "w5")).toEqual({
        requestId: "w5",
        unopened: true,
      });
      expect(tabs()).toEqual(before);
    },
  );

  it.each<[string, WindowTabRequest["action"]]>([
    ["a file it shows", open],
    ["a file its reply hands over", { kind: "handOver", path: ITINERARY }],
  ])(
    "brings %s up over their tab in a group no window shows, the keyboard staying there",
    async (_label, action) => {
      const { before, store, tabs } = windowWorkedInOnTheRight();
      windowOnAnotherGroup(store);
      const answer = await answerFrom(action, "w6");
      expect(answer).toMatchObject({ behind: false });
      const made = tabs().find((id) => !before.includes(id));
      expect(made).toBeDefined();
      expect(groupLayoutOf(store.get(windowTabsAtom), GROUP)).toMatchObject({
        focused: 1,
        sides: [{}, { up: made }],
      });
    },
  );

  it.each(["minimized", "hidden"] as const)(
    "brings a file it shows up over their tab while the only window showing the group is %s",
    async (outOfSight) => {
      const { before, store, tabs } = windowWorkedInOnTheRight();
      spies.outOfSightHere.current = outOfSight;
      expect(await answerFrom(open, "w7")).toMatchObject({ behind: false });
      const made = tabs().find((id) => !before.includes(id));
      expect(groupLayoutOf(store.get(windowTabsAtom), GROUP)).toMatchObject({
        focused: 1,
        sides: [{}, { up: made }],
      });
    },
  );

  it("brings a tab up by its id over their tab while the window is minimized", async () => {
    windowWorkedInOnTheRight();
    spies.outOfSightHere.current = "minimized";
    expect(
      await answerFrom({ kind: "show", tabId: LEFT_PAGE }, "w8"),
    ).not.toHaveProperty("unshown");
  });

  it("leaves a tab of a side made across from the chat behind their tab there", async () => {
    // The chat is up on the left with LEFT_PAGE behind it, which a show
    // moves across to the right, where the person is working.
    windowWorkedInOnTheRight();
    spies.moveTabs.mockClear();
    expect(await answerFrom({ kind: "show", tabId: LEFT_PAGE }, "w4")).toEqual({
      requestId: "w4",
      tabId: LEFT_PAGE,
      unshown: true,
    });
    expect(spies.moveTabs).not.toHaveBeenCalled();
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
    const windowsBefore = spies.newWindow.mock.calls.length;
    const before = new Set(store.get(windowTabsAtom).tabs.map((tab) => tab.id));
    act(() => {
      result.current.openers.openScreen(href, asked);
    });
    const { tabs } = store.get(windowTabsAtom);
    const made = tabs.find((tab) => !before.has(tab.id));
    if (spies.newGroup.mock.calls.length > groupsBefore) {
      return "a new tab group";
    }
    if (spies.newWindow.mock.calls.length > windowsBefore) {
      return "a new window";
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
