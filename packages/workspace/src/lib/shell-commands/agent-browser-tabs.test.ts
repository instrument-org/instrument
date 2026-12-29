import { createMemoryAppsConfig } from "../apps/memory-config";
import { createCommandContext, EMPTY_BYTES, InMemoryFs } from "just-bash";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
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
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { type TabAsk, type WindowTabAnswer } from "../../schemas/window-tab";
import { type ChatId, ChatIdSchema } from "../../schemas/chat-id";
import {
  agentBrowserRuns,
  answerAgentBrowser,
} from "../../test/helpers/agent-browser-runs";
import { chatFor } from "../../test/helpers/chat-record";
import { chatTaskFor } from "../../test/helpers/chat-task";
import { servicesOverPort } from "../../test/helpers/services-over-port";
import { createStubBrowserConfig } from "../../test/helpers/stub-browser-config";
import { createMockChatConfigForDir } from "../../test/helpers/mock-chat-config";
import {
  type BrowserConfig,
  type BrowserTargetId,
  BrowserTargetIdSchema,
  browserTargetOf,
} from "../../types";
import { sessionLayout } from "../session-layout";
import { getChatState, setChatState } from "../chat-record";
import { chatDir } from "../record-folders";
import { notePageDownload } from "../chat/page-downloads";
import { notePageOpenedTab } from "../chat/popup-tabs";
import { noteTabCommand, registerTabCloser } from "../tab-activity";
import { type TabHost } from "../tab-host";
import { beginTurn, endTurn } from "../turn-context";
import { createAgentBrowserCommand } from "./agent-browser";
import { installReporter } from "../reporter";
import { usePlaces } from "../../test/helpers/use-places";
import { createMockServices } from "../../test/helpers/mock-services";

const apps = createMemoryAppsConfig();

vi.mock("execa");
// The pages the chat's records count each command as having been on.
const visited: string[][] = [];
vi.mock(import("../browser-state"), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    recordVisitedHosts: (visit) => {
      visited.push(visit.urls);
      return original.recordVisitedHosts(visit);
    },
  };
});
vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return { ...actual, spawn: vi.fn(actual.spawn) };
});

const CHAT_SESSION = StoreId.SessionSchema.parse(
  "ses_01M3AX9RF3C2E9RTATMB602W0B",
);
// A chat of its own per test: a store handle is kept per record id, and
// each test's workspace is a folder of its own.
let counter = 0;
let CHAT_ID = ChatIdSchema.parse("2026-09-26-conversation");
/** The task, a session in the chat's store. */
let TASK_SESSION = StoreId.newSessionId();

let rootDir: string;
let live: Set<BrowserTargetId>;
/** The tab each page draws, by the page's id, where the tab's own id is another: a tab on an HTML file. */
let drawnFor: Map<BrowserTargetId, string>;
/** The address each page is at, by the page's id, where it is not https://example.com/. */
let urlOf: Map<BrowserTargetId, string>;
let asks: { group?: ChatId; show: boolean }[];
/** The browser and the window's tabs a command has: a page is there while it is among the test's `live` ones. */
let browser: BrowserConfig;
let tabHost: TabHost;
const services = createMockServices({
  apps,
  get browser() {
    return browser;
  },
  get tabHost() {
    return tabHost;
  },
});

const ctx = createCommandContext({
  cwd: "/",
  env: new Map<string, string>(),
  fs: new InMemoryFs(),
  stdin: EMPTY_BYTES,
});

/** A window: answers each page it is asked for with a tab of its own. */
function windowSays(ask: TabAsk): undefined | WindowTabAnswer {
  // The chat's tabs are the pages with a guest up.
  if (ask.action.kind === "list") {
    return {
      pages: [...live].map((id) => ({
        id: drawnFor.get(id) ?? id,
        targetId: id,
        title: "Example",
        url: urlOf.get(id) ?? "https://example.com/",
      })),
    };
  }
  if (ask.action.kind !== "open" || ask.action.target.kind !== "page") {
    return undefined;
  }
  asks.push({
    show: ask.action.show,
    ...(ask.chatId ? { group: ask.chatId } : {}),
  });
  return { tabId: StoreId.newSessionId() };
}

