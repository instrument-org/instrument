import { ChatIdSchema, StoreId } from "@instrument-org/workspace/electron";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { linkTitlesReader, lookUpReplyLinkTitles } from "./link-titles";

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
  fetchPageTitle.mockReset().mockResolvedValue("Spring market plan");
});

describe("lookUpReplyLinkTitles", () => {
  it("titles a hosted page as it was written, asking by its id and token alone", async () => {
    lookUpReplyLinkTitles([PAGE]);
    await vi.waitFor(() => {
      expect(titles.get(PAGE)).toBe("Spring market plan");
    });
    expect(fetchPageTitle.mock.calls.map(([url]) => url)).toEqual([
      "https://abcdefghijkl.instrument.page/abcdefghijklmnop/",
    ]);
  });

  it("asks no other site", () => {
    lookUpReplyLinkTitles(["https://example.com/confirm?token=1"]);
    expect(fetchPageTitle).not.toHaveBeenCalled();
  });
});

describe("linkTitlesReader", () => {
  const CHAT = ChatIdSchema.parse("2026-12-23-spring-market");
  it("titles what a sent message and a turn's replies link to, waiting for none", () => {
    fetchPageTitle.mockReturnValue(new Promise(() => undefined));
    const written = linkTitlesReader.news?.({
      chatId: CHAT,
      links: ["https://example.com/stalls"],
      messageId: StoreId.newMessageId(),
      type: "messageWritten",
    });
    const ended = linkTitlesReader.news?.({
      chatId: CHAT,
      draftsAnswered: [],
      links: ["https://example.com/confirm?token=1", PAGE],
      type: "turnEnded",
    });
    expect([written, ended]).toEqual([undefined, undefined]);
    expect(fetchPageTitle.mock.calls.map(([url]) => url)).toEqual([
      "https://example.com/stalls",
      "https://abcdefghijkl.instrument.page/abcdefghijklmnop/",
    ]);
  });
});
