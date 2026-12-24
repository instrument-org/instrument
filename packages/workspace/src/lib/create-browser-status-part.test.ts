import { beforeEach, describe, expect, it, vi } from "vitest";

import { ChatIdSchema } from "../schemas/chat-id";
import { StoreId } from "../schemas/store-id";
import { type BrowserTargetId, type WorkspaceConfig } from "../types";
import {
  createBrowserStatusPart,
  narrowLayout,
} from "./create-browser-status-part";
import { installReporter } from "./reporter";

describe("narrowLayout", () => {
  it.each([
    ["a desktop-wide page", { width: 1400, zoom: 1 }, {}],
    ["a narrow page at 100%", { width: 980, zoom: 1 }, { layoutWidth: 950 }],
    [
      "a page the person zoomed in",
      { width: 760, zoom: 1.25, zoomedBy: "person" as const },
      { layoutWidth: 750, personZoom: 125 },
    ],
    [
      "a page the agent's side zoomed as far as reads",
      { width: 900, zoom: 0.5, zoomedBy: "agent" as const },
      { layoutWidth: 900 },
    ],
    [
      "a page the agent zoomed to the desktop width",
      { width: 1024, zoom: 0.9, zoomedBy: "agent" as const },
      {},
    ],
  ])("%s", (_case, layout, told) => {
    expect(narrowLayout(layout)).toEqual(told);
  });
});

const CHAT_ID = ChatIdSchema.parse("2026-11-23-find-the-order");
const SESSION_ID = StoreId.newSessionId();

/** The chat's tabs as the window lists them, a page's guest up or not. */
let windowList: {
  id: string;
  kind: "page";
  /** The page the tab draws, where it is not the tab's own id, as for a tab on an HTML file. */
  targetId?: string;
  title: string;
  url: string;
}[] = [];
/** The tabs whose pages are loaded, by the title and address their guests report. */
let loaded = new Map<string, { title: string; url: string }>();
let openedTabs: { id: string; openedIn?: string }[] = [];
/** The chat's tasks, by session and handle, and which are at work. */
let tasks: { handle: string; id: string; working?: boolean }[] = [];
/** The sessions that sent each tab commands, the latest first. */
let acts = new Map<string, string[]>();
/** The tab group as the window's list answers it. */
let layout: unknown;
let windowAnswers = true;

vi.mock("./chat/chat-tabs", () => ({
  chatTabs: () =>
    Promise.resolve(
      windowAnswers
        ? {
            ...(layout ? { layout } : {}),
            pages: windowList.map((entry) => ({
              ...entry,
              targetId: (entry.targetId ?? entry.id) as BrowserTargetId,
            })),
          }
        : undefined,
    ),
  isWorkingNow: ({ sessionId }: { sessionId: string }) =>
    tasks.some((task) => task.id === sessionId && task.working === true),
  takeClosedTabs: () => Promise.resolve([]),
}));
vi.mock("./chat/children", () => ({
  listChildTasks: () => Promise.resolve(tasks),
}));
vi.mock("./tab-activity", () => ({
  actsIn: (tabId: string) =>
    (acts.get(tabId) ?? []).map((sessionId) => ({
      at: 0,
      chatId: CHAT_ID,
      sessionId,
    })),
}));
vi.mock("./chat-record", () => ({
  getChatState: () => Promise.resolve({ closedTabs: [], openedTabs }),
}));
vi.mock("./record-folders", () => ({
  chatDir: (id: string) => `/tmp/chats/${id}`,
}));
vi.mock("./session-layout", () => ({
  sessionLayout: () => Promise.resolve({}),
}));
vi.mock("./local-page-address", () => ({
  agentSpellingOfFileUrls: (url: string) => url,
}));
vi.mock("./workspace-config", () => ({
  getWorkspaceConfig: () =>
    // Only the browser's reads of its tabs are asked for here.
    ({
      answerTabAsk: () => Promise.resolve(undefined),
      browser: {
        getTargetMeta: (id: string) =>
          loaded.has(id) ? { partitionDir: "/tmp/profile" } : null,
        getTargetAddress: (id: string) => loaded.get(id)?.url,
        getLoadedDocumentUrl: (id: string) => loaded.get(id)?.url,
        guestCost: () => null,
        hasNoWindow: false,
        isGuestAsleep: () => false,
        listTargets: () =>
          Promise.resolve(
            [...loaded].map(([id, page]) => ({ id, type: "page", ...page })),
          ),
      },
    }) as unknown as WorkspaceConfig,
}));

async function statusTold({ withGroup = false } = {}) {
  const part = await createBrowserStatusPart({
    chatId: CHAT_ID,
    createdAt: new Date(0),
    messageId: StoreId.newMessageId(),
    sessionId: SESSION_ID,
    withGroup,
  });
  return part?.type === "data-browserStatus" ? part.data : undefined;
}