async function run(
  args: string[],
  sessionId = TASK_SESSION,
  chatId: ChatId = CHAT_ID,
) {
  await answerAgentBrowser({ exitCode: 0, stderr: "", stdout: "" });
  return createAgentBrowserCommand({
    chatId,
    layout: await sessionLayout({ chatId, sessionId }),
    services,
    sessionId,
  }).execute(args, ctx);
}

async function spawnedCdpUrl() {
  return JSON.stringify((await agentBrowserRuns()).at(-1)?.env);
}

beforeEach(async () => {
  rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "agent-browser-tabs-"));
  createMockChatConfigForDir(path.join(rootDir, "tasks", "unused"), {
    unplaced: true,
  });
  usePlaces({
    chatsDir: AbsolutePathSchema.parse(
      path.join(path.join(rootDir, "workspace"), "chats"),
    ),
    rootDir: WorkspaceDirSchema.parse(path.join(rootDir, "workspace")),
  });
  counter += 1;
  CHAT_ID = ChatIdSchema.parse(`2026-09-26-conversation-${counter}`);
  await chatFor(CHAT_SESSION, CHAT_ID);
  TASK_SESSION = await chatTaskFor(CHAT_ID, { title: "Read the page" });
  live = new Set();
  drawnFor = new Map();
  urlOf = new Map();
  asks = [];
  browser = {
    ...createStubBrowserConfig(),
    getTargetMeta: (targetId) =>
      live.has(targetId)
        ? { partitionDir: AbsolutePathSchema.parse(rootDir) }
        : null,
  };
  tabHost = { tabs: tabsAnswering(windowSays) };
});

afterEach(async () => {
  vi.resetAllMocks();
  await fs.rm(rootDir, { force: true, recursive: true });
});

describe("a chat", () => {
  it("browses in the chat's tabs, through its own browser", async () => {
    const result = await run(["open", "https://example.com"], CHAT_SESSION);

    expect(result.exitCode).toBe(0);
    expect(await spawnedCdpUrl()).toContain(
      `/devtools/task/${CHAT_ID}/${CHAT_SESSION}`,
    );
    expect(asks).toEqual([]);
  });
});

describe("a tab on an HTML file", () => {
  /** A tab on a file, by its own id, drawn by a page under another id, which the task drove. */
  function fileTab() {
    const tabId = StoreId.newTabId();
    const page = browserTargetOf(StoreId.newTabId());
    live.add(page);
    drawnFor.set(page, tabId);
    // The bridge names the tab and its page with every command.
    noteTabCommand(
      browser,
      { tabId, targetId: page },
      { chatId: CHAT_ID, sessionId: TASK_SESSION },
      Date.now() + 60_000,
    );
    return { page, tabId };
  }

  it("is named by the tab's id when someone else used it", async () => {
    const { page, tabId } = fileTab();
    noteTabCommand(
      browser,
      { tabId, targetId: page },
      { chatId: CHAT_ID, sessionId: CHAT_SESSION },
      Date.now() + 90_000,
    );
    noteTabCommand(
      browser,
      { tabId, targetId: page },
      { chatId: CHAT_ID, sessionId: TASK_SESSION },
      Date.now() + 120_000,
    );

    const result = await run(["snapshot", "-i"]);

    expect(result.stdout).toContain(
      `Tab ${tabId} was used since your last command in it, by the chat`,
    );
    expect(result.stdout).not.toContain(page);
  });

  it("is named by the tab's id when its page opens a popup", async () => {
    const { page, tabId } = fileTab();
    const popup = StoreId.newTabId();
    notePageOpenedTab({
      browser,
      from: page,
      tabHost,
      tabId: popup,
      url: "https://help.example/",
    });

    const result = await run(["click", "@e4"]);

    expect(result.stdout).toContain(
      `The page in tab ${tabId} opened https://help.example/ as a popup`,
    );
    expect(result.stdout).not.toContain(page);
  });

  it("is named by the tab's id when its page downloads a file", async () => {
    const { page, tabId } = fileTab();
    notePageDownload(page, "d1", {
      path: path.join(rootDir, "report.csv"),
      state: "completed",
    });

    const result = await run(["click", "@e4"]);

    expect(result.stdout).toContain(`The page in tab ${tabId} downloaded`);
    expect(result.stdout).not.toContain(page);
  });

  it("is switched to by its page's id, which earlier builds named it by", async () => {
    const { page, tabId } = fileTab();
    await answerAgentBrowser((given) => ({
      exitCode: 0,
      stderr: "",
      stdout: given.includes("--json")
        ? JSON.stringify({
            data: { tabs: [{ active: true, tabId: "t1", targetId: tabId }] },
            success: true,
          })
        : "",
    }));

    await createAgentBrowserCommand({
      chatId: CHAT_ID,
      layout: await sessionLayout({ chatId: CHAT_ID, sessionId: TASK_SESSION }),
      services,
      sessionId: TASK_SESSION,
    }).execute(["tab", page], ctx);

    const ran = (await agentBrowserRuns()).map(({ args }) =>
      args.slice(args.indexOf("tab")).join(" "),
    );
    expect(ran).toContain("tab t1");
    expect(ran.some((each) => each.includes(page))).toBe(false);
  });
});

