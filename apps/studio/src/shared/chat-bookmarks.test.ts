import { ChatIdSchema } from "@instrument-org/workspace/client";
import { expect, it } from "vitest";

import { removeChatBookmarkOps } from "./chat-bookmarks";

it("takes away every bookmark of a chat, however its address is spelled, and nothing else", () => {
  const trip = "2026-10-01-trip";
  const urls = {
    app: "instrument://chat/2026-10-02-groceries",
    one: `instrument://chat/${trip}`,
    page: "https://example.com/trip",
    two: `Instrument://Chat/${trip}`,
  };
  const bookmarks = Object.entries(urls).map(([id, url], order) => ({
    id,
    order,
    title: id,
    url,
  }));
  expect(
    removeChatBookmarkOps({ bookmarks }, ChatIdSchema.parse(trip)),
  ).toEqual([
    { id: "one", type: "remove" },
    { id: "two", type: "remove" },
  ]);
});
