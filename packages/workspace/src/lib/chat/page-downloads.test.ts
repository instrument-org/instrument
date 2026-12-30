import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import {
  createMockChatConfig,
  MOCK_WORKSPACE_DIRS,
} from "../../test/helpers/mock-chat-config";
import { browserTargetOf } from "../../types";
import { shellPath } from "../shell-path";
import {
  notePageOpener,
  noteTabCommand,
  noteTabPages,
  owePopup,
  takePopups,
} from "../tab-activity";
import {
  agentDownloadsFolders,
  notePageDownload,
  pageDownloadsNote,
} from "./page-downloads";
import { createStubBrowserConfig } from "../../test/helpers/stub-browser-config";

const browser = createStubBrowserConfig();

// The tabs the chat's records no longer count as opened.
const forgotten = vi.hoisted(() => [] as string[]);
vi.mock(import("./chat-tabs"), async (importOriginal) => ({
  ...(await importOriginal()),
  forgetOpenedTabs: (_chatId, ids) => {
    forgotten.push(...ids);
    return Promise.resolve();
  },
}));

const CHAT = ChatIdSchema.parse("2026-11-27-reports");
const told = (sessionId: StoreId.Session) => pageDownloadsNote({ sessionId });
const newTab = () => browserTargetOf(StoreId.newTabId());

beforeEach(() => {
  createMockChatConfig(CHAT);
});

describe("a download a page an agent drives starts", () => {
  it("goes in the downloads folder of the chat that last acted in the tab", () => {
    const tab = newTab();
    noteTabCommand(
      browser,
      { tabId: tab, targetId: tab },
      { chatId: CHAT, sessionId: StoreId.newSessionId() },
    );

    expect(agentDownloadsFolders().get(tab)).toBe(
      path.join(MOCK_WORKSPACE_DIRS.work, CHAT, "downloads"),
    );
  });

  it("is told to the session that drove the tab, from the page that draws it now", () => {
    // A tab on an HTML file, walked to another file and back since the
    // session drove it, drawn by a new page.
    const tabId = StoreId.newTabId();
    const first = newTab();
    const next = newTab();
    const session = StoreId.newSessionId();
    noteTabCommand(
      browser,
      { tabId, targetId: first },
      { chatId: CHAT, sessionId: session },
    );
    noteTabPages([{ id: tabId, targetId: next }]);
    const saved = path.join("/work", "downloads", "report.csv");

    expect(agentDownloadsFolders().get(next)).toBe(
      path.join(MOCK_WORKSPACE_DIRS.work, CHAT, "downloads"),
    );
    notePageDownload(next, "d2", { path: saved, state: "completed" });

    expect(told(session)).toBe(
      `The page in tab ${tabId} downloaded report.csv to ${shellPath(saved)}.\n`,
    );
  });

  it("is the person's in a tab no session acted in", () => {
    expect(agentDownloadsFolders().has(newTab())).toBe(false);
  });

  it("is told to the session that drove the tab, once as it begins and again as it ends", () => {
    const tab = newTab();
    const session = StoreId.newSessionId();
    noteTabCommand(
      browser,
      { tabId: tab, targetId: tab },
      { chatId: CHAT, sessionId: session },
    );
    const saved = path.join("/work", "downloads", "report (1).csv");

    notePageDownload(tab, "d1", { path: saved, state: "running" });
    const begun = told(session);
    notePageDownload(tab, "d1", { path: saved, state: "completed" });
    const ended = told(session);

    expect(
      [begun, ended, told(session)].map((note) => note?.replace(tab, "<tab>")),
    ).toEqual([
      `The page in tab <tab> is downloading report (1).csv to ${shellPath(saved)}; the file is incomplete until a later result says it finished.\n`,
      `The page in tab <tab> downloaded report (1).csv to ${shellPath(saved)}.\n`,
      undefined,
    ]);
  });

  it.each([
    ["completed", "downloaded report.csv to /w/downloads/report.csv."],
    [
      "canceled",
      "The download of report.csv the page in tab <tab> started was canceled.",
    ],
    [
      "failed",
      "The download of report.csv the page in tab <tab> started failed.",
    ],
  ] as const)("says one that ended %s", (state, line) => {
    const tab = newTab();
    const session = StoreId.newSessionId();
    noteTabCommand(
      browser,
      { tabId: tab, targetId: tab },
      { chatId: CHAT, sessionId: session },
    );

    notePageDownload(tab, "d1", { path: "/w/downloads/report.csv", state });

    expect(told(session)?.replace(tab, "<tab>")).toContain(line);
  });

  it.each([
    ["running", "https://example.com/latest is downloading report.csv to "],
    ["completed", "https://example.com/latest downloaded report.csv to "],
    [
      "failed",
      "The download of report.csv from https://example.com/latest failed.",
    ],
  ] as const)(
    "is told, %s, to the session a page that is not kept was opened for, by its address",
    (state, line) => {
      const by = { chatId: CHAT, sessionId: StoreId.newSessionId() };

      notePageDownload(newTab(), "d1", {
        by,
        opening: "https://example.com/latest",
        path: "/w/downloads/report.csv",
        state,
      });

      expect(told(by.sessionId)).toContain(line);
    },
  );

  it("tells nobody of a tab no session acted in", () => {
    const session = StoreId.newSessionId();
    notePageDownload(newTab(), "d1", { path: "/x.csv", state: "completed" });

    expect(told(session)).toBeUndefined();
  });
});