describe("a task's tab", () => {
  it("connects a task to its browser, which opens a tab on demand", async () => {
    const result = await run(["open", "https://example.com"]);

    expect(result.exitCode).toBe(0);
    // The task's whole browser, not one page of it.
    expect(await spawnedCdpUrl()).toContain(
      `/devtools/task/${CHAT_ID}/${TASK_SESSION}`,
    );
    // Nothing is opened before agent-browser asks the browser for a page.
    expect(asks).toEqual([]);
  });

  it("ends a result with who else used a tab it drove since its last command there", async () => {
    const shared = browserTargetOf(StoreId.newTabId());
    live.add(shared);
    const at = Date.now();
    noteTabCommand(
      browser,
      { tabId: shared, targetId: shared },
      { chatId: CHAT_ID, sessionId: TASK_SESSION },
      at - 30_000,
    );
    noteTabCommand(
      browser,
      { tabId: shared, targetId: shared },
      { chatId: CHAT_ID, sessionId: CHAT_SESSION },
      at - 20_000,
    );
    noteTabCommand(
      browser,
      { tabId: shared, targetId: shared },
      { chatId: CHAT_ID, sessionId: TASK_SESSION },
      at,
    );

    const result = await run(["snapshot", "-i"]);

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain(
      `Tab ${shared} was used since your last command in it, by the chat`,
    );
    // Told once.
    expect((await run(["snapshot", "-i"])).stdout).toBe("");
  });

  it("names the tab a popup of its page became, kept as the session's from the moment it opens", async () => {
    const shop = browserTargetOf(StoreId.newTabId());
    const popup = StoreId.newTabId();
    live.add(shop);
    // The page the session drove opens a popup.
    noteTabCommand(
      browser,
      { tabId: shop, targetId: shop },
      { chatId: CHAT_ID, sessionId: TASK_SESSION },
      Date.now() + 60_000,
    );
    notePageOpenedTab({
      browser,
      from: shop,
      tabHost,
      tabId: popup,
      url: "https://help.example/",
    });

    // Kept as the session's at once, before any result claims it.
    await vi.waitFor(async () => {
      expect((await getChatState(chatDir(CHAT_ID))).openedTabs).toEqual([
        { id: popup, openedIn: TASK_SESSION },
      ]);
    });
    const result = await run(["click", "@e4"]);

    expect(result.stdout).toContain(
      `The page in tab ${shop} opened https://help.example/ as a popup, which is a new tab of this chat, ${popup}: \`agent-browser tab ${popup}\` switches to it.`,
    );
  });

  it("names an extension's own page the page had opened as the user's", async () => {
    const shop = browserTargetOf(StoreId.newTabId());
    const opened = StoreId.newTabId();
    live.add(shop);
    noteTabCommand(
      browser,
      { tabId: shop, targetId: shop },
      { chatId: CHAT_ID, sessionId: TASK_SESSION },
      Date.now() + 60_000,
    );
    notePageOpenedTab({
      browser,
      from: shop,
      tabHost,
      tabId: opened,
      url: "chrome-extension://abcdefghijklmnopabcdefghijklmnop/win.html",
    });
    const result = await run(["click", "@e4"]);

    expect(result.stdout).toContain(
      `The page in tab ${shop} had a browser extension open chrome-extension://abcdefghijklmnopabcdefghijklmnop/win.html, the extension's own page, as a new tab of this chat, ${opened}. It is the user's to use.`,
    );
  });

  it("ends its next result with the tabs the app closed for the cap, told once", async () => {
    const closed = browserTargetOf(StoreId.newTabId());
    await setChatState(chatDir(CHAT_ID), {
      closedTabs: [
        {
          id: closed,
          reason: "tabCap",
          session: TASK_SESSION,
          title: "Cart",
          url: "https://example.com/cart",
        },
      ],
    });

    const result = await run(["snapshot", "-i"]);

    expect(result.stdout).toContain(
      `The app closed a tab this chat's agents opened, ${closed} at https://example.com/cart ("Cart")`,
    );
    expect((await getChatState(chatDir(CHAT_ID))).closedTabs).toEqual([]);
    expect((await run(["snapshot", "-i"])).stdout).toBe("");
  });

  it("ends its next result with a tab the chat closed while it worked there", async () => {
    const closed = browserTargetOf(StoreId.newTabId());
    await setChatState(chatDir(CHAT_ID), {
      closedTabs: [
        {
          id: closed,
          reason: "chat",
          session: TASK_SESSION,
          url: "https://example.com/cart",
        },
      ],
    });

    const result = await run(["snapshot", "-i"]);

    expect(result.stdout.replaceAll(closed, "<tab>")).toMatchInlineSnapshot(`
      "The chat closed a tab you were working in, <tab> at https://example.com/cart. Open the address again if the work still needs it.
      "
    `);
  });

  it("ends its next result with a tab the chat moved to another group while it worked there", async () => {
    const moved = browserTargetOf(StoreId.newTabId());
    await setChatState(chatDir(CHAT_ID), {
      closedTabs: [
        {
          id: moved,
          reason: "movedOut",
          session: TASK_SESSION,
          url: "https://example.com/cart",
        },
      ],
    });

    const result = await run(["snapshot", "-i"]);

    expect(result.stdout.replaceAll(moved, "<tab>")).toMatchInlineSnapshot(`
      "The chat moved a tab you were working in to another tab group, out of agent-browser's reach, <tab> at https://example.com/cart. Open the address again if the work still needs it.
      "
    `);
  });

  describe("closing a tab", () => {
    const OWN = "tab_01M84R8BVN46VBYRPX9NFMSWSM";
    const OTHER = "tab_01M84R8BVN46VBYRPX9NFMSWSN";
    const list = (...ids: string[]) =>
      JSON.stringify({
        data: {
          tabs: ids.map((targetId, index) => ({
            active: index === 0,
            tabId: `t${index + 1}`,
            targetId,
          })),
        },
        success: true,
      });

    /** Runs `args` for the task with agent-browser holding `tabs`, refusing as it does to close the only one. */
    async function close(args: string[], tabs: string[]) {
      await answerAgentBrowser((given) => {
        if (given.includes("list")) {
          return { exitCode: 0, stderr: "", stdout: list(...tabs) };
        }
        return tabs.length === 1
          ? { exitCode: 1, stderr: "✗ Cannot close the last tab\n", stdout: "" }
          : { exitCode: 0, stderr: "", stdout: "✓ Tab [t1] closed\n" };
      });
      const result = await createAgentBrowserCommand({
        chatId: CHAT_ID,
        layout: await sessionLayout({
          chatId: CHAT_ID,
          sessionId: TASK_SESSION,
        }),
        services,
        sessionId: TASK_SESSION,
      }).execute(args, ctx);
      const ran = (await agentBrowserRuns()).map(({ args: given }) =>
        given.slice(given.indexOf("tab")).join(" "),
      );
      return { ran, result };
    }

    /** The task's connection to its browser, which closes the tabs an agent opened. */
    function connected(opened: string[]) {
      const closed: string[] = [];
      const stop = registerTabCloser(
        { chatId: CHAT_ID, sessionId: TASK_SESSION },
        (tabId) => {
          if (!opened.includes(tabId)) {
            return Promise.resolve(false);
          }
          closed.push(tabId);
          return Promise.resolve(true);
        },
      );
      return { closed, stop };
    }

    it.each([
      { args: ["tab", "close", OWN], stdout: `✓ Tab [${OWN}] closed\n` },
      { args: ["tab", "close"], stdout: `✓ Tab [${OWN}] closed\n` },
      {
        args: ["tab", "close", OWN, "--json"],
        stdout: `${JSON.stringify({ data: { closed: true, tabId: OWN, targetId: OWN }, error: null, success: true })}\n`,
      },
    ])(
      "closes the only tab agent-browser has in the window, which agent-browser refuses to: $args",
      async ({ args, stdout }) => {
        const { closed, stop } = connected([OWN]);

        const { ran, result } = await close(args, [OWN]);
        stop();

        expect(result).toEqual({ exitCode: 0, stderr: "", stdout });
        expect(closed).toEqual([OWN]);
        // agent-browser is asked for its tabs and nothing after: a read of
        // the page would have it open a blank tab.
        expect(ran).toEqual(["tab list --json"]);
      },
    );

    it("leaves the only tab to agent-browser when it is the user's", async () => {
      const { closed, stop } = connected([]);

      const { ran, result } = await close(["tab", "close", OWN], [OWN]);
      stop();

      expect(result).toMatchObject({
        exitCode: 1,
        stderr: "✗ Cannot close the last tab\n",
      });
      expect(closed).toEqual([]);
      expect(ran).toEqual(["tab list --json", "tab close t1"]);
    });

    it("leaves a tab that is one of several to agent-browser", async () => {
      const { closed, stop } = connected([OWN, OTHER]);

      const { ran, result } = await close(["tab", "close", OWN], [OWN, OTHER]);
      stop();

      expect(result.exitCode).toBe(0);
      expect(result.stdout).toMatchInlineSnapshot(`
        "✓ Tab [tab_01M84R8BVN46VBYRPX9NFMSWSM] closed
        "
      `);
      expect(closed).toEqual([]);
      expect(ran.slice(0, 2)).toEqual(["tab list --json", "tab close t1"]);
    });

    it("says a tab of several it only let go of, the user's, stays open", async () => {
      const { stop } = connected([OWN, OTHER]);
      // The window still lists it after the close.
      live.add(BrowserTargetIdSchema.parse(OWN));

      const { result } = await close(["tab", "close"], [OWN, OTHER]);
      stop();

      expect(result.stdout).toMatchInlineSnapshot(`
        "Let go of tab tab_01M84R8BVN46VBYRPX9NFMSWSM; it is the user's and stays open.
        "
      `);
    });
  });

  it.each([
    { args: ["tab", "new", "https://example.com"] },
    { args: ["tab", "list"] },
    { args: ["click", "@e1", "--new-tab"] },
  ])("passes $args through to the task's browser", async ({ args }) => {
    const result = await run(args);

    expect(result.exitCode).toBe(0);
    expect(await spawnedCdpUrl()).toContain(
      `/devtools/task/${CHAT_ID}/${TASK_SESSION}`,
    );
  });
});

