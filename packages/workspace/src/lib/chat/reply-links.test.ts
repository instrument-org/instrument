import { expect, it } from "vitest";

import { type SessionMessage } from "../../schemas/session/message";
import { replyLinks } from "./reply-links";

function message(role: "assistant" | "user", at: number, text: string) {
  // `as`: only what `replyLinks` reads of a message is here.
  return {
    metadata: { createdAt: new Date(at) },
    parts: [{ text, type: "text" }],
    role,
  } as unknown as SessionMessage.WithParts;
}

it("lists each page the replies linked to once, the newest first, by its newest words", () => {
  expect(
    replyLinks([
      message("user", 1, "Like [this one](https://shop.example/seeds)?"),
      message(
        "assistant",
        2,
        "Your [draft order](https://shop.example/orders/7?tab=all) and the [bed plan](https://plans.example/b_(1)).",
      ),
      message(
        "assistant",
        3,
        "Placed: **[your *order*](https://shop.example/orders/7?tab=all)**, ![label](https://shop.example/label.png), [a chat](instrument://chats/1), [another tab](https://shop.example/orders/7?tab=new)",
      ),
    ]),
  ).toEqual([
    {
      at: 3,
      name: "another tab",
      url: "https://shop.example/orders/7?tab=new",
    },
    { at: 3, name: "your order", url: "https://shop.example/orders/7?tab=all" },
    { at: 2, name: "bed plan", url: "https://plans.example/b_(1)" },
  ]);
});
