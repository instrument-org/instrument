import {
  AGENT_TAB_CHANNEL,
  type AgentTabAnswer,
  type AgentTabAsk,
  type AgentTabTold,
} from "@/shared/window/agent-tab-ask";
import { type TabCommand } from "@/shared/window/tab-ops";
import {
  browserTargetOf,
  ChatIdSchema,
  StoreId,
} from "@instrument-org/workspace/schemas";
import {
  NO_WINDOW_OPEN,
  type TabAct,
  type TabAsk,
  WINDOW_DID_NOT_ANSWER,
  type WindowTabAction,
} from "@instrument-org/workspace/tabs";
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { joinTabGroups } from "@/shared/window/tab-members";
import { groupLayoutOf } from "@/shared/window/tab-model";
import {
  notePageShown,
  openingOfPage,
  sessionOfPage,
} from "@/electron-main/browser-view/page-sessions";
import { askTabsInMain } from "@/electron-main/stores/workspace/serve-tab-asks";
import { tabMembersIn } from "@/electron-main/stores/workspace/tab-service";
import { keepTablessPage } from "@/electron-main/stores/workspace/tabless-pages";

import { agentTabs } from "./agent-tab-asks";

const main = vi.hoisted(() => ({
  /** The groups every window shares, as main keeps them. */
  groups: {} as Record<string, unknown>,
  /** What `ipcMain` hears from windows. */
  heard: undefined as EventEmitter | undefined,
  /** The page of the open window that hears agents, where one is open. */
  page: undefined as WindowPage | undefined,
  pageText: "",
  /** What a page's guest coming up settles as. */
  pageUp: () => Promise.resolve(),
  /** The pages the person has used, by the page's id. */
  used: new Set<string>(),
  /** The address each page that is up has shown, by the page's id. */
  shown: new Map<string, string>(),
}));
const loadPage = vi.hoisted(() => vi.fn(() => Promise.resolve()));

/** A window's page, as main sends to it: what it was told, answered by a test. */
class WindowPage extends EventEmitter {
  readonly id = 1;
  /** The groups as main had them as it sent each ask. */
  readonly groupsAtAsks: Record<string, unknown>[] = [];
  readonly told: AgentTabTold[] = [];
  isGone = false;
  /** What the window sends back at once, where it does. */
  answers?: (ask: AgentTabAsk) => AgentTabAnswer;

  answer(id: string, answer: AgentTabAnswer) {
    main.heard?.emit(AGENT_TAB_CHANNEL.answer, { sender: this }, id, answer);
  }

  asks() {
    return this.told.flatMap((told) => ("withdrawn" in told ? [] : [told]));
  }

  isDestroyed() {
    return this.isGone;
  }

  send(_channel: string, told: AgentTabTold) {
    this.told.push(told);
    if ("withdrawn" in told) {
      return;
    }
    this.groupsAtAsks.push(main.groups);
    if (this.answers !== undefined) {
      this.answer(told.id, this.answers(told));
    }
  }

  withdrawn() {
    return this.told.flatMap((told) =>
      "withdrawn" in told ? [told.withdrawn] : [],
    );
  }
}