describe("tab new on a site the group has a tab on", () => {
  /** Runs `args` for the task, agent-browser holding the group's one tab, at https://example.com/: what it ran. */
  async function tabNew(args: string[]) {
    const tabId = StoreId.newTabId();
    const page = browserTargetOf(tabId);
    live.add(page);
    await answerAgentBrowser((given) =>
      given.includes("list")
        ? {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify({
              data: { tabs: [{ active: true, tabId: "t1", targetId: tabId }] },
              success: true,
            }),
          }
        : { exitCode: 0, stderr: "", stdout: "✓ Example\n" },
    );
    await createAgentBrowserCommand({
      chatId: CHAT_ID,
      layout: await sessionLayout({ chatId: CHAT_ID, sessionId: TASK_SESSION }),
      services,
      sessionId: TASK_SESSION,
    }).execute(args, ctx);
    return (await agentBrowserRuns()).map(({ args: given }) =>
      given.slice(given.indexOf(TASK_SESSION) + 1).join(" "),
    );
  }

  it.each([
    { args: ["tab", "new", "https://example.com/b"] },
    { args: ["tab", "new", "--new", "https://example.com/b"] },
  ])("opens a tab of its own for $args", async ({ args }) => {
    const ran = await tabNew(args);

    expect(ran[0]).toBe("tab new https://example.com/b");
  });
});

