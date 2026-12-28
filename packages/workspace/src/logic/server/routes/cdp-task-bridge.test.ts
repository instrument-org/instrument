import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import {
  eventsOf,
  judgingBy,
  whenDestroyedOf,
} from "../../../test/helpers/browser-events";
import { WebSocket } from "ws";

import { cdpMethodsHandled } from "../../../lib/cdp-methods";
import {
  announceChatTab,
  closeChatTab,
  forgetSessions,
  noteSessionTab,
  noteTabCommand,
  tabsActedInBy,
  takeTabNews,
} from "../../../lib/tab-activity";
import {
  holdForPageRequests,
  takeFailedPageRequests,
  watchPageRequests,
} from "../../../lib/page-requests";
import { endOpensWith } from "../../../lib/chat/open-tabless-page";
import { armStrictRoleFind } from "../../../lib/strict-role-find";
import { StoreId } from "../../../schemas/store-id";
import { ChatIdSchema } from "../../../schemas/chat-id";
import {
  type WindowTabAction,
  type WindowTabAnswer,
} from "../../../schemas/window-tab";
import {
  type BrowserTargetId,
  browserTargetOf,
  type WorkspaceConfig,
} from "../../../types";
import { type WorkspaceServerParentRef } from "../types";
import { tabsAnswering } from "../../../test/helpers/answer-tabs";
import { createTablessPagesHost } from "../../../test/helpers/tabless-pages-host";
import { isPageWork } from "./cdp-page-commands";
import { handleTaskCdpClient } from "./cdp-task-bridge";
import { recordingWorkspace } from "../../../test/helpers/recording-workspace";

const workspace = recordingWorkspace();

const TASK_ID = ChatIdSchema.parse("read-the-pages");

const SESSION_ID = StoreId.SessionSchema.parse(
  "ses_01M3AX9RF3C2E9RTATMB602W0C",
);
const OTHER_SESSION = StoreId.SessionSchema.parse(
  "ses_01M3AX9RF3C2E9RTATMB602W0D",
);

// The workspace's config with the latest connection's browser and window,
// which is what the bridge reaches beyond its own reads (the tabs, the
// chat's pages with no tab).
const { bridgeConfig } = vi.hoisted(() => ({
  bridgeConfig: { config: undefined as undefined | Partial<WorkspaceConfig> },
}));
vi.mock("../../../lib/workspace-config", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../lib/workspace-config")>();
  return {
    ...actual,
    getWorkspaceConfig: () => ({
      ...actual.getWorkspaceConfig(),
      ...(bridgeConfig.config && {
        browser: bridgeConfig.config.browser,
        tabs: bridgeConfig.config.tabs,
      }),
      pages: tablessHost.pages,
      tablessPages: tablessHost.tablessPages,
    }),
  };
});

/** Making and ending a page's guest in the latest connection's browser. */
let guests: Required<NonNullable<Parameters<typeof createTablessPagesHost>[1]>>;
/** The chat's pages with no tab, as the app keeps them. */
const tablessHost = createTablessPagesHost(() => workspace, {
  closePage: (targetId) => guests.closePage(targetId),
  makePage: (targetId) => guests.makePage(targetId),
});

function tablessPagesOf(chatId: string) {
  return tablessHost.tablessPages
    .list()
    .filter((page) => page.chatId === chatId);
}

/** The tabs the chat's agents opened, in memory. */
const record: { openedTabs: { id: BrowserTargetId }[] } = { openedTabs: [] };
/** The chat's tabs as the window groups them, a page's guest up or not. */
let windowList: {
  id: string;
  kind: "page";
  /** The page the tab draws, where it is not the tab's own id, as for a tab on an HTML file. */
  targetId?: string;
  title: string;
  url: string;
}[] = [];
vi.mock("../../../lib/chat/chat-tabs", () => {
  const tablessOf = tablessPagesOf;
  return {
    // The window's tabs, then the chat's pages with no tab, as `chatTabs` lists them.
    chatPageTabs: (chatId: string) =>
      Promise.resolve([
        ...windowList.map((entry) => ({
          ...entry,
          targetId: (entry.targetId ?? entry.id) as BrowserTargetId,
        })),
        ...tablessOf(chatId)
          .filter(
            (page) => !windowList.some((entry) => entry.id === page.tabId),
          )
          .map((page) => ({
            id: page.tabId,
            kind: "page" as const,
            tabless: true as const,
            targetId: page.targetId,
            title: "",
            url: "https://example.com/",
          })),
      ]),
    forgetOpenedTabs: (_chatId: unknown, ids: ReadonlySet<string>) => {
      record.openedTabs = record.openedTabs.filter(
        (entry) => !ids.has(entry.id),
      );
      return Promise.resolve();
    },
    noteOpenedTab: (_chatId: unknown, id: BrowserTargetId) => {
      record.openedTabs = [...record.openedTabs, { id }];
      return Promise.resolve();
    },
  };
});
vi.mock("../../../lib/chat-record", () => ({
  getChatState: () =>
    Promise.resolve({ closedTabs: [], openedTabs: record.openedTabs }),
}));
vi.mock("../../../lib/record-folders", () => ({
  chatDir: (id: string) => `/tmp/chats/${id}`,
  deletedChats: () => [],
  resolveChat: (id: string) => id,
}));
vi.mock("../../../lib/chat/tab-cap", () => ({
  closeTabsOverCap: () => Promise.resolve(),
}));
// The chats whose folders were read for a gate.
const { layoutsReadFor } = vi.hoisted(() => ({
  layoutsReadFor: [] as string[],
}));
vi.mock("../../../lib/session-layout", async () => {
  const { buildWorkspaceFsLayout } =
    await import("../../../lib/workspace-fs-layout");
  const { WorkDirSchema } = await import("../../../schemas/paths");
  return {
    sessionLayout: ({ chatId }: { chatId: string }) => {
      layoutsReadFor.push(chatId);
      return Promise.resolve(
        buildWorkspaceFsLayout({
          chatHostRoot: WorkDirSchema.parse("/tmp/tasks/read-the-pages"),
        }),
      );
    },
  };
});
// The window: what the session asked of it, a new tab joining the chat's.
const asked: WindowTabAction[] = [];
/** Whether the window leaves a restore ask unanswered, as it does past the ask's timeout. */
let restoreUnanswered = false;
/** What the app answers an ask of its tabs: a page of the chat's with no tab closed or brought back without asking the window. */
async function appAnswer(
  action: WindowTabAction,
): Promise<undefined | WindowTabAnswer> {
  const page = tablessHost.tablessPages
    .list()
    .find((each) => "tabId" in action && each.tabId === action.tabId);
  if (page !== undefined && action.kind === "close") {
    await guests.closePage(page.targetId);
    return { tabId: page.tabId };
  }
  if (page !== undefined && action.kind === "restore") {
    return { tabId: page.tabId, targetId: page.targetId };
  }
  asked.push(action);
  if (action.kind === "restore" && restoreUnanswered) {
    return undefined;
  }
  if (action.kind === "close") {
    windowList = windowList.filter((entry) => entry.id !== action.tabId);
  }
  return action.kind === "restore" || action.kind === "close"
    ? { tabId: action.tabId }
    : {};
}

/** What each page's guest going tells, by its page's id, so a test's pages go with it. */
const destroyedListeners = new Map<BrowserTargetId, (() => void)[]>();