vi.mock("electron", async () => {
  const { EventEmitter: Emitter } = await import("node:events");
  main.heard = new Emitter();
  return {
    BrowserWindow: { fromWebContents: () => null },
    ipcMain: main.heard,
    webContents: { fromId: () => undefined },
  };
});
vi.mock("@/electron-main/lib/main-place", () => ({
  browserSessionDir: () => process.cwd(),
}));
vi.mock("@/electron-main/stores/workspace/kept-state", () => ({
  isGroupInClosedWindow: () => false,
  isGroupWaitingForWindow: () => false,
  keptTabsOf: () => ({ groups: main.groups, own: {} }),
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
vi.mock("@/electron-main/stores/workspace/tab-guests", () => ({
  guestArrived: () => Promise.resolve(),
  makeTabGuest: () => {},
}));
vi.mock("@/electron-main/windows/app-window", () => ({
  closedInOtherWindows: () => [],
  getAppWindows: () => (main.page === undefined ? [] : [main.page]),
  hostWindowForGroup: () => main.page?.id,
  isGroupOnScreen: () => false,
  isListedOpen: () => true,
  pageHearingAgents: () => main.page,
  tabGroupsByWindow: () => [
    { groups: ["group:a"], isThisWindow: true, shown: "group:a" },
  ],
  windowWithClosed: () => undefined,
}));
vi.mock("@/electron-main/windows/page-host", () => ({ pageHostId: () => 2 }));
vi.mock("@/electron-main/browser-view/page-capture", () => ({
  listCaptures: () => [],
}));
vi.mock("@/electron-main/browser-view/manager", () => ({
  getBrowserViewManager: () => ({
    browser: {
      createTarget: () => main.pageUp(),
      getTargetAddress: (id: string) => main.shown.get(id),
      getTargetMeta: (id: string) => (main.shown.has(id) ? {} : null),
    },
    isPageUsedByPerson: (id: string) => main.used.has(id),
    loadPage,
    onTargetDestroyed: () => () => {},
    pageLoaded: () => Promise.resolve(),
    readPageText: () => Promise.resolve(main.pageText),
    unreachedTargets: () => [],
  }),
}));

const chatId = ChatIdSchema.parse("2026-12-01-read-the-menu");
const page = StoreId.newTabId();
const WAIT_MS = 5000;

/** The tabs of the chat's group, by id, in groups as main keeps them. */
const chatsTabs = (groups: Record<string, unknown>) =>
  joinTabGroups(new Map(tabMembersIn("groups", groups))).tabs.flatMap(
    ({ group, id }) => (group === "group:a" ? [id] : []),
  );

const ask = <Action extends WindowTabAction>(
  action: Action,
): TabAsk<Action> => ({
  action,
  askedBy: chatId,
  chatId,
  deadline: Date.now() + WAIT_MS,
});

beforeEach(() => {
  vi.useFakeTimers();
  main.page = new WindowPage();
  // A chat's tab in a group of its own, and a page its agent works in with
  // no tab.
  main.groups = {
    "tab-groups.v4/group:a": {
      focused: 0,
      sides: [
        {
          tabs: [{ href: `/chats/${chatId}`, id: "chat-tab", kind: "screen" }],
          up: "chat-tab",
        },
      ],
    },
  };
  keepTablessPage({
    chatId,
    tabId: page,
    url: "https://example.com/menu",
  });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("an agent's show of its page with no tab", () => {
  const show = { kind: "show", tabId: page } satisfies TabAct;

  it("gives the page its tab beside the chat, for the window to bring up", async () => {
    main.page!.answers = () => ({ tabId: page });

    await expect(agentTabs.act(ask(show))).resolves.toEqual({
      answer: { tabId: page },
    });

    // The window is asked once the page stands in the chat's group.
    expect(main.page?.groupsAtAsks.map(chatsTabs)).toEqual([
      ["chat-tab", page],
    ]);
    expect(chatsTabs(main.groups)).toEqual(["chat-tab", page]);
  });

  it.each<[string, AgentTabAnswer, object]>([
    [
      "refuses it",
      { refused: "the window could not do that." },
      { refused: "the window could not do that." },
    ],
    [
      "leaves it behind the tab the person is working in",
      { tabId: page, unshown: true },
      { answer: { tabId: page, unshown: true } },
    ],
  ])(
    "leaves the page with no tab where the window %s",
    async (_label, answer, came) => {
      const before = main.groups;
      main.page!.answers = () => answer;

      await expect(agentTabs.act(ask(show))).resolves.toEqual(came);

      expect(main.groups).toEqual(before);
    },
  );

  it("leaves the page with no tab, and says so, where the window is held past the deadline", async () => {
    const before = main.groups;

    const came = agentTabs.act(ask(show));
    await vi.advanceTimersByTimeAsync(WAIT_MS);

    await expect(came).resolves.toEqual({ noAnswer: true });
    expect(main.groups).toEqual(before);
    expect(main.page?.withdrawn()).toEqual([main.page?.asks()[0]?.id]);
  });

  it("leaves the page where the window put it, where it began in time and answers late", async () => {
    const came = agentTabs.act(ask(show));
    // The window's own change to the tabs, as it reaches main.
    askTabsInMain({ args: [page], op: "raiseTab" });
    const shown = main.groups;
    await vi.advanceTimersByTimeAsync(WAIT_MS);
    main.page?.answer(main.page.asks()[0]?.id ?? "", { tabId: page });

    await expect(came).resolves.toEqual({ noAnswer: true });
    expect(chatsTabs(shown)).toEqual(["chat-tab", page]);
    expect(main.groups).toEqual(shown);
  });

  it("is taken back at once by a Stop, the page with no tab again", async () => {
    const before = main.groups;
    const stop = new AbortController();

    const came = agentTabs.act(ask(show), stop.signal);
    stop.abort(new Error("Stopped"));

    await expect(came).rejects.toThrow("Stopped");
    expect(main.page?.groupsAtAsks.map(chatsTabs)).toEqual([
      ["chat-tab", page],
    ]);
    expect(main.groups).toEqual(before);
    expect(main.page?.withdrawn()).toEqual([main.page?.asks()[0]?.id]);
  });

  it("ends as the window's page goes, the page with no tab again", async () => {
    const before = main.groups;

    const came = agentTabs.act(ask(show));
    main.page?.emit("render-process-gone");

    await expect(came).resolves.toEqual({ noAnswer: true });
    expect(main.groups).toEqual(before);
  });

  it("is refused at once with no window open, its chat given no group for it", async () => {
    delete main.groups["tab-groups.v4/group:a"];
    const before = main.groups;
    main.page = undefined;

    await expect(agentTabs.act(ask(show))).resolves.toEqual({
      refused: NO_WINDOW_OPEN,
    });

    expect(main.groups).toEqual(before);
  });
});

it("gives a page an agent works in its tab, which it keeps though the window never moved it", async () => {
  const came = agentTabs.act(ask({ kind: "bringAcross", tabId: page }));
  await vi.advanceTimersByTimeAsync(WAIT_MS);

  await expect(came).resolves.toEqual({ noAnswer: true });
  expect(chatsTabs(main.groups)).toEqual(["chat-tab", page]);
});

describe("a chat's agent working in one page after another", () => {
  const first = StoreId.newTabId();

  /** The tab up across from the chat after its agent's acts, with its first page up there before them. */
  async function upAfter(acts: TabAct[], { isUsed = false } = {}) {
    main.used = new Set(isUsed ? [browserTargetOf(first)] : []);
    main.groups = {
      ...main.groups,
      "tab-groups.v4/group:a": {
        focused: 0,
        sides: [
          {
            tabs: [
              { href: `/chats/${chatId}`, id: "chat-tab", kind: "screen" },
            ],
            up: "chat-tab",
          },
          {
            tabs: [
              {
                id: first,
                kind: "page",
                openedBy: chatId,
                url: "https://example.com/hours",
              },
            ],
            up: first,
          },
        ],
      },
    };
    main.page!.answers = () => ({ tabId: page });
    for (const act of acts) {
      await agentTabs.act(ask(act));
    }
    const state = joinTabGroups(new Map(tabMembersIn("groups", main.groups)));
    return groupLayoutOf(state, "group:a").sides[1]?.up;
  }
  const across = { kind: "bringAcross", tabId: page } satisfies TabAct;
  const follow = { kind: "follow", since: 0, tabId: page } satisfies TabAct;

  it("gives its next page a tab behind the one up", async () => {
    await expect(upAfter([across])).resolves.toBe(first);
  });

  it("brings its next page up as it is followed there", async () => {
    await expect(upAfter([across, follow])).resolves.toBe(page);
  });

  it("leaves a page the person has used up", async () => {
    await expect(upAfter([across, follow], { isUsed: true })).resolves.toBe(
      first,
    );
  });

  it("gives a page with no tab none for being followed to it", async () => {
    const before = main.groups;

    await agentTabs.act(ask(follow));

    expect(main.groups).toEqual(before);
  });
});

describe("bringing back a tab's page that was unloaded", () => {
  const restored = StoreId.newTabId();
  const restore = () => {
    main.groups = {
      "tab-groups.v4/group:a": {
        focused: 0,
        sides: [
          {
            tabs: [
              { id: restored, kind: "page", url: "https://example.com/menu" },
            ],
            up: restored,
          },
        ],
      },
    };
    return agentTabs.act(ask({ kind: "restore", tabId: restored }));
  };

  it("answers once its page is up", async () => {
    let up: () => void = () => {};
    main.pageUp = () =>
      new Promise((resolve) => {
        up = resolve;
      });
    const answered = vi.fn();
    const came = restore().then(answered);
    await vi.advanceTimersByTimeAsync(100);
    expect(answered).not.toHaveBeenCalled();
    up();
    await came;

    expect(answered).toHaveBeenCalledWith({
      answer: { tabId: restored, targetId: restored },
    });
  });

  it("is refused where its page does not come up", async () => {
    main.pageUp = () => Promise.reject(new Error("The window closed"));

    await expect(restore()).resolves.toEqual({
      refused: "its page did not come back.",
    });
  });
});

it("does nothing main can do itself once stopped", async () => {
  const before = main.groups;

  await expect(
    agentTabs.act(
      ask({ group: "group:a", kind: "pinGroup", pinned: true }),
      AbortSignal.abort(new Error("Stopped")),
    ),
  ).rejects.toThrow("Stopped");

  expect(main.groups).toEqual(before);
});

describe("an agent's read a window answers", () => {
  it("is refused where the window says nothing by the deadline", async () => {
    const came = agentTabs.read(ask({ kind: "look" }));
    await vi.advanceTimersByTimeAsync(WAIT_MS);

    await expect(came).resolves.toEqual({ refused: WINDOW_DID_NOT_ANSWER });
  });

  it("is of the window in front for a chat with no tab in any group", async () => {
    main.groups = {};
    main.page!.answers = () => ({ windows: [] });

    await expect(agentTabs.read(ask({ kind: "list" }))).resolves.toEqual({
      answer: { windows: [] },
    });

    expect(main.page?.asks()[0]).not.toHaveProperty("chatTab");
  });

  it("has main read the text of the page the window names for a file's tab", async () => {
    const drawn = StoreId.newTabId();
    main.pageText = "Lunch";
    main.page!.answers = () => ({ tabId: "file-tab", targetId: drawn });

    await expect(
      agentTabs.read(ask({ kind: "read", tabId: "file-tab" })),
    ).resolves.toMatchObject({ answer: { tabId: "file-tab", text: "Lunch" } });
  });
});

it("makes a page an agent opens in a tab its session's, on its way to its address, before it loads", async () => {
  const opensFor = {
    by: { chatId, sessionId: StoreId.newSessionId() },
    downloadsTo: "/work/read-the-menu/downloads",
  };
  const address = "https://example.com/menu.pdf";

  const came = await agentTabs.act({
    ...ask({
      kind: "open",
      show: false,
      target: { kind: "page", url: address },
    }),
    opensFor,
  });

  const { tabId } = ("answer" in came && came.answer) || {};
  const opened = browserTargetOf(StoreId.TabSchema.parse(tabId));
  expect(sessionOfPage(opened)).toEqual(opensFor);
  expect(openingOfPage(opened)).toEqual({ address });
});

describe("a page an agent sends to an address in a tab that is there", () => {
  const FILE_AT = "https://example.com/menu.pdf";
  const WAS_AT = "https://example.com/menu";
  const opensFor = {
    by: { chatId, sessionId: StoreId.newSessionId() },
    downloadsTo: "/work/read-the-menu/downloads",
  };
  const tabId = StoreId.newTabId();
  const drawn = browserTargetOf(tabId);
  const settings = { href: "/settings", kind: "screen", visitId: "settings" };

  /** The tab, as main has it. */
  const tab = () =>
    joinTabGroups(new Map(tabMembersIn("groups", main.groups))).tabs.find(
      ({ id }) => id === tabId,
    );

  /** Sends the tab, last at `url`, to the file's address, the window putting it there. */
  const send = async ({
    answer,
    past,
    shown,
    url = WAS_AT,
  }: {
    answer?: AgentTabAnswer;
    past?: object[];
    shown?: string;
    url?: string;
  }) => {
    main.groups = {
      "tab-groups.v4/group:a": {
        focused: 0,
        sides: [{ tabs: [{ id: tabId, kind: "page", past, url }], up: tabId }],
      },
    };
    main.shown = new Map(shown === undefined ? [] : [[drawn, shown]]);
    main.page!.answers = () => {
      if (answer !== undefined) {
        return answer;
      }
      askTabsInMain({ args: [tabId, FILE_AT], op: "pageNavigated" });
      // The guest the window makes for a page that was unloaded.
      main.shown.set(drawn, shown ?? "about:blank");
      return { tabId, targetId: drawn };
    };
    await agentTabs.act({
      ...ask({
        kind: "replace",
        tabId,
        target: { kind: "page", url: FILE_AT },
      }),
      opensFor,
    });
  };

  beforeEach(() => {
    notePageShown(drawn);
    loadPage.mockClear();
  });

  it("is its session's, on its way there", async () => {
    await send({ shown: WAS_AT });

    expect(sessionOfPage(drawn)).toEqual(opensFor);
    expect(openingOfPage(drawn)?.address).toBe(FILE_AT);
    expect(tab()).toMatchObject({ url: FILE_AT });
  });

  it("is on its way nowhere where the window leaves the page the person is working in", async () => {
    const answer = { tabId, targetId: drawn, workedIn: "typing" };

    await send({ answer, shown: WAS_AT });

    expect(openingOfPage(drawn)).toBeUndefined();
  });

  it("is listed where it still is, where a file was all there was", async () => {
    await send({ shown: WAS_AT });

    expect(openingOfPage(drawn)?.goBack?.()).toBe(tabId);
    expect(tab()).toMatchObject({ kind: "page", url: WAS_AT });
    expect(loadPage).not.toHaveBeenCalled();
  });

  it("loads what it was at again, where that was unloaded", async () => {
    await send({});

    expect(openingOfPage(drawn)?.goBack?.()).toBe(tabId);
    expect(tab()).toMatchObject({ kind: "page", url: WAS_AT });
    expect(loadPage).toHaveBeenCalledExactlyOnceWith(drawn, WAS_AT);
  });

  it("goes back to the screen its tab had, where it has shown nothing itself", async () => {
    await send({ past: [settings], shown: "about:blank" });

    expect(openingOfPage(drawn)?.goBack?.()).toBe(tabId);
    expect(tab()).toMatchObject({ href: "/settings", kind: "screen" });
  });

  it("has nothing to go back to where its tab has shown nothing", async () => {
    await send({ shown: "about:blank" });

    expect(openingOfPage(drawn)?.goBack?.()).toBeUndefined();
    expect(chatsTabs(main.groups)).toEqual([tabId]);
  });
});
