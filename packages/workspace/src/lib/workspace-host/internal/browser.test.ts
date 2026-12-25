import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { type WorkspaceRPCContext } from "../../../rpc/base";
import { ChatIdSchema } from "../../../schemas/chat-id";
import { StoreId } from "../../../schemas/store-id";
import {
  createMockChatConfig,
  MOCK_WORKSPACE_DIRS,
} from "../../../test/helpers/mock-chat-config";
import { browserTargetOf } from "../../../types";
import { noteBrowserAgentActivity } from "../../browser-agent-activity";
import { forgetTab, noteTabCommand } from "../../tab-activity";
import { getWorkspaceConfig } from "../../workspace-config";
import { hostClientInProcess } from "../../../test/helpers/host-client-in-process";
import { nextInboxBatch } from "../../../test/helpers/inbox-batch";
import { applyMapChanges } from "../map-changes";

const noted = vi.hoisted(() => ({
  notePageDownload: vi.fn(),
  notePageOpenedTab: vi.fn(),
  notePageRefusedPicker: vi.fn(),
  notePersonUsedTab: vi.fn(
    (_targetId: string, _openerOf: () => string | undefined) => undefined,
  ),
  isDrivenByWorkingAgent: vi.fn((_targetId: string) => Promise.resolve(true)),
}));
vi.mock(import("../../chat/driven-tabs"), async (original) => ({
  ...(await original()),
  isDrivenByWorkingAgent: noted.isDrivenByWorkingAgent,
}));
vi.mock(import("../../chat/page-downloads"), async (original) => ({
  ...(await original()),
  notePageDownload: noted.notePageDownload,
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
    workspaceConfig: getWorkspaceConfig(),
    // Nothing here reads the actor, so the cast spares the test booting a
    // workspace machine it would not use.
    workspaceRef: {} as unknown as WorkspaceRPCContext["workspaceRef"],
  };
  return hostClientInProcess(context).internal;
}

const newPage = () => browserTargetOf(StoreId.newTabId());

const nextTask = () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve);
  });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("what main tells the host of the in-app browser", () => {
  it("reaches each note with what main said", async () => {
    const page = newPage();
    await browser().inbox.post(
      nextInboxBatch([
        { keptOpener: "chat-a", targetId: page, type: "notePersonUsedTab" },
        { targetId: page, type: "notePersonUsedTab" },
        { from: page, tabId: "tab-b", type: "notePageOpenedTab", url: "u" },
        {
          from: page,
          id: "d1",
          path: "/d/report.csv",
          state: "running",
          type: "notePageDownload",
        },
        { from: page, picker: "print", type: "notePageRefusedPicker" },
      ]),
    );

    const used = noted.notePersonUsedTab.mock.calls;
    expect(used.map(([targetId]) => targetId)).toEqual([page, page]);
    expect(used.map(([, openerOf]) => openerOf())).toEqual([
      "chat-a",
      undefined,
    ]);
    expect(noted.notePageOpenedTab).toHaveBeenCalledWith(page, {
      tabId: "tab-b",
      url: "u",
    });
    expect(noted.notePageDownload).toHaveBeenCalledWith(page, "d1", {
      path: "/d/report.csv",
      state: "running",
    });
    expect(noted.notePageRefusedPicker).toHaveBeenCalledWith(page, "print");
  });
});

describe("what main asks the host of the in-app browser", () => {
  it("answers whether a page is driven by an agent at work", async () => {
    const page = newPage();

    expect(
      await browser().browser.isDrivenByWorkingAgent({ targetId: page }),
    ).toBe(true);
    expect(noted.isDrivenByWorkingAgent).toHaveBeenCalledWith(page);
  });

  it("streams every guest's last agent activity, then the guests whose activity changed", async () => {
    const earlier = newPage();
    noteBrowserAgentActivity(earlier);
    const controller = new AbortController();
    const activity = await browser().browser.live.agentActivity(undefined, {
      signal: controller.signal,
    });

    const first = (await activity.next()).value;
    expect(first?.whole).toBe(true);
    expect(new Map(first?.entries).has(earlier)).toBe(true);

    const later = newPage();
    noteBrowserAgentActivity(later);
    const next = (await activity.next()).value;
    expect(next?.whole).toBe(false);
    expect(next?.entries).toEqual([[later, expect.any(Number)]]);
    controller.abort();
  });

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

  // Electron tells main of a navigation an agent's command started as an
  // event on a later task than the command, whose activity main must have
  // by then for the history to count the navigation as the agent's.
  it("brings a copy kept from the stream up to date before a task after an agent's command", async () => {
    const copy = new Map<string, number>();
    const controller = new AbortController();
    const activity = await browser().browser.live.agentActivity(undefined, {
      signal: controller.signal,
    });
    const followed = (async () => {
      for await (const changes of activity) {
        applyMapChanges(copy, changes);
      }
    })();
    await nextTask();
    const page = newPage();

    const commandAt = Date.now();
    noteBrowserAgentActivity(page);
    await nextTask();

    expect(copy.get(page)).toBeGreaterThanOrEqual(commandAt);
    controller.abort();
    await followed;
  });
});