describe("a file that was all there was at a page's address, whose tab closes", () => {
  const download = (state: "completed" | "running") => ({
    ...(state === "running" ? { closedTab: true } : {}),
    opening: "https://example.com/latest",
    path: "/w/downloads/report.csv",
    state,
  });
  const line = (tab: string) =>
    `https://example.com/latest downloaded report.csv to /w/downloads/report.csv. Tab ${tab} closed, since it had nothing else to show.\n`;

  it("names the tab once, and is forgotten as one the chat has open", () => {
    const tab = newTab();
    const by = { chatId: CHAT, sessionId: StoreId.newSessionId() };

    notePageDownload(tab, "d1", { by, ...download("running") });
    // Ended before the session's next result.
    notePageDownload(tab, "d1", { by, ...download("completed") });
    const first = told(by.sessionId);
    notePageDownload(tab, "d1", { by, ...download("completed") });

    expect(first).toBe(line(tab));
    expect(told(by.sessionId)).not.toContain("closed");
    expect(forgotten).toContain(tab);
  });

  it("is a popup its session was not told of, which it then never is", () => {
    const tab = newTab();
    const by = { chatId: CHAT, sessionId: StoreId.newSessionId() };
    owePopup(by.sessionId, { from: "opener", tabId: tab, url: "about:blank" });

    notePageDownload(tab, "d1", { by, ...download("running") });

    expect(told(by.sessionId)).not.toContain(tab);
    expect(takePopups(by.sessionId)).toEqual([]);
  });
});

describe("a file that was all there was at the address a tab was sent to, which shows what it did before", () => {
  const download = {
    opening: "https://example.com/latest",
    path: "/w/downloads/report.csv",
  };

  it("names the tab once", () => {
    const tab = newTab();
    const by = { chatId: CHAT, sessionId: StoreId.newSessionId() };

    notePageDownload(tab, "d1", {
      by,
      ...download,
      keptTab: tab,
      state: "running",
    });
    // Ended before the session's next result.
    notePageDownload(tab, "d1", { by, ...download, state: "completed" });
    const first = told(by.sessionId);
    notePageDownload(tab, "d1", { by, ...download, state: "completed" });

    expect(first).toBe(
      `https://example.com/latest downloaded report.csv to /w/downloads/report.csv. Tab ${tab} shows what it did before.\n`,
    );
    expect(told(by.sessionId)).not.toContain("shows what it did before");
    expect(forgotten).not.toContain(tab);
  });

  it("is told to the session that sent the tab there, whichever acted in it last", () => {
    const tab = newTab();
    const sender = { chatId: CHAT, sessionId: StoreId.newSessionId() };
    const other = { chatId: CHAT, sessionId: StoreId.newSessionId() };
    notePageOpener(tab, sender);
    noteTabCommand(browser, { tabId: tab, targetId: tab }, other);

    notePageDownload(tab, "d1", {
      ...download,
      keptTab: tab,
      state: "running",
    });

    expect(told(sender.sessionId)).toContain("report.csv");
    expect(told(other.sessionId)).toBeUndefined();
  });
});
