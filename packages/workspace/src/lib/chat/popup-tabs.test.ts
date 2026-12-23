import { describe, expect, it, vi } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { browserTargetOf } from "../../types";
import { noteTabCommand, noteTabPages, takePopups } from "../tab-activity";
import { createTablessPagesHost } from "../../test/helpers/tabless-pages-host";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { notePageOpenedTab } from "./popup-tabs";
import { tablessPagesOf } from "./window-tab";

const opened = vi.hoisted(() => [] as { id: string; session: string }[]);
vi.mock(import("./chat-tabs"), async (importOriginal) => ({
  ...(await importOriginal()),
  noteOpenedTab: (_chatId, id, session) => {
    opened.push({ id, session });
    return Promise.resolve();
  },
}));
vi.mock(import("./tab-cap"), async (importOriginal) => ({
  ...(await importOriginal()),
  closeTabsOverCap: () => Promise.resolve(),
}));

const CHAT = ChatIdSchema.parse("2026-11-27-popups");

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

  // With a tab of the chat's in a group, the window opens the popup behind it.
  it.each([
    { chatTab: undefined, kept: true },
    { chatTab: "tab_chat", kept: false },
  ])(
    "from a page with no tab is kept with none while the chat is in no group ($kept)",
    ({ chatTab, kept }) => {
      const before = getWorkspaceConfig();
      const { tablessPages } = createTablessPagesHost();
      setWorkspaceConfig({ ...before, chatTabOf: () => chatTab, tablessPages });
      const opener = StoreId.newTabId();
      tablessPages.keep({ chatId: CHAT, tabId: opener, url: "" });
      noteTabCommand(
        { tabId: opener, targetId: browserTargetOf(opener) },
        { chatId: CHAT, sessionId: StoreId.newSessionId() },
      );
      const popup = StoreId.newTabId();

      notePageOpenedTab(browserTargetOf(opener), {
        tabId: popup,
        url: "https://example.com/",
      });

      const pages = tablessPagesOf(CHAT).map((page) => page.tabId);
      setWorkspaceConfig(before);
      expect(pages).toEqual(kept ? [opener, popup] : [opener]);
    },
  );
});
