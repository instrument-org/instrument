import { ChatIdSchema } from "@instrument-org/workspace/client";
import { describe, expect, it } from "vitest";

import { chatContextItems } from "./context-items";

const CHAT = ChatIdSchema.parse("2026-10-01-lisbon");
const OTHER = ChatIdSchema.parse("2026-10-02-porto");

describe("a chat's next message", () => {
  it("carries the chat's own tab up beside it", () => {
    const items = chatContextItems({
      finderOf: () => null,
      group: CHAT,
      up: {
        group: CHAT,
        id: "own",
        kind: "page",
        openedAt: 1,
        title: "Example",
        url: "https://example.com/",
      },
    });
    expect(
      items.map((item) => [item.key, item.kind === "tab" && item.owned]),
    ).toEqual([["tab:own", true]]);
  });

  it.each([
    ["a chat in its group", `/chats/${OTHER}`, "group:1"],
    ["a new chat in its group", "/chats?draft=d1", "group:1"],
    ["a chat of another group", `/chats/${OTHER}`, "group:2"],
  ])("carries nothing for %s", (_, href, upGroup) => {
    const items = chatContextItems({
      finderOf: () => null,
      group: "group:1",
      up: { group: upGroup, href, id: "beside", kind: "screen" },
    });
    expect(items).toEqual([]);
  });

  // Double-clicking down from home writes the home folder as `~`, as tabs
  // and history keep it.
  it.each([
    [
      "a folder under home goes by its path",
      "/files?path=Documents%2FOld%2F&root=~",
      [{ kind: "folder", path: "/Users/sam/Documents/Old" }],
    ],
    ["the recents go as no folder", "/files?path=&root=recents%3A", undefined],
  ])("%s", (_, href, items) => {
    const [item] = chatContextItems({
      finderOf: () => null,
      group: CHAT,
      up: { group: CHAT, href, id: "files", kind: "screen" },
    });
    expect(item?.kind === "tab" && item.items).toEqual(items);
  });
});
