import { type TabCommand } from "@/shared/window/tab-ops";
import { joinTabGroups } from "@/shared/window/tab-members";
import {
  type BrowserTargetId,
  browserTargetOf,
  ChatIdSchema,
  StoreId,
} from "@instrument-org/workspace/schemas";
import { EventEmitter } from "node:events";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { type PopupPlace } from "@/electron-main/browser-view/manager";
import {
  notePageSession,
  openingOfPage,
} from "@/electron-main/browser-view/page-sessions";
import { publisher } from "@/electron-main/rpc/publisher";
import { tabMembersIn } from "@/electron-main/stores/workspace/tab-service";
import { tablessPages } from "@/electron-main/stores/workspace/tabless-pages";

import {
  agentPages,
  closePagesNoWindowShows,
  closeTabsOfDownloads,
  placeAgentPopups,
} from "./agent-pages";

/** What the browser answers a page's first navigation with, by its address. */
type Navigated = () => Promise<{
  errorText?: string;
  isDownload?: boolean;
  loaderId?: string;
}>;

/** The app window's web contents, and those of the window out of sight. */
const { HIDDEN, WINDOW } = vi.hoisted(() => ({ HIDDEN: 2, WINDOW: 1 }));

const main = vi.hoisted(() => ({
  /** The groups every window shares, as main keeps them. */
  groups: {} as Record<string, unknown>,
  /** What is told as the groups are kept. */
  groupsKept: new Set<() => void>(),
  /** The pages out of sight, the rest being in the app window. */
  hidden: new Set<string>(),
  /** The pages with a guest up, each with what hears it. */
  guests: new Map<string, EventEmitter>(),
  isQuitting: false,
  isWindowOpen: true,
  /** The pages a tab's guest was made for in main, by the tab's id. */
  madeForTabs: [] as string[],
  /** What each address does as a page is sent there. */
  navigates: new Map<string, unknown>(),
  placeOf: undefined as unknown,
  screenPlaceOf: undefined as unknown,
  /** What main told the host. */
  posted: [] as unknown[],
}));

