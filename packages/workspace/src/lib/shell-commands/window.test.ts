import { createMemoryAppsConfig } from "../apps/memory-config";
import { createCommandContext, EMPTY_BYTES, InMemoryFs } from "just-bash";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import { tabsAnswering } from "../../test/helpers/answer-tabs";
import { ChatIdSchema } from "../../schemas/chat-id";
import { WorkDirSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import {
  type LayoutSnapshot,
  type ListedGroup,
} from "../../schemas/group-layout";
import { NO_WINDOW_OPEN, type TabAsk } from "../../schemas/window-tab";
import {
  type BrowserSite,
  type BrowserSiteRead,
} from "../../schemas/browser-site";
import { forgetApps, seedApp } from "../../test/helpers/seed-app";
import {
  forgetRecordedActions,
  RECORDED_HISTORY,
  recordActions,
} from "../../test/helpers/recorded-actions";
import { type HistoryAction } from "../actions/schema";
import { type PersonData } from "../person-data";
import { type Chat } from "../chat/chats";
import { type Project } from "../chat/projects";
import { servicesOverPort } from "../../test/helpers/services-over-port";
import { createTablessPagesHost } from "../../test/helpers/tabless-pages-host";
import { tabStanding } from "../capabilities/window";
import { actsIn, pageOfTab } from "../tab-activity";
import { buildWorkspaceFsLayout } from "../workspace-fs-layout";
import { createStubBrowserConfig } from "../../test/helpers/stub-browser-config";
import { type BrowserConfig, browserTargetOf } from "../../types";
import { type TabHost } from "../tab-host";
import { type PreferenceReads } from "../settings/preference-reads";
import { PERSON_ALLOWS } from "../../test/helpers/person-allows";
import { createWindowCommand } from "./window";
import { createMockServices, NO_APP } from "../../test/helpers/mock-services";
import { recordingWorkspace } from "../../test/helpers/recording-workspace";

const apps = createMemoryAppsConfig();
let personData: PersonData = {};
let preferences: PreferenceReads;

const workspace = recordingWorkspace();

const chatId = ChatIdSchema.parse("window-command-chat");
// As this computer spells it, with a drive on Windows, where the browser's
// addresses carry one.
const chatFolder = path.resolve("/work/chats/window-command-chat");
const layout = buildWorkspaceFsLayout({
  chatHostRoot: WorkDirSchema.parse(chatFolder),
});

// A page tab, by its id, and the
// addresses the browser reports it showing, one per ask, the last repeating.
// What a list reads of a chat, the rest of it unused here.
const CHAT_FACTS = {
  archived: false,
  latest: { kind: "question" as const, text: "Which **one**\nfirst?" },
  runningTasks: [
    {
      id: StoreId.SessionSchema.parse("ses_01ARZ3NDEKTSV4RRFFQ69G5FAV"),
      step: "Reading the menu",
      title: "Read the menu",
    },
  ],
  starred: false,
  status: "waiting" as const,
  unread: true,
  updatedAt: Date.UTC(2026, 10, 23),
  working: true,
};

const pageTab = StoreId.newTabId();

/** A list as these tests pin it: the page tab by name, and the chat's files as on a Mac. */
function pinnedList(stdout: string) {
  return stdout
    .replaceAll(pageTab, "<page>")
    .replaceAll(
      path.join(chatFolder, "report.html"),
      "/work/chats/window-command-chat/report.html",
    );
}

let pageUrls: string[];
/** A tab on an HTML file, and the page that draws it, which earlier builds named the tab by. */
const fileTab = StoreId.TabSchema.parse("tab_01M8FKN7EM04DCR24XDM65DP1C");
const filePage = StoreId.TabSchema.parse("tab_01M8FKN7EM04DCR24XDM65DP1D");
/** The page a tab on an HTML file shows once a replace sends it to a site. */
const replacedPage = StoreId.TabSchema.parse("tab_01M8FKN7EM04DCR24XDM65DP1E");

// Which task is at work in which tab, as the chat's tasks' records would say.
const holders = new Map<
  string,
  { id: string; session: StoreId.Session; title: string }
>();
// The word a close leaves for the task working in the tab.
const closedByChat: {
  id: string;
  reason?: string;
  session: StoreId.Session;
  url?: string;
}[] = [];
vi.mock(import("../chat/chat-tabs"), async (importOriginal) => ({
  ...(await importOriginal()),
  noteTabClosedByChat: (_chatId, tab, reason) => {
    closedByChat.push({
      id: tab.id,
      session: tab.session,
      ...(reason === undefined ? {} : { reason }),
      ...(tab.url === "" ? {} : { url: tab.url }),
    });
    return Promise.resolve();
  },
  tabHolders: () => Promise.resolve(holders),
}));
// The pages the chat's records count it as having been on.
const visited: string[][] = [];
vi.mock(import("../browser-state"), async (importOriginal) => {
  const { okAsync } = await import("neverthrow");
  return {
    ...(await importOriginal()),
    recordVisitedHosts: ({ urls }) => {
      visited.push(urls);
      return okAsync(undefined);
    },
  };
});
// The chat a tab in another group shows, and the project a group is in.
vi.mock(import("../chat/chats"), async (importOriginal) => ({
  ...(await importOriginal()),
  listChats: () =>
    Promise.resolve([
      {
        ...CHAT_FACTS,
        id: ChatIdSchema.parse("notes"),
      } as Chat,
    ]),
}));
vi.mock(import("../capabilities/projects"), async (importOriginal) => ({
  ...(await importOriginal()),
  projectsInUse: () =>
    Promise.resolve([{ id: "project_launch", name: "Launch" } as Project]),
}));

// The pages opened with no tab, by their addresses.
const openedTabless: string[] = [];
/** What takes back the last of them. */
let tablessSignal: AbortSignal | undefined;
vi.mock(import("../chat/open-tabless-page"), async (importOriginal) => ({
  ...(await importOriginal()),
  openTablessPage: ({ signal, url }) => {
    openedTabless.push(url);
    if (url.endsWith(".pdf")) {
      return Promise.resolve({ download: true });
    }
    tablessSignal = signal;
    const tabId = StoreId.TabSchema.parse("tab_01M8FKN7EM04DCR24XDM65DP1F");
    return Promise.resolve({ tabId, targetId: browserTargetOf(tabId) });
  },
}));

// The cards a command raised, as the chat's state would keep them.
const raised: unknown[][] = [];
vi.mock(import("../chat/asks"), async (importOriginal) => ({
  ...(await importOriginal()),
  recordAsk: (...args: unknown[]) => {
    raised.push(args);
    return Promise.resolve("ask-1");
  },
}));

// The cards watched for their page's human check to pass, by the page.
const watchedChecks: unknown[] = [];
vi.mock(import("../chat/watch-human-check"), () => ({
  closeOnceCheckPasses: (_ask, targetId, check) => {
    watchedChecks.push({ check, targetId });
    return Promise.resolve();
  },
}));

// A tab of the user's own, outside the chat, which a note named.

/** A task's tab whose task stopped, as its row says Stopped. */
const STOPPED_TASK: ListedGroup["marks"] = { tab_stopped: { stopped: true } };

/** The window's other groups: one of a tab, behind the chat's, and a split one. */
const OTHER_GROUPS = [
  {
    focused: 0 as const,
    group: { id: "group:docs" },
    title: "report.md",
    name: "Launch plan",
    isShown: false,
    drafts: { tab_new: "Ask about rent" },
    marks: STOPPED_TASK,
    pinned: true,
    project: "project_launch",
    shownAt: Date.UTC(2026, 10, 24, 9, 12),
    sides: [
      {
        tabs: [
          {
            address: "/Users/me/Instrument/report.md",
            id: "tab_docs",
            isUp: true,
            kind: "file" as const,
            title: "report.md",
          },
          {
            address: "instrument://screen/settings",
            id: "tab_settings",
            kind: "builtIn" as const,
            title: "Settings",
          },
          {
            address: "instrument://new-chat",
            id: "tab_new",
            kind: "newChat" as const,
            title: "New Tab",
          },
          {
            address:
              "instrument://task/ses_01ARZ3NDEKTSV4RRFFQ69G5FAV?chat=notes",
            id: "tab_task",
            kind: "builtIn" as const,
            title: "Read the menu",
          },
          {
            address:
              "instrument://task/ses_01ARZ3NDEKTSV4RRFFQ69G5FAW?chat=notes",
            id: "tab_stopped",
            kind: "builtIn" as const,
            title: "Book a table",
          },
        ],
      },
    ],
  },
  {
    focused: 0 as const,
    group: { id: "group:notes" },
    title: "Meeting notes",
    isShown: false,
    marks: {
      tab_ex: { failed: true as const },
      tab_hn: { using: { camera: true, microphone: true, paused: false } },
    },
    sides: [
      {
        tabs: [
          {
            address: "instrument://chat/notes",
            id: "tab_notes",
            isUp: true,
            kind: "chat" as const,
            title: "Meeting notes",
          },
        ],
      },
      {
        tabs: [
          {
            address: "https://news.ycombinator.com/",
            id: "tab_hn",
            isUp: true,
            kind: "website" as const,
            title: "Hacker News",
          },
          {
            address: "https://example.com/",
            byAgent: true,
            id: "tab_ex",
            kind: "website" as const,
            title: "Example",
          },
        ],
      },
    ],
  },
];

/** History as the window lists it, newest first. */
const HISTORY = [
  {
    at: Date.UTC(2026, 10, 15, 9, 30),
    context: "3 tabs",
    id: "tab_closed1",
    kind: "closedGroup" as const,
    title: "Trip planning",
  },
  {
    address: "https://example.com/",
    at: Date.UTC(2026, 10, 15, 9, 20),
    context: "example.com",
    id: "2026-11-15T09:20:00.000Z#0",
    kind: "visit" as const,
    title: "Example Domain",
  },
];

/** The one group another window has open, which it shows. */
const ELSEWHERE = {
  focused: 0 as const,
  group: { id: "group:far" },
  title: "report.md",
  sides: [
    {
      tabs: [
        {
          address: "https://example.org/",
          id: "tab_far",
          isUp: true,
          kind: "website" as const,
          title: "report.md",
        },
      ],
    },
  ],
};

let asked: Pick<TabAsk, "action" | "chatId" | "opensFor">[];
/** Tabs the window refuses to show. */
const refusedShows = new Set<string>();
/** Whether the window opens no tab for what is shown, the user working on the side it would open on. */
let isSideWorkedOn = false;
/** Whether the chat's group lists only the chat's own side, its tab up. */
let chatAlone = false;
/** Tabs the window leaves where they are, since each would come up over the tab the user is working in. */
const unshownTabs = new Set<string>();
/** By the tab or group an ask names, the tab the user is working in that the window leaves as it is, unless `anyway`. */
const workedIn = new Map<string, string>();
/** Why every window is out of sight, where they are: the chat's group and the group the other window shows say so. */
let ownOutOfSight: "hidden" | "minimized" | undefined;
/** The browser and the window's tabs a command has, which a test sets as it needs. */
let browser: BrowserConfig;
let tabHost: TabHost;

/** Whether the turn is the person's (`isPersonsTurn`). */
let personsTurn = true;
vi.mock(import("../chat/person-turn"), () => ({
  isPersonsTurn: () => Promise.resolve(personsTurn),
}));

/**
 * A window with two tabs open, `tab_known` and a page in front: answers each
 * ask the way the window does, with a new tab for an open and a refusal for
 * an id it has not got.
 */
function answeringWindow() {
  const known = new Set<string>([
    "tab_known",
    pageTab,
    "tab_docs",
    "tab_hn",
    fileTab,
  ]);
  const groups = new Set<string>([
    "group_a",
    "group:docs",
    "group:notes",
    "group:far",
  ]);
  /** What each open made, which the right side then shows, as the window puts a page the chat shows beside it. */
  const made: string[] = [];
  /** The tabs closed, which a list leaves out, as the window does. */
  const closed = new Set<string>();
  /** The tabs moved to a group other than the chat's, which its pages leave out. */
  const movedOut = new Set<string>();
  /** The pages with no tab given one for a show, which its pages then list, as the app stops keeping them tabless. */
  const adopted: { id: string; url: string }[] = [];
  /** A group as the window lists it once the closed tabs are gone: the next tab on a side comes up, and a side or group left empty goes. */
  const open = <T extends LayoutSnapshot>(group: T): T => ({
    ...group,
    sides: group.sides.flatMap((side) => {
      const tabs = side.tabs.filter((tab) => !closed.has(tab.id));
      const [first, ...rest] = tabs;
      if (first === undefined) {
        return [];
      }
      return [
        {
          ...side,
          tabs: tabs.some((tab) => tab.isUp)
            ? tabs
            : [{ ...first, isUp: true }, ...rest],
        },
      ];
    }),
  });
  return tabsAnswering((ask) => {
    asked.push({
      action: ask.action,
      ...(ask.chatId ? { chatId: ask.chatId } : {}),
      ...(ask.opensFor ? { opensFor: ask.opensFor } : {}),
    });
    // The window takes a tab's page's id for the tab it draws.
    const action =
      "tabId" in ask.action && ask.action.tabId === filePage
        ? { ...ask.action, tabId: fileTab }
        : ask.action;
    const named = [
      ...("tabId" in action ? [action.tabId] : []),
      ...("tabIds" in action ? action.tabIds : []),
      ...(action.kind === "closeGroup" ? [action.group] : []),
    ];
    const working =
      "anyway" in action && action.anyway === true
        ? undefined
        : named.map((id) => workedIn.get(id)).find((id) => id !== undefined);
    if (
      action.kind === "close" &&
      known.has(action.tabId) &&
      working === undefined
    ) {
      closed.add(action.tabId);
    }
    if (
      working === undefined &&
      (action.kind === "groupTabs" ||
        (action.kind === "moveTabs" &&
          action.group !== undefined &&
          action.group !== "group_a"))
    ) {
      for (const id of action.tabIds) {
        movedOut.add(id);
      }
    }
    const page =
      action.kind === "show"
        ? tabless.tablessPages
            .list()
            .find(
              (each) =>
                each.tabId === action.tabId && each.chatId === ask.askedBy,
            )
        : undefined;
    if (page !== undefined) {
      known.add(page.tabId);
      adopted.push({
        id: page.tabId,
        url: browser.getTargetAddress(page.targetId) ?? "",
      });
      tabless.forget(page.tabId);
    }
    if (action.kind === "reopenClosed") {
      // A tab back for a closed tab, two for a closed side.
      made.push(
        ...({ tab_closed1: ["tab_back"], tab_closed2: ["tab_b1", "tab_b2"] }[
          action.entry
        ] ?? []),
      );
    }
    const own = {
      focused: 1 as const,
      group: { id: "group_a" },
      ...(ownOutOfSight === undefined ? {} : { outOfSight: ownOutOfSight }),
      title: "Prices",
      sides: [
        {
          tabs: [
            {
              address: "instrument://chat/this",
              id: "tab_known",
              isThisChat: true,
              isUp: true,
              kind: "chat" as const,
              title: "Prices",
            },
          ],
        },
        {
          tabs: [
            {
              address: "https://www.zendesk.com/pricing/",
              id: pageTab,
              ...(made.length === 0 && { isUp: true }),
              kind: "website" as const,
              title: "Suite plans",
            },
            ...made.map((id, index) => ({
              address: "https://example.com/",
              id,
              ...(index === made.length - 1 && { isUp: true }),
              kind: "website" as const,
              title: "Example",
            })),
            {
              address: path.join(chatFolder, "report.html"),
              id: fileTab,
              kind: "file" as const,
              title: "report.html",
            },
          ],
        },
      ],
    };
    const answer =
      working !== undefined
        ? { workedIn: working }
        : action.kind === "open"
          ? isSideWorkedOn && action.behind !== true && action.front !== true
            ? { unopened: true }
            : { tabId: `made-${made.push(`made-${made.length + 1}`)}` }
          : action.kind === "list"
            ? {
                pages: [
                  {
                    id: pageTab,
                    title: "Suite plans",
                    url: "https://www.zendesk.com/pricing/",
                  },
                  {
                    id: fileTab,
                    targetId: filePage,
                    title: "Report",
                    url: pathToFileURL(path.join(chatFolder, "report.html"))
                      .href,
                  },
                  ...adopted.map(({ id, url }) => ({
                    id,
                    title: "",
                    url,
                  })),
                ].filter(({ id }) => !movedOut.has(id)),
                read: {
                  layout: open(
                    chatAlone
                      ? { ...own, focused: 0, sides: own.sides.slice(0, 1) }
                      : own,
                  ),
                  movedIn: {},
                  movedOut: {},
                },
                windows: [
                  {
                    groups: [own, ...OTHER_GROUPS]
                      .map(open)
                      .filter((group) => group.sides.length > 0),
                    isThisWindow: true,
                  },
                  {
                    groups: [ELSEWHERE].map(open).map((group) => ({
                      ...group,
                      ...(ownOutOfSight === undefined
                        ? {}
                        : { outOfSight: ownOutOfSight }),
                    })),
                  },
                ],
              }
            : action.kind === "closeGroup" ||
                action.kind === "joinSides" ||
                action.kind === "pinGroup" ||
                action.kind === "nameGroup" ||
                action.kind === "setGroupProject" ||
                action.kind === "placeGroup"
              ? groups.has(action.group)
                ? action.kind === "closeGroup"
                  ? // The docs group holds only tabs an agent opened.
                    { isListed: action.group !== "group:docs" }
                  : {}
                : { refused: `no tab group ${action.group} is open.` }
              : action.kind === "newWindow"
                ? { group: action.group ?? "group:new" }
                : action.kind === "moveTabs"
                  ? action.group === undefined || groups.has(action.group)
                    ? {}
                    : { refused: `no tab group ${action.group} is open.` }
                  : action.kind === "groupTabs"
                    ? { group: "group:docs" }
                    : action.kind === "history"
                      ? { history: HISTORY.slice(0, action.limit) }
                      : action.kind === "reopenClosed"
                        ? action.entry === "tab_closed1" ||
                          action.entry === "tab_closed2"
                          ? {}
                          : {
                              refused: `nothing in History is ${action.entry}.`,
                            }
                        : action.kind === "handOver" || action.kind === "look"
                          ? {}
                          : action.kind === "show" &&
                              refusedShows.has(action.tabId)
                            ? {
                                refused: `tab ${action.tabId} is in a window that is closing.`,
                              }
                            : known.has(action.tabId)
                              ? {
                                  tabId: action.tabId,
                                  ...(action.kind === "show" &&
                                  unshownTabs.has(action.tabId) &&
                                  action.front !== true
                                    ? { unshown: true }
                                    : {}),
                                  ...(action.kind === "read"
                                    ? { text: "Jar\nA rigid container." }
                                    : {}),
                                  // The page that draws a tab on an HTML file,
                                  // and the page a replace leaves it showing.
                                  ...(action.tabId === fileTab
                                    ? {
                                        targetId:
                                          action.kind === "replace"
                                            ? replacedPage
                                            : filePage,
                                      }
                                    : {}),
                                  // The page steps its own history; a tab
                                  // in another group steps to what it showed.
                                  ...(action.kind === "step"
                                    ? {
                                        stepped:
                                          action.tabId === pageTab
                                            ? ("page" as const)
                                            : ("tab" as const),
                                      }
                                    : {}),
                                }
                              : {
                                  refused: `no tab ${action.tabId} is open in this chat.`,
                                };
    return answer;
  });
}

function run(
  options: {
    role?: "chat" | "task";
    sessionId?: StoreId.Session;
    signal?: AbortSignal;
  },
  ...args: string[]
) {
  const fsTree = new InMemoryFs();
  fsTree.writeFileSync("/Users/me/Instrument/report.md", "# report");
  return createWindowCommand({
    chatId,
    layout,
    role: options.role ?? "chat",
    services: createMockServices({
      ...NO_APP,
      apps,
      browser,
      personData,
      preferences,
      tabHost,
      workspace,
    }),
    sessionId: options.sessionId ?? StoreId.newSessionId(),
  }).execute(
    args,
    createCommandContext({
      cwd: layout.chat.shellRoot,
      env: new Map<string, string>(),
      fs: fsTree,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
      stdin: EMPTY_BYTES,
    }),
  );
}

const tablessPagesHost = () =>
  createTablessPagesHost(() =>
    createMockServices({ browser, tabHost, workspace }),
  );
/** The chat's pages with no tab, as the host keeps them. */
let tabless = tablessPagesHost();

beforeEach(() => {
  asked = [];
  personData = {};
  preferences = PERSON_ALLOWS;
  openedTabless.length = 0;
  tabless = tablessPagesHost();
  personsTurn = true;
  raised.length = 0;
  refusedShows.clear();
  isSideWorkedOn = false;
  chatAlone = false;
  unshownTabs.clear();
  workedIn.clear();
  ownOutOfSight = undefined;
  holders.clear();
  pageUrls = [];
  browser = {
    ...createStubBrowserConfig(),
    getLoadedDocumentUrl: () =>
      Promise.resolve(pageUrls.length > 1 ? pageUrls.shift() : pageUrls[0]),
  };
  tabHost = {
    tablessPages: tabless.tablessPages,
    tabs: answeringWindow(),
  };
});

describe("instrument window where the app lacks what it needs", () => {
  const UNAVAILABLE = "is not available on this computer.";

  it("refuses every form that needs the tabs where there are none, and its help lists the rest", async () => {
    tabHost = {};

    const refused = await Promise.all(
      [
        ["list"],
        ["read", pageTab],
        ["look"],
        ["show", "https://example.com"],
        ["wait", pageTab, "--title", "Sign in", "--reason", "It asks"],
      ].map((args) => run({}, ...args)),
    );
    expect(refused.map(({ stderr }) => stderr)).toEqual(
      ["list", "read", "look", "show", "wait"].map(
        (form) => `instrument window: window.${form} ${UNAVAILABLE}\n`,
      ),
    );
    const { stdout } = await run({}, "help");
    expect(
      [...stdout.matchAll(/^ {2}instrument window (\w+)/gm)].map(
        ([, form]) => form,
      ),
    ).toEqual(["history", "sites"]);
  });

  it("refuses a look alone where the tabs have no camera", async () => {
    expect((await run({}, "look")).stderr).toContain(UNAVAILABLE);
    expect((await run({}, "list")).exitCode).toBe(0);
  });

  it("asks the tabs where every window is closed", async () => {
    tabHost = {
      tabs: {
        act: () => Promise.resolve({ refused: NO_WINDOW_OPEN }),
        read: () => Promise.resolve({ refused: NO_WINDOW_OPEN }),
      },
    };
    expect((await run({}, "list")).stderr).toContain(NO_WINDOW_OPEN);
  });
});

describe("tabStanding", () => {
  it("reads where a tab stands, and whether the user sees it, changing nothing", async () => {
    const tabs = {
      page: pageTab,
      chat: "tab_known",
      otherGroup: "tab_settings",
      otherGroupUp: "tab_hn",
      otherWindow: "tab_far",
      gone: "tab_gone",
    };
    const standings = Object.fromEntries(
      await Promise.all(
        Object.entries(tabs).map(
          async ([name, tab]) =>
            [
              name,
              await tabStanding({ chatId, tabHost, tabId: tab, workspace }),
            ] as const,
        ),
      ),
    );
    expect(asked.every(({ action }) => action.kind === "list")).toBe(true);
    expect(standings).toMatchInlineSnapshot(`
      {
        "chat": {
          "place": "showing on your side, the left, covering this chat, which is hidden until the user switches back to it",
          "shown": true,
        },
        "gone": undefined,
        "otherGroup": {
          "place": "in the tab group "Launch plan" instrument://group/group:docs, hidden in the group's one side, behind /Users/me/Instrument/report.md, since the user is working on that side; the window shows another tab group now, so it is not on screen",
          "shown": false,
        },
        "otherGroupUp": {
          "place": "in the tab group "Meeting notes" instrument://group/group:notes, showing on the right side; the window shows another tab group now, so it is not on screen",
          "shown": false,
        },
        "otherWindow": {
          "place": "in the tab group "report.md" instrument://group/group:far, showing in the group's one side",
          "shown": true,
        },
        "page": {
          "place": "showing on the right side, beside you",
          "shown": true,
        },
      }
    `);
  });
});

describe("window show, for something new", () => {
  it("prints the tab the window made for each page, so a task can be handed it", async () => {
    const result = await run(
      {},
      "show",
      "https://example.com/",
      "https://example.org/",
    );

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe(
      "Opened https://example.com/ (tab made-1): showing on the right side, beside you.\nOpened https://example.org/ (tab made-2): showing on the right side, beside you.\n",
    );
    expect(asked.map(({ action }) => action)).toEqual([
      {
        kind: "open",
        show: true,
        target: { kind: "page", url: "https://example.com/" },
      },
      { kind: "list" },
      {
        kind: "open",
        show: true,
        target: { kind: "page", url: "https://example.org/" },
      },
      { kind: "list" },
    ]);
  });

  // A terminal's `open` stands you in a folder, and so does this one. The
  // slash is how the window is told which of the two it was handed.
  it("opens a folder, named with the slash that says it is one", async () => {
    const result = await run({}, "show", "/Users/me/Instrument");

    expect(result.stdout).toBe(
      "Opened /Users/me/Instrument/ (tab made-1): showing on the right side, beside you.\n",
    );
    expect(asked[0]?.action).toEqual({
      kind: "open",
      show: true,
      target: { kind: "path", path: "/Users/me/Instrument/" },
    });
  });

  it("refuses a path that does not exist, and opens the rest", async () => {
    const result = await run(
      {},
      "show",
      "/etc/hosts",
      "/Users/me/Instrument/report.md",
    );

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('"/etc/hosts" does not exist');
    expect(result.stdout).toBe(
      "Opened /Users/me/Instrument/report.md (tab made-1): showing on the right side, beside you.\n",
    );
  });

  it.each([
    ["a chat", "instrument://chat/2026-11-14-make-this-red-6zks"],
    ["a part of Settings", "instrument://settings/providers"],
    ["a built-in page", "instrument://screen/chats"],
    ["an app", "instrument://app/notion"],
  ])("opens %s by the address window list prints", async (_label, address) => {
    const result = await run({}, "show", address);

    expect(result.exitCode).toBe(0);
    expect(asked[0]?.action).toEqual({
      kind: "open",
      show: true,
      target: { address, kind: "app" },
    });
  });

  it("opens a file's app address as its path", async () => {
    const result = await run(
      {},
      "show",
      "instrument://file/Users/me/Instrument/report.md",
    );

    expect(result.exitCode).toBe(0);
    expect(asked[0]?.action).toEqual({
      kind: "open",
      show: true,
      target: { kind: "path", path: "/Users/me/Instrument/report.md" },
    });
  });

  it("opens a file's app address under home at the file it leads to", async () => {
    const home = vi.spyOn(os, "homedir").mockReturnValue("/Users/me");
    try {
      const result = await run(
        {},
        "show",
        "instrument://file/~/Instrument/report.md",
      );

      expect(result.exitCode).toBe(0);
      expect(asked[0]?.action).toEqual({
        kind: "open",
        show: true,
        target: { kind: "path", path: "/Users/me/Instrument/report.md" },
      });
    } finally {
      home.mockRestore();
    }
  });

  it("refuses an app address that names nothing", async () => {
    const result = await run({}, "show", "instrument://new-chat");

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toMatchInlineSnapshot(`
      "instrument window: "instrument://new-chat" names nothing the window shows.
      "
    `);
    expect(asked).toEqual([]);
  });

  it("counts each page it showed as one the chat has been on", async () => {
    visited.length = 0;
    await run({}, "show", "https://example.com/", "/Users/me/Instrument");

    expect(visited).toEqual([["https://example.com/"]]);
  });

  it("names the chat that asked, and the session a page is opened for", async () => {
    const sessionId = StoreId.newSessionId();
    await run({ sessionId }, "show", "https://example.com/");

    expect(asked[0]?.chatId).toBe(chatId);
    expect(asked[0]?.opensFor?.by).toEqual({ chatId, sessionId });
  });

  it("opens nothing while the user works on that side, and says the way in for what it was", async () => {
    isSideWorkedOn = true;
    const refusals: Record<string, unknown> = {};
    for (const [what, target] of [
      ["file", "/Users/me/Instrument/report.md"],
      ["folder", "/Users/me/Instrument"],
      ["page", "https://example.com/trip?day=2"],
      ["appAddress", "instrument://app/notion"],
    ] as const) {
      const { exitCode, stderr, stdout } = await run({}, "show", target);
      refusals[what] = { exitCode, stderr, stdout };
    }

    // The exact words the model reads at the refusal, so review shows a change to them.
    expect(refusals).toMatchInlineSnapshot(`
      {
        "appAddress": {
          "exitCode": 1,
          "stderr": "instrument window: Not opened: the user is working on the right side, in zendesk.com/pricing, and a tab opened there would wait behind it unseen; the left side shows this chat, and nothing opens there. Link it in your reply and they open it from there. When their message asked to see it now: instrument window show instrument://app/notion --front (over their tab); to open it out of their way: instrument window show instrument://app/notion --behind (behind it)
      ",
          "stdout": "",
        },
        "file": {
          "exitCode": 1,
          "stderr": "instrument window: Not opened: the user is working on the right side, in zendesk.com/pricing, and a tab opened there would wait behind it unseen; the left side shows this chat, and nothing opens there. Put the file in your reply's files fence and they open it from there. When their message asked to see it now: instrument window show /Users/me/Instrument/report.md --front (over their tab); to open it out of their way: instrument window show /Users/me/Instrument/report.md --behind (behind it)
      ",
          "stdout": "",
        },
        "folder": {
          "exitCode": 1,
          "stderr": "instrument window: Not opened: the user is working on the right side, in zendesk.com/pricing, and a tab opened there would wait behind it unseen; the left side shows this chat, and nothing opens there. Put the folder in your reply's files fence and they open it from there. When their message asked to see it now: instrument window show /Users/me/Instrument --front (over their tab); to open it out of their way: instrument window show /Users/me/Instrument --behind (behind it)
      ",
          "stdout": "",
        },
        "page": {
          "exitCode": 1,
          "stderr": "instrument window: Not opened: the user is working on the right side, in zendesk.com/pricing, and a tab opened there would wait behind it unseen; the left side shows this chat, and nothing opens there. Link it in your reply and they open it from there. When their message asked to see it now: instrument window show 'https://example.com/trip?day=2' --front (over their tab); to open it out of their way: instrument window show 'https://example.com/trip?day=2' --behind (behind it)
      ",
          "stdout": "",
        },
      }
    `);
  });

  it("opens it behind their tab with --behind", async () => {
    isSideWorkedOn = true;
    const result = await run({}, "show", "https://example.com/", "--behind");

    expect(result.exitCode).toBe(0);
    expect(openedTabless).toEqual([]);
    expect(asked.find(({ action }) => action.kind === "open")?.action).toEqual({
      behind: true,
      kind: "open",
      show: true,
      target: { kind: "page", url: "https://example.com/" },
    });
  });

  it("opens it in no tab with --behind while the chat is alone, asking the window nothing more, until its command is stopped", async () => {
    chatAlone = true;
    const stop = new AbortController();
    const result = await run(
      { signal: stop.signal },
      "show",
      "https://example.com/",
      "--behind",
    );
    stop.abort();
    expect(tablessSignal?.aborted).toBe(true);

    expect(result.exitCode).toBe(0);
    expect(openedTabless).toEqual(["https://example.com/"]);
    expect(asked.map(({ action }) => action.kind)).toEqual(["list"]);
    expect(result.stdout).toMatchInlineSnapshot(`
      "Opened https://example.com/ (tab tab_01M8FKN7EM04DCR24XDM65DP1F): in no tab, out of the user's sight; it gets a tab beside you when you click or type in it, or with \`instrument window show tab_01M8FKN7EM04DCR24XDM65DP1F\`.
      "
    `);
  });

  it("says an address that is a file is one, in place of a tab for it", async () => {
    chatAlone = true;
    const result = await run(
      {},
      "show",
      "https://example.com/menu.pdf",
      "--behind",
    );

    expect(result).toMatchInlineSnapshot(`
      {
        "exitCode": 0,
        "stderr": "",
        "stdout": "https://example.com/menu.pdf is a file to download, so no tab opened for it.
      ",
      }
    `);
  });

  it("opens it over their tab with --front, and takes only one of the two", async () => {
    isSideWorkedOn = true;
    const result = await run({}, "show", "https://example.com/", "--front");

    expect(result.exitCode).toBe(0);
    expect(asked[0]?.action).toEqual({
      front: true,
      kind: "open",
      show: true,
      target: { kind: "page", url: "https://example.com/" },
    });

    const both = await run(
      {},
      "show",
      "https://example.com/",
      "--front",
      "--behind",
    );
    expect(both.exitCode).toBe(1);
    expect(both.stderr).toMatchInlineSnapshot(`
      "instrument window: show takes one of --behind and --front: behind the user's tab, or over it.
      "
    `);
  });

  it("doesn't say it opened a page no window answered for", async () => {
    tabHost.tabs = tabsAnswering(() => undefined);
    const result = await run({}, "show", "https://example.com/");

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("it did not answer in time.");
  });

  it("takes back the tab it is showing as it is stopped, and shows no more", async () => {
    const stop = new AbortController();
    const shown: string[] = [];
    tabHost.tabs = {
      ...tabsAnswering(() => ({})),
      act: ({ action }, signal) => {
        shown.push("tabId" in action ? action.tabId : action.kind);
        stop.abort(new Error("Stopped"));
        return signal?.aborted === true
          ? Promise.reject(new Error("Stopped"))
          : Promise.resolve({ answer: {} });
      },
    };

    const result = await run(
      { signal: stop.signal },
      "show",
      "tab_known",
      pageTab,
    );

    expect(result.exitCode).not.toBe(0);
    expect(shown).toEqual(["tab_known"]);
  });
});

describe("a command on the tab the user is working in", () => {
  it("leaves it as it is, says why, what to do instead and the flag that acts anyway", async () => {
    workedIn.set("tab_hn", "tab_hn");
    workedIn.set("group:notes", "tab_hn");
    const said = async (...args: string[]) => {
      const result = await run({}, ...args);
      return `${result.exitCode} ${result.stderr || result.stdout}`;
    };
    // The exact words the model reads, so review shows a change to them.
    expect({
      back: await said("back", "tab_hn"),
      close: await said("close", "tab_hn"),
      closeGroup: await said("close", "group:notes"),
      forward: await said("forward", "tab_hn"),
      group: await said("group", "tab_hn"),
      move: await said("move", "tab_hn", "--group", "group_a"),
      showIn: await said("show", "https://example.com/", "--in", "tab_hn"),
    }).toMatchInlineSnapshot(`
      {
        "back": "1 instrument window: Not stepped back: the user is working in news.ycombinator.com (tab_hn) on the right side of the tab group "Meeting notes" instrument://group/group:notes. Ask them in your reply before you step it back. To step it back anyway: instrument window back tab_hn --anyway
      ",
        "close": "1 instrument window: Not closed: the user is working in news.ycombinator.com (tab_hn) on the right side of the tab group "Meeting notes" instrument://group/group:notes. Ask them in your reply before you close it. To close it anyway: instrument window close tab_hn --anyway
      ",
        "closeGroup": "1 instrument window: Not closed: the user is working in news.ycombinator.com (tab_hn) on the right side of the tab group "Meeting notes" instrument://group/group:notes. Ask them in your reply before you close the group. To close the group anyway: instrument window close group:notes --anyway
      ",
        "forward": "1 instrument window: Not stepped forward: the user is working in news.ycombinator.com (tab_hn) on the right side of the tab group "Meeting notes" instrument://group/group:notes. Ask them in your reply before you step it forward. To step it forward anyway: instrument window forward tab_hn --anyway
      ",
        "group": "1 instrument window: Not moved: the user is working in news.ycombinator.com (tab_hn) on the right side of the tab group "Meeting notes" instrument://group/group:notes. Ask them in your reply before you move it. To move it anyway: instrument window group tab_hn --anyway
      ",
        "move": "1 instrument window: Not moved: the user is working in news.ycombinator.com (tab_hn) on the right side of the tab group "Meeting notes" instrument://group/group:notes. Ask them in your reply before you move it. To move it anyway: instrument window move tab_hn --group group_a --anyway
      ",
        "showIn": "1 instrument window: Not shown: the user is working in news.ycombinator.com (tab_hn) on the right side of the tab group "Meeting notes" instrument://group/group:notes. Show it in a tab of its own instead, with \`instrument window show https://example.com/\`. To show it in tab_hn anyway: instrument window show https://example.com/ --in tab_hn --anyway
      ",
      }
    `);
  });

  it("acts all the same with --anyway, which show takes only with --in", async () => {
    workedIn.set("tab_hn", "tab_hn");
    const results = [
      await run({}, "back", "tab_hn", "--anyway"),
      await run({}, "close", "tab_hn", "--anyway"),
      await run({}, "move", "tab_hn", "--group", "group_a", "--anyway"),
      await run(
        {},
        "show",
        "https://example.com/",
        "--in",
        "tab_hn",
        "--anyway",
      ),
    ];
    expect(results.map((result) => result.exitCode)).toEqual([0, 0, 0, 0]);
    expect(
      asked
        .filter(({ action }) => action.kind !== "list")
        .map(({ action }) => "anyway" in action && action.anyway),
    ).toEqual([true, true, true, true]);

    const alone = await run({}, "show", "https://example.com/", "--anyway");
    expect(alone.exitCode).toBe(1);
    expect(alone.stderr).toMatchInlineSnapshot(`
      "instrument window: --anyway goes with --in <id>; a tab of its own opens where the user is working with --behind or --front.
      "
    `);
  });
});

describe("window close, show and read on a tab", () => {
  it("closes a tab by its id", async () => {
    const result = await run({}, "close", "tab_known");

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toMatchInlineSnapshot(`
      "Closed tab tab_known. Its side closed. Showing: zendesk.com/pricing.
      "
    `);
  });

  it("says what the side a tab closed from shows now", async () => {
    await run({}, "show", "https://example.com/");

    const result = await run({}, "close", pageTab);

    expect(pinnedList(result.stdout)).toMatchInlineSnapshot(`
      "Closed tab <page>. That side now shows example.com.
      "
    `);
  });

  it("says what a side of another group shows once its tab closed", async () => {
    const result = await run({}, "close", "tab_hn");

    expect(result.stdout).toMatchInlineSnapshot(`
      "Closed tab tab_hn. That side of the tab group "Meeting notes" instrument://group/group:notes now shows example.com; the window shows another tab group, so it is out of sight.
      "
    `);
  });

  it("says which task was working in a tab it closed", async () => {
    holders.set("tab_known", {
      id: "read-the-page",
      session: StoreId.newSessionId(),
      title: "Read the page",
    });

    const result = await run({}, "close", "tab_known");

    expect(result.stdout).toContain(
      'Task read-the-page ("Read the page") was working in it',
    );
  });

  it("leaves word of a tab it closed for the task working in it", async () => {
    await run({}, "show", "https://example.com/");
    const session = StoreId.newSessionId();
    holders.set(pageTab, { id: "t1", session, title: "Read the page" });
    closedByChat.length = 0;

    await run({}, "close", pageTab);

    expect(closedByChat).toEqual([{ id: pageTab, session }]);
  });

  it("passes on the window's refusal of a tab it does not have", async () => {
    const result = await run({}, "close", "tab_gone");

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toBe(
      "instrument window: no tab tab_gone is open in this chat.\n",
    );
  });

  it("points a tab at a page", async () => {
    const result = await run(
      {},
      "show",
      "https://example.com/",
      "--in",
      pageTab,
    );

    expect(pinnedList(result.stdout)).toMatchInlineSnapshot(`
      "Tab <page> now shows https://example.com/: showing on the right side, beside you.
      "
    `);
    expect(asked[0]?.action).toEqual({
      kind: "replace",
      tabId: pageTab,
      target: { kind: "page", url: "https://example.com/" },
    });
  });

  it("notes the chat's act in a tab a task works in, on the page the tab shows after", async () => {
    const session = StoreId.newSessionId();
    holders.set(fileTab, { id: "t1", session, title: "Read the page" });

    const chatSession = StoreId.newSessionId();
    await run(
      { sessionId: chatSession },
      "show",
      "https://example.com/",
      "--in",
      fileTab,
    );

    expect(pageOfTab(fileTab)).toBe(replacedPage);
    expect(actsIn(fileTab)[0]?.sessionId).toBe(chatSession);
  });

  it("shows a tab and says where it is", async () => {
    const result = await run({}, "show", pageTab);

    expect(result.stdout.replaceAll(pageTab, "<page>")).toBe(
      "Tab <page>: showing on the right side, beside you.\n",
    );
    expect(asked[0]?.action).toEqual({ kind: "show", tabId: pageTab });
  });

  it("brings no tab up over the one the user is working in, and says the way in", async () => {
    unshownTabs.add(fileTab).add("tab_hn");
    const { exitCode, stderr, stdout } = await run({}, "show", fileTab);

    // The exact words the model reads at the refusal, so review shows a change to them.
    expect({ exitCode, stderr: stderr.replaceAll(fileTab, "<file>"), stdout })
      .toMatchInlineSnapshot(`
        {
          "exitCode": 1,
          "stderr": "instrument window: Not shown: the user is working on the right side, in zendesk.com/pricing, and <file> would come up over it. Link it in your reply (instrument://tab/<file>) and they open it from there. When their message asked to see it now: instrument window show <file> --front (over their tab)
        ",
          "stdout": "",
        }
      `);

    // A tab of another group is refused with that group named.
    const elsewhere = await run({}, "show", "tab_hn");
    expect(elsewhere.stderr).toContain(
      'of the tab group "Meeting notes" instrument://group/group:notes,',
    );
  });

  it("brings it up over their tab with --front", async () => {
    unshownTabs.add(fileTab);
    const result = await run({}, "show", fileTab, "--front");

    expect(result.exitCode).toBe(0);
    expect(asked[0]?.action).toEqual({
      front: true,
      kind: "show",
      tabId: fileTab,
    });
  });

  it("steps a tab back and forward, saying where it went", async () => {
    const results = [
      await run({}, "back", pageTab),
      await run({}, "forward", "instrument://tab/tab_hn"),
      await run({}, "back", "tab_gone"),
    ];

    expect(
      asked.map(({ action }) => action).filter(({ kind }) => kind === "step"),
    ).toEqual([
      { direction: "back", kind: "step", tabId: pageTab },
      { direction: "forward", kind: "step", tabId: "tab_hn" },
      { direction: "back", kind: "step", tabId: "tab_gone" },
    ]);
    expect(
      results.map(({ exitCode, stderr, stdout }) => ({
        exitCode,
        said: (stderr || stdout).replaceAll(pageTab, "<page>"),
      })),
    ).toMatchInlineSnapshot(`
      [
        {
          "exitCode": 0,
          "said": "Tab <page> went back a page in its own history; \`instrument window list\` says where it landed once it loads.
      ",
        },
        {
          "exitCode": 0,
          "said": "Tab tab_hn went forward, to news.ycombinator.com: in the tab group "Meeting notes" instrument://group/group:notes, showing on the right side; the window shows another tab group now, so it is not on screen.
      ",
        },
        {
          "exitCode": 1,
          "said": "instrument window: no tab tab_gone is open in this chat.
      ",
        },
      ]
    `);
  });

  it("prints the text of the page in a tab", async () => {
    const result = await run({}, "read", "tab_known");

    // After the list that finds the page the tab draws.
    expect(asked.map(({ action }) => action)).toEqual([
      { kind: "list" },
      { kind: "read", tabId: "tab_known" },
    ]);
    expect(result.stdout).toBe("Jar\nA rigid container.\n");
  });

  it("reads a local page under the chat's own folder", async () => {
    pageUrls = [pathToFileURL(path.join(chatFolder, "notes.html")).href];
    const result = await run({}, "read", pageTab);

    expect(result.stdout).toBe("Jar\nA rigid container.\n");
  });

  it("refuses to read a tab on a file outside the chat's folders", async () => {
    pageUrls = ["file:///Users/someone/secrets.txt"];
    const result = await run({}, "read", pageTab);

    expect(asked).toEqual([]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toBe(
      `instrument window: tab ${pageTab} shows a file outside your folders, so it can't be read.\n`,
    );
  });

  it("refuses to read a tab whose page main could not read across the link", async () => {
    const fromMain = servicesOverPort({
      browser: {
        ...browser,
        getLoadedDocumentUrl: () =>
          Promise.reject(new Error("The page went away")),
      },
    });
    browser.getLoadedDocumentUrl = fromMain.browser.getLoadedDocumentUrl;

    const result = await run({}, "read", pageTab);

    expect(asked).toEqual([]);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe("");
  });

  // A page can send its own tab to another file while the window reads it.
  it("withholds the text when the tab moved outside the chat's folders during the read", async () => {
    pageUrls = ["https://example.com/", "file:///Users/"];
    const result = await run({}, "read", pageTab);

    expect(asked).toHaveLength(1);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe("");
  });

  it("passes on the window's refusal to read a tab it does not have", async () => {
    const result = await run({}, "read", "tab_gone");

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toBe(
      "instrument window: no tab tab_gone is open in this chat.\n",
    );
  });

  it("says to look at the tabs when no window answers a change, and only that of a read", async () => {
    tabHost.tabs = tabsAnswering(() => undefined);
    const shown = await run({}, "show", "tab_known");
    expect(shown.exitCode).toBe(1);
    expect(shown.stderr).toBe(
      "instrument window: it did not answer in time. Look at the tabs before trying again.\n",
    );

    const listed = await run({}, "list");
    expect(listed.exitCode).toBe(1);
    expect(listed.stderr).toBe(
      "instrument window: the window did not answer.\n",
    );
  });

  // Bare, it is asked for its usage, as every command made of subcommands is.
  it("prints the usage when run bare", async () => {
    const result = await run({});

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("Usage: instrument window <subcommand>");
    expect(result.stdout).toContain("instrument window list");
  });

  it.each([
    { args: ["close"] },
    { args: ["show"] },
    { args: ["show", "--in", "tab_known"] },
    { args: ["show", "tab_gone", "--in", "tab_known"] },
  ])("names the form it takes for $args", async ({ args }) => {
    const result = await run({}, ...args);

    expect(result.exitCode).toBe(1);
    expect(asked).toEqual([]);
    expect(result.stderr).toMatchSnapshot();
  });
});

describe("a tab on an HTML file", () => {
  /** The browser reading each page's address from `addresses`, by the page's id. */
  function pagesAt(addresses: Record<string, string>) {
    browser = {
      ...browser,
      getLoadedDocumentUrl: (targetId) => Promise.resolve(addresses[targetId]),
      getTargetAddress: (targetId) => addresses[targetId],
    };
  }

  it("leaves word of it closed for the task working in it, by the tab's id at its page's address", async () => {
    const address = pathToFileURL(path.join(chatFolder, "report.html")).href;
    pagesAt({ [filePage]: address });
    const session = StoreId.newSessionId();
    holders.set(fileTab, { id: "t1", session, title: "Check the report" });
    closedByChat.length = 0;

    const result = await run({}, "close", fileTab);

    expect(result.stdout).toContain(`Closed tab ${fileTab}.`);
    expect(closedByChat).toEqual([{ id: fileTab, session, url: address }]);
  });

  it("refuses to read it while its page shows a file outside the chat's folders", async () => {
    pagesAt({ [filePage]: "file:///Users/someone/secrets.html" });

    const result = await run({}, "read", fileTab);

    expect(asked.map(({ action }) => action.kind)).not.toContain("read");
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(`tab ${fileTab} shows a file outside`);
  });

  it("says what its side shows once closed by its page's id", async () => {
    const result = await run({}, "close", filePage);

    expect(
      result.stdout.replaceAll(pageTab, "<page>").replaceAll(fileTab, "<file>"),
    ).toMatchInlineSnapshot(`
      "Closed tab <file>. That side now shows zendesk.com/pricing.
      "
    `);
  });

  it("waits on it named by its page's id, under the tab's", async () => {
    const result = await run(
      {},
      "wait",
      filePage,
      "--title",
      "Log in",
      "--reason",
      "Only you can sign in.",
    );

    expect(result.exitCode).toBe(0);
    expect(raised[0]?.[2]).toBe(fileTab);
    expect(result.stdout).toContain(`Brought up tab ${fileTab} ("Report")`);
    expect(result.stdout).not.toContain(filePage);
  });
});

describe("window list", () => {
  it("names what is in the window by the ids the other subcommands and agent-browser tab take", async () => {
    holders.set(pageTab, {
      id: "t1",
      session: StoreId.newSessionId(),
      title: "Compare plans",
    });
    const result = await run({}, "list");

    expect(result.exitCode).toBe(0);
    expect(pinnedList(result.stdout)).toMatchInlineSnapshot(`
      "Tab group "Prices" instrument://group/group_a, split, on screen:
        left:
          tab_known  left     [chat] Prices (you)  instrument://chat/this
        right (keyboard):
          <page>  right    Suite plans · https://www.zendesk.com/pricing/  task t1 is working in it
          tab_01M8FKN7EM04DCR24XDM65DP1C  hidden   /work/chats/window-command-chat/report.html
      Showing: you on the left; zendesk.com/pricing on the right, beside you.
      2 other tab groups in this window: "Launch plan" (pinned), "Meeting notes". 1 other window has 1 tab group. \`instrument window list --all\` lists their tabs.
      "
    `);
  });

  it("names the chat's pages with no tab after its group's tabs", async () => {
    const reading = StoreId.TabSchema.parse("tab_01M8FKN7EM04DCR24XDM65DP1H");
    const blank = StoreId.TabSchema.parse("tab_01M8FKN7EM04DCR24XDM65DP1J");
    browser = {
      ...browser,
      getTargetAddress: (targetId) =>
        targetId === browserTargetOf(reading)
          ? "https://example.com/menu"
          : "about:blank",
      listTargets: () =>
        Promise.resolve([
          {
            id: browserTargetOf(reading),
            title: "Menu",
            type: "page",
            url: "https://example.com/menu",
          },
        ]),
    };
    for (const tabId of [reading, blank]) {
      tabless.keep({ chatId, tabId });
    }
    holders.set(reading, {
      id: "t1",
      session: StoreId.newSessionId(),
      title: "Read the menu",
    });

    const result = await run({}, "list");
    const everyGroup = await run({}, "list", "--all");

    expect(everyGroup.stdout).toContain(
      `${reading}  no tab   Menu · https://example.com/menu`,
    );
    expect(result.exitCode).toBe(0);
    expect(pinnedList(result.stdout)).toMatchInlineSnapshot(`
      "Tab group "Prices" instrument://group/group_a, split, on screen:
        left:
          tab_known  left     [chat] Prices (you)  instrument://chat/this
        right (keyboard):
          <page>  right    Suite plans · https://www.zendesk.com/pricing/
          tab_01M8FKN7EM04DCR24XDM65DP1C  hidden   /work/chats/window-command-chat/report.html
        tab_01M8FKN7EM04DCR24XDM65DP1H  no tab   Menu · https://example.com/menu  task t1 is working in it
        tab_01M8FKN7EM04DCR24XDM65DP1J  no tab   about:blank
      Showing: you on the left; zendesk.com/pricing on the right, beside you.
      2 other tab groups in this window: "Launch plan" (pinned), "Meeting notes". 1 other window has 1 tab group. \`instrument window list --all\` lists their tabs.
      "
    `);
  });

  it("names the chat's pages while the chat has no tab in any group, and fails only with none", async () => {
    tabHost.tabs = tabsAnswering(() => ({ windows: [{ groups: [] }] }));
    const none = await run({}, "list");
    tabless.keep({
      chatId,
      tabId: StoreId.TabSchema.parse("tab_01M8FKN7EM04DCR24XDM65DP1H"),
    });

    tabHost.tabs = tabsAnswering(() => ({
      opened: [
        {
          id: "tab_01M8FKN7EM04DCR24XDM65DP1K",
          title: "Draft",
          url: "https://example.com/draft",
        },
      ],
      windows: [
        {
          groups: [
            {
              focused: 0,
              group: { id: "group_a" },
              sides: [
                {
                  tabs: [
                    {
                      address: "https://example.com/draft",
                      id: "tab_01M8FKN7EM04DCR24XDM65DP1K",
                      kind: "website",
                      title: "Draft",
                    },
                  ],
                },
              ],
              title: "Draft",
            },
          ],
        },
      ],
    }));
    const result = await run({}, "list");

    expect(none.exitCode).toBe(1);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toMatchInlineSnapshot(`
      "This chat has no tab in any group. \`instrument window list --all\` lists every group. Its open pages:
        tab_01M8FKN7EM04DCR24XDM65DP1K  in group_a   Draft · https://example.com/draft
        tab_01M8FKN7EM04DCR24XDM65DP1H  no tab   about:blank
      "
    `);
  });

  it("tells a task the tab it is working in is its own", async () => {
    const session = StoreId.newSessionId();
    holders.set(pageTab, { id: "t2", session, title: "Checkout details" });
    const result = await run({ role: "task", sessionId: session }, "list");

    expect(result.exitCode).toBe(0);
    expect(pinnedList(result.stdout)).toMatchInlineSnapshot(`
      "Tab group "Prices" instrument://group/group_a, split, on screen:
        left:
          tab_known  left     [chat] Prices (you)  instrument://chat/this
        right (keyboard):
          <page>  right    Suite plans · https://www.zendesk.com/pricing/  you are working in it
          tab_01M8FKN7EM04DCR24XDM65DP1C  hidden   /work/chats/window-command-chat/report.html
      Showing: you on the left; zendesk.com/pricing on the right, beside you.
      2 other tab groups in this window: "Launch plan" (pinned), "Meeting notes". 1 other window has 1 tab group. \`instrument window list --all\` lists their tabs.
      "
    `);
  });
});

describe("window list --json", () => {
  it("has the pin, project, unsent words, last showing and chat state a script filters by", async () => {
    const result = await run({}, "list", "--all", "--json");
    const listed = JSON.parse(result.stdout) as {
      chats: unknown;
      projects: unknown;
      windows: { groups: Record<string, unknown>[] }[];
    };
    expect(listed.windows[0]?.groups[1]).toMatchObject({
      drafts: { tab_new: "Ask about rent" },
      pinned: true,
      project: "project_launch",
      shownAt: Date.UTC(2026, 10, 24, 9, 12),
    });
    expect(listed.windows[0]?.groups[2]?.marks).toEqual({
      tab_ex: { failed: true },
      tab_hn: { using: { camera: true, microphone: true, paused: false } },
    });
    expect(listed.projects).toEqual({ project_launch: "Launch" });
    expect(listed.chats).toEqual({
      tab_notes: {
        archived: false,
        last_activity: "2026-11-23",
        latest: "Which **one**\nfirst?",
        starred: false,
        status: "waiting",
        unread: true,
        working: true,
      },
    });
  });
});

describe("window list, of other groups", () => {
  it("lists every window's groups with --all", async () => {
    const result = await run({}, "list", "--all");

    expect(result.exitCode).toBe(0);
    expect(pinnedList(result.stdout)).toMatchInlineSnapshot(`
      "Window 1, in front, yours: 3 tab groups
        Tab group "Prices" instrument://group/group_a, split, on screen:
          left:
            tab_known  left     [chat] Prices (you)  instrument://chat/this
          right (keyboard):
            <page>  right    Suite plans · https://www.zendesk.com/pricing/
            tab_01M8FKN7EM04DCR24XDM65DP1C  hidden   /work/chats/window-command-chat/report.html
        Tab group "report.md" named "Launch plan" instrument://group/group:docs, pinned, in the project "Launch", not on screen, last brought up 2026-11-24T09:12Z:
          tab_docs  showing  /Users/me/Instrument/report.md  instrument://tab/tab_docs
          tab_settings  hidden   [app] Settings · instrument://screen/settings  instrument://tab/tab_settings
          tab_new  hidden   New Tab  instrument://tab/tab_new  (unsent: "Ask about rent", kept in Drafts if closed)
          tab_task  hidden   [app] Read the menu · instrument://task/ses_01ARZ3NDEKTSV4RRFFQ69G5FAV?chat=notes  instrument://tab/tab_task  (working: "Reading the menu")
          tab_stopped  hidden   [app] Book a table · instrument://task/ses_01ARZ3NDEKTSV4RRFFQ69G5FAW?chat=notes  instrument://tab/tab_stopped  (its task stopped before finishing)
        Tab group "Meeting notes" instrument://group/group:notes, split, not on screen:
          left (keyboard):
            tab_notes  left     [chat] Meeting notes  instrument://chat/notes  (waiting on the user, still working, unread, latest: "Which **one** first?", last active 2026-11-23)
          right:
            tab_hn  right    Hacker News · https://news.ycombinator.com/  instrument://tab/tab_hn  (using the user's camera and microphone)
            tab_ex  hidden   Example · https://example.com/  instrument://tab/tab_ex  (opened by an agent, can't connect)
      Window 2: 1 tab group
        Tab group "report.md" instrument://group/group:far, on screen:
          tab_far  showing  report.md · https://example.org/  instrument://tab/tab_far
      "
    `);
  });

  it("lists a group by its name, in any case, where one group has it", async () => {
    const result = await run({}, "list", "meeting NOTES");

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toMatchInlineSnapshot(`
      "Tab group "Meeting notes" instrument://group/group:notes, split, not on screen:
        left (keyboard):
          tab_notes  left     [chat] Meeting notes  instrument://chat/notes  (waiting on the user, still working, unread, latest: "Which **one** first?", last active 2026-11-23)
        right:
          tab_hn  right    Hacker News · https://news.ycombinator.com/  instrument://tab/tab_hn  (using the user's camera and microphone)
          tab_ex  hidden   Example · https://example.com/  instrument://tab/tab_ex  (opened by an agent, can't connect)
      The window shows another tab group now, so none of this is on screen. This group shows: [chat] Meeting notes on the left; news.ycombinator.com on the right.
      2 other tab groups in this window: "Prices", "Launch plan" (pinned). 1 other window has 1 tab group. \`instrument window list --all\` lists their tabs.
      "
    `);
  });

  it("lists a group by its address", async () => {
    const result = await run({}, "list", "instrument://group/group:docs");

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('Tab group "report.md"');
  });

  it("names every group a name could mean", async () => {
    const result = await run({}, "list", "report.md");

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toMatchInlineSnapshot(`
      "instrument window: 2 tab groups are named "report.md": instrument://group/group:docs, instrument://group/group:far. Name one by its id.
      "
    `);
  });
});

describe("a group whose window is out of sight", () => {
  it("says it is not on screen, in a show of the group, its tab's place and the list", async () => {
    ownOutOfSight = "hidden";
    const group = await run({}, "show", "group:far");
    const tab = await run({}, "show", fileTab);
    const list = await run({}, "list");
    // The exact words the model reads, so review shows a change to them.
    expect({
      group: `${group.exitCode} ${group.stderr}`,
      list: list.stdout.split("\n").find((line) => line.includes("Prices")),
      tab: tab.stdout,
    }).toMatchInlineSnapshot(`
      {
        "group": "1 instrument window: Tab group "report.md" instrument://group/group:far is not on screen, since the window is hidden, and only the user puts it on screen: link it in your reply, which takes them there when clicked.
      ",
        "list": "Tab group "Prices" instrument://group/group_a, split, not on screen, since the window is hidden:",
        "tab": "Tab tab_01M8FKN7EM04DCR24XDM65DP1C: hidden on the right side, beside you, behind zendesk.com/pricing, since the user is working on that side; the window is hidden, so it is not on screen.
      ",
      }
    `);
  });
});

describe("window show and close, of a group", () => {
  it("refuses to switch the window to a group, pointing at its link", async () => {
    const result = await run({}, "show", "group:docs");

    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toMatchInlineSnapshot(`
      "instrument window: Tab group "Launch plan" instrument://group/group:docs is not on screen, and only the user switches the window to a group: link it in your reply, which takes them there when clicked.
      "
    `);
    expect(asked.map(({ action }) => action.kind)).not.toContain("show");
  });

  it("takes a tab's address as the tab, and says which group it is in", async () => {
    const result = await run({}, "show", "instrument://tab/tab_docs");

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toMatchInlineSnapshot(`
      "Tab tab_docs: in the tab group "Launch plan" instrument://group/group:docs, showing in the group's one side; the window shows another tab group now, so it is not on screen.
      "
    `);
    expect(asked[0]?.action).toEqual({ kind: "show", tabId: "tab_docs" });
  });

  it("opens into another group by its name, without switching to it", async () => {
    const result = await run(
      {},
      "show",
      "https://example.com/",
      "--group",
      "Meeting notes",
    );

    expect(result.exitCode).toBe(0);
    expect(asked[1]?.action).toEqual({
      group: "group:notes",
      kind: "open",
      show: true,
      target: { kind: "page", url: "https://example.com/" },
    });
  });

  it("closes a group whole, naming it and how to bring it back", async () => {
    const result = await run({}, "close", "group:notes");

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toMatchInlineSnapshot(`
      "Closed the tab group "Meeting notes" instrument://group/group:notes, its 3 tabs. The user can bring it back with Undo or from Recently Closed.
      "
    `);
    expect(asked.map(({ action }) => action.kind)).toEqual([
      "list",
      "closeGroup",
    ]);
  });

  it("closes a group of only an agent's tabs without offering it back", async () => {
    const result = await run({}, "close", "group:docs");

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toMatchInlineSnapshot(`
      "Closed the tab group "Launch plan" instrument://group/group:docs, its 5 tabs.
      "
    `);
  });

  it("passes on the window's refusal of a group it does not have", async () => {
    const result = await run({}, "close", "group:gone");

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toBe(
      "instrument window: no tab group group:gone is open.\n",
    );
  });
});

describe("window group, move, history and restore", () => {
  it("makes a group of tabs and names it by its link", async () => {
    const result = await run(
      {},
      "group",
      "tab_docs",
      "instrument://tab/tab_hn",
    );

    expect(result.exitCode).toBe(0);
    expect(asked[0]?.action).toEqual({
      kind: "groupTabs",
      tabIds: ["tab_docs", "tab_hn"],
    });
    expect(result.stdout).toMatchInlineSnapshot(`
      "Made the tab group "Launch plan" instrument://group/group:docs of tab_docs, tab_hn; the window stays on the group it shows.
      "
    `);
  });

  it("tells the task working in a tab moved to another group, and only then", async () => {
    const session = StoreId.newSessionId();
    holders.set(pageTab, { id: "t1", session, title: "Read the page" });
    closedByChat.length = 0;

    const beside = await run({}, "move", pageTab, "--side", "left");
    expect(closedByChat).toEqual([]);
    const moved = await run({}, "move", pageTab, "--group", "meeting notes");

    expect([beside.stdout, moved.stdout].join("").replaceAll(pageTab, "<page>"))
      .toMatchInlineSnapshot(`
      "Moved <page>: showing on the right side, beside you.
      Moved <page> into the tab group "Meeting notes" instrument://group/group:notes; the window shows another group, so they are out of sight. Task t1 ("Read the page") was working in it; its next browser command tells it so.
      "
    `);
    expect(closedByChat).toEqual([
      { id: pageTab, reason: "movedOut", session },
    ]);
  });

  it("tells the task working in a tab put in a new group", async () => {
    const session = StoreId.newSessionId();
    holders.set(pageTab, { id: "t1", session, title: "Read the page" });
    closedByChat.length = 0;

    const result = await run({}, "group", pageTab, "tab_docs");

    expect(pinnedList(result.stdout)).toMatchInlineSnapshot(`
      "Made the tab group "Launch plan" instrument://group/group:docs of <page>, tab_docs; the window stays on the group it shows. Tab <page>: Task t1 ("Read the page") was working in it; its next browser command tells it so.
      "
    `);
    expect(closedByChat).toEqual([
      { id: pageTab, reason: "movedOut", session },
    ]);
  });

  it("moves tabs into a group named by its name", async () => {
    const result = await run({}, "move", "tab_ex", "--group", "meeting notes");

    expect(result.exitCode).toBe(0);
    expect(asked[1]?.action).toEqual({
      group: "group:notes",
      kind: "moveTabs",
      tabIds: ["tab_ex"],
    });
    expect(result.stdout).toMatchInlineSnapshot(`
      "Moved tab_ex into the tab group "Meeting notes" instrument://group/group:notes; the window shows another group, so they are out of sight.
      "
    `);
  });

  it("puts tabs on a side and beside a tab, and joins sides", async () => {
    const results = [
      await run({}, "move", "tab_hn", "--side", "right"),
      await run(
        {},
        "move",
        "tab_ex",
        "instrument://tab/tab_hn",
        "--after",
        "tab_notes",
      ),
      await run(
        {},
        "move",
        "tab_hn",
        "--group",
        "Meeting notes",
        "--before",
        "tab_ex",
      ),
      await run({}, "join", "Meeting notes"),
      await run({}, "join"),
      await run({}, "move", "tab_hn"),
      await run({}, "move", "tab_hn", "--side", "top"),
      await run({}, "move", "tab_hn", "--side", "left", "--after", "tab_ex"),
    ];

    expect(
      asked.map(({ action }) => action).filter(({ kind }) => kind !== "list"),
    ).toMatchInlineSnapshot(`
      [
        {
          "kind": "moveTabs",
          "side": "right",
          "tabIds": [
            "tab_hn",
          ],
        },
        {
          "kind": "moveTabs",
          "place": {
            "anchor": "tab_notes",
            "where": "after",
          },
          "tabIds": [
            "tab_ex",
            "tab_hn",
          ],
        },
        {
          "group": "group:notes",
          "kind": "moveTabs",
          "place": {
            "anchor": "tab_ex",
            "where": "before",
          },
          "tabIds": [
            "tab_hn",
          ],
        },
        {
          "group": "group:notes",
          "kind": "joinSides",
        },
        {
          "group": "group_a",
          "kind": "joinSides",
        },
      ]
    `);
    expect(
      results.map(({ exitCode, stderr, stdout }) => ({
        exitCode,
        said: stderr || stdout,
      })),
    ).toMatchInlineSnapshot(`
      [
        {
          "exitCode": 0,
          "said": "Moved tab_hn: in the tab group "Meeting notes" instrument://group/group:notes, showing on the right side; the window shows another tab group now, so it is not on screen.
      ",
        },
        {
          "exitCode": 0,
          "said": "Moved tab_ex: in the tab group "Meeting notes" instrument://group/group:notes, hidden on the right side, behind news.ycombinator.com; the window shows another tab group now, so it is not on screen.
      Moved tab_hn: in the tab group "Meeting notes" instrument://group/group:notes, showing on the right side; the window shows another tab group now, so it is not on screen.
      ",
        },
        {
          "exitCode": 0,
          "said": "Moved tab_hn: in the tab group "Meeting notes" instrument://group/group:notes, showing on the right side; the window shows another tab group now, so it is not on screen.
      ",
        },
        {
          "exitCode": 0,
          "said": "Joined the sides of the tab group "Meeting notes" instrument://group/group:notes. The window shows another tab group now, so none of this is on screen. This group shows: [chat] Meeting notes on the left; news.ycombinator.com on the right.
      ",
        },
        {
          "exitCode": 0,
          "said": "Joined the sides of the tab group "Prices" instrument://group/group_a. Showing: you on the left; zendesk.com/pricing on the right, beside you.
      ",
        },
        {
          "exitCode": 1,
          "said": "instrument window: move needs the group to move them into (instrument window move <tab id>... --group <group>), or --side, --before or --after.
      ",
        },
        {
          "exitCode": 1,
          "said": "instrument window: side: Invalid option: expected one of "left"|"right"
      ",
        },
        {
          "exitCode": 1,
          "said": "instrument window: move takes one of --side, --before and --after; a tab is put on the side of the tab it goes beside.
      ",
        },
      ]
    `);
  });

  it("puts a group, or tabs, in a new window", async () => {
    const results = [
      await run({}, "new", "Meeting notes"),
      await run({}, "new", "tab_hn", "instrument://tab/tab_ex"),
      await run({}, "new", "tab_hn", "Meeting notes"),
    ];
    expect(
      asked.map(({ action }) => action).filter(({ kind }) => kind !== "list"),
    ).toEqual([
      { group: "group:notes", kind: "newWindow", tabIds: [] },
      { kind: "newWindow", tabIds: ["tab_hn", "tab_ex"] },
    ]);
    expect(results.map(({ stderr, stdout }) => stderr || stdout))
      .toMatchInlineSnapshot(`
      [
        "Opened a new window on the tab group instrument://group/group:notes.
      ",
        "Opened a new window on the tab group instrument://group/group:new.
      ",
        "instrument window: new takes one tab group, or tabs by their ids.
      ",
      ]
    `);
  });

  it("opens no window in a turn the user did not start, nor for a task", async () => {
    personsTurn = false;
    const woken = await run({}, "new", "tab_hn");
    personsTurn = true;
    const task = await run({ role: "task" }, "new", "tab_hn");
    expect(asked).toEqual([]);
    expect([woken, task].map(({ exitCode, stderr }) => ({ exitCode, stderr })))
      .toMatchInlineSnapshot(`
      [
        {
          "exitCode": 1,
          "stderr": "instrument window: a new window opens only in a turn the user started, when their message asks for one, and something else has woken you since theirs. Leave the window as it is.
      ",
        },
        {
          "exitCode": 1,
          "stderr": "instrument window: only the chat changes the window. To open a page to work in, use \`agent-browser tab new <url>\`; say in your report what the chat should show.
      ",
        },
      ]
    `);
  });

  it("pins, unpins and places groups by name", async () => {
    const results = [
      await run({}, "pin", "Meeting notes", "group:docs"),
      await run({}, "unpin", "group:docs"),
      await run({}, "place", "Meeting notes", "--after", "group:docs"),
      await run({}, "place", "Meeting notes"),
    ];
    expect(results.map(({ stderr, stdout }) => stdout + stderr))
      .toMatchInlineSnapshot(`
        [
          "Pinned the tab group "Meeting notes" instrument://group/group:notes.
        The tab group "Launch plan" instrument://group/group:docs is already pinned.
        ",
          "Unpinned the tab group "Launch plan" instrument://group/group:docs.
        ",
          "Placed the tab group "Meeting notes" instrument://group/group:notes just below "Launch plan" instrument://group/group:docs.
        ",
          "instrument window: place takes one of --before and --after: instrument window place <group> --before <group>.
        ",
        ]
      `);
  });

  it("names a group, finds it by its name, and takes the name off", async () => {
    const results = [
      await run({}, "name", "Meeting notes", "Side   panel"),
      await run({}, "pin", "launch PLAN"),
      await run({}, "name", "group:docs", "--clear"),
      await run({}, "name", "group:docs"),
    ];
    expect(
      asked
        .map(({ action }) => action)
        .filter((action) => action.kind === "nameGroup"),
    ).toEqual([
      { group: "group:notes", kind: "nameGroup", name: "Side panel" },
      { group: "group:docs", kind: "nameGroup" },
    ]);
    expect(results.map(({ stderr, stdout }) => stdout + stderr))
      .toMatchInlineSnapshot(`
        [
          "Named the tab group "Meeting notes" instrument://group/group:notes "Side panel"; a link or \`--group\` that names "Side panel" opens into it.
        ",
          "The tab group "Launch plan" instrument://group/group:docs is already pinned.
        ",
          "Took the name off the tab group "Launch plan" instrument://group/group:docs.
        ",
          "instrument window: name takes a name or --clear: instrument window name <group> '<name>', or instrument window name <group> --clear.
        ",
        ]
      `);
  });

  it("puts a group under a project by its name, and takes it out", async () => {
    const results = [
      await run({}, "project", "launch", "Meeting notes"),
      await run({}, "project", "project_launch", "group:docs"),
      await run({}, "project", "none", "launch plan"),
      await run({}, "project", "Nope", "group:docs"),
      await run({}, "project", "Launch"),
    ];
    expect(
      asked
        .map(({ action }) => action)
        .filter((action) => action.kind === "setGroupProject"),
    ).toEqual([
      {
        group: "group:notes",
        kind: "setGroupProject",
        project: "project_launch",
      },
      { group: "group:docs", kind: "setGroupProject" },
    ]);
    expect(results.map(({ stderr, stdout }) => stdout + stderr))
      .toMatchInlineSnapshot(`
        [
          "Put the tab group "Meeting notes" instrument://group/group:notes under Launch in the sidebar.
        ",
          "The tab group "Launch plan" instrument://group/group:docs is already under Launch.
        ",
          "Took the tab group "Launch plan" instrument://group/group:docs out of its project in the sidebar.
        ",
          "instrument window: no project named "Nope", so no group moved. \`instrument projects list\` names them.
        ",
          "instrument window: project needs a tab group (instrument window project <project> <group>...).
        ",
        ]
      `);
  });

  it("lists History newest first, the closed entries by the id restore takes", async () => {
    personData = RECORDED_HISTORY;
    const lastVisit = Date.now() - 60_000;
    recordActions([
      [lastVisit - 60_000, { kind: "folder", path: "/Users/me/Taxes" }],
      [lastVisit, { kind: "page", url: "https://example.com/" }],
    ]);
    onTestFinished(forgetRecordedActions);

    const result = await run({}, "history", "--limit", "2");

    expect(result.exitCode).toBe(0);
    // The person's own places go with the ask, so the app reads none back.
    expect(asked[0]?.action).toEqual({
      kind: "history",
      limit: 3,
      visited: {
        actions: [
          {
            at: new Date(lastVisit).toISOString(),
            kind: "page",
            url: "https://example.com/",
          },
          {
            at: new Date(lastVisit - 60_000).toISOString(),
            kind: "folder",
            path: "/Users/me/Taxes",
          },
        ],
        isComplete: true,
      },
    });
    expect(result.stderr).toBe("");
    expect(result.stdout).toMatchInlineSnapshot(`
      "tab_closed1  2026-11-15T09:30:00.000Z  closed tab group: Trip planning (3 tabs)
      2026-11-15T09:20:00.000Z  visited: Example Domain (example.com)  https://example.com/
      "
    `);
  });

  it("says when History has more rows than the limit", async () => {
    const result = await run({}, "history", "--limit", "1");

    expect(result.stdout.trim().split("\n")).toHaveLength(1);
    expect(result.stderr).toBe(
      "Showing the first 1 rows; there are more. --limit 5 shows more of them.\n",
    );
  });

  it("lists only what was closed while the user keeps their history from chats", async () => {
    preferences = { ...PERSON_ALLOWS, mayShareActions: () => false };
    const refused = await run({}, "history");
    const closed = await run({}, "history", "--closed");
    const onSite = await run({}, "history", "--site", "example.com");

    expect(refused.exitCode).toBe(1);
    expect(onSite.exitCode).toBe(1);
    expect(closed.exitCode).toBe(0);
    expect(refused.stderr).toMatchInlineSnapshot(`
      "instrument window: the user turned off "Share recent activity with chats" in Settings › History, so what they do in the app is not shared. They can turn it back on there. \`instrument window history --closed\` still lists what was closed.
      "
    `);
  });

  it("restores a closed entry by its id", async () => {
    const result = await run({}, "restore", "tab_closed1");

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toMatchInlineSnapshot(`
      "Restored tab_closed1. Tab tab_back: showing on the right side, beside you.
      "
    `);
  });

  it("asks for a restore as the user's own in a turn they started, and as an agent's otherwise", async () => {
    await run({}, "restore", "tab_closed1");
    personsTurn = false;
    await run({}, "restore", "tab_closed1");

    expect(
      asked.flatMap(({ action }) =>
        action.kind === "reopenClosed" ? [action] : [],
      ),
    ).toEqual([
      { entry: "tab_closed1", isPersonsTurn: true, kind: "reopenClosed" },
      { entry: "tab_closed1", kind: "reopenClosed" },
    ]);
  });

  it("links the group of a restore that is not on screen", async () => {
    personsTurn = false;
    ownOutOfSight = "minimized";

    const result = await run({}, "restore", "tab_closed1");

    // The exact words the model reads, so review shows a change to them.
    expect(result.stdout).toMatchInlineSnapshot(`
      "Restored tab_closed1. Tab tab_back: showing on the right side, beside you; the window is minimized, so it is not on screen. Only the user puts the tab group on screen: link it in your reply (instrument://group/group_a), which takes them there when clicked.
      "
    `);
  });

  it("gives the link of a restore's group once where its line names the group", async () => {
    personsTurn = false;
    ownOutOfSight = "minimized";

    const result = await run({}, "restore", "tab_closed2");

    // The exact words the model reads, so review shows a change to them.
    expect(result.stdout).toMatchInlineSnapshot(`
      "Restored tab_closed2. As tabs tab_b1, tab_b2 in the tab group "Prices" instrument://group/group_a; the window is minimized, so they are out of sight. Only the user puts the tab group on screen: link it in your reply, which takes them there when clicked.
      "
    `);
  });

  it("names the tabs a restore brought back and whether they are on screen", async () => {
    const result = await run({}, "restore", "tab_closed2");

    expect(result.stdout).toMatchInlineSnapshot(`
      "Restored tab_closed2. As tabs tab_b1, tab_b2 in the tab group "Prices" instrument://group/group_a; it is on screen.
      "
    `);
  });

  it("says a group tabs moved into is on screen", async () => {
    const result = await run({}, "move", "tab_ex", "--group", "group_a");

    expect(result.stdout).toMatchInlineSnapshot(`
      "Moved tab_ex into the tab group "Prices" instrument://group/group_a; it is on screen.
      "
    `);
  });

  it("shows the page it waits on and says where it stands", async () => {
    const result = await run(
      {},
      "wait",
      pageTab,
      "--title",
      "Log in",
      "--reason",
      "Only you can sign in.",
    );

    expect(result.exitCode).toBe(0);
    expect(asked.map(({ action }) => action.kind)).toEqual([
      "list",
      "show",
      "list",
    ]);
    expect(raised).toHaveLength(1);
    expect(pinnedList(result.stdout)).toMatchInlineSnapshot(`
      "Brought up tab <page> ("Suite plans") with a card above the reply box titled "Log in", your reason, Done and Skip. Tab <page>: showing on the right side, beside you. Your turn ends here; their answer wakes you.
      "
    `);
  });

  it("leaves the page it waits on behind the tab the user is working in, and still raises the card", async () => {
    unshownTabs.add(fileTab);

    const result = await run(
      {},
      "wait",
      fileTab,
      "--title",
      "Log in",
      "--reason",
      "Only you can sign in.",
    );

    expect(result.exitCode).toBe(0);
    expect(raised).toHaveLength(1);
    // The exact words the model reads, so review shows a change to them.
    expect(result.stdout.replaceAll(fileTab, "<file>")).toMatchInlineSnapshot(`
      "Left tab <file> ("Report") behind the tab the user is working in, with a card above the reply box titled "Log in", your reason, Show page, Done and Skip. Tab <file>: hidden on the right side, beside you, behind zendesk.com/pricing, since the user is working on that side. Your turn ends here; their answer wakes you.
      "
    `);
  });

  it.each([
    { check: "the page itself", documentId: 7 },
    { check: "a puzzle over the page", documentId: undefined },
  ])("watches a human check that is $check", async ({ documentId }) => {
    watchedChecks.length = 0;
    const url = "https://www.zendesk.com/pricing/";
    browser.humanCheck = () =>
      Promise.resolve({
        ...(documentId !== undefined && { documentId }),
        reason: "challenge",
        url,
      });

    const result = await run(
      {},
      "wait",
      pageTab,
      "--title",
      "Confirm you're human",
      "--reason",
      "The site checks for a person.",
    );

    const isWatched = documentId !== undefined;
    expect(watchedChecks).toEqual(
      isWatched
        ? [{ check: { documentId, url }, targetId: expect.any(String) }]
        : [],
    );
    expect(result.stdout.trimEnd()).toMatch(
      isWatched
        ? /their answer wakes you, and so does the human check there being passed, which closes the card\.$/
        : /their answer wakes you\.$/,
    );
  });

  it("raises no card when the window would not show the page", async () => {
    refusedShows.add(pageTab);

    const result = await run(
      {},
      "wait",
      pageTab,
      "--title",
      "Log in",
      "--reason",
      "Only you can sign in.",
    );

    expect(result.exitCode).toBe(1);
    expect(raised).toEqual([]);
    expect(result.stderr.replaceAll(pageTab, "<page>")).toMatchInlineSnapshot(`
      "instrument window: tab <page> could not be shown, so no card was raised: tab <page> is in a window that is closing.
      "
    `);
  });

  it.each([
    { owner: "this chat", shows: true },
    { owner: "another chat", shows: false },
  ])(
    "gives a page with no tab of $owner its tab to wait on only when it is this chat's",
    async ({ owner, shows }) => {
      const signIn = StoreId.TabSchema.parse("tab_01M8FKN7EM04DCR24XDM65DP1K");
      browser = {
        ...browser,
        getTargetAddress: () => "https://example.com/login",
        listTargets: () =>
          Promise.resolve([
            {
              id: browserTargetOf(signIn),
              title: "Sign in",
              type: "page",
              url: "https://example.com/login",
            },
          ]),
      };
      tabless.keep({
        chatId:
          owner === "this chat" ? chatId : ChatIdSchema.parse("other-chat"),
        tabId: signIn,
      });

      const result = await run(
        {},
        "wait",
        signIn,
        "--title",
        "Confirm you're human",
        "--reason",
        "The site checks for a person.",
      );

      expect(result.exitCode).toBe(shows ? 0 : 1);
      expect(raised).toHaveLength(shows ? 1 : 0);
      expect(
        tabless.tablessPages.list().some(({ tabId }) => tabId === signIn),
      ).toBe(!shows);
      expect(
        (shows ? result.stdout : result.stderr).replaceAll(signIn, "<page>"),
      ).toContain(
        shows
          ? `Brought up tab <page> ("Sign in")`
          : "no tab <page> in this chat.",
      );
    },
  );

  it("passes on the window's refusal of an id History does not have", async () => {
    const result = await run({}, "restore", "tab_nope");

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("nothing in History is tab_nope");
  });
});

describe("sites", () => {
  /** What the app reads of its browser: a site used, one visited only by an agent, one only keeping data, and two that only set cookies from other sites' pages. */
  const SITES: BrowserSiteRead[] = [
    {
      cookies: 4,
      hosts: ["ads.example"],
      site: "ads.example",
      siteData: [],
      usedAt: Date.UTC(2026, 10, 27, 9, 0),
      visits: { agent: 0, user: 0 },
    },
    {
      cookies: 12,
      hosts: ["app.tasky.example", "tasky.example"],
      site: "tasky.example",
      siteData: ["IndexedDB", "Local Storage"],
      usedAt: Date.UTC(2026, 10, 26, 18, 5),
      visits: { agent: 3, user: 41 },
    },
    {
      cookies: 0,
      hosts: ["notes.example"],
      site: "notes.example",
      siteData: ["Local Storage"],
      visits: { agent: 0, user: 0 },
    },
    {
      cookies: 2,
      hosts: ["docs.example.org"],
      site: "example.org",
      siteData: [],
      usedAt: Date.UTC(2026, 10, 27, 8, 30),
      visits: { agent: 2, user: 0 },
    },
    {
      cookies: 1,
      hosts: [],
      site: "pixel.example",
      siteData: [],
      visits: { agent: 0, user: 0 },
    },
  ];
  let sites: BrowserSiteRead[];
  beforeEach(async () => {
    sites = SITES;
    const api = {
      auth: { kind: "none" },
      type: "api",
      url: "https://api.tasky.example/v0",
    };
    await seedApp("tasky-work", { name: "Tasky", setup: api });
    await seedApp("tasky", {
      name: "Tasky",
      setup: { type: "web", url: "https://tasky.example/" },
    });
    // The same app's API, on the same site.
    await seedApp("tasky.api", { name: "Tasky", setup: api });
    // On another site whose name ends the same, and on none the browser has.
    await seedApp("nottasky", {
      name: "Not Tasky",
      setup: { type: "web", url: "https://nottasky.example/" },
    });
    personData = { readBrowserSites: () => Promise.resolve(sites) };
  });
  afterEach(async () => {
    personData = {};
    await forgetApps();
  });

  it("lists the sites used, most recently first, and how many only set cookies", async () => {
    const result = await run({ role: "task" }, "sites");

    expect(result.exitCode).toBe(0);
    expect(asked).toEqual([]);
    expect(result.stdout).toMatchInlineSnapshot(`
      "2 more sites only set cookies from other sites' pages; \`instrument window sites --all\` lists them.
      A cookie is not a sign-in: open a site to see whether it is signed in.
      site           cookies  last used          visits user/agent  site data                 set up as
      example.org    2        2026-11-27T08:30Z  0/2                -
      tasky.example  12       2026-11-26T18:05Z  41/3               IndexedDB, Local Storage  tasky
      notes.example  0        -                  0/0                Local Storage
      "
    `);
  });

  it("lists every site with --all", async () => {
    const result = await run({}, "sites", "--all");

    expect(result.stdout).toMatchInlineSnapshot(`
      "A cookie is not a sign-in: open a site to see whether it is signed in.
      site           cookies  last used          visits user/agent  site data                 set up as
      ads.example    4        2026-11-27T09:00Z  0/0                -
      example.org    2        2026-11-27T08:30Z  0/2                -
      tasky.example  12       2026-11-26T18:05Z  41/3               IndexedDB, Local Storage  tasky
      notes.example  0        -                  0/0                Local Storage
      pixel.example  1        -                  0/0                -
      "
    `);
  });

  it("gives the sites and how many it left out as JSON", async () => {
    const result = await run({}, "sites", "--json");

    const answer = JSON.parse(result.stdout) as {
      cookieOnly: number;
      sites: BrowserSite[];
    };
    expect(answer.cookieOnly).toBe(2);
    expect(answer.sites.map((site) => site.site)).toEqual([
      "example.org",
      "tasky.example",
      "notes.example",
    ]);
  });

  it("refuses while the user keeps their history from chats", async () => {
    preferences = { ...PERSON_ALLOWS, mayShareActions: () => false };
    const result = await run({}, "sites");

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toMatchInlineSnapshot(`
      "instrument window: the user turned off "Share recent activity with chats" in Settings › History, so what they do in the app is not shared. They can turn it back on there.
      "
    `);
  });

  it("says when there is no site, or only sites that set cookies from other sites' pages", async () => {
    const results = [];
    for (const read of [[], SITES.slice(0, 1)]) {
      sites = read;
      results.push(await run({}, "sites"));
    }

    expect(results.map(({ stdout }) => stdout)).toMatchInlineSnapshot(`
      [
        "The in-app browser has no cookies, site data or visits yet.
      ",
        "No site was visited or keeps site data; 1 site only set cookies from other sites' pages, which \`instrument window sites --all\` lists.
      ",
      ]
    `);
  });
});

describe("history --site", () => {
  const PAGES: HistoryAction[] = [
    {
      at: "2026-11-27T09:40:00.000Z",
      kind: "page",
      title: "Today",
      url: "https://app.tasky.example/today",
    },
    {
      at: "2026-11-27T09:30:00.000Z",
      kind: "page",
      url: "https://www.example.org/news",
    },
    {
      at: "2026-11-27T09:20:00.000Z",
      kind: "file",
      path: "/Users/me/Instrument/report.md",
    },
    {
      at: "2026-11-27T09:10:00.000Z",
      kind: "page",
      title: "Tasky",
      url: "https://tasky.example/",
    },
    {
      at: "2026-11-27T09:00:00.000Z",
      kind: "page",
      title: "Not Tasky",
      url: "https://nottasky.example/",
    },
  ];
  beforeEach(() => {
    personData = {
      readPersonHistory: ({ limit }) => Promise.resolve(PAGES.slice(0, limit)),
    };
  });

  it.each([["tasky.example"], ["https://www.tasky.example/pricing"]])(
    "lists only the pages on the site and the hosts under it, named as %s",
    async (site) => {
      const result = await run({}, "history", "--site", site);

      expect(result.exitCode).toBe(0);
      expect(asked).toEqual([]);
      expect(result.stdout).toMatchInlineSnapshot(`
        "2026-11-27T09:40:00.000Z  visited: Today (app.tasky.example)  https://app.tasky.example/today
        2026-11-27T09:10:00.000Z  visited: Tasky (tasky.example)  https://tasky.example/
        "
      `);
    },
  );

  it("names a page with no title by its address, and says when the site has none", async () => {
    const results = [
      await run({}, "history", "--site", "example.org", "--limit", "1"),
      await run({}, "history", "--site", "elsewhere.example"),
      await run({}, "history", "--site", "tasky.example", "--closed"),
    ];

    expect(results.map(({ stderr, stdout }) => stdout + stderr))
      .toMatchInlineSnapshot(`
      [
        "2026-11-27T09:30:00.000Z  visited: www.example.org/news (example.org)  https://www.example.org/news
      ",
        "No page on elsewhere.example in History.
      ",
        "instrument window: history takes --closed or --site, not both: instrument window history --site <site>.
      ",
      ]
    `);
  });

  it("reads History further back only while short of pages on the site, never past its newest 10000", async () => {
    const page = (minutesAgo: number, url: string): HistoryAction => ({
      at: new Date(Date.UTC(2026, 10, 27) - minutesAgo * 60_000).toISOString(),
      kind: "page",
      url,
    });
    const rows = Array.from({ length: 20_000 }, (_, index) =>
      page(index, `https://other.example/${index.toString()}`),
    );
    rows.splice(0, 0, page(0, "https://tasky.example/a"));
    rows.splice(3000, 0, page(3000, "https://tasky.example/b"));
    rows.splice(15_000, 0, page(15_000, "https://tasky.example/c"));
    const limits: (number | undefined)[] = [];
    personData = {
      readPersonHistory: ({ limit }) => {
        limits.push(limit);
        return Promise.resolve(rows.slice(0, limit));
      },
    };

    const result = await run(
      {},
      "history",
      "--site",
      "tasky.example",
      "--limit",
      "3",
    );

    expect(result.stdout.trim().split("\n")).toHaveLength(2);
    expect(limits).toEqual([40, 80, 160, 320, 640, 1280, 2560, 5120, 10_000]);
  });
});

describe("in a task", () => {
  it.each([["list"], ["read", "tab_known"]])(
    "reads the window: %j",
    async (...args) => {
      const result = await run({ role: "task" }, ...args);

      expect(result.exitCode).toBe(0);
      expect(asked.at(-1)?.action.kind).toBe(args[0]);
    },
  );

  it.each([
    ["show", "https://example.com/"],
    ["show", "tab_known"],
    ["show", "https://example.com/", "--in", "tab_known"],
    ["close", "tab_known"],
    ["back", "tab_known"],
    ["group", "tab_known"],
    ["move", "tab_known", "--group", "group:docs"],
    ["restore", "tab_closed1"],
  ])("changes nothing, and says what to do instead: %j", async (...args) => {
    const result = await run({ role: "task" }, ...args);

    expect(result.exitCode).toBe(1);
    expect(asked).toEqual([]);
    expect(raised).toEqual([]);
    expect(result.stderr).toMatchInlineSnapshot(`
      "instrument window: only the chat changes the window. To open a page to work in, use \`agent-browser tab new <url>\`; say in your report what the chat should show.
      "
    `);
  });
});
