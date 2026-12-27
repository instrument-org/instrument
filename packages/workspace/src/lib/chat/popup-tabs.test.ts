import { beforeEach, describe, expect, it, vi } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { browserTargetOf } from "../../types";
import { noteTabCommand, noteTabPages, takePopups } from "../tab-activity";
import { notePageDownload, pageDownloadsNote } from "./page-downloads";
import { notePageOpenedTab } from "./popup-tabs";

const opened = vi.hoisted(() => [] as { id: string; session: string }[]);
vi.mock(import("./chat-tabs"), async (importOriginal) => ({
  ...(await importOriginal()),
  noteOpenedTab: (_chatId, id, session) => {
    opened.push({ id, session });
    return Promise.resolve();
  },
}));
// The pages whose clock was started.
const clocked = vi.hoisted(() => [] as string[]);
vi.mock(import("../workspace-ref"), async (importOriginal) => ({
  ...(await importOriginal()),
  getWorkspaceRef: () =>
    // Only the clock is reached of the workspace here.
    ({
      registerBrowserTarget: (targetId: string) => clocked.push(targetId),
    }) as never,
}));
vi.mock(import("./tab-cap"), async (importOriginal) => ({
  ...(await importOriginal()),
  closeTabsOverCap: () => Promise.resolve(),
}));

const CHAT = ChatIdSchema.parse("2026-11-27-popups");

beforeEach(() => {
  opened.length = 0;
});

describe("a popup a page opened", () => {
  it("is the work of the session that drove its tab, from the page that draws the tab now", () => {
    // A tab on an HTML file, walked to another file and back since the
    // session drove it, drawn by a new page.
    const tabId = StoreId.newTabId();
    const first = browserTargetOf(StoreId.newTabId());
    const next = browserTargetOf(StoreId.newTabId());
    const session = StoreId.newSessionId();
    noteTabCommand(
      { tabId, targetId: first },
      { chatId: CHAT, sessionId: session },
    );
    noteTabPages([{ id: tabId, targetId: next }]);
    const popup = StoreId.newTabId();

    notePageOpenedTab(next, { tabId: popup, url: "https://example.com/" });

    expect(takePopups(session)).toEqual([
      { from: tabId, tabId: popup, url: "https://example.com/" },
    ]);
    expect(opened).toEqual([{ id: popup, session }]);
  });

  it("is the work of the session its page was opened for, while none has acted there, and has a clock where it has no tab", () => {
    const by = { chatId: CHAT, sessionId: StoreId.newSessionId() };
    const from = browserTargetOf(StoreId.newTabId());
    const [inTab, withNone] = [StoreId.newTabId(), StoreId.newTabId()];
    const url = "https://example.com/";

    notePageOpenedTab(from, { by, tabId: inTab, url });
    notePageOpenedTab(from, { by, noTab: true, tabId: withNone, url });

    expect(takePopups(by.sessionId).map(({ tabId }) => tabId)).toEqual([
      inTab,
      withNone,
    ]);
    expect(opened.map(({ id }) => id)).toEqual([inTab, withNone]);
    expect(clocked).toEqual([withNone]);
  });

  it("has its downloads told to the session that opened it from the person's tab", () => {
    const tabId = browserTargetOf(StoreId.newTabId());
    const session = StoreId.newSessionId();
    noteTabCommand(
      { tabId, targetId: tabId },
      { chatId: CHAT, sessionId: session },
    );
    const popup = StoreId.newTabId();
    notePageOpenedTab(tabId, { tabId: popup, url: "https://example.com/a" });

    // Main names no session with it, the person's tab having been opened for none.
    notePageDownload(browserTargetOf(popup), "d1", {
      path: "/w/downloads/a.csv",
      state: "completed",
    });

    expect(pageDownloadsNote({ sessionId: session })).toContain("a.csv");
  });

  it("is the person's where its page is no session's", () => {
    notePageOpenedTab(browserTargetOf(StoreId.newTabId()), {
      tabId: StoreId.newTabId(),
      url: "https://example.com/",
    });

    expect(opened).toEqual([]);
  });
});