vi.mock("electron", async () => {
  const { EventEmitter: Emitter } = await import("node:events");
  return {
    BrowserWindow: { fromWebContents: () => null },
    ipcMain: new Emitter(),
    webContents: { fromId: () => undefined },
  };
});
vi.mock("@/electron-main/lib/main-place", () => ({
  browserSessionDir: () => process.cwd(),
}));
vi.mock("@/electron-main/lib/quit", () => ({
  isQuitApproved: () => main.isQuitting,
}));
vi.mock("@/electron-main/lib/tell-host", () => ({
  postToHost: (message: unknown) => main.posted.push(message),
}));
vi.mock("@/electron-main/lib/follow-host", () => ({ followHost: () => {} }));
vi.mock("@/electron-main/lib/get-workspace-folder", () => ({
  workspaceWorkFoldersDir: () => process.cwd(),
}));
vi.mock("@/electron-main/stores/workspace/kept-state", () => ({
  hostedPageOwner: () => undefined,
  hostedPagesOfTab: () => [],
  isGroupInClosedWindow: () => false,
  isGroupWaitingForWindow: () => false,
  keptTabsOf: () => ({ groups: main.groups, own: {} }),
  onTabGroupsKept: (listener: () => void) => {
    main.groupsKept.add(listener);
    return () => main.groupsKept.delete(listener);
  },
}));
vi.mock("@/electron-main/stores/workspace/serve-tab-asks", async () => {
  const { outcomeOfAsk, tabMembersIn: membersIn } =
    await import("@/electron-main/stores/workspace/tab-service");
  return {
    askTabsInMain: ({ args, op }: TabCommand) => {
      const { changes, value } = outcomeOfAsk(
        new Map(membersIn("groups", main.groups)),
        { command: { args, op }, id: "main" },
      );
      const groups = { ...main.groups };
      for (const [, key, member] of changes) {
        if (member === undefined) {
          delete groups[key];
        } else {
          groups[key] = member;
        }
      }
      main.groups = groups;
      return value;
    },
  };
});
vi.mock("@/electron-main/stores/workspace/tab-guests", async () => {
  const { joinTabGroups: join } = await import("@/shared/window/tab-members");
  const { tabMembersIn: membersIn } =
    await import("@/electron-main/stores/workspace/tab-service");
  return {
    guestArrived: () => Promise.resolve(),
    isPageInTab: (targetId: string) =>
      join(new Map(membersIn("groups", main.groups))).tabs.some(
        ({ group, id }) => group !== undefined && id === targetId,
      ),
    makeTabGuest: ({ id }: { id: string }) => main.madeForTabs.push(id),
  };
});
vi.mock("@/electron-main/windows/app-window", () => ({
  getAppWindows: () =>
    main.isWindowOpen ? [{ webContents: { id: WINDOW } }] : [],
  hostWindowForGroup: () => undefined,
  isGroupOnScreen: () => false,
  isListedOpen: () => true,
}));
vi.mock("@/electron-main/windows/ask-window-tabs", () => ({}));
vi.mock("@/electron-main/windows/page-host", () => ({
  pageHostId: () => HIDDEN,
}));
vi.mock("@/electron-main/browser-view/page-capture", () => ({
  listCaptures: () => [],
}));
vi.mock("@/electron-main/browser-view/manager", () => {
  const { guests } = main;
  const onTargetDestroyed = (target: string, listener: () => void) => {
    const guest = guests.get(target);
    if (guest === undefined) {
      listener();
      return () => {};
    }
    guest.once("destroyed", listener);
    return () => guest.off("destroyed", listener);
  };
  const manager = {
    browser: {
      closeTarget: (target: string) => {
        const guest = guests.get(target);
        guests.delete(target);
        guest?.emit("destroyed");
        return Promise.resolve();
      },
      createTarget: (target: string) => {
        guests.set(target, new Emitter());
        return Promise.resolve();
      },
      events: async (target: string, signal: AbortSignal) => {
        const guest = guests.get(target)!;
        return (async function* () {
          for (;;) {
            const event = await new Promise((resolve) => {
              guest.once("event", resolve);
              guest.once("destroyed", () => {
                resolve({ type: "detached" });
              });
              signal.addEventListener("abort", () => {
                resolve(undefined);
              });
            });
            if (event === undefined) {
              return;
            }
            yield event;
          }
        })();
      },
      getTargetAddress: () => undefined,
      getTargetMeta: (target: string) => (guests.has(target) ? {} : null),
      sendCommand: (
        _target: string,
        method: string,
        { url }: { url?: string },
      ) =>
        method === "Page.navigate"
          ? (main.navigates.get(url!) as Navigated)()
          : Promise.resolve({}),
    },
    isHostOf: (webContentsId: number, target: string) =>
      webContentsId === (main.hidden.has(target) ? HIDDEN : WINDOW),
    onTargetDestroyed,
    whenAgentPageOpens: (placeOf: unknown, screenPlaceOf: unknown) => {
      main.placeOf = placeOf;
      main.screenPlaceOf = screenPlaceOf;
    },
  };
  return { getBrowserViewManager: () => manager };
});
const { EventEmitter: Emitter } = await vi.hoisted(() => import("node:events"));

const chatId = ChatIdSchema.parse("2026-12-01-read-the-menu");
const by = { chatId, sessionId: StoreId.newSessionId() };
const URL_AT = "https://example.com/menu";
const FILE_AT = "https://example.com/menu.pdf";

const keptTabs = () => tablessPages.list().map(({ tabId }) => tabId);
const pagesUp = () => [...main.guests.keys()];
/** The tabs of the chat's group, in order. */
const chatsTabs = () =>
  joinTabGroups(new Map(tabMembersIn("groups", main.groups))).tabs.flatMap(
    ({ group, id }) => (group === "group:a" ? [id] : []),
  );