function connect(sessionId: StoreId.Session = SESSION_ID) {
  const live = new Set<BrowserTargetId>(
    windowList.map((entry) => (entry.targetId ?? entry.id) as BrowserTargetId),
  );
  const subscribers = new Map<
    BrowserTargetId,
    {
      onDetach: () => void;
      onEvent: (method: string, params: unknown, frameSession?: string) => void;
    }[]
  >();
  const pages = new Map<BrowserTargetId, { title: string; url: string }>();
  const titleWatchers = new Map<BrowserTargetId, (() => void)[]>();
  /** The guests the bridge closed itself, pages that never had a tab. */
  const closedPages: BrowserTargetId[] = [];
  const sent: Record<string, unknown>[] = [];
  const listeners: Record<string, (data: unknown) => void> = {};
  const ws = {
    on: (event: string, cb: (data: unknown) => void) => {
      listeners[event] = cb;
    },
    readyState: WebSocket.OPEN,
    send: (data: string) =>
      // The bridge's own frames, which are JSON objects.
      sent.push(JSON.parse(data) as Record<string, unknown>),
  };
  /** The document a live page's main frame has, as main reads it. */
  const loadedDocumentOf = (targetId: BrowserTargetId) =>
    live.has(targetId)
      ? (pages.get(targetId)?.url ??
        windowList.find((entry) => entry.id === targetId)?.url ??
        "https://example.com/")
      : undefined;
  const sendCommand = vi.fn(
    (..._args: unknown[]): Promise<unknown> => Promise.resolve({ ok: true }),
  );
  guests = {
    closePage: (targetId) => {
      live.delete(targetId);
      closedPages.push(targetId);
      for (const listener of destroyedListeners.get(targetId) ?? []) {
        listener();
      }
      return Promise.resolve();
    },
    makePage: (targetId) => {
      live.add(targetId);
      return Promise.resolve();
    },
  };
  const config: WorkspaceConfig = {
    browser: {
      whenTargetDestroyed: whenDestroyedOf((targetId, listener) => {
        destroyedListeners.set(targetId, [
          ...(destroyedListeners.get(targetId) ?? []),
          listener,
        ]);
        return () => undefined;
      }),
      getTargetMeta: (targetId: BrowserTargetId) =>
        live.has(targetId) ? { partitionDir: "/tmp/profile" } : null,
      getTargetAddress: (targetId: BrowserTargetId) =>
        live.has(targetId)
          ? (pages.get(targetId)?.url ??
            windowList.find((entry) => entry.id === targetId)?.url ??
            "https://example.com/")
          : undefined,
      getLoadedDocumentUrl: (targetId: BrowserTargetId) =>
        Promise.resolve(loadedDocumentOf(targetId)),
      isGuestAsleep: () => false,
      listTargets: () =>
        Promise.resolve(
          [...live].map((id) => ({
            id,
            title: pages.get(id)?.title ?? "Example",
            type: "page",
            url: pages.get(id)?.url ?? "https://example.com/",
          })),
        ),
      personInputAt: () => undefined,
      sendCommand: judgingBy(loadedDocumentOf, sendCommand),
      setAgentFileRoots: vi.fn(() => Promise.resolve()),
      events: eventsOf((targetId, onDetach, onEvent, onTitle) => {
        subscribers.set(targetId, [
          ...(subscribers.get(targetId) ?? []),
          { onDetach, onEvent },
        ]);
        if (onTitle) {
          titleWatchers.set(targetId, [
            ...(titleWatchers.get(targetId) ?? []),
            onTitle,
          ]);
        }
        return vi.fn();
      }, loadedDocumentOf),
    },
    tabs: tabsAnswering(({ action }) => appAnswer(action)),
  } as unknown as WorkspaceConfig;
  bridgeConfig.config = config;
  handleTaskCdpClient(
    workspace,
    ws as unknown as WebSocket,
    { sessionId, chatId: TASK_ID },
    config.browser,
    { send: vi.fn() } as unknown as WorkspaceServerParentRef,
  );

  let nextId = 0;
  const command = async (
    method: string,
    params: unknown = {},
    session?: string,
  ) => {
    const id = ++nextId;
    listeners.message?.(
      Buffer.from(
        JSON.stringify({
          id,
          method,
          params,
          ...(session ? { sessionId: session } : {}),
        }),
      ),
    );
    await flush();
    return sent.find((frame) => frame.id === id) as {
      error?: { message: string };
      result?: Record<string, unknown>;
    };
  };
  const events = (method: string) =>
    sent
      .filter((frame) => frame.method === method)
      .map((frame) => frame.params);
  return {
    /** An event from a tab's guest, from one of its frames when `frameSession` names one. */
    emit: async (
      targetId: BrowserTargetId,
      method: string,
      params: unknown,
      frameSession?: string,
    ) => {
      for (const { onEvent } of subscribers.get(targetId) ?? []) {
        onEvent(method, params, frameSession);
      }
      await flush();
    },
    closedPages,
    /** The agent's connection closing, as its daemon exits. */
    disconnects: async () => {
      listeners.close?.(undefined);
      await flush();
    },
    closeByUser: (targetId: BrowserTargetId) => {
      live.delete(targetId);
      for (const { onDetach } of subscribers.get(targetId) ?? []) {
        onDetach();
      }
    },
    /** A tab's page discarded: the tab stays in the window, its guest goes. */
    discards: (targetId: BrowserTargetId) => {
      live.delete(targetId);
    },
    /** A tab's page taken by another window: the page goes, and a new one stands in its place. */
    movesWindow: async (targetId: BrowserTargetId) => {
      const watching = subscribers.get(targetId) ?? [];
      subscribers.delete(targetId);
      for (const { onDetach } of watching) {
        onDetach();
      }
      await flush();
    },
    command,
    disconnect: () => listeners.close?.(undefined),
    events,
    /** A tab's page moving on by itself, as a clicked link takes it. */
    navigates: async (
      targetId: BrowserTargetId,
      page: { title: string; url: string },
    ) => {
      pages.set(targetId, page);
      for (const { onEvent } of subscribers.get(targetId) ?? []) {
        onEvent("Page.frameNavigated", { frame: { id: "f", url: page.url } });
        onEvent("Page.loadEventFired", { timestamp: 1 });
      }
      await flush();
    },
    /** A tab's page setting its title from script, with no load or navigation. */
    retitles: async (targetId: BrowserTargetId, title: string) => {
      const page = pages.get(targetId) ?? { url: "https://example.com/" };
      pages.set(targetId, { ...page, title });
      for (const onTitle of titleWatchers.get(targetId) ?? []) {
        onTitle();
      }
      await flush();
    },
    /** A tab coming into the chat while the agent is connected. */
    opensInWindow: (targetId: BrowserTargetId) => {
      live.add(targetId);
      windowList = [
        ...windowList,
        { id: targetId, kind: "page", title: "Later", url: "https://later/" },
      ];
    },
    sendCommand,
  };
}

