import { type WindowTabs } from "@/client/components/window/tab-model";
import { StoreId } from "@instrument-org/workspace/electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PAGE_TEXT_WAIT_MS, readInMain } from "./agent-tab-reads";

const readPageText = vi.fn<() => Promise<string | undefined>>();

vi.mock("@/electron-main/browser-view/manager", () => ({
  getBrowserViewManager: () => ({ readPageText }),
}));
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
});
