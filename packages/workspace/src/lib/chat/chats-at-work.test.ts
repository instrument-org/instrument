import { describe, expect, it } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { type Chat } from "./chats";
import { chatsAtWorkOf } from "./chats-at-work";

/** A chat in the list, with only what `chatsAtWorkOf` reads set. */
function listed(
  title: string,
  { status, working }: Pick<Chat, "status" | "working">,
): Chat {
  const id = ChatIdSchema.parse(`2026-12-23-${title.toLowerCase()}`);
  // A test double: the fields left out are ones it never reads.
  return { id, status, title, working } as Chat;
}

describe("chatsAtWorkOf", () => {
  it("counts a chat waiting on a question while a task of its works, and no other waiting chat", () => {
    expect(
      chatsAtWorkOf([
        listed("Flights", { status: "waiting", working: true }),
        listed("Garden", { status: "waiting", working: false }),
        listed("Recipes", { status: "stopped", working: false }),
      ]).map(({ title }) => title),
    ).toEqual(["Flights"]);
  });
});