describe("open in a tab on another Google account than the address", () => {
  const WORK = "https://mail.google.com/mail/u/0/#inbox";
  const PERSONAL = "https://mail.google.com/mail/u/2/#inbox";

  /** Runs `args` for the task, agent-browser on the group's work Gmail tab with a personal one beside it: what it ran. */
  async function openIn(args: string[]) {
    const tabs = [WORK, PERSONAL].map((url) => {
      const tabId = StoreId.newTabId();
      const page = browserTargetOf(tabId);
      live.add(page);
      urlOf.set(page, url);
      return tabId;
    });
    const [work = ""] = tabs;
    // The bridge notes the tab of each command, which `open` is asked in.
    noteTabCommand(
      browser,
      { tabId: work, targetId: BrowserTargetIdSchema.parse(work) },
      { chatId: CHAT_ID, sessionId: TASK_SESSION },
    );
    await answerAgentBrowser((given) =>
      given.includes("list")
        ? {
            exitCode: 0,
            stderr: "",
            stdout: JSON.stringify({
              data: {
                tabs: tabs.map((targetId, index) => ({
                  active: index === 0,
                  tabId: `t${index + 1}`,
                  targetId,
                })),
              },
              success: true,
            }),
          }
        : { exitCode: 0, stderr: "", stdout: "✓ Gmail\n" },
    );
    await createAgentBrowserCommand({
      chatId: CHAT_ID,
      layout: await sessionLayout({ chatId: CHAT_ID, sessionId: TASK_SESSION }),
      services,
      sessionId: TASK_SESSION,
    }).execute(args, ctx);
    return (await agentBrowserRuns()).map(({ args: given }) =>
      given.slice(given.indexOf(TASK_SESSION) + 1).join(" "),
    );
  }

  it.each([
    { args: ["open", "https://mail.google.com/mail/u/2/#search/ana"] },
    {
      args: ["open", "--here", "https://mail.google.com/mail/u/2/#search/ana"],
    },
  ])("stays in its tab for $args", async ({ args }) => {
    const ran = await openIn(args);

    expect(ran.filter((line) => !line.startsWith("tab list"))).toEqual([
      `open ${args.at(-1)}`,
    ]);
  });
});

