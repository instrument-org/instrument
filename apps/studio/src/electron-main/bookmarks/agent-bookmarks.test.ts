import {
  applyBookmarkOpsFromMain,
  readBookmarks,
} from "@/electron-main/bookmarks/serve-bookmarks";
import { BOOKMARKS_NOT_READ } from "@instrument-org/workspace/electron";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { agentBookmarks } from "./agent-bookmarks";

vi.mock("@/electron-main/bookmarks/serve-bookmarks", () => ({
  applyBookmarkOpsFromMain: vi.fn(() => Promise.resolve()),
  readBookmarks: vi.fn(),
}));

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

it("refuses to list or change bookmarks that are not read in time", async () => {
  vi.mocked(readBookmarks).mockReturnValue(new Promise(() => {}));
  const listed = agentBookmarks.list();
  const changed = agentBookmarks.change({ ids: ["a"], type: "remove" });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(await listed).toEqual({ refused: BOOKMARKS_NOT_READ });
  expect(await changed).toEqual({ refused: BOOKMARKS_NOT_READ });
  expect(applyBookmarkOpsFromMain).not.toHaveBeenCalled();
});

it("keeps an address once, and says when it was kept already", async () => {
  vi.mocked(readBookmarks).mockResolvedValue({
    bookmarks: {
      bookmarks: [{ id: "a", order: 0, title: "A", url: "https://a.example/" }],
      folders: [],
    },
    changedAt: () => undefined,
  });
  expect(
    await agentBookmarks.change({
      title: "Again",
      type: "add",
      url: "https://a.example",
    }),
  ).toMatchObject({ bookmark: { id: "a", isNew: false }, changes: [] });
  expect(applyBookmarkOpsFromMain).not.toHaveBeenCalled();
});
