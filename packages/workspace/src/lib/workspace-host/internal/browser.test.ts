import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { type WorkspaceRPCContext } from "../../../rpc/base";
import { ChatIdSchema } from "../../../schemas/chat-id";
import { StoreId } from "../../../schemas/store-id";
import {
  createMockChatConfig,
  createStubBrowserConfig,
  MOCK_WORKSPACE_DIRS,
} from "../../../test/helpers/mock-chat-config";
import { browserTargetOf } from "../../../types";
import { forgetTab, noteTabCommand } from "../../tab-activity";
import { hostClientInProcess } from "../../../test/helpers/host-client-in-process";
import { nextInboxBatch } from "../../../test/helpers/inbox-batch";
import { createMockServices } from "../../../test/helpers/mock-services";

const services = {
  browser: createStubBrowserConfig(),
  tabHost: {},
};

const noted = vi.hoisted(() => ({
  notePageFollowedLink: vi.fn(),
  notePageKept: vi.fn(),
  notePageDownload: vi.fn(),
  notePageOpenedTab: vi.fn(),
  notePageRefusedPicker: vi.fn(),
  notePersonUsedTab: vi.fn(
    (_used: { openerOf: () => string | undefined; page: string }) => undefined,
  ),
}));
vi.mock(import("../../chat/open-tabless-page"), async (original) => ({
  ...(await original()),
  notePageKept: noted.notePageKept,
}));
vi.mock(import("../../chat/page-downloads"), async (original) => ({
  ...(await original()),
  notePageDownload: noted.notePageDownload,
}));
vi.mock(import("../../chat/page-followed-links"), async (original) => ({
  ...(await original()),
  notePageFollowedLink: noted.notePageFollowedLink,
}));
vi.mock(import("../../chat/page-pickers"), async (original) => ({
  ...(await original()),
  notePageRefusedPicker: noted.notePageRefusedPicker,
}));
vi.mock(import("../../chat/person-used-tabs"), async (original) => ({
  ...(await original()),
  notePersonUsedTab: noted.notePersonUsedTab,
}));
vi.mock(import("../../chat/popup-tabs"), async (original) => ({
  ...(await original()),
  notePageOpenedTab: noted.notePageOpenedTab,
}));
function browser() {
  const context: WorkspaceRPCContext = {
    hasStarted: true,
    services: createMockServices(services),
  };
  return hostClientInProcess(context).internal;
}

const newPage = () => browserTargetOf(StoreId.newTabId());

beforeEach(() => {
  vi.clearAllMocks();
});

describe("what main tells the host of the in-app browser", () => {
  it("reaches each note with what main said", async () => {
    const page = newPage();
    const by = {
      chatId: ChatIdSchema.parse("2026-11-27-reports"),
      sessionId: StoreId.newSessionId(),
    };
    const blank = StoreId.newTabId();
    await browser().inbox.post(
      nextInboxBatch([
        { keptOpener: "chat-a", targetId: page, type: "notePersonUsedTab" },
        { targetId: page, type: "notePersonUsedTab" },
        { by, tabId: blank, type: "notePageKept" },
        {
          by,
          from: page,
          tabId: "tab-b",
          type: "notePageOpenedTab",
          url: "u",
        },
        {
          by,
          from: page,
          id: "d1",
          opening: "https://example.com/latest",
          path: "/d/report.csv",
          state: "running",
          type: "notePageDownload",
        },
        { from: page, picker: "print", type: "notePageRefusedPicker" },
        {
          from: page,
          opened: false,
          type: "notePageFollowedLink",
          url: "slack://open",
        },
      ]),
    );

    const used = noted.notePersonUsedTab.mock.calls;
    expect(used.map(([each]) => each.page)).toEqual([page, page]);
    expect(used.map(([each]) => each.openerOf())).toEqual([
      "chat-a",
      undefined,
    ]);
    expect(noted.notePageKept).toHaveBeenCalledWith({
      ...services,
      by,
      tabId: blank,
    });
    expect(noted.notePageOpenedTab).toHaveBeenCalledWith(
      expect.objectContaining({
        ...services,
        by,
        from: page,
        tabId: "tab-b",
        url: "u",
      }),
    );
    expect(noted.notePageDownload).toHaveBeenCalledWith(
      page,
      "d1",
      expect.objectContaining({
        by,
        opening: "https://example.com/latest",
        path: "/d/report.csv",
        state: "running",
      }),
    );
    expect(noted.notePageRefusedPicker).toHaveBeenCalledWith(page, "print");
    expect(noted.notePageFollowedLink).toHaveBeenCalledWith(page, {
      opened: false,
      url: "slack://open",
    });
  });
});

describe("what main asks the host of the in-app browser", () => {
  it("streams the downloads folder of the chat driving each page, then each page whose folder changed", async () => {
    const chatId = ChatIdSchema.parse("2026-11-27-reports");
    createMockChatConfig(chatId);
    const controller = new AbortController();
    const folders = await browser().browser.live.agentDownloadsFolders(
      undefined,
      { signal: controller.signal },
    );
    const page = newPage();

    expect((await folders.next()).value).toMatchObject({ whole: true });
    noteTabCommand(
      services.browser,
      { tabId: page, targetId: page },
      { chatId, sessionId: StoreId.newSessionId() },
    );
    expect((await folders.next()).value).toEqual({
      entries: [
        [page, path.join(MOCK_WORKSPACE_DIRS.work, chatId, "downloads")],
      ],
      whole: false,
    });
    forgetTab(page);
    expect((await folders.next()).value).toEqual({
      entries: [[page, null]],
      whole: false,
    });
    controller.abort();
  });
});
