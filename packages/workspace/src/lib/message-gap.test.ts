import { describe, expect, it } from "vitest";

import { ChatReads } from "./chat-reads";
import { type SessionMessage } from "../schemas/session/message";
import { StoreId } from "../schemas/store-id";
import { ChatIdSchema } from "../schemas/chat-id";
import { createMockChatConfig } from "../test/helpers/mock-chat-config";
import { ChatWrites } from "./chat-writes";
import { detectMessageGap } from "./message-gap";

const HOUR = 60 * 60 * 1000;

describe("detectMessageGap", () => {
  async function setup() {
    const chatId = createMockChatConfig(ChatIdSchema.parse("mock"));
    const sessionId = StoreId.newSessionId();

    await ChatWrites.saveSession(
      { createdAt: new Date(0), id: sessionId, title: "Test session" },
      chatId,
    );

    /** A message the user typed. */
    async function typed(at: Date) {
      const messageId = StoreId.newMessageId();
      await ChatWrites.saveMessageWithParts(
        {
          id: messageId,
          metadata: { createdAt: at, sessionId },
          parts: [
            {
              metadata: {
                createdAt: at,
                id: StoreId.newPartId(),
                messageId,
                sessionId,
              },
              text: "Hello",
              type: "text",
            },
          ],
          role: "user",
        } satisfies SessionMessage.UserWithParts,
        chatId,
      );
    }

    /** A task finishing, which wakes the chat on the same role. */
    async function wake(at: Date) {
      const messageId = StoreId.newMessageId();
      await ChatWrites.saveMessageWithParts(
        {
          id: messageId,
          metadata: { createdAt: at, sessionId },
          parts: [
            {
              data: { events: [] },
              metadata: {
                createdAt: at,
                id: StoreId.newPartId(),
                messageId,
                sessionId,
              },
              type: "data-taskEvent",
            },
          ],
          role: "user",
        } satisfies SessionMessage.UserWithParts,
        chatId,
      );
    }

    return {
      detect: async (sentAt: Date) =>
        detectMessageGap({
          history: (
            await ChatReads.history({ chatId, sessionId })
          )._unsafeUnwrap().messages,
          messageId: StoreId.newMessageId(),
          sentAt,
          sessionId,
        }),
      typed,
      wake,
    };
  }

  it("reports nothing on the first message of a chat", async () => {
    const { detect } = await setup();

    const result = await detect(new Date(9 * HOUR));

    expect(result).toBeUndefined();
  });

  it("reports nothing while the user is still in the same sitting", async () => {
    const { detect, typed } = await setup();
    await typed(new Date(9 * HOUR));

    const result = await detect(new Date(9.5 * HOUR));

    expect(result).toBeUndefined();
  });

  it("reports the gap once the user has been away", async () => {
    const { detect, typed } = await setup();
    await typed(new Date(9 * HOUR));

    const result = await detect(new Date(31 * HOUR));

    expect(result).toMatchObject({
      data: { minutes: 22 * 60 },
      type: "data-messageGap",
    });
  });

  it("measures from the user, not from a task that woke it meanwhile", async () => {
    const { detect, typed, wake } = await setup();
    await typed(new Date(9 * HOUR));
    await wake(new Date(30 * HOUR));

    const result = await detect(new Date(31 * HOUR));

    expect(result).toMatchObject({
      data: { minutes: 22 * 60 },
      type: "data-messageGap",
    });
  });
});
