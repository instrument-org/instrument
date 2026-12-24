import { describe, expect, it, vi } from "vitest";

import { type Chat } from "./chats";

/** The lists `liveChatList` yields, one after another, as the test sets them. */
const lists = vi.hoisted(() => [] as Chat[][]);

vi.mock("./live-chat-list", () => ({
  liveChatList: async function* () {
    yield* lists;
  },
}));

const { liveChatsAtWork } = await import("./live-chats-at-work");

/** A chat with only what `chatsAtWorkOf` reads set. */
function chat(
  over: Pick<Chat, "working"> & { id: string; updatedAt?: number },
) {
  // A test double: the fields left out are filler `chatsAtWorkOf` never reads.
  return { title: over.id, ...over } as Chat;
}

describe("the chats at work", () => {
  it("are sent again only when which chats work, or their titles, change", async () => {
    const pricing = chat({ id: "pricing", working: true });
    lists.splice(
      0,
      lists.length,
      [pricing],
      // A chat not at work moved.
      [pricing, chat({ id: "idle", updatedAt: 2, working: false })],
      [{ ...pricing, title: "Pricing plans" }],
      [{ ...pricing, working: false }],
    );

    const sent: string[][] = [];
    for await (const atWork of liveChatsAtWork(undefined)) {
      sent.push(atWork.map(({ title }) => title));
    }

    expect(sent).toEqual([["pricing"], ["Pricing plans"], []]);
  });
});