/** Lets every chained await the bridge started run out. */
async function flush(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

/**
 * A page tab of the chat's in the window. `opened` for one an agent opened;
 * `worked` for one this session already sent a command, so it starts there
 * rather than in a blank tab of its own.
 */
function tab({
  opened = false,
  worked = true,
}: { opened?: boolean; worked?: boolean } = {}) {
  const tabId = StoreId.newTabId();
  const targetId = browserTargetOf(tabId);
  windowList = [
    ...windowList,
    { id: tabId, kind: "page", title: "Example", url: "https://example.com/" },
  ];
  if (opened) {
    record.openedTabs = [...record.openedTabs, { id: targetId }];
  }
  if (worked) {
    noteTabCommand(
      { tabId: targetId, targetId: targetId },
      { chatId: TASK_ID, sessionId: SESSION_ID },
    );
  }
  return { tabId, targetId };
}

/** The ids `Target.targetCreated` announced, in order. */
function created(events: (method: string) => unknown[]) {
  return events("Target.targetCreated").map(
    (params) =>
      (params as { targetInfo: { targetId: string } }).targetInfo.targetId,
  );
}

beforeEach(() => {
  // Every page of the last test's goes, with the chat's pages with no tab.
  for (const listeners of destroyedListeners.values()) {
    for (const listener of listeners) {
      listener();
    }
  }
  destroyedListeners.clear();
  forgetSessions([SESSION_ID, OTHER_SESSION]);
  record.openedTabs = [];
  windowList = [];
  asked.length = 0;
  restoreUnanswered = false;
});

describe("a session's browser", () => {
  it("is the tabs the chat's agents opened and the session worked in, by the window's ids, and a tab of the user's once its agent names it", async () => {
    // A tab the window put in the chat with nothing written about it: a
    // draft's page as it becomes the chat.
    const sent = tab({ worked: false });
    const own = tab();
    const another = tab({ opened: true, worked: false });
    const { command, events } = connect();

    await command("Target.setDiscoverTargets", { discover: true });
    const targets = await command("Target.getTargets");

    // The tab the session worked in first, then the rest.
    const ids = (infos: unknown) =>
      (infos as { targetId: string }[]).map((info) => info.targetId);
    expect(ids(targets.result?.targetInfos)).toEqual([
      own.tabId,
      another.tabId,
    ]);
    expect(created(events)).toEqual([own.tabId, another.tabId]);
    expect(asked).toEqual([]);

    expect(
      await announceChatTab(
        { chatId: TASK_ID, sessionId: SESSION_ID },
        sent.tabId,
      ),
    ).toBe(true);
    const again = await command("Target.getTargets");

    expect(created(events)).toEqual([own.tabId, another.tabId, sent.tabId]);
    expect(ids(again.result?.targetInfos)).toEqual([
      own.tabId,
      sent.tabId,
      another.tabId,
    ]);
  });

  it("gives a session that has worked in none of the chat's tabs a blank page of its own with no tab, listed first", async () => {
    const theirs = tab({ worked: false });
    const { command } = connect(OTHER_SESSION);

    const targets = await command("Target.getTargets");

    const ids = (targets.result?.targetInfos as { targetId: string }[]).map(
      (info) => info.targetId,
    );
    expect(asked).toEqual([]);
    expect(ids).toHaveLength(1);
    expect(ids).not.toContain(theirs.tabId);
    expect(record.openedTabs).toEqual([]);
  });

  it("sends a page's commands to that page, and no other, as this session's", async () => {
    const first = tab();
    const second = tab();
    const { command, sendCommand } = connect(OTHER_SESSION);

    const attached = await command("Target.attachToTarget", {
      flatten: true,
      targetId: second.tabId,
    });
    const sessionId = attached.result?.sessionId as string;
    await command("Runtime.evaluate", { expression: "1" }, sessionId);

    expect(sendCommand).toHaveBeenCalledWith(
      second.targetId,
      "Runtime.evaluate",
      { expression: "1" },
    );
    expect(sendCommand).not.toHaveBeenCalledWith(
      first.targetId,
      "Runtime.evaluate",
      expect.anything(),
    );
  });

  it("logs a second session at a page another is at, and when it goes to work there", async () => {
    const info = vi.spyOn(console, "info").mockReturnValue();
    onTestFinished(() => {
      info.mockRestore();
    });
    const said = () => info.mock.calls.splice(0).map(([line]) => String(line));
    const shared = tab({ opened: true });
    const alone = tab({ opened: true });
    const first = connect();
    const second = connect(OTHER_SESSION);
    const attachTo = async (
      { command }: ReturnType<typeof connect>,
      { tabId }: { tabId: string },
    ) => {
      const { result } = await command("Target.attachToTarget", {
        targetId: tabId,
      });
      return result?.sessionId as string;
    };

    await attachTo(first, alone);
    const own = await attachTo(first, shared);
    noteSessionTab(SESSION_ID, shared.tabId);
    await first.command("DOM.getDocument", {}, own);
    expect(said()).toEqual([]);

    const theirs = await attachTo(second, shared);
    expect(said()).toEqual([
      `[cdp] 2 sessions at tab ${shared.tabId}: ${SESSION_ID} (working), ${OTHER_SESSION}`,
    ]);

    noteSessionTab(OTHER_SESSION, shared.tabId);
    await second.command("DOM.getDocument", {}, theirs);
    await second.command("DOM.getDocument", {}, theirs);
    expect(said()).toEqual([
      `[cdp] 2 sessions at tab ${shared.tabId}: ${SESSION_ID} (working), ${OTHER_SESSION} (working)`,
    ]);

    // One that left is at the page no more.
    await first.disconnects();
    await attachTo(connect(), alone);
    await attachTo(connect(), shared);
    expect(said()).toEqual([
      `[cdp] 2 sessions at tab ${shared.tabId}: ${OTHER_SESSION} (working), ${SESSION_ID}`,
    ]);
  });

  it("reaches a tab's cross-site frame through the tab's session, and only once its page asked for frames", async () => {
    const only = tab();
    const { command, emit, events, sendCommand } = connect();
    const attached = await command("Target.attachToTarget", {
      flatten: true,
      targetId: only.tabId,
    });
    const page = attached.result?.sessionId as string;

    await command(
      "Target.setAutoAttach",
      { autoAttach: true, flatten: true, waitForDebuggerOnStart: true },
      page,
    );
    await emit(only.targetId, "Target.attachedToTarget", {
      sessionId: "frame-1",
      targetInfo: {
        targetId: "F1",
        type: "iframe",
        url: "https://pay.example/",
      },
      waitingForDebugger: false,
    });
    const read = await command("DOM.getDocument", {}, "frame-1");
    const front = await command("Page.bringToFront", {}, "frame-1");

    expect(sendCommand).toHaveBeenCalledWith(
      only.targetId,
      "Target.setAutoAttach",
      expect.objectContaining({
        autoAttach: true,
        waitForDebuggerOnStart: false,
      }),
    );
    expect(events("Target.attachedToTarget")).toEqual([
      expect.objectContaining({ sessionId: "frame-1" }),
    ]);
    expect(read.error).toBeUndefined();
    expect(sendCommand).toHaveBeenCalledWith(
      only.targetId,
      "DOM.getDocument",
      {},
      "frame-1",
    );
    expect(front.result).toEqual({});
    expect(sendCommand).not.toHaveBeenCalledWith(
      expect.anything(),
      "Page.bringToFront",
      expect.anything(),
      expect.anything(),
    );
  });

  describe("a tab's requests", () => {
    /** A connection in a tab whose page an action has just run in, and its event of a request starting. */
    async function acted() {
      const only = tab();
      const connection = connect();
      const attached = await connection.command("Target.attachToTarget", {
        flatten: true,
        targetId: only.tabId,
      });
      await connection.command(
        "DOM.getDocument",
        {},
        attached.result?.sessionId as string,
      );
      watchPageRequests(SESSION_ID)();
      await connection.emit(only.targetId, "Network.requestWillBeSent", {
        request: { method: "POST", url: "https://example.com/save?t=1" },
        requestId: "1",
        type: "Fetch",
      });
      return { ...connection, only };
    }
    it("are noted for the session's next read", async () => {
      const { emit, only } = await acted();
      await emit(only.targetId, "Network.responseReceived", {
        requestId: "1",
        response: { mimeType: "text/html", status: 500 },
      });
      expect(takeFailedPageRequests(SESSION_ID)).toMatchObject([
        { name: "POST /save", status: 500 },
      ]);
    });

    it.each(["its connection closes", "its page goes"])(
      "are dropped when %s, so no read waits for them",
      async (how) => {
        const { closeByUser, disconnect, only } = await acted();
        if (how === "its page goes") {
          closeByUser(only.targetId);
          // The browser tells the page going as an event, heard a turn later.
          await flush();
        } else {
          disconnect();
        }
        expect(
          await holdForPageRequests({
            browser: { sendCommand: vi.fn() },
            sessionId: SESSION_ID,
            signal: AbortSignal.abort(),
          }),
        ).toEqual({ leftPage: false, loading: [] });
      },
    );
  });

  it("refuses the tree a find role reads when more than one element matches, and only while the wrapper has it armed", async () => {
    const only = tab();
    const { command, sendCommand } = connect();
    const button = (name: string, backendDOMNodeId: number) => ({
      backendDOMNodeId,
      ignored: false,
      name: { type: "computedString", value: name },
      nodeId: String(backendDOMNodeId),
      role: { type: "role", value: "button" },
    });
    const tree = {
      nodes: [button("Send later", 1), button("Send", 2), button("Cancel", 3)],
    };
    sendCommand.mockImplementation((_targetId, method) =>
      Promise.resolve(method === "Accessibility.getFullAXTree" ? tree : {}),
    );
    const attached = await command("Target.attachToTarget", {
      flatten: true,
      targetId: only.tabId,
    });
    const page = attached.result?.sessionId as string;

    const disarm = armStrictRoleFind(SESSION_ID, {
      action: "click",
      exact: false,
      name: "Send",
      role: "button",
    });
    const refused = await command("Accessibility.getFullAXTree", {}, page);
    const told = disarm();
    const after = await command("Accessibility.getFullAXTree", {}, page);

    expect(refused).toEqual({
      error: { code: -32_000, message: told?.trimEnd() },
      id: expect.any(Number),
    });
    expect(told).toContain('"Send later", "Send"');
    expect(after.result).toEqual(tree);
  });

  it("judges a tab's local files by the folders of the session's chat", async () => {
    const only = tab();
    layoutsReadFor.length = 0;
    const { command } = connect();

    const attached = await command("Target.attachToTarget", {
      flatten: true,
      targetId: only.tabId,
    });
    await command(
      "Runtime.evaluate",
      { expression: "1" },
      attached.result?.sessionId as string,
    );

    expect(layoutsReadFor).not.toEqual([]);
    expect(new Set(layoutsReadFor)).toEqual(new Set([TASK_ID]));
  });

  it("refuses to attach to a tab that is not the chat's", async () => {
    tab();
    const { command } = connect();

    const attached = await command("Target.attachToTarget", {
      flatten: true,
      targetId: StoreId.newTabId(),
    });

    expect(attached.error?.message).toContain("not one of this chat's tabs");
  });

  it("opens a page at an address with no tab in the window, as one an agent opened", async () => {
    tab();
    const { command, events } = connect();

    const made = await command("Target.createTarget", {
      url: "https://example.org/",
    });

    expect(asked).toEqual([]);
    const tabId = made.result?.targetId;
    expect(windowList.map((entry) => entry.id)).not.toContain(tabId);
    expect(tablessPagesOf(TASK_ID).map((page) => page.tabId)).toEqual([tabId]);
    expect(record.openedTabs.at(-1)).toEqual({ id: tabId });
    expect(created(events)).toContain(tabId);
  });

  it("keeps a page it opened with no tab past its connection, for every session of the chat", async () => {
    const first = connect();
    const made = await first.command("Target.createTarget", {
      url: "https://example.org/",
    });
    await first.disconnects();

    const other = connect(OTHER_SESSION);
    const targets = await other.command("Target.getTargets");

    expect(first.closedPages).toEqual([]);
    expect(
      (targets.result?.targetInfos as { targetId: string }[]).map(
        (info) => info.targetId,
      ),
    ).toContain(made.result?.targetId);
  });

  it("closes, for the chat's agents, a page with no tab a run ended before writing down", async () => {
    tab();
    const { closedPages, command } = connect();
    const tabId = StoreId.newTabId();
    await guests.makePage(browserTargetOf(tabId));
    tablessHost.keep({ chatId: TASK_ID, tabId });

    const targets = await command("Target.getTargets");
    await command("Target.closeTarget", { targetId: tabId });

    expect(JSON.stringify(targets.result)).toContain(tabId);
    expect(closedPages).toContain(browserTargetOf(tabId));
  });

  it("closes a page with no tab when the agent closes it, with everything kept of it", async () => {
    tab();
    const { closedPages, command } = connect();
    const made = await command("Target.createTarget", {
      url: "https://example.org/",
    });
    const tabId = StoreId.TabSchema.parse(made.result?.targetId);

    await command("Target.closeTarget", { targetId: tabId });

    expect(closedPages).toContain(browserTargetOf(tabId));
    expect(tablessPagesOf(TASK_ID)).toEqual([]);
    expect(record.openedTabs).toEqual([]);
    expect(asked).toEqual([]);
  });

  it("refuses a new tab at an address the browser cannot load, and closes the blank tab it made", async () => {
    tab();
    const { closedPages, command, sendCommand } = connect();
    sendCommand.mockImplementation((...args: unknown[]) =>
      args[1] === "Page.navigate"
        ? Promise.reject(new Error("Cannot navigate to invalid URL"))
        : Promise.resolve({ ok: true }),
    );

    const made = await command("Target.createTarget", {
      url: "devil-symbolism/index.html",
    });

    expect(made.error?.message).toMatchInlineSnapshot(
      `"devil-symbolism/index.html did not open: Cannot navigate to invalid URL"`,
    );
    expect(closedPages).toHaveLength(1);
    expect(tablessPagesOf(TASK_ID)).toEqual([]);
    expect(asked).toEqual([]);
    expect(record.openedTabs).toEqual([]);
  });

  it.each(["its connection ends", "the command it was for is stopped"])(
    "leaves no page still opening as %s",
    async (ending) => {
      tab();
      const { closedPages, command, disconnects, sendCommand } = connect();
      let answer: (navigated: unknown) => void = () => undefined;
      sendCommand.mockImplementation((...args: unknown[]) =>
        args[1] === "Page.navigate"
          ? new Promise((resolve) => {
              answer = resolve;
            })
          : Promise.resolve({}),
      );
      const stop = new AbortController();
      const finished = endOpensWith(SESSION_ID, stop.signal);
      onTestFinished(finished);
      await command("Target.createTarget", { url: "https://example.org/" });

      if (ending === "its connection ends") {
        await disconnects();
      } else {
        stop.abort(new Error("Stopped"));
      }
      answer({});
      await flush();

      expect(closedPages).toHaveLength(1);
      expect(tablessPagesOf(TASK_ID)).toEqual([]);
      expect(record.openedTabs).toEqual([]);
    },
  );

  it("says an address that is a file is one, and opens no page for it", async () => {
    tab();
    const { closedPages, command, sendCommand } = connect();
    sendCommand.mockImplementation((...args: unknown[]) =>
      Promise.resolve(
        args[1] === "Page.navigate"
          ? { errorText: "net::ERR_ABORTED", isDownload: true }
          : {},
      ),
    );

    const made = await command("Target.createTarget", {
      url: "https://example.org/menu.pdf",
    });

    expect(made.error?.message).toMatchInlineSnapshot(
      `"https://example.org/menu.pdf is a file to download, so no tab opened for it."`,
    );
    expect(closedPages).toHaveLength(1);
    expect(tablessPagesOf(TASK_ID)).toEqual([]);
  });

  it("makes a page asked for with no address the chat's, still with no tab, once it goes somewhere", async () => {
    tab();
    const { closedPages, command, disconnects, navigates } = connect();

    const made = await command("Target.createTarget", { url: "about:blank" });
    const tabId = StoreId.TabSchema.parse(made.result?.targetId);
    expect(record.openedTabs).toEqual([]);
    expect(tablessPagesOf(TASK_ID)).toEqual([]);

    await navigates(browserTargetOf(tabId), {
      title: "Shop",
      url: "https://shop/",
    });
    await disconnects();

    expect(asked).toEqual([]);
    expect(record.openedTabs).toEqual([{ id: tabId }]);
    expect(tablessPagesOf(TASK_ID).map((page) => page.tabId)).toEqual([tabId]);
    expect(closedPages).toEqual([]);
  });

  it("closes a page asked for with no address that never went anywhere with the connection", async () => {
    tab();
    const { closedPages, command, disconnects } = connect();
    const made = await command("Target.createTarget", { url: "about:blank" });

    await disconnects();

    expect(closedPages).toEqual([made.result?.targetId]);
    expect(asked).toEqual([]);
  });

  it.each([
    "chrome-extension://aeblfdkhhhdcdjpifhhbdiojplfjncoa/app/app.html",
    "Chrome-Extension://aeblfdkhhhdcdjpifhhbdiojplfjncoa/app/app.html",
    "chrome-\textension://aeblfdkhhhdcdjpifhhbdiojplfjncoa/app/app.html",
    "\u0001chrome-extension://aeblfdkhhhdcdjpifhhbdiojplfjncoa/app/app.html",
  ])("refuses a new tab at an extension's own page: %s", async (url) => {
    const { command } = connect();

    const made = await command("Target.createTarget", { url });

    expect(made.error?.message).toContain("is an extension's own page");
    expect(asked).toEqual([]);
    expect(record.openedTabs).toEqual([]);
  });

  it("lists a tab whose page was discarded at the window's address, and brings it back only as a command reaches it", async () => {
    const resting = tab();
    windowList = windowList.map((entry) =>
      entry.id === resting.tabId
        ? { ...entry, title: "Kept", url: "https://example.org/kept" }
        : entry,
    );
    const { command, discards, sendCommand } = connect();
    discards(resting.targetId);

    const targets = await command("Target.getTargets");
    expect(targets.result?.targetInfos).toMatchObject([
      {
        targetId: resting.tabId,
        title: "Kept",
        url: "https://example.org/kept",
      },
    ]);

    const attached = await command("Target.attachToTarget", {
      flatten: true,
      targetId: resting.tabId,
    });
    expect(attached.result?.sessionId).toBeDefined();
    expect(asked.map((action) => action.kind)).not.toContain("restore");

    await command(
      "Runtime.evaluate",
      { expression: "document.title" },
      attached.result?.sessionId as string,
    );
    expect(asked.map((action) => action.kind)).toContain("restore");
    expect(sendCommand).toHaveBeenCalledWith(
      resting.targetId,
      "Runtime.evaluate",
      { expression: "document.title" },
    );
  });

  it("brings back none of the discarded pages agent-browser attaches to and checks as it connects", async () => {
    const resting = [tab(), tab(), tab()];
    const { command, discards, sendCommand } = connect();
    for (const each of resting) {
      discards(each.targetId);
    }
    await command("Target.setDiscoverTargets", { discover: true });
    const targets = await command("Target.getTargets");
    const listed = (targets.result?.targetInfos as { targetId: string }[]).map(
      (info) => info.targetId,
    );
    expect(listed).toEqual(
      expect.arrayContaining(resting.map((each) => each.tabId)),
    );

    const checks = await Promise.all(
      listed.map(async (targetId) => {
        const attached = await command("Target.attachToTarget", {
          flatten: true,
          targetId,
        });
        return command(
          "Runtime.evaluate",
          { expression: "1", returnByValue: true },
          attached.result?.sessionId as string,
        );
      }),
    );

    // Each says it has no page, which agent-browser reads as a discarded tab.
    expect(checks.map((frame) => frame.error?.message)).toEqual([
      "Session with given id not found",
      "Session with given id not found",
      "Session with given id not found",
    ]);
    expect(asked.map((action) => action.kind)).not.toContain("restore");
    for (const each of resting) {
      expect(sendCommand).not.toHaveBeenCalledWith(
        each.targetId,
        expect.anything(),
        expect.anything(),
      );
    }
  });

  it("brings back only the discarded page agent-browser activates, once, and answers its check from that page", async () => {
    const [picked, other] = [tab(), tab()];
    const { command, discards, sendCommand } = connect();
    discards(picked.targetId);
    discards(other.targetId);
    const sessions = new Map<string, string>();
    for (const each of [picked, other]) {
      const attached = await command("Target.attachToTarget", {
        flatten: true,
        targetId: each.tabId,
      });
      sessions.set(each.tabId, attached.result?.sessionId as string);
    }

    const check = () =>
      command(
        "Runtime.evaluate",
        { expression: "1", returnByValue: true },
        sessions.get(picked.tabId),
      );
    expect((await check()).error).toBeDefined();
    await command("Target.activateTarget", { targetId: picked.tabId });

    expect((await check()).error).toBeUndefined();
    expect(asked.filter((action) => action.kind === "restore")).toEqual([
      { kind: "restore", tabId: picked.tabId },
    ]);
    expect(sendCommand).toHaveBeenCalledWith(
      picked.targetId,
      "Runtime.evaluate",
      { expression: "1", returnByValue: true },
    );
    expect(sendCommand).not.toHaveBeenCalledWith(
      other.targetId,
      expect.anything(),
      expect.anything(),
    );
  });

  it("brings back a discarded page for any other command, as one agent-browser sends only to the tab it works in", async () => {
    const resting = tab();
    const { command, discards, sendCommand } = connect();
    discards(resting.targetId);
    const attached = await command("Target.attachToTarget", {
      flatten: true,
      targetId: resting.tabId,
    });

    const enabled = await command(
      "Page.enable",
      {},
      attached.result?.sessionId as string,
    );

    expect(enabled.error).toBeUndefined();
    expect(asked.filter((action) => action.kind === "restore")).toHaveLength(1);
    expect(sendCommand).toHaveBeenCalledWith(
      resting.targetId,
      "Page.enable",
      {},
    );
  });

  it("asks the window again for a discarded page it did not bring back, once for commands that arrive together", async () => {
    const resting = tab();
    const { command, discards, sendCommand } = connect();
    discards(resting.targetId);
    const attached = await command("Target.attachToTarget", {
      flatten: true,
      targetId: resting.tabId,
    });
    const session = attached.result?.sessionId as string;
    const restores = () =>
      asked.filter((action) => action.kind === "restore").length;

    restoreUnanswered = true;
    const refused = await Promise.all([
      command("Runtime.evaluate", { expression: "document.title" }, session),
      command("Runtime.evaluate", { expression: "location.href" }, session),
    ]);
    expect(refused.map((frame) => frame.error?.message)).toEqual([
      `Tab ${resting.tabId} is closed; there is no page to act on.`,
      `Tab ${resting.tabId} is closed; there is no page to act on.`,
    ]);
    expect(restores()).toBe(1);

    restoreUnanswered = false;
    const driven = await command(
      "Runtime.evaluate",
      { expression: "3" },
      session,
    );
    expect(driven.error).toBeUndefined();
    expect(restores()).toBe(2);
    expect(sendCommand).toHaveBeenCalledWith(
      resting.targetId,
      "Runtime.evaluate",
      { expression: "3" },
    );
  });

  it("closes a tab an agent opened, in the window", async () => {
    tab();
    const own = tab({ opened: true });
    const { command, events } = connect();
    await command("Target.setDiscoverTargets", { discover: true });

    await command("Target.closeTarget", { targetId: own.tabId });

    expect(asked).toEqual([{ kind: "close", tabId: own.tabId }]);
    expect(record.openedTabs).toEqual([]);
    expect(events("Target.targetDestroyed")).toEqual([{ targetId: own.tabId }]);
  });

  it("only lets go of a tab of the user's", async () => {
    const theirs = tab();
    const { command } = connect();

    const closed = await command("Target.closeTarget", {
      targetId: theirs.tabId,
    });

    expect(closed.result).toEqual({ success: true });
    expect(asked).toEqual([]);
    expect(windowList.map((entry) => entry.id)).toContain(theirs.tabId);
  });

  it("closes the only tab the agent has when the wrapper asks, and tells the agent it is gone", async () => {
    const own = tab({ opened: true });
    const { command, events } = connect();
    await command("Target.getTargets");

    expect(
      await closeChatTab({ chatId: TASK_ID, sessionId: SESSION_ID }, own.tabId),
    ).toBe(true);

    expect(asked).toEqual([{ kind: "close", tabId: own.tabId }]);
    expect(windowList).toEqual([]);
    expect(record.openedTabs).toEqual([]);
    expect(events("Target.targetDestroyed")).toEqual([{ targetId: own.tabId }]);
    // The note a finished task leaves names the tabs it drove.
    expect(tabsActedInBy(SESSION_ID)).not.toContain(own.targetId);
  });

  it("leaves a tab of the user's as it is when the wrapper asks to close it", async () => {
    const theirs = tab();
    const { command, events } = connect();
    await command("Target.getTargets");

    expect(
      await closeChatTab(
        { chatId: TASK_ID, sessionId: SESSION_ID },
        theirs.tabId,
      ),
    ).toBe(false);

    expect(asked).toEqual([]);
    expect(events("Target.targetDestroyed")).toEqual([]);
    expect(windowList.map((entry) => entry.id)).toEqual([theirs.tabId]);
  });

  it("closes nothing for the wrapper once the session's connection is gone", async () => {
    const own = tab({ opened: true });
    const sessionId = StoreId.newSessionId();
    connect(sessionId).disconnect();

    expect(await closeChatTab({ chatId: TASK_ID, sessionId }, own.tabId)).toBe(
      false,
    );
    expect(asked).toEqual([]);
  });

  it.each(
    cdpMethodsHandled("task", "override").filter((method) =>
      method.startsWith("Target."),
    ),
  )("answers %s itself, as the table of CDP methods says", async (method) => {
    const held = tab();
    const { command, sendCommand } = connect();
    // The ones that name a tab name one of the chat's.
    const reply = await command(method, { targetId: held.tabId });
    expect(reply.error).toBeUndefined();
    expect(sendCommand).not.toHaveBeenCalledWith(
      expect.anything(),
      method,
      expect.anything(),
    );
  });

  it.each(cdpMethodsHandled("task", "refuse"))(
    "refuses %s, as the table of CDP methods says",
    async (method) => {
      tab();
      const { command } = connect();
      expect((await command(method)).error).toBeDefined();
    },
  );

  it.each([
    "Target.attachToBrowserTarget",
    "Target.exposeDevToolsProtocol",
    "Target.sendMessageToTarget",
  ])(
    "refuses %s, a target command the table does not list, on a tab's session too",
    async (method) => {
      const only = tab();
      const { command, sendCommand } = connect();
      const attached = await command("Target.attachToTarget", {
        flatten: true,
        targetId: only.tabId,
      });
      sendCommand.mockClear();

      const browserLevel = await command(method);
      const onSession = await command(
        method,
        {},
        attached.result?.sessionId as string,
      );

      expect([browserLevel.error?.message, onSession.error?.message]).toEqual([
        "Method not found",
        "Method not found",
      ]);
      expect(sendCommand).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["Page.navigate", { url: "file:///Users/me/other/secret.html" }],
    ["Runtime.evaluate", { expression: "document.body.innerText" }],
  ])(
    "refuses %s sent with no session, which would skip the tab's file gate",
    async (method, params) => {
      tab();
      const { command, sendCommand } = connect();

      const reply = await command(method, params);

      expect(reply.error?.message).toBe("Method not found");
      expect(sendCommand).not.toHaveBeenCalled();
    },
  );

  it("never brings a page forward in the window", async () => {
    const only = tab();
    const { command, sendCommand } = connect();
    const attached = await command("Target.attachToTarget", {
      flatten: true,
      targetId: only.tabId,
    });

    const answer = await command(
      "Page.bringToFront",
      {},
      attached.result?.sessionId as string,
    );
    await command("Target.activateTarget", { targetId: only.tabId });

    expect(answer.result).toEqual({});
    expect(sendCommand).not.toHaveBeenCalledWith(
      only.targetId,
      "Page.bringToFront",
      expect.anything(),
    );
  });

  it("tells the agent when the user closes one of the chat's tabs", async () => {
    const closing = tab();
    tab();
    const { closeByUser, command, events } = connect();
    await command("Target.setDiscoverTargets", { discover: true });
    await command("Target.attachToTarget", {
      flatten: true,
      targetId: closing.tabId,
    });

    closeByUser(closing.targetId);
    await flush();

    expect(events("Target.detachedFromTarget")).toEqual([
      { sessionId: `session-${closing.tabId}`, targetId: closing.tabId },
    ]);
    expect(events("Target.targetDestroyed")).toEqual([
      { targetId: closing.tabId },
    ]);
  });

  it("tells the agent where a tab it drove has gone, and names it", async () => {
    const driven = tab();
    const { command, events, navigates } = connect();
    await command("Target.setDiscoverTargets", { discover: true });
    await command("Target.attachToTarget", {
      flatten: true,
      targetId: driven.tabId,
    });

    await navigates(driven.targetId, {
      title: "Glass - Wikipedia",
      url: "https://en.wikipedia.org/wiki/Glass",
    });
    const targets = await command("Target.getTargets");

    expect(
      events("Target.targetInfoChanged").map((params) => {
        const { targetId, title, url } = (
          params as { targetInfo: Record<string, string> }
        ).targetInfo;
        return { targetId, title, url };
      }),
    ).toEqual(
      Array.from({ length: 2 }, () => ({
        targetId: driven.tabId,
        title: "Glass - Wikipedia",
        url: "https://en.wikipedia.org/wiki/Glass",
      })),
    );
    expect(
      (targets.result?.targetInfos as { title: string }[]).map(
        (info) => info.title,
      ),
    ).toEqual(["Glass - Wikipedia"]);
  });

  it("tells the agent a title its page set from script", async () => {
    const driven = tab();
    const { command, events, retitles } = connect();
    await command("Target.setDiscoverTargets", { discover: true });
    await command("Target.attachToTarget", {
      flatten: true,
      targetId: driven.tabId,
    });

    await retitles(driven.targetId, "Practice page · step 3 of 5");

    expect(
      events("Target.targetInfoChanged").map(
        (params) =>
          (params as { targetInfo: { title: string } }).targetInfo.title,
      ),
    ).toEqual(["Practice page · step 3 of 5"]);
  });

  it("tells the agent a tab whose page another window took is back, to attach to again", async () => {
    const moving = tab();
    const { command, events, movesWindow } = connect();
    await command("Target.setDiscoverTargets", { discover: true });
    await command("Target.attachToTarget", {
      flatten: true,
      targetId: moving.tabId,
    });

    await movesWindow(moving.targetId);

    expect(events("Target.detachedFromTarget")).toEqual([
      { sessionId: `session-${moving.tabId}`, targetId: moving.tabId },
    ]);
    expect(
      events("Target.targetCreated").map(
        (params) =>
          (params as { targetInfo: { targetId: string } }).targetInfo.targetId,
      ),
    ).toEqual([moving.tabId, moving.tabId]);
    const reply = await command("Target.attachToTarget", {
      flatten: true,
      targetId: moving.tabId,
    });
    expect(reply).toMatchObject({
      result: { sessionId: `session-${moving.tabId}` },
    });
  });

  it("announces a tab that came into the chat after it connected only when the wrapper asks", async () => {
    tab();
    const { command, events, opensInWindow } = connect();
    await command("Target.setDiscoverTargets", { discover: true });

    const later = browserTargetOf(StoreId.newTabId());
    opensInWindow(later);
    await flush();
    expect(created(events)).not.toContain(later);

    expect(
      await announceChatTab({ chatId: TASK_ID, sessionId: SESSION_ID }, later),
    ).toBe(true);
    expect(created(events)).toContain(later);
  });

  it("keeps who else acted in a tab for the session's next result", async () => {
    const shared = tab({ worked: false });
    noteTabCommand(
      { tabId: shared.targetId, targetId: shared.targetId },
      { chatId: TASK_ID, sessionId: SESSION_ID },
      Date.now() - 10_000,
    );
    takeTabNews(SESSION_ID);
    const other = connect(OTHER_SESSION);
    const mine = connect();
    const theirs = await other.command("Target.attachToTarget", {
      flatten: true,
      targetId: shared.tabId,
    });
    await other.command(
      "Page.bringToFront",
      {},
      theirs.result?.sessionId as string,
    );
    await other.command(
      "Runtime.evaluate",
      { expression: "document.title" },
      theirs.result?.sessionId as string,
    );
    const attached = await mine.command("Target.attachToTarget", {
      flatten: true,
      targetId: shared.tabId,
    });
    await mine.command(
      "Page.bringToFront",
      {},
      attached.result?.sessionId as string,
    );

    await mine.command(
      "Runtime.evaluate",
      { expression: "document.title" },
      attached.result?.sessionId as string,
    );

    expect(takeTabNews(SESSION_ID)).toMatchObject([
      { agents: [{ sessionId: OTHER_SESSION }], tabId: shared.tabId },
    ]);
  });
});

describe("a tab on an HTML file", () => {
  /**
   * A tab on a file, by its own id, drawn by a page under another id, which
   * the session worked in unless `worked` is false. `opened` keeps it as one
   * an agent opened: by the tab's id, or by its page's, as an earlier build
   * kept it.
   */
  function fileTab({
    opened,
    worked = true,
  }: { opened?: "page" | "tab"; worked?: boolean } = {}) {
    const tabId = StoreId.newTabId();
    const targetId = browserTargetOf(StoreId.newTabId());
    windowList = [
      ...windowList,
      {
        id: tabId,
        kind: "page",
        targetId,
        title: "Report",
        url: "file:///tmp/tasks/read-the-pages/report.html",
      },
    ];
    if (opened !== undefined) {
      record.openedTabs = [
        ...record.openedTabs,
        { id: opened === "tab" ? browserTargetOf(tabId) : targetId },
      ];
    }
    if (worked) {
      noteTabCommand(
        { tabId, targetId },
        { chatId: TASK_ID, sessionId: SESSION_ID },
      );
    }
    return { tabId, targetId };
  }
  /** The tab walks to a Markdown file, which no page draws, and its page closes; then back to an HTML one, drawn by a page of its own. */
  function walks(
    file: { tabId: string; targetId: BrowserTargetId },
    closeByUser: (targetId: BrowserTargetId) => void,
  ) {
    const next = browserTargetOf(StoreId.newTabId());
    closeByUser(file.targetId);
    windowList = windowList.map((entry) =>
      entry.id === file.tabId ? { ...entry, targetId: next } : entry,
    );
    return next;
  }
  const ids = (infos: unknown) =>
    (infos as { targetId: string }[]).map((info) => info.targetId);

  it("is named by the tab's id, and its commands reach the page that draws it", async () => {
    const file = fileTab();
    const { command, events, sendCommand } = connect();

    const targets = await command("Target.getTargets");
    const attached = await command("Target.attachToTarget", {
      flatten: true,
      targetId: file.tabId,
    });
    await command(
      "Runtime.evaluate",
      { expression: "document.title" },
      attached.result?.sessionId as string,
    );

    expect(ids(targets.result?.targetInfos)).toEqual([file.tabId]);
    expect(created(events)).toEqual([file.tabId]);
    expect(sendCommand).toHaveBeenCalledWith(
      file.targetId,
      "Runtime.evaluate",
      { expression: "document.title" },
    );
  });

  it("drives the new page that draws it once the tab walks to another file and back", async () => {
    const file = fileTab();
    const { closeByUser, command, events, sendCommand } = connect();
    await command("Target.getTargets");
    await command("Target.attachToTarget", {
      flatten: true,
      targetId: file.tabId,
    });

    // To a Markdown file, which no page draws, then back to an HTML one,
    // drawn by a page of its own.
    const next = browserTargetOf(StoreId.newTabId());
    closeByUser(file.targetId);
    windowList = windowList.map((entry) =>
      entry.id === file.tabId ? { ...entry, targetId: next } : entry,
    );
    await command("Target.getTargets");
    const attached = await command("Target.attachToTarget", {
      flatten: true,
      targetId: file.tabId,
    });
    await command(
      "Runtime.evaluate",
      { expression: "document.title" },
      attached.result?.sessionId as string,
    );

    expect(sendCommand).toHaveBeenCalledWith(next, "Runtime.evaluate", {
      expression: "document.title",
    });
    // The agent hears its page went and came back, under the one id.
    expect(created(events)).toEqual([file.tabId, file.tabId]);
  });

  it("is listed again once it walks to another file and back, as a tab the session worked in", async () => {
    const file = fileTab();
    const { closeByUser, command } = connect();
    await command("Target.getTargets");
    await command("Target.attachToTarget", {
      flatten: true,
      targetId: file.tabId,
    });

    walks(file, closeByUser);
    const targets = await command("Target.getTargets");

    expect(ids(targets.result?.targetInfos)).toContain(file.tabId);
  });

  it("is closed in the window as a tab an agent opened once it walks to another file and back", async () => {
    const file = fileTab({ opened: "tab", worked: false });
    const { closeByUser, command } = connect();
    await command("Target.getTargets");

    walks(file, closeByUser);
    const targets = await command("Target.getTargets");
    await command("Target.closeTarget", { targetId: file.tabId });

    expect(ids(targets.result?.targetInfos)).toContain(file.tabId);
    expect(asked).toContainEqual({ kind: "close", tabId: file.tabId });
  });

  it("is an agent's when an earlier build kept it by its page's id", async () => {
    const file = fileTab({ opened: "page", worked: false });
    const { command } = connect();

    const targets = await command("Target.getTargets");
    await command("Target.closeTarget", { targetId: file.tabId });

    expect(ids(targets.result?.targetInfos)).toContain(file.tabId);
    expect(asked).toContainEqual({ kind: "close", tabId: file.tabId });
  });

  it("drives the page that draws it now when its page changed before the first command reached it", async () => {
    const file = fileTab();
    const { closeByUser, command, discards, sendCommand } = connect();
    discards(file.targetId);
    await command("Target.getTargets");
    const attached = await command("Target.attachToTarget", {
      flatten: true,
      targetId: file.tabId,
    });

    const next = walks(file, closeByUser);
    await command(
      "Runtime.evaluate",
      { expression: "document.title" },
      attached.result?.sessionId as string,
    );

    expect(sendCommand).toHaveBeenCalledWith(next, "Runtime.evaluate", {
      expression: "document.title",
    });
    expect(sendCommand).not.toHaveBeenCalledWith(
      file.targetId,
      "Runtime.evaluate",
      expect.anything(),
    );
  });
});

describe("what counts as a session's work in a page", () => {
  it.each([
    ["Page.navigate", { url: "https://example.com/" }, true],
    ["Input.dispatchMouseEvent", { type: "mousePressed" }, true],
    ["Runtime.evaluate", { expression: "document.title" }, true],
    ["Accessibility.getFullAXTree", {}, true],
    ["DOM.getDocument", {}, true],
    ["Page.captureScreenshot", {}, true],
    ["Runtime.evaluate", { expression: "1", returnByValue: true }, false],
    ["Page.enable", {}, false],
    ["DOM.enable", {}, false],
    ["Runtime.runIfWaitingForDebugger", {}, false],
    ["Target.setAutoAttach", { autoAttach: true }, false],
    ["Emulation.setFocusEmulationEnabled", { enabled: true }, false],
  ])("%s %j: %s", (method, params, work) => {
    expect(isPageWork(method, params)).toBe(work);
  });

  it("tells nobody of a session that only connected to a tab and checked it answers", async () => {
    const shared = tab({ worked: false });
    const reader = StoreId.newSessionId();
    noteTabCommand(
      { tabId: shared.targetId, targetId: shared.targetId },
      { chatId: TASK_ID, sessionId: reader },
      Date.now() - 10_000,
    );
    takeTabNews(reader);
    const { command } = connect(StoreId.newSessionId());
    const attached = await command("Target.attachToTarget", {
      flatten: true,
      targetId: shared.tabId,
    });
    const session = attached.result?.sessionId as string;
    await command("Page.enable", {}, session);
    await command("Runtime.evaluate", { expression: "1" }, session);
    noteTabCommand(
      { tabId: shared.targetId, targetId: shared.targetId },
      { chatId: TASK_ID, sessionId: reader },
    );

    expect(takeTabNews(reader)).toEqual([]);
  });
});

describe("a session's start tab", () => {
  /** A session new to the chat, connected, with the tab it was given to start in. */
  async function started() {
    const theirs = tab({ worked: false });
    const sessionId = StoreId.newSessionId();
    const connection = connect(sessionId);
    const targets = await connection.command("Target.getTargets");
    const [start] = (targets.result?.targetInfos as { targetId: string }[])
      .map((info) => info.targetId)
      .filter((id) => id !== theirs.tabId);
    asked.length = 0;
    return { ...connection, sessionId, start: start ?? "", theirs };
  }

  it("closes when the session opens a tab of its own before going anywhere, having never had a tab", async () => {
    const { closedPages, command, events, start } = await started();

    const made = await command("Target.createTarget", {
      url: "https://example.org/",
    });

    expect(made.result?.targetId).not.toBe(start);
    expect(closedPages).toEqual([start]);
    expect(asked).toEqual([]);
    expect(events("Target.targetDestroyed")).toContainEqual({
      targetId: start,
    });
    expect(record.openedTabs.map((opened) => opened.id)).not.toContain(start);
  });

  it("closes when the session goes to work in another tab", async () => {
    const { closedPages, command, start, theirs } = await started();
    const attached = await command("Target.attachToTarget", {
      flatten: true,
      targetId: theirs.tabId,
    });
    const session = attached.result?.sessionId as string;

    await command("Page.bringToFront", {}, session);
    await command("Accessibility.getFullAXTree", {}, session);

    expect(closedPages).toEqual([start]);
    expect(asked).toEqual([]);
  });

  it("becomes the chat's once the session sends it somewhere, and stays, with no tab", async () => {
    const { closedPages, command, disconnects, navigates, start } =
      await started();
    const startTarget = browserTargetOf(StoreId.TabSchema.parse(start));

    await navigates(startTarget, { title: "Shop", url: "https://shop/" });
    await command("Target.createTarget", { url: "https://example.org/" });
    await disconnects();

    expect(asked).toEqual([]);
    expect(tablessPagesOf(TASK_ID).map((page) => page.tabId)).toContain(start);
    expect(record.openedTabs.map((opened) => opened.id)).toContain(start);
    expect(closedPages).toEqual([]);
  });

  it("closes with the connection while it never went anywhere", async () => {
    const { closedPages, disconnects, start } = await started();

    await disconnects();

    expect(closedPages).toEqual([start]);
    expect(asked).toEqual([]);
  });
});

describe("a session whose only tab was closed", () => {
  /** A session connected with one tab an agent opened, closed for it since. */
  async function emptied() {
    const own = tab({ opened: true });
    const connection = connect();
    await connection.command("Target.getTargets");
    await closeChatTab({ chatId: TASK_ID, sessionId: SESSION_ID }, own.tabId);
    asked.length = 0;
    // agent-browser makes itself a page before its next command.
    const made = await connection.command("Target.createTarget", {
      url: "about:blank",
    });
    return { ...connection, blank: made.result?.targetId as string };
  }

  it("carries on in a blank page with no tab, as one new to the chat starts in", async () => {
    const { blank } = await emptied();

    expect(blank).toBeTruthy();
    expect(asked).toEqual([]);
    expect(windowList).toEqual([]);
  });

  it("has that blank page closed once it opens a tab of its own", async () => {
    const { blank, closedPages, command } = await emptied();

    const made = await command("Target.createTarget", {
      url: "https://example.org/",
    });

    expect(closedPages).toContain(blank);
    expect(windowList).toEqual([]);
    expect(tablessPagesOf(TASK_ID).map((page) => page.tabId)).toEqual([
      made.result?.targetId,
    ]);
  });

  it("keeps that tab once it has sent it somewhere", async () => {
    const { blank, command, navigates } = await emptied();
    await navigates(browserTargetOf(StoreId.TabSchema.parse(blank)), {
      title: "Shop",
      url: "https://shop/",
    });

    await command("Target.createTarget", { url: "https://example.org/" });

    expect(asked).not.toContainEqual({ kind: "close", tabId: blank });
  });
});

describe("a session reconnecting", () => {
  const firstTarget = async (sessionId: StoreId.Session) => {
    const targets = await connect(sessionId).command("Target.getTargets");
    return (targets.result?.targetInfos as { targetId: string }[])[0]?.targetId;
  };

  it("starts in the tab it worked in last", async () => {
    const sessionId = StoreId.newSessionId();
    tab({ worked: false });
    const mine = tab({ worked: false });
    noteTabCommand(
      { tabId: mine.targetId, targetId: mine.targetId },
      { chatId: TASK_ID, sessionId },
      1,
    );

    expect(await firstTarget(sessionId)).toBe(mine.tabId);
    expect(asked).toEqual([]);
  });

  it("starts in a blank tab once another session has worked in its last tab since", async () => {
    const sessionId = StoreId.newSessionId();
    const mine = tab({ worked: false });
    noteTabCommand(
      { tabId: mine.targetId, targetId: mine.targetId },
      { chatId: TASK_ID, sessionId },
      1,
    );
    noteTabCommand(
      { tabId: mine.targetId, targetId: mine.targetId },
      { chatId: TASK_ID, sessionId: StoreId.newSessionId() },
      2,
    );

    const first = await firstTarget(sessionId);

    expect(first).not.toBe(mine.tabId);
    expect(asked).toEqual([]);
  });
});

// agent-browser moves to a neighbor when its tab closes, with no word to its
// agent, whose next keys then go wherever that is.
describe("a session whose tab closed under it", () => {
  const keys = { key: "a", text: "a", type: "keyDown" };

  /** A session that looked at one tab, went to work in one an agent opened, and had that one closed. */
  async function left({ opened }: { opened: boolean }) {
    const neighbor = tab({ opened });
    const own = tab({ opened: true });
    const connection = connect();
    const { closeByUser, command } = connection;
    const attach = async (tabId: string) => {
      const attached = await command("Target.attachToTarget", {
        flatten: true,
        targetId: tabId,
      });
      return attached.result?.sessionId as string;
    };
    const there = await attach(neighbor.tabId);
    await command("Page.bringToFront", {}, there);
    await command("Accessibility.getFullAXTree", {}, there);
    const here = await attach(own.tabId);
    await command("Page.bringToFront", {}, here);
    await command("Input.dispatchKeyEvent", keys, here);
    closeByUser(own.targetId);
    windowList = windowList.filter((entry) => entry.id !== own.tabId);
    await flush();
    connection.sendCommand.mockClear();
    return { ...connection, neighbor, there };
  }

  it("does nothing in the person's tab it looked at before, until its agent names that tab", async () => {
    const { command, neighbor, sendCommand, there } = await left({
      opened: false,
    });

    const typed = await command("Input.dispatchKeyEvent", keys, there);
    const cleared = await command(
      "Runtime.evaluate",
      { expression: "document.activeElement.value = ''" },
      there,
    );

    expect(typed.error?.message).toContain("the tab you were in is gone");
    expect(cleared.error?.message).toContain(`agent-browser tab <id>`);
    expect(sendCommand).not.toHaveBeenCalled();

    await command("Page.bringToFront", {}, there);
    const named = await command("Input.dispatchKeyEvent", keys, there);

    expect(named.error).toBeUndefined();
    expect(sendCommand).toHaveBeenCalledWith(
      neighbor.targetId,
      "Input.dispatchKeyEvent",
      keys,
    );
  });

  it("goes on in a tab an agent opened, as when a sign-in popup closes itself", async () => {
    const { command, there } = await left({ opened: true });

    const typed = await command("Input.dispatchKeyEvent", keys, there);

    expect(typed.error).toBeUndefined();
  });

  it("does nothing in a tab an agent opened that another session has used since", async () => {
    const { command, neighbor, there } = await left({ opened: true });
    noteTabCommand(
      { tabId: neighbor.tabId, targetId: neighbor.targetId },
      { chatId: TASK_ID, sessionId: OTHER_SESSION },
      Date.now() + 1,
    );

    const typed = await command("Input.dispatchKeyEvent", keys, there);

    expect(typed.error?.message).toContain("the tab you were in is gone");
  });

  it("does nothing in the person's tab once it has connected again", async () => {
    const { disconnects, neighbor } = await left({ opened: false });
    await disconnects();
    const { command, sendCommand } = connect();
    const attached = await command("Target.attachToTarget", {
      flatten: true,
      targetId: neighbor.tabId,
    });

    const typed = await command(
      "Input.dispatchKeyEvent",
      keys,
      attached.result?.sessionId as string,
    );

    expect(typed.error?.message).toContain("the tab you were in is gone");
    expect(sendCommand).not.toHaveBeenCalledWith(
      neighbor.targetId,
      "Input.dispatchKeyEvent",
      expect.anything(),
    );
  });
});
