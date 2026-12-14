import { type WindowTabs } from "@/client/components/window/tab-model";
import {
  browserTargetOf,
  ChatIdSchema,
  StoreId,
} from "@instrument-org/workspace/electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PAGE_TEXT_WAIT_MS, readInMain } from "./agent-tab-reads";

const readPageText = vi.fn<() => Promise<string | undefined>>();

vi.mock("@/electron-main/browser-view/manager", () => ({
  getBrowserViewManager: () => ({ readPageText }),
}));
// The chat's page with no tab, where a test has one.
const tabless = vi.hoisted(() => ({
  page: undefined as undefined | { chatId: string; tabId: string },
}));
vi.mock("@instrument-org/workspace/electron", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@instrument-org/workspace/electron")>();
  return {
    ...actual,
    tablessPageNamed: (id: string) =>
      tabless.page?.tabId === id
        ? {
            ...tabless.page,
            targetId: actual.browserTargetOf(
              actual.StoreId.TabSchema.parse(id),
            ),
          }
        : undefined,
  };
});
vi.mock("@/electron-main/bookmarks/serve-bookmarks", () => ({
  readBookmarks: vi.fn(),
}));
vi.mock("@/electron-main/stores/workspace/tab-guests", () => ({
  guestArrived: () => Promise.resolve(),
}));

const page = StoreId.newTabId();
const state: WindowTabs = {
  activeByGroup: {},
  groups: {},
  tabs: [
    {
      group: "group:a",
      id: page,
      kind: "page",
      openedAt: 0,
      title: "Example",
      url: "https://example.com/",
    },
  ],
};
const read = () =>
  readInMain(
    state,
    () => true,
    { action: { kind: "read", tabId: page } },
    { isWindowOpen: true },
  );

beforeEach(() => {
  vi.useFakeTimers();
  tabless.page = undefined;
});
afterEach(() => {
  vi.useRealTimers();
});

describe("an agent's read of a page tab", () => {
  it("answers with the page's text", async () => {
    readPageText.mockResolvedValue("Hello");

    await expect(read()).resolves.toMatchObject({ text: "Hello" });
  });

  it("gives up on a page that never gives its text", async () => {
    readPageText.mockReturnValue(new Promise(() => {}));

    const answer = read();
    await vi.advanceTimersByTimeAsync(PAGE_TEXT_WAIT_MS);

    await expect(answer).resolves.toEqual({
      error: expect.stringMatching(/did not answer a read within 5 seconds/),
    });
  });
});

describe("an agent's read of a page of its chat's with no tab", () => {
  const chatId = ChatIdSchema.parse("read-the-menu");
  const tabId = StoreId.newTabId();
  const readAs = (asker: string) =>
    readInMain(
      state,
      () => true,
      {
        action: { kind: "read", tabId },
        chatId: ChatIdSchema.parse(asker),
      },
      { isWindowOpen: true },
    );

  it("answers with its page's text", async () => {
    tabless.page = { chatId, tabId };
    readPageText.mockResolvedValue("Menu");

    await expect(readAs(chatId)).resolves.toEqual({
      tabId,
      targetId: browserTargetOf(tabId),
      text: "Menu",
    });
  });

  it("leaves another chat's to the window", async () => {
    tabless.page = { chatId, tabId };
    readPageText.mockResolvedValue("Menu");

    await expect(readAs("plan-the-trip")).resolves.toBeUndefined();
  });
});

describe("an agent's list with no window open", () => {
  it("says no window is open to show its group", async () => {
    const answer = await readInMain(
      state,
      () => true,
      { action: { group: "group:a", kind: "list" } },
      { isWindowOpen: false },
    );
    expect(answer?.read?.layout.outOfSight).toBe("noWindow");
  });

  // A page typed into a new tab goes on under the tab's id, with a guest of
  // its own, which is what the agent's browser drives.
  it("pairs each page tab with its page's guest", async () => {
    const visit = StoreId.newTabId();
    const answer = await readInMain(
      {
        ...state,
        tabs: [
          {
            group: "group:a",
            id: page,
            kind: "page",
            openedAt: 0,
            url: "https://example.com/",
            visitId: visit,
          },
        ],
      },
      () => true,
      { action: { group: "group:a", kind: "list" } },
      { isWindowOpen: false },
    );
    expect(answer?.pages).toEqual([
      expect.objectContaining({ id: page, targetId: visit }),
    ]);
  });
});

describe("an agent's read by an id an earlier build gave", () => {
  it("reads the tab now showing that visit", async () => {
    const visit = StoreId.newTabId();
    readPageText.mockResolvedValue("Hello");

    await expect(
      readInMain(
        {
          ...state,
          tabs: [
            {
              group: "group:a",
              id: page,
              kind: "page",
              openedAt: 0,
              url: "https://example.com/",
              visitId: visit,
            },
          ],
        },
        () => true,
        { action: { kind: "read", tabId: visit } },
        { isWindowOpen: true },
      ),
    ).resolves.toMatchObject({ tabId: page, text: "Hello" });
  });
});
