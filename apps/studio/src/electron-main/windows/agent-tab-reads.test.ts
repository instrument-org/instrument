import { type WindowTabs } from "@/shared/window/tab-model";
import {
  type Action,
  browserTargetOf,
  ChatIdSchema,
  StoreId,
} from "@instrument-org/workspace/electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PAGE_TEXT_WAIT_MS, readInMain } from "./agent-tab-reads";

const readPageText = vi.fn<() => Promise<string | undefined>>();
const pageLoaded = vi.fn<() => Promise<void>>();

vi.mock("@/electron-main/browser-view/manager", () => ({
  getBrowserViewManager: () => ({ pageLoaded, readPageText }),
}));
vi.mock("@/electron-main/bookmarks/serve-bookmarks", () => ({
  readBookmarks: vi.fn(),
}));
vi.mock("@/electron-main/stores/workspace/tab-guests", () => ({
  guestArrived: () => Promise.resolve(),
}));

// The host waits for main's answer while main reads, so main asks it nothing.
vi.mock("@/electron-main/lib/workspace-host-client", () => ({
  hostClient: () => {
    throw new Error("Asked the host while it waits");
  },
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
});
afterEach(() => {
  vi.useRealTimers();
});

describe("an agent's read of a page tab", () => {
  it("answers with the page's text", async () => {
    readPageText.mockResolvedValue("Hello");

    await expect(read()).resolves.toMatchObject({ text: "Hello" });
  });

  it("reads a page still loading its document once it has loaded", async () => {
    let isLoaded = false;
    let finishLoad = () => {};
    pageLoaded.mockReturnValue(
      new Promise((resolve) => {
        finishLoad = resolve;
      }),
    );
    readPageText.mockImplementation(() =>
      Promise.resolve(isLoaded ? "Hello" : ""),
    );

    const answer = read();
    await vi.advanceTimersByTimeAsync(0);
    isLoaded = true;
    finishLoad();

    await expect(answer).resolves.toMatchObject({ text: "Hello" });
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
  // Kept with no group, opened by its chat.
  const withPage: WindowTabs = {
    ...state,
    tabs: [
      ...state.tabs,
      {
        id: tabId,
        kind: "page",
        openedAt: 0,
        openedBy: chatId,
        url: "https://example.com/menu",
      },
    ],
  };
  const readAs = (asker: string) =>
    readInMain(
      withPage,
      () => true,
      {
        action: { kind: "read", tabId },
        chatId: ChatIdSchema.parse(asker),
      },
      { isWindowOpen: true },
    );

  it("answers with its page's text", async () => {
    readPageText.mockResolvedValue("Menu");

    await expect(readAs(chatId)).resolves.toEqual({
      tabId,
      targetId: browserTargetOf(tabId),
      text: "Menu",
    });
  });

  it("leaves another chat's to the window", async () => {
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

  it("answers a chat in no group with the page tabs its agents opened", async () => {
    const chatId = ChatIdSchema.parse("read-the-menu");
    const opened = StoreId.newTabId();
    const answer = await readInMain(
      {
        ...state,
        tabs: [
          ...state.tabs,
          {
            group: "group:a",
            id: opened,
            kind: "page",
            openedAt: 0,
            openedBy: chatId,
            url: "https://example.com/menu",
          },
        ],
      },
      () => true,
      { action: { kind: "list" }, chatId },
      { isWindowOpen: false },
    );
    expect(answer?.pages).toBeUndefined();
    expect(answer?.opened?.map(({ id }) => id)).toEqual([opened]);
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

describe("an agent's read of History with no window open", () => {
  const history = (action: {
    visited?: { actions: Action[]; isComplete: boolean };
  }) =>
    readInMain(
      state,
      () => true,
      { action: { kind: "history", limit: 2, ...action } },
      { isWindowOpen: false },
    );

  it("lists the places visited that the host sent, newest first, as many as were asked for", async () => {
    const answer = await history({
      visited: {
        actions: [
          {
            at: "2026-11-05T14:30:00.000Z",
            kind: "page",
            title: "Today",
            url: "https://tasky.example/today",
          },
          {
            at: "2026-11-05T14:20:00.000Z",
            kind: "page",
            url: "https://ssa.gov/",
          },
          {
            at: "2026-11-05T14:10:00.000Z",
            kind: "page",
            url: "https://irs.gov/",
          },
        ],
        isComplete: true,
      },
    });

    expect(
      answer?.history?.map(({ address, kind }) => [kind, address]),
    ).toEqual([
      ["visit", "https://tasky.example/today"],
      ["visit", "https://ssa.gov/"],
    ]);
  });

  it("lists nothing where only what was closed is asked for, which a window keeps", async () => {
    await expect(history({})).resolves.toEqual({ history: [] });
  });
});