describe("a page behind the chat", () => {
  /** The tabs the window is asked to bring across, answering each. */
  function bringsAcross() {
    const asked: string[] = [];
    tabHost.tabs = tabsAnswering((ask) => {
      if (ask.action.kind === "bringAcross") {
        asked.push(ask.action.tabId);
        return {};
      }
      return windowSays(ask);
    });
    return asked;
  }

  it("is asked across on the first click or typing in it, never on a read, and only once", async () => {
    const tabId = StoreId.newTabId();
    const page = browserTargetOf(tabId);
    live.add(page);
    // Later than the acts earlier tests left for the same session.
    noteTabCommand(
      browser,
      { tabId, targetId: page },
      { chatId: CHAT_ID, sessionId: CHAT_SESSION },
      Date.now() + 600_000,
    );
    const asked = bringsAcross();

    await run(["screenshot"], CHAT_SESSION);
    await run(["get", "text", "body"], CHAT_SESSION);
    expect(asked).toEqual([]);
    await run(["click", "@e1"], CHAT_SESSION);
    await run(["fill", "@e2", "hello"], CHAT_SESSION);

    expect(asked).toEqual([tabId]);
  });
});

describe("the sites a command's tabs were on", () => {
  it("counts each tab main read the page of, past one main could not read across the link", async () => {
    const [gone, kept] = [StoreId.newTabId(), StoreId.newTabId()];
    const [gonePage, keptPage] = [browserTargetOf(gone), browserTargetOf(kept)];
    live.add(gonePage);
    live.add(keptPage);
    for (const [tabId, targetId] of [
      [gone, gonePage],
      [kept, keptPage],
    ] as const) {
      // Later than the command's start, as an act during it is.
      noteTabCommand(
        browser,
        { tabId, targetId },
        { chatId: CHAT_ID, sessionId: TASK_SESSION },
        Date.now() + 600_000,
      );
    }
    const captured: unknown[] = [];
    const fromMain = servicesOverPort({
      browser: {
        ...browser,
        getLoadedDocumentUrl: (targetId) =>
          targetId === gonePage
            ? Promise.reject(new Error("The page went away"))
            : Promise.resolve("https://example.org/"),
      },
      telemetry: { captureException: (error) => captured.push(error) },
    });
    browser.getLoadedDocumentUrl = fromMain.browser.getLoadedDocumentUrl;
    onTestFinished(installReporter((error) => captured.push(error)));
    visited.length = 0;

    const result = await run(["snapshot", "-i"]);

    expect(result.exitCode).toBe(0);
    expect(visited).toEqual([["https://example.org/"]]);
    expect(captured).toEqual([
      expect.objectContaining({ message: "The page went away" }),
    ]);
  });
});

