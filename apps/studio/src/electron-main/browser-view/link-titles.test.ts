import { ChatIdSchema, StoreId } from "@instrument-org/workspace/electron";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { lookUpReplyLinkTitles, startReplyLinkTitles } from "./link-titles";

const titles = vi.hoisted(() => new Map<string, string>());
const fetchPageTitle = vi.hoisted(() =>
  vi.fn((_url: string) => Promise.resolve("Spring market plan")),
);

vi.mock("@/electron-main/browser-view/history-store", () => ({
  getHistoryStore: () => ({
    setFetchedTitle: (url: string, title: string) => titles.set(url, title),
    titleOf: (url: string) => titles.get(url),
  }),
}));
vi.mock("@/electron-main/browser-view/page-title-fetch", () => ({
  fetchPageTitle,
  isPublicPage: () => true,
}));
vi.mock("@/electron-main/lib/user-agent", () => ({
  electronDefaultUserAgent: () => "test",
  normalizeUserAgent: (agent: string) => agent,
}));

const PAGE =
  "https://abcdefghijkl.instrument.page/abcdefghijklmnop-spring-market-plan/";

beforeEach(() => {
  titles.clear();
  fetchPageTitle.mockClear();
});

describe("lookUpReplyLinkTitles", () => {
  it("titles a hosted page as it was written, asking by its id and token alone", async () => {
    lookUpReplyLinkTitles([`Here’s the plan: ${PAGE}`]);
    await vi.waitFor(() => {
      expect(titles.get(PAGE)).toBe("Spring market plan");
    });
    expect(fetchPageTitle.mock.calls.map(([url]) => url)).toEqual([
      "https://abcdefghijkl.instrument.page/abcdefghijklmnop/",
    ]);
  });

  it("asks no other site", () => {
    lookUpReplyLinkTitles([
      "https://example.com/confirm?token=1 and [the plan](" + PAGE + ")",
    ]);
    expect(fetchPageTitle).not.toHaveBeenCalled();
  });
});

describe("startReplyLinkTitles", () => {
  it("looks up the links in the replies of the turn that ended, and goes on after a chat it can't read", async () => {
    const ended = {
      id: ChatIdSchema.parse("2026-12-23-spring-market"),
      sessionId: StoreId.newSessionId(),
    };
    const lookUp = vi.fn();
    const repliesIn = vi
      .fn()
      .mockRejectedValueOnce(new Error("gone"))
      .mockResolvedValue([PAGE]);
    startReplyLinkTitles({
      followTurnEnds: (each) => {
        void (async () => {
          await each(ended);
          await each(ended);
        })();
      },
      lookUp,
      repliesIn,
    });
    await vi.waitFor(() => {
      expect(lookUp).toHaveBeenCalled();
    });
    expect(repliesIn.mock.calls).toEqual([[ended], [ended]]);
    expect(lookUp.mock.calls).toEqual([[[PAGE]]]);
  });
});
