import { describe, expect, it, vi } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { WorkDirSchema } from "../../schemas/paths";
import { type BrowserTargetId } from "../../types";
import { StoredChatStateSchema } from "../../schemas/chat-state";
import { buildWorkspaceFsLayout } from "../workspace-fs-layout";
import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { getWorkspaceConfig } from "../workspace-config";
import { chatSpellingOfUrl, openTabsOf } from "./wake";

const chatId = ChatIdSchema.parse("chat-tabs");
const chatRoot = "/work/chats/chat-tabs";

vi.mock(import("../session-layout"), async (importOriginal) => ({
  ...(await importOriginal()),
  sessionLayout: () =>
    Promise.resolve(
      buildWorkspaceFsLayout({ chatHostRoot: WorkDirSchema.parse(chatRoot) }),
    ),
}));

vi.mock(import("../tab-activity"), async (importOriginal) => ({
  ...(await importOriginal()),
  pageOfTab: (id: string) => `page-of-${id}` as BrowserTargetId,
  tabsActedInBy: () => [
    "tab_01M3AX9RF3C2E9RTATMB70EF01",
    "tab_01M3AX9RF3C2E9RTATMB70EF02",
  ],
}));
vi.mock(import("./chat-tabs"), async (importOriginal) => ({
  ...(await importOriginal()),
  chatPageTabs: () => Promise.resolve([]),
}));
vi.mock(import("../chat-record"), async (importOriginal) => ({
  ...(await importOriginal()),
  getChatState: () =>
    Promise.resolve(
      StoredChatStateSchema.parse({
        openedTabs: [{ id: "tab_01M3AX9RF3C2E9RTATMB70EF01" }],
      }),
    ),
}));
// The finish note tells the chat to close what nobody needs, so a tab of the
// user's that the task worked in has to say it is theirs.
it("marks a tab no agent opened as the user's", async () => {
  const { browser } = getWorkspaceConfig();
  vi.spyOn(browser, "getTargetAddress").mockImplementation(
    (page) => `https://example.com/${page}`,
  );
  vi.spyOn(browser, "getTargetMeta").mockReturnValue({} as never);
  const tabs = await openTabsOf({
    chatId: await chatFor(),
    sessionId: StoreId.newSessionId(),
  });
  expect(tabs.map(({ id, theirs }) => [id, theirs])).toEqual([
    ["tab_01M3AX9RF3C2E9RTATMB70EF01", undefined],
    ["tab_01M3AX9RF3C2E9RTATMB70EF02", true],
  ]);
});

// The chat is told where a task's page is; a page in its folders keeps its
// address, and one outside them is named only as that.
describe("chatSpellingOfUrl", () => {
  it.each([
    ["https://example.com/a?b=1", "https://example.com/a?b=1"],
    [
      `file://${chatRoot}/work/report.html`,
      `file://${chatRoot}/work/report.html`,
    ],
    [
      "file:///Users/someone/secrets.txt",
      "file://<a file outside your folders>",
    ],
  ])("spells %s as %s", async (url, expected) => {
    expect(await chatSpellingOfUrl(url, chatId)).toBe(expected);
  });
});