async function tabsTold() {
  return (await statusTold())?.tabs;
}

beforeEach(() => {
  // A report here is a failure of the test.
  installReporter((error) => {
    throw error;
  });
  windowList = [];
  loaded = new Map();
  openedTabs = [];
  tasks = [];
  acts = new Map();
  layout = undefined;
  windowAnswers = true;
});

describe("the tabs a session is told its chat has", () => {
  it("names a tab whose page is unloaded beside the loaded ones, by what the window keeps of it", async () => {
    windowList = [
      { id: "tab_up", kind: "page", title: "Stale", url: "https://stale/" },
      {
        id: "tab_unloaded",
        kind: "page",
        title: "Your Orders",
        url: "https://shop.example.com/orders",
      },
    ];
    loaded.set("tab_up", { title: "Inbox", url: "https://mail.example.com/" });
    openedTabs = [{ id: "tab_unloaded" }];

    expect(await tabsTold()).toEqual([
      { id: "tab_up", title: "Inbox", url: "https://mail.example.com/" },
      {
        id: "tab_unloaded",
        openedBy: "task",
        title: "Your Orders",
        unloaded: true,
        url: "https://shop.example.com/orders",
      },
    ]);
  });

  it.each([
    ["the tab's id", "tab_file"],
    ["its page's id, as an earlier build kept it", "tab_page"],
  ])(
    "marks a tab on an HTML file an agent opened, kept by %s",
    async (_kept, id) => {
      windowList = [
        {
          id: "tab_file",
          kind: "page",
          targetId: "tab_page",
          title: "",
          url: "file:///work/report.html",
        },
      ];
      loaded.set("tab_page", {
        title: "Report",
        url: "file:///work/report.html",
      });
      openedTabs = [{ id }];

      expect((await tabsTold())?.[0]?.openedBy).toBe("task");
    },
  );

  it("names a tab on an HTML file by the tab's id, from the page that draws it", async () => {
    windowList = [
      {
        id: "tab_file",
        kind: "page",
        targetId: "tab_page",
        title: "",
        url: "file:///work/report.html",
      },
    ];
    loaded.set("tab_page", {
      title: "Report",
      url: "file:///work/report.html",
    });
    openedTabs = [{ id: "tab_page" }];

    expect(await tabsTold()).toEqual([
      {
        id: "tab_file",
        openedBy: "task",
        title: "Report",
        url: "file:///work/report.html",
      },
    ]);
  });

  it("names who opened a tab and who worked in it last, a task by its handle", async () => {
    windowList = [
      { id: "tab_mail", kind: "page", title: "Inbox", url: "https://mail/" },
      { id: "tab_doc", kind: "page", title: "Doc", url: "https://doc/" },
    ];
    loaded.set("tab_mail", { title: "Inbox", url: "https://mail/" });
    loaded.set("tab_doc", { title: "Doc", url: "https://doc/" });
    tasks = [
      { handle: "t1", id: "ses_task1" },
      { handle: "t2", id: "ses_task2", working: true },
    ];
    openedTabs = [{ id: "tab_mail", openedIn: "ses_task1" }];
    acts = new Map([
      ["tab_mail", ["ses_task1"]],
      ["tab_doc", ["ses_task2", "ses_chat"]],
    ]);

    expect(
      (await tabsTold())?.map(({ openedIn, workedIn }) => ({
        openedIn,
        workedIn,
      })),
    ).toEqual([
      {
        openedIn: { handle: "t1", session: "ses_task1" },
        workedIn: { handle: "t1", session: "ses_task1", working: false },
      },
      {
        openedIn: undefined,
        workedIn: { handle: "t2", session: "ses_task2", working: true },
      },
    ]);
  });

  it("names its tabs while no page anywhere is loaded, as after a relaunch", async () => {
    windowList = [
      { id: "tab_doc", kind: "page", title: "Doc", url: "https://doc/" },
    ];
    expect((await tabsTold())?.map(({ id }) => id)).toEqual(["tab_doc"]);
  });

  it("says nothing of its tabs when no window answers, rather than that none is open", async () => {
    windowAnswers = false;
    expect(await statusTold()).toBeUndefined();
  });

  it("keeps the tab group only when asked to", async () => {
    windowList = [
      { id: "tab_doc", kind: "page", title: "Doc", url: "https://doc/" },
    ];
    loaded.set("tab_doc", { title: "Doc", url: "https://doc/" });
    layout = {
      focused: 0,
      group: { id: "group_a" },
      sides: [
        { tabs: [{ address: "x", id: "tab_x", kind: "chat", title: "Chat" }] },
      ],
    };
    expect((await statusTold())?.group).toBeUndefined();
    expect((await statusTold({ withGroup: true }))?.group).toEqual(layout);
  });
});
