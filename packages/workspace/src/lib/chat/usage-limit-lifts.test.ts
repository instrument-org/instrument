import { describe, expect, it } from "vitest";

import { type ChatId } from "../../schemas/chat-id";
import {
  liftedChats,
  noteAnswers,
  noteLimited,
  takeLiftedChats,
} from "./usage-limit-lifts";

describe("lifted chats", () => {
  it("are left for the live list when another reader reads them", () => {
    const chatId = "chat-lifted" as ChatId;
    noteLimited(chatId, { at: 1000, providerConfigId: "config-lifts" });
    noteAnswers({ "config-lifts": 2000 });

    expect(liftedChats([chatId])).toEqual([chatId]);
    expect(takeLiftedChats()).toContain(chatId);
    expect(takeLiftedChats()).not.toContain(chatId);
  });
});