/** Tells a page's debugger that its main frame went to an address, or stopped loading. */
async function hears(tabId: StoreId.Tab, method: string, params: unknown) {
  main.guests
    .get(browserTargetOf(tabId))
    ?.emit("event", { method, params, type: "cdp" });
  await vi.advanceTimersByTimeAsync(0);
}
async function goesTo(tabId: StoreId.Tab, url: string) {
  await hears(tabId, "Page.frameNavigated", { frame: { id: "main", url } });
}
async function loads(tabId: StoreId.Tab, url: string) {
  await goesTo(tabId, url);
  await hears(tabId, "Page.frameStoppedLoading", { frameId: "main" });
}

beforeEach(() => {
  vi.useFakeTimers();
  main.groups = {};
  main.guests.clear();
  main.hidden.clear();
  main.isQuitting = false;
  main.isWindowOpen = true;
  main.madeForTabs = [];
  main.navigates = new Map<string, Navigated>([
    [URL_AT, () => Promise.resolve({ loaderId: "loader" })],
  ]);
  main.posted = [];
});
afterEach(() => {
  vi.useRealTimers();
});

describe("a page an agent opens with no tab", () => {
  it("is kept as its chat's once it has loaded, whatever becomes of the run after", async () => {
    const run = new AbortController();
    const tabId = StoreId.newTabId();
    const opened = agentPages(run.signal).open({ address: URL_AT, by, tabId });
    await vi.advanceTimersByTimeAsync(0);
    expect(keptTabs()).toEqual([]);
    await loads(tabId, URL_AT);

    await expect(opened).resolves.toEqual({ address: URL_AT });
    run.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(keptTabs()).toEqual([tabId]);
    expect(pagesUp()).toEqual([tabId]);
  });

  it.each(["the call is taken back", "the run ends"])(
    "is closed where %s as it loads, and the one opening beside it is not",
    async (ending) => {
      const run = new AbortController();
      const stop = new AbortController();
      const stopped = StoreId.newTabId();
      const other = StoreId.newTabId();
      const ended = agentPages(run.signal)
        .open({ address: URL_AT, by, tabId: stopped }, stop.signal)
        .catch((error: unknown) => error);
      const beside = agentPages(new AbortController().signal).open({
        address: URL_AT,
        by,
        tabId: other,
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(pagesUp()).toEqual([stopped, other]);

      (ending === "the run ends" ? run : stop).abort(new Error("Ended"));
      await vi.advanceTimersByTimeAsync(0);

      expect(await ended).toEqual(new Error("Ended"));
      expect(pagesUp()).toEqual([other]);
      await loads(other, URL_AT);
      await beside;
      expect(keptTabs()).toEqual([other]);
    },
  );

  it("is closed where the browser refuses its address, saying why", async () => {
    main.navigates.set("nonsense", () =>
      Promise.reject(new Error("Cannot navigate to invalid URL")),
    );

    await expect(
      agentPages(new AbortController().signal).open({
        address: "nonsense",
        by,
        tabId: StoreId.newTabId(),
      }),
    ).resolves.toEqual({
      refused: "nonsense did not open: Cannot navigate to invalid URL",
    });
    expect(pagesUp()).toEqual([]);
    expect(keptTabs()).toEqual([]);
  });

  it("is refused where it closes as it loads", async () => {
    const tabId = StoreId.newTabId();
    const opened = agentPages(new AbortController().signal).open({
      address: URL_AT,
      by,
      tabId,
    });
    await vi.advanceTimersByTimeAsync(0);
    const guest = main.guests.get(browserTargetOf(tabId));
    main.guests.clear();
    guest?.emit("destroyed");
    await vi.advanceTimersByTimeAsync(0);

    await expect(opened).resolves.toEqual({
      refused: "The browser did not open a page. Try again.",
    });
    expect(keptTabs()).toEqual([]);
  });

  it("is none for an address that is a file, answered as a small one has ended", async () => {
    const tabId = StoreId.newTabId();
    let end: () => void = () => {};
    const ended = new Promise<void>((resolve) => {
      end = resolve;
    });
    main.navigates.set(FILE_AT, () => {
      openingOfPage(browserTargetOf(tabId))?.becameDownload?.(ended);
      return Promise.resolve({
        errorText: "net::ERR_ABORTED",
        isDownload: true,
      });
    });
    const answered = vi.fn();
    const opened = agentPages(new AbortController().signal)
      .open({ address: FILE_AT, by, tabId })
      .then(answered);
    await vi.advanceTimersByTimeAsync(500);
    expect(answered).not.toHaveBeenCalled();
    end();
    await opened;

    expect(answered).toHaveBeenCalledWith({ download: true });
    expect(pagesUp()).toEqual([]);
    expect(keptTabs()).toEqual([]);
  });

  it("answers for a file still on its way after a second", async () => {
    const tabId = StoreId.newTabId();
    main.navigates.set(FILE_AT, () => {
      openingOfPage(browserTargetOf(tabId))?.becameDownload?.(
        new Promise(() => undefined),
      );
      return Promise.resolve({ isDownload: true });
    });
    const opened = agentPages(new AbortController().signal).open({
      address: FILE_AT,
      by,
      tabId,
    });
    await vi.advanceTimersByTimeAsync(1000);

    await expect(opened).resolves.toEqual({ download: true });
  });
});

describe("a blank page an agent opens", () => {
  async function openBlank() {
    const run = new AbortController();
    const pages = agentPages(run.signal);
    const tabId = StoreId.newTabId();
    await expect(pages.open({ by, tabId })).resolves.toEqual({
      address: "about:blank",
    });
    expect(pagesUp()).toEqual([tabId]);
    expect(keptTabs()).toEqual([]);
    return { pages, run, tabId };
  }

  it("goes with its run, or as it is closed, while it has gone nowhere", async () => {
    const ended = await openBlank();
    ended.run.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(pagesUp()).toEqual([]);

    const closed = await openBlank();
    await closed.pages.close(closed.tabId);
    expect(pagesUp()).toEqual([]);
  });

  it("is its chat's from its first address, and stays past its run and a close of it as blank", async () => {
    const { pages, run, tabId } = await openBlank();
    await goesTo(tabId, URL_AT);

    expect(keptTabs()).toEqual([tabId]);
    expect(main.posted).toEqual([{ by, tabId, type: "notePageKept" }]);
    await pages.close(tabId);
    run.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(pagesUp()).toEqual([tabId]);
  });
});

describe("what an agent's page opens", () => {
  const placeOf = (opener: BrowserTargetId, { byAgent = true } = {}) => {
    placeAgentPopups();
    // Main's own registration, handed over as the manager keeps it.
    const place = main.placeOf as (
      target: BrowserTargetId,
      use: { byAgent: boolean },
    ) => PopupPlace | undefined;
    return place(opener, { byAgent });
  };
  const openerPage = () => {
    const tabId = StoreId.newTabId();
    const targetId = browserTargetOf(tabId);
    notePageSession(targetId, { by });
    return targetId;
  };
  const popup = StoreId.newTabId();
  const chatTab = {
    "tab-groups.v4/group:a": {
      focused: 0,
      sides: [
        {
          tabs: [
            { href: `/chats/${chatId}`, id: "chat-tab", kind: "screen" },
            { href: "/settings", id: "settings", kind: "screen" },
          ],
          up: "settings",
        },
      ],
    },
  };

  it("is kept with no tab, from a page with none, while its chat has none, its guest made in main, and its session told", () => {
    const opener = openerPage();
    main.guests.set(browserTargetOf(popup), new Emitter());

    placeOf(opener)?.({ isLoaded: false, tabId: popup, url: URL_AT });

    expect(keptTabs()).toEqual([popup]);
    expect(main.madeForTabs).toEqual([popup]);
    expect(main.posted).toEqual([
      {
        by,
        from: opener,
        tabId: popup,
        type: "notePageOpenedTab",
        url: URL_AT,
      },
    ]);
  });

  it("has its guest noted where it loaded before it was placed with no tab", () => {
    const opener = openerPage();
    main.guests.set(browserTargetOf(popup), new Emitter());

    placeOf(opener)?.({ isLoaded: true, tabId: popup, url: URL_AT });

    expect(keptTabs()).toEqual([popup]);
    expect(main.madeForTabs).toEqual([popup]);
  });

  it("goes behind its chat's tab, from a page with none, where the chat has one, the tab up staying up", () => {
    main.groups = chatTab;
    const opener = openerPage();

    placeOf(opener)?.({ isLoaded: false, tabId: popup, url: URL_AT });

    expect(chatsTabs()).toEqual(["chat-tab", popup, "settings"]);
    expect(main.groups["tab-groups.v4/group:a"]).toMatchObject({
      sides: [{ up: "settings" }],
    });
    expect(keptTabs()).toEqual([]);
    expect(main.posted).toEqual([
      {
        by,
        from: opener,
        tabId: popup,
        type: "notePageOpenedTab",
        url: URL_AT,
      },
    ]);
  });

  it.each([
    { has: "a tab", groups: chatTab, place: { after: "chat-tab" } },
    { has: "no tab", groups: {}, place: undefined },
    { has: "no window", groups: chatTab, isWindowOpen: false },
  ])(
    "opens a screen of the app after its chat's tab, from a page with none, where the chat has $has",
    ({ groups, isWindowOpen = true, place }) => {
      main.groups = groups;
      main.isWindowOpen = isWindowOpen;
      placeAgentPopups();
      // Main's own registration, handed over as the manager keeps it.
      const screenPlaceOf = main.screenPlaceOf as (
        target: BrowserTargetId,
      ) => undefined | { after?: string };
      expect(screenPlaceOf(openerPage())).toEqual(place);
    },
  );

  describe("from a page a tab shows", () => {
    const opener = openerPage();
    const settings = { href: "/settings", id: "settings", kind: "screen" };
    beforeEach(() => {
      main.isWindowOpen = false;
      main.groups = {
        "tab-groups.v4/group:a": {
          focused: 0,
          sides: [
            {
              tabs: [
                { id: opener, kind: "page", openedBy: chatId, url: URL_AT },
                settings,
              ],
              up: opener,
            },
          ],
        },
      };
    });

    it("goes behind that tab, as its chat's, with no window open, its session told once", () => {
      placeOf(opener)?.({ isLoaded: false, tabId: popup, url: FILE_AT });

      expect(chatsTabs()).toEqual([opener, popup, "settings"]);
      expect(main.groups["tab-groups.v4/group:a"]).toMatchObject({
        sides: [
          {
            tabs: [{}, { openedBy: chatId, url: FILE_AT }, settings],
            up: opener,
          },
        ],
      });
      expect(keptTabs()).toEqual([]);
      expect(main.posted).toEqual([
        {
          by,
          from: opener,
          tabId: popup,
          type: "notePageOpenedTab",
          url: FILE_AT,
        },
      ]);
    });

    it("is its window's to place while one is open", () => {
      main.isWindowOpen = true;

      expect(placeOf(opener)).toBeUndefined();
    });

    it("is not main's to place where a person used the page last", () => {
      expect(placeOf(opener, { byAgent: false })).toBeUndefined();
    });

    /** As the manager says of a popup whose page closed itself. */
    const closesItself = (hostId = HIDDEN) => {
      publisher.publish("browser.popup-closed", {
        hostId,
        openerId: opener,
        targetId: browserTargetOf(popup),
      });
    };

    it.each([
      ["no window open", {}],
      ["a window open since that has not shown it", { isWindowOpen: true }],
    ])("takes its tab with it as it closes itself with %s", (_label, since) => {
      placeOf(opener)?.({ isLoaded: true, tabId: popup, url: URL_AT });
      expect(chatsTabs()).toContain(popup);

      Object.assign(main, since);
      closesItself();

      expect(chatsTabs()).toEqual([opener, "settings"]);
    });

    it("keeps its tab where its page ends without closing itself, as in a crash", () => {
      const page = new Emitter();
      main.guests.set(browserTargetOf(popup), page);
      placeOf(opener)?.({ isLoaded: true, tabId: popup, url: URL_AT });

      page.emit("destroyed");

      expect(chatsTabs()).toContain(popup);
    });

    it.each([
      ["the app quits", { isQuitting: true }, HIDDEN],
      ["the window it went to is to close it", { isWindowOpen: true }, WINDOW],
    ])("keeps its tab where %s", (_label, since, hostId) => {
      placeOf(opener)?.({ isLoaded: true, tabId: popup, url: URL_AT });

      Object.assign(main, since);
      closesItself(hostId);

      expect(chatsTabs()).toContain(popup);
    });
  });

  it("is its window's to place from a page with no tab that is no chat's", () => {
    expect(placeOf(browserTargetOf(StoreId.newTabId()))).toBeUndefined();
  });
});

describe("a page an extension closes", () => {
  beforeAll(() => {
    closePagesNoWindowShows();
  });

  it.each([
    [
      "is its window's to close from a tab",
      { inTab: true, isHidden: false },
      true,
    ],
    ["is closed with no tab", { inTab: false, isHidden: false }, false],
    ["is closed out of sight", { inTab: true, isHidden: true }, false],
  ])("%s", (_label, { inTab, isHidden }, isUp) => {
    const page = StoreId.newTabId();
    main.guests.set(browserTargetOf(page), new Emitter());
    if (isHidden) {
      main.hidden.add(browserTargetOf(page));
    }
    if (inTab) {
      main.groups = {
        "tab-groups.v4/group:a": {
          focused: 0,
          sides: [
            { tabs: [{ id: page, kind: "page", url: URL_AT }], up: page },
          ],
        },
      };
    }

    publisher.publish("browser.close-page", {
      targetId: browserTargetOf(page),
    });

    expect(pagesUp()).toEqual(isUp ? [page] : []);
  });
});

describe("a page an agent opened that was a file to download", () => {
  const tabId = StoreId.newTabId();
  const targetId = browserTargetOf(tabId);
  const pageTab = { id: tabId, kind: "page", url: FILE_AT };
  const chatTab = { href: `/chats/${chatId}`, id: "chat-tab", kind: "screen" };
  const withTabs = (tabs: { id: string; past?: object[] }[]) => ({
    "tab-groups.v4/group:a": { focused: 0, sides: [{ tabs, up: tabs[0]?.id }] },
  });
  const becomesDownload = async () => {
    publisher.publish("browser.agent-tab-became-download", { targetId });
    await vi.advanceTimersByTimeAsync(0);
  };

  beforeAll(() => {
    closeTabsOfDownloads();
  });
  beforeEach(() => {
    main.guests.set(targetId, new Emitter());
  });

  it.each([
    ["beside its chat", [chatTab, pageTab], ["chat-tab"]],
    ["alone in its group", [pageTab], []],
  ])("closes with its tab, %s", async (_where, tabs, left) => {
    main.groups = withTabs(tabs);

    await becomesDownload();

    expect(chatsTabs()).toEqual(left);
    expect(pagesUp()).toEqual([]);
  });

  it("is kept until its window gives it the tab that closes", async () => {
    main.groups = withTabs([chatTab]);

    await becomesDownload();
    expect(pagesUp()).toEqual([targetId]);
    main.groups = withTabs([chatTab, pageTab]);
    for (const kept of main.groupsKept) {
      kept();
    }
    await vi.advanceTimersByTimeAsync(0);

    expect(chatsTabs()).toEqual(["chat-tab"]);
    expect(pagesUp()).toEqual([]);
    expect(main.groupsKept.size).toBe(0);
  });

  it("closes with none where no tab comes for it", async () => {
    main.groups = withTabs([chatTab]);

    await becomesDownload();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(pagesUp()).toEqual([]);
    expect(main.groupsKept.size).toBe(0);
  });
});
