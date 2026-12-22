import { beforeEach, describe, expect, it, vi } from "vitest";

import { type WorkspaceRPCContext } from "../../../rpc/base";
import { StoreId } from "../../../schemas/store-id";
import { browserTargetOf } from "../../../types";
import { noteBrowserAgentActivity } from "../../browser-agent-activity";
import { type openTabGuest } from "../../open-tab-guest";
import { getWorkspaceConfig } from "../../workspace-config";
import { hostClientInProcess } from "../host-router";

const noted = vi.hoisted(() => ({
  notePageDownload: vi.fn(),
  notePageOpenedTab: vi.fn(),
  notePageRefusedPicker: vi.fn(),
  notePersonUsedTab: vi.fn(
    (_targetId: string, _openerOf: () => string | undefined) => undefined,
  ),
  isDrivenByWorkingAgent: vi.fn((_targetId: string) => Promise.resolve(true)),
  openTabGuest: vi.fn((..._args: Parameters<typeof openTabGuest>) =>
    Promise.resolve(),
  ),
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
vi.mock(import("../../open-tab-guest"), () => ({
  openTabGuest: noted.openTabGuest,
}));

const send = vi.fn();

function browser() {
  const context: WorkspaceRPCContext = {
    workspaceConfig: getWorkspaceConfig(),
    // Only `send` is read of the actor here, so the cast spares the test
    // booting a workspace machine it would not use.
    workspaceRef: { send } as unknown as WorkspaceRPCContext["workspaceRef"],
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
    await browser().inbox.post([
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
    ]);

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

  it("opens a tab's guest and notes it with the window browser once up", async () => {
    const page = newPage();
    await browser().browser.openTabGuest({
      host: { webContentsId: 7 },
      targetId: page,
      url: "https://example.com/",
    });

    const opens = noted.openTabGuest.mock.calls;
    expect(opens.map(([open]) => open)).toEqual([
      {
        host: { webContentsId: 7 },
        targetId: page,
        url: "https://example.com/",
      },
    ]);
    expect(send).not.toHaveBeenCalled();
    for (const [, { register }] of opens) {
      register(page);
    }
    expect(send).toHaveBeenCalledWith({
      type: "registerBrowserTarget",
      value: { targetId: page },
    });
  });

  it("streams every guest's last agent activity, then again on each change", async () => {
    const earlier = newPage();
    noteBrowserAgentActivity(earlier);
    const controller = new AbortController();
    const activity = await browser().browser.live.agentActivity(undefined, {
      signal: controller.signal,
    });

    const first = (await activity.next()).value;
    expect(new Map(first).has(earlier)).toBe(true);

    const later = newPage();
    noteBrowserAgentActivity(later);
    const next = (await activity.next()).value;
    expect([...new Map(next).keys()].slice(-2)).toEqual([earlier, later]);
    controller.abort();
  });
});