describe("the tab an agent works in", () => {
  /** Clicks in a tab as one session, and answers the tabs the window was asked to follow it to. */
  async function followedFrom(
    sessionId: StoreId.Session,
    { isTurnRunning }: { isTurnRunning: boolean },
  ) {
    const tabId = StoreId.newTabId();
    const page = browserTargetOf(tabId);
    live.add(page);
    // Later than the acts earlier tests left for the same session.
    noteTabCommand(
      browser,
      { tabId, targetId: page },
      { chatId: CHAT_ID, sessionId },
      Date.now() + 1_200_000,
    );
    const followed: { isSinceNow: boolean; tab: boolean }[] = [];
    const began = Date.now();
    tabHost.tabs = tabsAnswering((ask) => {
      const { action } = ask;
      if (action.kind === "follow") {
        followed.push({
          isSinceNow: action.since >= began && action.since <= Date.now(),
          tab: action.tabId === tabId,
        });
      }
      return action.kind === "follow" || action.kind === "bringAcross"
        ? {}
        : windowSays(ask);
    });
    const turn = { id: CHAT_ID, sessionId };
    if (isTurnRunning) {
      beginTurn(turn);
    }
    await run(["screenshot"], sessionId);
    await run(["click", "@e1"], sessionId);
    await run(["click", "@e2"], sessionId);
    endTurn(turn);
    return followed;
  }

  it("is followed on each click, since its turn began", async () => {
    expect(await followedFrom(CHAT_SESSION, { isTurnRunning: true })).toEqual([
      { isSinceNow: true, tab: true },
      { isSinceNow: true, tab: true },
    ]);
  });

  it("is not followed for a task", async () => {
    expect(await followedFrom(TASK_SESSION, { isTurnRunning: true })).toEqual(
      [],
    );
  });

  it("is not followed once the turn is over", async () => {
    expect(await followedFrom(CHAT_SESSION, { isTurnRunning: false })).toEqual(
      [],
    );
  });
});
