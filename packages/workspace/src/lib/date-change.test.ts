import { afterEach, describe, expect, it, vi } from "vitest";

import { ChatReads } from "./chat-reads";
import { type SessionMessage } from "../schemas/session/message";
import { type SessionMessagePart } from "../schemas/session/message-part";
import { StoreId } from "../schemas/store-id";
import { ChatIdSchema } from "../schemas/chat-id";
import { createMockChatConfig } from "../test/helpers/mock-chat-config";
import { ChatWrites } from "./chat-writes";
import { detectDateChange } from "./date-change";

/**
 * Local wall-clock, not an ISO instant: the correction is about the calendar
 * date the user is on, so a fixture written in UTC would land on a different
 * day for anyone far enough east or west and the test would pass or fail by
 * timezone.
 */
function localDate(year: number, month: number, day: number, hour: number) {
  return new Date(year, month - 1, day, hour);
}

function useClock(now: Date) {
  // Only Date: faking timers wholesale would stall the store's own promises.
  vi.useFakeTimers({ now, toFake: ["Date"] });
}

afterEach(() => {
  vi.useRealTimers();
});

describe("detectDateChange", () => {
  async function setup({ baselineAt }: { baselineAt?: Date }) {
    const chatId = createMockChatConfig(ChatIdSchema.parse("mock"));
    const sessionId = StoreId.newSessionId();

    await ChatWrites.saveSession(
      {
        createdAt: baselineAt ?? new Date(),
        id: sessionId,
        title: "Test session",
      },
      chatId,
    );

    const writeBaseline = async (at: Date) => {
      const messageId = StoreId.newMessageId();
      await ChatWrites.saveMessageWithParts(
        {
          id: messageId,
          metadata: {
            agentName: "main",
            createdAt: at,
            realRole: "system",
            sessionId,
          },
          parts: [
            {
              metadata: {
                createdAt: at,
                id: StoreId.newPartId(),
                messageId,
                sessionId,
              },
              state: "done",
              text: "System prompt",
              type: "text",
            },
          ],
          role: "session-context",
        } satisfies SessionMessage.ContextWithParts,
        chatId,
      );
      return messageId;
    };
    let baselineId = baselineAt && (await writeBaseline(baselineAt));

    return {
      detect: async () =>
        detectDateChange({
          history: (
            await ChatReads.history({ chatId, sessionId })
          )._unsafeUnwrap(),
          messageId: StoreId.newMessageId(),
          sessionId,
        }),
      /** What a rollover does: the baseline written again, at `at`. */
      rollOver: async (at: Date) => {
        if (baselineId !== undefined) {
          (
            await ChatWrites.retract(chatId, sessionId, [baselineId])
          )._unsafeUnwrap();
        }
        baselineId = await writeBaseline(at);
      },
      record: async (part: SessionMessagePart.Type) => {
        const messageId = part.metadata.messageId;
        await ChatWrites.saveMessageWithParts(
          {
            id: messageId,
            metadata: { createdAt: new Date(), sessionId },
            parts: [part],
            role: "user",
          } satisfies SessionMessage.UserWithParts,
          chatId,
        );
      },
    };
  }

  it("reports nothing before the session has a baseline", async () => {
    useClock(localDate(2013, 9, 1, 9));
    const { detect } = await setup({});

    const result = await detect();

    expect(result).toBeUndefined();
  });

  it("reports nothing on the day the baseline was written", async () => {
    useClock(localDate(2013, 8, 31, 12));
    const { detect } = await setup({ baselineAt: localDate(2013, 8, 31, 9) });

    const result = await detect();

    expect(result).toBeUndefined();
  });

  it("reports the new date once the session crosses midnight", async () => {
    const { detect } = await setup({ baselineAt: localDate(2013, 8, 31, 23) });
    useClock(localDate(2013, 9, 1, 1));

    const result = await detect();

    expect(result).toMatchObject({
      data: { date: "2013-09-01" },
      type: "data-dateChange",
    });
  });

  it("reports nothing again on a day already corrected", async () => {
    const { detect, record } = await setup({
      baselineAt: localDate(2013, 8, 31, 23),
    });
    useClock(localDate(2013, 9, 1, 1));

    const firstResult = await detect();
    const first = firstResult;
    if (!first) {
      throw new Error("Expected a correction on the first message of the day");
    }
    await record(first);
    const secondResult = await detect();

    expect(secondResult).toBeUndefined();
  });

  it("reports nothing on the day a rollover wrote the baseline again", async () => {
    const { detect, record, rollOver } = await setup({
      baselineAt: localDate(2013, 8, 31, 23),
    });
    useClock(localDate(2013, 9, 1, 1));
    const corrected = await detect();
    if (!corrected) {
      throw new Error("Expected a correction on the first message of the day");
    }
    await record(corrected);
    useClock(localDate(2013, 9, 2, 9));
    await rollOver(localDate(2013, 9, 2, 9));

    const result = await detect();

    expect(result).toBeUndefined();
  });

  // A task's history holds its chat's baseline and its own, and a note from
  // before its own was written again is one that baseline already says.
  it("reports nothing on the day a task's rollover wrote its own baseline again", async () => {
    const chatId = createMockChatConfig(ChatIdSchema.parse("mock"));
    const chatSessionId = StoreId.newSessionId();
    const taskSessionId = StoreId.newSessionId();
    const writeBaseline = async (at: Date, sessionId: StoreId.Session) => {
      const messageId = StoreId.newMessageId();
      (
        await ChatWrites.saveMessageWithParts(
          {
            id: messageId,
            metadata: {
              agentName: "main",
              createdAt: at,
              realRole: "system",
              sessionId,
            },
            parts: [
              {
                metadata: {
                  createdAt: at,
                  id: StoreId.newPartId(),
                  messageId,
                  sessionId,
                },
                state: "done",
                text: "System prompt",
                type: "text",
              },
            ],
            role: "session-context",
          } satisfies SessionMessage.ContextWithParts,
          chatId,
        )
      )._unsafeUnwrap();
      return messageId;
    };
    const say = async (
      sessionId: StoreId.Session,
      parts: SessionMessagePart.Type[] = [],
      messageId = StoreId.newMessageId(),
    ) => {
      (
        await ChatWrites.saveMessageWithParts(
          {
            id: messageId,
            metadata: { createdAt: new Date(), sessionId },
            parts,
            role: "user",
          } satisfies SessionMessage.UserWithParts,
          chatId,
        )
      )._unsafeUnwrap();
      return messageId;
    };
    const detect = async () =>
      detectDateChange({
        history: (
          await ChatReads.history({ chatId, sessionId: taskSessionId })
        )._unsafeUnwrap(),
        messageId: StoreId.newMessageId(),
        sessionId: taskSessionId,
      });

    useClock(localDate(2013, 8, 31, 9));
    await ChatWrites.saveSession(
      { createdAt: new Date(), id: chatSessionId, title: "Chat" },
      chatId,
    );
    await writeBaseline(localDate(2013, 8, 31, 9), chatSessionId);
    const forkedAt = await say(chatSessionId);
    await ChatWrites.saveSession(
      {
        createdAt: new Date(),
        forkedAtMessageId: forkedAt,
        id: taskSessionId,
        parentId: chatSessionId,
        title: "Task",
      },
      chatId,
    );
    await say(taskSessionId);
    const taskBaseline = await writeBaseline(
      localDate(2013, 8, 31, 9),
      taskSessionId,
    );
    useClock(localDate(2013, 9, 1, 1));
    const corrected = await detect();
    if (!corrected) {
      throw new Error("Expected a correction on the first message of the day");
    }
    await say(taskSessionId, [corrected], corrected.metadata.messageId);
    useClock(localDate(2013, 9, 2, 9));
    (
      await ChatWrites.retract(chatId, taskSessionId, [taskBaseline])
    )._unsafeUnwrap();
    await writeBaseline(localDate(2013, 9, 2, 9), taskSessionId);

    expect(await detect()).toBeUndefined();
  });
});
